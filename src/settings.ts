import { DIFFICULTIES, type Difficulty } from './game/config';

export type GraphicsQuality = 'high' | 'medium' | 'low';

export const GRAPHICS_QUALITIES: readonly GraphicsQuality[] = ['high', 'medium', 'low'];

export function isGraphicsQuality(value: unknown): value is GraphicsQuality {
  return typeof value === 'string' && (GRAPHICS_QUALITIES as readonly string[]).includes(value);
}

/** Kontrol sentuh yang posisinya bisa diatur pemain. PETA dan jeda tetap. */
export const TOUCH_CONTROL_IDS = ['stick', 'fire', 'reload', 'knife', 'swap', 'use'] as const;
export type TouchControlId = (typeof TOUCH_CONTROL_IDS)[number];

export interface TouchPoint {
  x: number;
  y: number;
}

export type TouchLayout = Partial<Record<TouchControlId, TouchPoint>>;

export interface Settings {
  difficulty: Difficulty;
  volume: number;
  muted: boolean;
  sensitivity: number;
  reduceEffects: boolean;
  quality: GraphicsQuality;
  /** Posisi tombol sentuh relatif layar; kosong = tata letak bawaan. */
  touchLayout: TouchLayout;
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
    muted: false,
    sensitivity: 1,
    reduceEffects: false,
    // Default Rendah: aman untuk iGPU ThinkPad X240; pemain bisa naik ke Sedang/Tinggi.
    quality: 'low',
    touchLayout: {},
    best: {},
  };
  if (typeof raw !== 'object' || raw === null) return defaults;

  const data = raw as Record<string, unknown>;
  if (isDifficulty(data.difficulty)) defaults.difficulty = data.difficulty;

  if (typeof data.volume === 'number' && Number.isFinite(data.volume)) {
    defaults.volume = clamp(data.volume, 0, 1);
  }
  if (typeof data.muted === 'boolean') {
    defaults.muted = data.muted;
  }
  if (typeof data.sensitivity === 'number' && Number.isFinite(data.sensitivity)) {
    defaults.sensitivity = clamp(data.sensitivity, MIN_SENSITIVITY, MAX_SENSITIVITY);
  }
  if (typeof data.reduceEffects === 'boolean') {
    defaults.reduceEffects = data.reduceEffects;
  }
  if (isGraphicsQuality(data.quality)) {
    defaults.quality = data.quality;
  }
  if (typeof data.touchLayout === 'object' && data.touchLayout !== null) {
    const rawLayout = data.touchLayout as Record<string, unknown>;
    for (const id of TOUCH_CONTROL_IDS) {
      const point = rawLayout[id];
      if (typeof point !== 'object' || point === null) continue;
      const { x, y } = point as Record<string, unknown>;
      if (typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)) {
        if (x < 0 || x > 1 || y < 0 || y > 1) {
          defaults.touchLayout[id] = { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
        } else {
          defaults.touchLayout[id] = { x, y };
        }
      }
    }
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
