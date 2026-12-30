import { type ZombieType } from './types';

export const START_AMMO = 10;
/** Jumlah zombie pada kesulitan normal (nilai lama, dipertahankan untuk kompatibilitas). */
export const ZOMBIE_COUNT = 5;

export const DIFFICULTIES = {
  easy: { zombieCount: 3, damageMul: 0.6, startAmmo: 16 },
  normal: { zombieCount: ZOMBIE_COUNT, damageMul: 1, startAmmo: START_AMMO },
  hard: { zombieCount: 7, damageMul: 1.4, startAmmo: 8 },
} as const;
export type Difficulty = keyof typeof DIFFICULTIES;

export const FIXED_DT = 1 / 60;
export const EYE_HEIGHT = 1.7;
export const FIRE_COOLDOWN = 0.55;
/** Shotgun laras ganda: isi 2, reload 2 peluru sekaligus. */
export const CLIP_SIZE = 2;
export const RELOAD_TIME = 1.2;
export const PELLET_COUNT = 6;
export const PELLET_SPREAD = 0.055;
export const MAX_AMMO = 40;
export const AMMO_PER_BOX = 5;
export const SHOOT_RANGE = 40;

export const PLAYER_MAX_HP = 100;
export const PLAYER_RADIUS = 0.4;
export const BULLET_BODY_DAMAGE = 5;
export const BULLET_HEAD_DAMAGE = 9;
export const MELEE_RANGE = 1.9;
export const MELEE_DAMAGE = 10;
export const MELEE_COOLDOWN = 0.6;
export const MELEE_ARC_COS = Math.cos(Math.PI / 3);
export const DEATH_ANIM_TIME = 0.7;
export const ZOMBIE_VISION = 9;
export const GUNSHOT_HEAR_RADIUS = 15;
export const SPITTER_DAMAGE = 12;
export const AMMO_DROP_CHANCE = 0.6;

export const LOOK_SENSITIVITY = 0.0022;
export const PITCH_LIMIT = 1.45;
export const PLAYER_SPEED = 4.6;
export const PLAYER_INVULN_TIME = 0.6;

export const AMMO_BOX_COUNT = 9;
export const AMMO_PICKUP_RADIUS_SQ = 1.0;
export const KEY_PICKUP_RADIUS_SQ = 1.1 * 1.1;
export const MAP_PICKUP_RADIUS_SQ = 1.1 * 1.1;
export const MAP_MIN_DISTANCE = 4;
export const DOOR_INTERACT_DISTANCE = 2.7;

export const ZOMBIE_MIN_SPAWN_DISTANCE = 5;
export const FLOW_UPDATE_INTERVAL = 0.35;
export const MAX_ACTIVE_TRACERS = 48;
export const MAX_ACTIVE_IMPACTS = 32;

export interface ZombieConfig {
  type: ZombieType;
  hp: number;
  speed: number;
  damage: number;
  radius: number;
  attackInterval: number;
  bodyY: number;
  bodyRadius: number;
  headY: number;
  headRadius: number;
  ranged: boolean;
  zigzag: boolean;
}

export const ZOMBIE_CONFIGS: readonly ZombieConfig[] = [
  {
    type: 'walker',
    hp: 40,
    speed: 1.6,
    damage: 10,
    radius: 0.4,
    attackInterval: 1.0,
    bodyY: 0.95,
    bodyRadius: 0.42,
    headY: 1.58,
    headRadius: 0.24,
    ranged: false,
    zigzag: false,
  },
  {
    type: 'runner',
    hp: 25,
    speed: 3.2,
    damage: 8,
    radius: 0.35,
    attackInterval: 0.9,
    bodyY: 0.85,
    bodyRadius: 0.36,
    headY: 1.4,
    headRadius: 0.21,
    ranged: false,
    zigzag: false,
  },
  {
    type: 'brute',
    hp: 120,
    speed: 1.1,
    damage: 25,
    radius: 0.6,
    attackInterval: 1.5,
    bodyY: 1.15,
    bodyRadius: 0.68,
    headY: 2.02,
    headRadius: 0.32,
    ranged: false,
    zigzag: false,
  },
  {
    type: 'spitter',
    hp: 35,
    speed: 1.4,
    damage: 12,
    radius: 0.4,
    attackInterval: 1.4,
    bodyY: 0.95,
    bodyRadius: 0.42,
    headY: 1.55,
    headRadius: 0.23,
    ranged: true,
    zigzag: false,
  },
  {
    type: 'crawler',
    hp: 20,
    speed: 2.2,
    damage: 6,
    radius: 0.3,
    attackInterval: 0.7,
    bodyY: 0.38,
    bodyRadius: 0.34,
    headY: 0.8,
    headRadius: 0.21,
    ranged: false,
    zigzag: true,
  },
];
