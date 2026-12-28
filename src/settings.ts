import { DIFFICULTIES, type Difficulty } from './game/config';

export interface Settings {
  difficulty: Difficulty;
  volume: number;
  sensitivity: number;
  reduceEffects: boolean;
  /** Waktu menang tercepat (detik) per tingkat kesulitan. */
  best: Partial<Record<Difficulty, number>>;
}

const KEY = 'jawa-jombie-settings';
const MIN_SENSITIVITY = 0.3;
const MAX_SENSITIVITY = 2.5;

function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(DIFFICULTIES, value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeSettings(raw: unknown): Settings {
  const defaults: Settings = {
    difficulty: 'normal',
    volume: 1,
    sensitivity: 1,
    reduceEffects: false,
    best: {},
  };
  if (typeof raw !== 'object' || raw === null) return defaults;

  const data = raw as Record<string, unknown>;
  if (isDifficulty(data.difficulty)) defaults.difficulty = data.difficulty;

  if (typeof data.volume === 'number' && Number.isFinite(data.volume)) {
    defaults.volume = clamp(data.volume, 0, 1);
  }
  if (typeof data.sensitivity === 'number' && Number.isFinite(data.sensitivity)) {
    defaults.sensitivity = clamp(data.sensitivity, MIN_SENSITIVITY, MAX_SENSITIVITY);
  }
  if (typeof data.reduceEffects === 'boolean') {
    defaults.reduceEffects = data.reduceEffects;
  }

  if (typeof data.best === 'object' && data.best !== null) {
    const rawBest = data.best as Record<string, unknown>;
    for (const difficulty of Object.keys(DIFFICULTIES) as Difficulty[]) {
      const value = rawBest[difficulty];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        defaults.best[difficulty] = value;
      }
    }
  }
  return defaults;
}

export function loadSettings(): Settings {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return normalizeSettings(parsed);
  } catch {
    return normalizeSettings(null);
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* penyimpanan tidak tersedia; pengaturan hanya berlaku sesi ini */
  }
}
