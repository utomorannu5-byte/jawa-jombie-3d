import type { Difficulty } from '../game/config';
import { computeScore } from '../game/score';
import type { SimState } from '../game/types';

export interface LeaderboardEntry {
  id: string;
  username: string;
  score: number;
  time: number;
  difficulty: Difficulty;
  won: boolean;
  updatedAt: number;
}

type Listener = () => void;

interface RemoteApi {
  load: () => Promise<LeaderboardEntry[]>;
  submit: (entry: LeaderboardEntry) => Promise<void>;
  ensure: (username: string, difficulty: Difficulty) => Promise<void>;
}

const ENTRIES_KEY = 'jawa-jombie-players-v1';
const NAME_KEY = 'jawa-jombie-player-name';
const ID_KEY = 'jawa-jombie-player-id';
const MAX_NAME = 16;
const MIN_NAME = 2;
const MAX_REMOTE_PLAYERS = 500;

function readJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

const BLOCKED_WORDS = [
  'anjing',
  'bangsat',
  'babi',
  'kontol',
  'memek',
  'ngentot',
  'peler',
  'jembut',
  'pepek',
  'goblok',
  'tolol',
  'bajingan',
  'fuck',
  'shit',
  'bitch',
  'cunt',
  'pussy',
  'dick',
  'asshole',
  'whore',
  'slut',
];

export function normalizeUsername(raw: string): string {
  const clean = raw
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME);
  return BLOCKED_WORDS.reduce(
    (text, word) => text.replace(new RegExp(word, 'gi'), (match) => '*'.repeat(match.length)),
    clean,
  );
}

export function isValidUsername(raw: string): boolean {
  return normalizeUsername(raw).length >= MIN_NAME;
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `p-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

function parseEntry(raw: unknown): LeaderboardEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.username !== 'string') return null;
  const username = normalizeUsername(data.username);
  if (!username) return null;
  if (typeof data.id !== 'string') return null;
  if (typeof data.score !== 'number' || !Number.isFinite(data.score)) return null;
  return {
    id: data.id,
    username,
    score: Math.max(0, Math.round(data.score)),
    time: typeof data.time === 'number' && Number.isFinite(data.time) ? Math.max(0, data.time) : 0,
    difficulty: isDifficulty(data.difficulty) ? data.difficulty : 'normal',
    won: data.won === true,
    updatedAt: typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) ? data.updatedAt : 0,
  };
}

interface FirebaseConfig {
  apiKey: string;
  projectId: string;
}

interface AuthSession {
  idToken: string;
  refreshToken: string;
  uid: string;
  expiresAt: number;
}

const AUTH_KEY = 'jawa-jombie-fb-auth';

function firebaseEnv(): FirebaseConfig | null {
  const env = import.meta.env;
  const apiKey = env.VITE_FIREBASE_API_KEY;
  const projectId = env.VITE_FIREBASE_PROJECT_ID;
  if (!apiKey || !projectId) return null;
  return { apiKey, projectId };
}

function readAuthSession(): AuthSession | null {
  try {
    const parsed = readJson(localStorage.getItem(AUTH_KEY));
    if (typeof parsed !== 'object' || parsed === null) return null;
    const data = parsed as Record<string, unknown>;
    if (
      typeof data.idToken !== 'string' ||
      typeof data.refreshToken !== 'string' ||
      typeof data.uid !== 'string' ||
      typeof data.expiresAt !== 'number'
    ) {
      return null;
    }
    return {
      idToken: data.idToken,
      refreshToken: data.refreshToken,
      uid: data.uid,
      expiresAt: data.expiresAt,
    };
  } catch {
    return null;
  }
}

function saveAuthSession(session: AuthSession): void {
  try {
    localStorage.setItem(AUTH_KEY, JSON.stringify(session));
  } catch {
    /* penyimpanan tidak tersedia */
  }
}

async function postJson(url: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Firebase HTTP ${response.status}`);
  return (await response.json()) as Record<string, unknown>;
}

async function authenticate(config: FirebaseConfig): Promise<AuthSession> {
  const stored = readAuthSession();
  if (stored && stored.expiresAt > Date.now() + 60_000) return stored;
  if (stored?.refreshToken) {
    try {
      const data = await postJson(
        `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.apiKey)}`,
        { grant_type: 'refresh_token', refresh_token: stored.refreshToken },
      );
      const idToken = String(data.id_token ?? '');
      const refreshToken = String(data.refresh_token ?? stored.refreshToken);
      const uid = String(data.user_id ?? stored.uid);
      const expiresIn = Number(data.expires_in ?? 3600);
      if (idToken && refreshToken && uid) {
        const session: AuthSession = {
          idToken,
          refreshToken,
          uid,
          expiresAt: Date.now() + expiresIn * 1000,
        };
        saveAuthSession(session);
        return session;
      }
    } catch {
      /* token lama gagal diperbarui; buat sesi anonim baru */
    }
  }
  const data = await postJson(
    `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${encodeURIComponent(config.apiKey)}`,
    { returnSecureToken: true },
  );
  const idToken = String(data.idToken ?? '');
  const refreshToken = String(data.refreshToken ?? '');
  const uid = String(data.localId ?? '');
  const expiresIn = Number(data.expiresIn ?? 3600);
  if (!idToken || !refreshToken || !uid) throw new Error('Auth anonim Firebase gagal');
  const session: AuthSession = {
    idToken,
    refreshToken,
    uid,
    expiresAt: Date.now() + expiresIn * 1000,
  };
  saveAuthSession(session);
  return session;
}

function firestoreValue(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  const data = value as Record<string, unknown>;
  if (typeof data.stringValue === 'string') return data.stringValue;
  if (typeof data.integerValue === 'string') return Number(data.integerValue);
  if (typeof data.doubleValue === 'number') return data.doubleValue;
  if (typeof data.booleanValue === 'boolean') return data.booleanValue;
  return undefined;
}

function decodeFirestoreFields(fields: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [key, value] of Object.entries(fields)) out[key] = firestoreValue(value);
  return out;
}

function encodeFirestoreFields(data: Record<string, string | number | boolean>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'string') fields[key] = { stringValue: value };
    else if (typeof value === 'boolean') fields[key] = { booleanValue: value };
    else if (Number.isInteger(value)) fields[key] = { integerValue: String(value) };
    else fields[key] = { doubleValue: value };
  }
  return fields;
}

function playersBaseUrl(config: FirebaseConfig): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/databases/(default)/documents/players`;
}

async function fetchPlayerDoc(
  config: FirebaseConfig,
  auth: AuthSession,
  uid: string,
): Promise<{ name?: string; fields?: Record<string, unknown> } | null> {
  const response = await fetch(`${playersBaseUrl(config)}/${encodeURIComponent(uid)}`, {
    headers: { Authorization: `Bearer ${auth.idToken}` },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Firestore HTTP ${response.status}`);
  return (await response.json()) as { name?: string; fields?: Record<string, unknown> };
}

async function patchPlayerDoc(
  config: FirebaseConfig,
  auth: AuthSession,
  uid: string,
  fields: Record<string, string | number | boolean>,
  mask?: string[],
): Promise<void> {
  const params = new URLSearchParams();
  if (mask) for (const key of mask) params.append('updateMask.fieldPaths', key);
  const query = params.toString();
  const response = await fetch(
    `${playersBaseUrl(config)}/${encodeURIComponent(uid)}${query ? `?${query}` : ''}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.idToken}`,
      },
      body: JSON.stringify({ fields: encodeFirestoreFields(fields) }),
    },
  );
  if (!response.ok) throw new Error(`Firestore HTTP ${response.status}`);
}

async function loadRemoteEntries(config: FirebaseConfig, auth: AuthSession): Promise<LeaderboardEntry[]> {
  const entries: LeaderboardEntry[] = [];
  let pageToken = '';
  for (let page = 0; page < 3; page++) {
    const params = new URLSearchParams({
      pageSize: '300',
      orderBy: 'bestScore desc',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const response = await fetch(`${playersBaseUrl(config)}?${params.toString()}`, {
      headers: { Authorization: `Bearer ${auth.idToken}` },
    });
    if (!response.ok) throw new Error(`Firestore HTTP ${response.status}`);
    const data = (await response.json()) as {
      documents?: Array<{ name?: string; fields?: Record<string, unknown> }>;
      nextPageToken?: string;
    };
    for (const doc of data.documents ?? []) {
      const id = typeof doc.name === 'string' ? (doc.name.split('/').pop() ?? '') : '';
      if (!id || typeof doc.fields !== 'object' || doc.fields === null) continue;
      const values = decodeFirestoreFields(doc.fields);
      const entry = parseEntry({
        id,
        username: values.username,
        score: values.bestScore,
        time: values.bestTime,
        difficulty: values.difficulty,
        won: values.won,
        updatedAt: values.updatedAt,
      });
      if (entry) entries.push(entry);
    }
    pageToken = typeof data.nextPageToken === 'string' ? data.nextPageToken : '';
    if (!pageToken || entries.length >= MAX_REMOTE_PLAYERS) break;
  }
  return entries.slice(0, MAX_REMOTE_PLAYERS);
}

class LeaderboardStore {
  private entries: LeaderboardEntry[] = [];
  private names: string[] = [];
  private listeners = new Set<Listener>();
  private playerName = '';
  private uid = '';
  private remote: RemoteApi | null = null;
  private initPromise: Promise<void> | null = null;
  public backend: 'local' | 'firebase' = 'local';
  public ready = true;
  public error: string | null = null;

  constructor() {
    let storedId = '';
    let storedName = '';
    try {
      storedId = localStorage.getItem(ID_KEY) ?? '';
      storedName = localStorage.getItem(NAME_KEY) ?? '';
    } catch {
      /* penyimpanan tidak tersedia */
    }
    this.uid = storedId || randomId();
    try {
      localStorage.setItem(ID_KEY, this.uid);
    } catch {
      /* penyimpanan tidak tersedia */
    }
    this.playerName = normalizeUsername(storedName);
    // Nama otomatis versi lama dianggap belum diisi.
    if (this.playerName === `Pemain ${this.uid.slice(0, 4).toUpperCase()}`) this.playerName = '';
    this.saveName();
    this.loadLocal();
  }

  public getPlayerName(): string {
    return this.playerName;
  }

  public setPlayerName(raw: string): void {
    const next = normalizeUsername(raw);
    if (next === this.playerName) return;
    this.playerName = next;
    this.saveName();
    const own = this.entries.find((entry) => entry.id === this.uid);
    if (own && next) {
      own.username = next;
      this.saveLocal();
      this.deriveNames();
    }
    this.notify();
  }

  public getEntries(): readonly LeaderboardEntry[] {
    return this.entries;
  }

  public getNames(): readonly string[] {
    return this.names;
  }

  public subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.initRemote();
    return this.initPromise;
  }

  public async recordStart(difficulty: Difficulty): Promise<void> {
    const username = this.getPlayerName();
    if (!isValidUsername(username)) return;
    const existing = this.entries.find((entry) => entry.id === this.uid);
    this.upsertLocal({
      id: this.uid,
      username,
      score: existing?.score ?? 0,
      time: existing?.time ?? 0,
      difficulty: existing?.difficulty ?? difficulty,
      won: existing?.won ?? false,
      updatedAt: Date.now(),
    });
    this.notify();
    await this.init();
    if (this.remote) {
      try {
        await this.remote.ensure(username, difficulty);
        await this.reloadRemote();
      } catch (error) {
        this.handleRemoteError(error);
      }
    }
  }

  public async submitRun(state: SimState, difficulty: Difficulty): Promise<void> {
    const username = this.getPlayerName();
    if (!isValidUsername(username)) return;
    const entry: LeaderboardEntry = {
      id: this.uid,
      username,
      score: computeScore(state),
      time: Math.round(state.elapsed * 10) / 10,
      difficulty,
      won: state.status === 'won',
      updatedAt: Date.now(),
    };
    this.upsertLocal(entry);
    this.notify();
    await this.init();
    if (this.remote) {
      try {
        await this.remote.submit(entry);
        await this.reloadRemote();
      } catch (error) {
        this.handleRemoteError(error);
      }
    }
  }

  private saveName(): void {
    try {
      if (this.playerName) localStorage.setItem(NAME_KEY, this.playerName);
      else localStorage.removeItem(NAME_KEY);
    } catch {
      /* penyimpanan tidak tersedia */
    }
  }

  private readLocal(): LeaderboardEntry[] {
    const parsed = readJson(localStorage.getItem(ENTRIES_KEY));
    if (!Array.isArray(parsed)) return [];
    const result: LeaderboardEntry[] = [];
    for (const item of parsed) {
      const entry = parseEntry(item);
      if (entry) result.push(entry);
    }
    return result;
  }

  private loadLocal(): void {
    try {
      this.entries = this.readLocal();
    } catch {
      this.entries = [];
    }
    this.sortAndDerive();
  }

  private saveLocal(): void {
    try {
      localStorage.setItem(ENTRIES_KEY, JSON.stringify(this.entries));
    } catch {
      /* penyimpanan tidak tersedia */
    }
  }

  private upsertLocal(entry: LeaderboardEntry): void {
    const index = this.entries.findIndex((item) => item.id === entry.id);
    if (index === -1) {
      this.entries.push(entry);
    } else {
      const prev = this.entries[index];
      const score = Math.max(prev.score, entry.score);
      this.entries[index] =
        score === prev.score
          ? { ...prev, username: entry.username, updatedAt: entry.updatedAt }
          : entry;
    }
    this.sortAndDerive();
    this.saveLocal();
  }

  private sortAndDerive(): void {
    this.entries.sort((a, b) => b.score - a.score || a.time - b.time || a.username.localeCompare(b.username));
    this.deriveNames();
  }

  private deriveNames(): void {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const entry of this.entries) {
      if (seen.has(entry.username)) continue;
      seen.add(entry.username);
      names.push(entry.username);
    }
    this.names = names;
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  private handleRemoteError(error: unknown): void {
    console.warn('Leaderboard Firebase gagal:', error);
    this.error = 'Gagal menyinkronkan skor ke server.';
    this.notify();
  }

  private async reloadRemote(): Promise<void> {
    if (!this.remote) return;
    this.entries = await this.remote.load();
    this.sortAndDerive();
    this.error = null;
    this.ready = true;
    this.notify();
  }

  private async initRemote(): Promise<void> {
    const config = firebaseEnv();
    if (!config) return;
    this.ready = false;
    this.notify();
    try {
      const auth = await authenticate(config);
      const remoteUid = auth.uid;
      this.remote = {
        load: () => loadRemoteEntries(config, auth),
        submit: async (entry) => {
          const doc = await fetchPlayerDoc(config, auth, remoteUid);
          const prev = doc ? decodeFirestoreFields(doc.fields) : {};
          const prevScore = typeof prev.bestScore === 'number' ? prev.bestScore : -1;
          const isBest = entry.score > prevScore;
          const prevTime = typeof prev.bestTime === 'number' ? prev.bestTime : entry.time;
          const prevDifficulty = isDifficulty(prev.difficulty) ? prev.difficulty : entry.difficulty;
          await patchPlayerDoc(config, auth, remoteUid, {
            username: entry.username,
            bestScore: Math.max(prevScore, entry.score),
            bestTime: isBest ? entry.time : prevTime,
            difficulty: isBest ? entry.difficulty : prevDifficulty,
            won: isBest ? entry.won : prev.won === true,
            runs: (typeof prev.runs === 'number' ? prev.runs : 0) + 1,
            updatedAt: entry.updatedAt,
          });
        },
        ensure: async (username, difficulty) => {
          const doc = await fetchPlayerDoc(config, auth, remoteUid);
          if (!doc) {
            await patchPlayerDoc(config, auth, remoteUid, {
              username,
              bestScore: 0,
              bestTime: 0,
              difficulty,
              won: false,
              runs: 0,
              updatedAt: Date.now(),
            });
          } else {
            await patchPlayerDoc(
              config,
              auth,
              remoteUid,
              { username, updatedAt: Date.now() },
              ['username', 'updatedAt'],
            );
          }
        },
      };
      this.backend = 'firebase';
      this.entries = await this.remote.load();
      this.uid = remoteUid;
      try {
        localStorage.setItem(ID_KEY, remoteUid);
      } catch {
        /* penyimpanan tidak tersedia */
      }
      this.sortAndDerive();
      this.error = null;
      this.ready = true;
      this.notify();
    } catch (error) {
      this.remote = null;
      this.backend = 'local';
      this.ready = true;
      this.handleRemoteError(error);
    }
  }
}

export const leaderboard = new LeaderboardStore();
