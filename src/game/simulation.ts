import {
  collidesWithWalls,
  computeCellDistances,
  computeTileDistances,
  createRng,
  generateMaze,
  getDeadEndCells,
  getOpenDirections,
  hasLineOfSight,
  raycastMaze,
  tileToWorld,
  worldToTile,
  type DeadEndCell,
  type GridDir,
  type Maze,
} from './maze';
import type {
  AmmoBox,
  ExitDoor,
  ImpactKind,
  InputState,
  KeyItem,
  MapItem,
  Projectile,
  SimState,
  Zombie,
  ZombieType,
} from './types';

export const FIXED_DT = 1 / 60;
export const EYE_HEIGHT = 1.7;
export const FIRE_COOLDOWN = 0.22;
export const START_AMMO = 10;
export const MAX_AMMO = 40;
export const AMMO_PER_BOX = 5;
export const SHOOT_RANGE = 40;

export const PLAYER_MAX_HP = 100;
export const PLAYER_RADIUS = 0.4;
export const ZOMBIE_COUNT = 5;
export const BULLET_BODY_DAMAGE = 10;
export const BULLET_HEAD_DAMAGE = 20;
export const MELEE_RANGE = 1.9;
export const MELEE_DAMAGE = 10;
export const MELEE_COOLDOWN = 0.6;
export const MELEE_ARC_COS = Math.cos(Math.PI / 3);
export const DEATH_ANIM_TIME = 0.7;
export const ZOMBIE_VISION = 9;
export const GUNSHOT_HEAR_RADIUS = 15;
export const SPITTER_DAMAGE = 12;
export const AMMO_DROP_CHANCE = 0.6;

const LOOK_SENSITIVITY = 0.0022;
const PITCH_LIMIT = 1.45;
const PLAYER_SPEED = 4.6;
const PLAYER_INVULN_TIME = 0.6;

const AMMO_BOX_COUNT = 9;
const AMMO_PICKUP_RADIUS_SQ = 1.0;
const KEY_PICKUP_RADIUS_SQ = 1.1 * 1.1;
const MAP_PICKUP_RADIUS_SQ = 1.1 * 1.1;
const MAP_MIN_DISTANCE = 4;
const DOOR_INTERACT_DISTANCE = 2.7;

const ZOMBIE_MIN_SPAWN_DISTANCE = 5;
const FLOW_UPDATE_INTERVAL = 0.35;
const MAX_ACTIVE_TRACERS = 48;
const MAX_ACTIVE_IMPACTS = 32;

const CELL_DIRS: readonly GridDir[] = [
  { dx: 1, dz: 0 },
  { dx: -1, dz: 0 },
  { dx: 0, dz: 1 },
  { dx: 0, dz: -1 },
];

interface ZombieConfig {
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

const ZOMBIE_CONFIGS: readonly ZombieConfig[] = [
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

function shuffle<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
}

function cellIndex(maze: Maze, tx: number, tz: number): number {
  return ((tz - 1) / 2) * maze.cols + (tx - 1) / 2;
}

function cellIndexFromWorld(maze: Maze, x: number, z: number): number {
  const tile = worldToTile(maze, x, z);
  return cellIndex(maze, tile.tx, tile.tz);
}

/** Cari satu arah dinding (neighbor tertutup) dari sebuah sel; null jika semua sisi terbuka. */
function findClosedDir(maze: Maze, tx: number, tz: number): GridDir | null {
  const open = getOpenDirections(maze, tx, tz);
  for (const dir of CELL_DIRS) {
    if (!open.some((o) => o.dx === dir.dx && o.dz === dir.dz)) return dir;
  }
  return null;
}

function collectDeadEndCandidates(maze: Maze): DeadEndCell[] {
  const startIdx = cellIndex(maze, maze.startTileX, maze.startTileZ);
  const result: DeadEndCell[] = [];
  const seen = new Set<number>();

  for (const cell of getDeadEndCells(maze)) {
    const idx = cellIndex(maze, cell.tx, cell.tz);
    if (idx === startIdx) continue;
    result.push(cell);
    seen.add(idx);
  }

  // Fallback: kalau sel buntu kurang (labirin banyak loop), pakai sel lain yang punya dinding.
  if (result.length === 0) {
    for (let cy = 0; cy < maze.rows; cy++) {
      for (let cx = 0; cx < maze.cols; cx++) {
        const tx = cx * 2 + 1;
        const tz = cy * 2 + 1;
        const idx = cy * maze.cols + cx;
        if (idx === startIdx || seen.has(idx)) continue;
        result.push({ tx, tz, wallDir: findClosedDir(maze, tx, tz) ?? { dx: 0, dz: -1 } });
      }
    }
  }
  return result;
}

function buildLevel(maze: Maze): {
  ammoBoxes: AmmoBox[];
  keyItem: KeyItem;
  exitDoor: ExitDoor;
  mapItem: MapItem;
} {
  const rng = createRng((maze.seed ^ 0xa5a5a5a5) >>> 0);
  const startIdx = cellIndex(maze, maze.startTileX, maze.startTileZ);
  const distFromStart = computeCellDistances(maze, (maze.startTileX - 1) / 2, (maze.startTileZ - 1) / 2);
  const candidates = collectDeadEndCandidates(maze);

  // Pintu keluar: sel buntu paling jauh dari start.
  let exitCell = candidates[0];
  let exitBest = -1;
  for (const cell of candidates) {
    const d = distFromStart[cellIndex(maze, cell.tx, cell.tz)];
    if (d > exitBest) {
      exitBest = d;
      exitCell = cell;
    }
  }

  // Kunci: sel buntu yang jauh dari start DAN jauh dari pintu keluar.
  const exitIdx = cellIndex(maze, exitCell.tx, exitCell.tz);
  const distFromExit = computeCellDistances(maze, (exitCell.tx - 1) / 2, (exitCell.tz - 1) / 2);
  let keyCell = exitCell;
  let keyBest = -1;
  for (const cell of candidates) {
    const idx = cellIndex(maze, cell.tx, cell.tz);
    if (idx === exitIdx || idx === startIdx) continue;
    const score = distFromStart[idx] + distFromExit[idx];
    if (score > keyBest) {
      keyBest = score;
      keyCell = cell;
    }
  }

  const keyIdx = cellIndex(maze, keyCell.tx, keyCell.tz);
  const exitCenter = tileToWorld(maze, exitCell.tx, exitCell.tz);
  const keyCenter = tileToWorld(maze, keyCell.tx, keyCell.tz);
  const inset = maze.tileSize / 2 - 0.12;

  const exitDoor: ExitDoor = {
    x: exitCenter.x + exitCell.wallDir.dx * inset,
    z: exitCenter.z + exitCell.wallDir.dz * inset,
    normalX: -exitCell.wallDir.dx,
    normalZ: -exitCell.wallDir.dz,
    cellX: exitCenter.x,
    cellZ: exitCenter.z,
  };

  const keyItem: KeyItem = { x: keyCenter.x, z: keyCenter.z, collected: false };

  // Peta Tua: sel buntu acak yang cukup jauh dari start (bukan start/kunci/pintu).
  const mapCandidates = candidates.filter((cell) => {
    const idx = cellIndex(maze, cell.tx, cell.tz);
    return idx !== exitIdx && idx !== keyIdx && idx !== startIdx;
  });
  let mapTile: { tx: number; tz: number };
  if (mapCandidates.length > 0) {
    const far = mapCandidates.filter(
      (cell) => distFromStart[cellIndex(maze, cell.tx, cell.tz)] >= MAP_MIN_DISTANCE,
    );
    let pool = far;
    if (pool.length === 0) {
      let maxDist = -1;
      for (const cell of mapCandidates) {
        maxDist = Math.max(maxDist, distFromStart[cellIndex(maze, cell.tx, cell.tz)]);
      }
      pool = mapCandidates.filter(
        (cell) => distFromStart[cellIndex(maze, cell.tx, cell.tz)] === maxDist,
      );
    }
    const chosen = pool[Math.floor(rng() * pool.length)];
    mapTile = { tx: chosen.tx, tz: chosen.tz };
  } else {
    // Fallback: sel lorong terjauh dari start yang bukan start/kunci/pintu.
    let bestDist = -1;
    let pool: Array<{ tx: number; tz: number }> = [];
    for (let cy = 0; cy < maze.rows; cy++) {
      for (let cx = 0; cx < maze.cols; cx++) {
        const idx = cy * maze.cols + cx;
        if (idx === startIdx || idx === exitIdx || idx === keyIdx) continue;
        const d = distFromStart[idx];
        if (d > bestDist) {
          bestDist = d;
          pool = [{ tx: cx * 2 + 1, tz: cy * 2 + 1 }];
        } else if (d === bestDist) {
          pool.push({ tx: cx * 2 + 1, tz: cy * 2 + 1 });
        }
      }
    }
    const chosen = pool[Math.floor(rng() * pool.length)];
    mapTile = chosen ?? { tx: maze.startTileX, tz: maze.startTileZ };
  }
  const mapCenter = tileToWorld(maze, mapTile.tx, mapTile.tz);
  const mapItem: MapItem = { x: mapCenter.x, z: mapCenter.z, collected: false };
  const mapIdx = cellIndex(maze, mapTile.tx, mapTile.tz);

  // Kotak amunisi: utamakan sel buntu tersisa, lalu lengkapi dari sel lorong lain.
  const used = new Set<number>([startIdx, exitIdx, keyIdx, mapIdx]);
  const boxTiles: Array<{ tx: number; tz: number }> = [];

  const remainingDeadEnds = candidates.filter((cell) => {
    const idx = cellIndex(maze, cell.tx, cell.tz);
    if (used.has(idx)) return false;
    used.add(idx);
    return true;
  });
  shuffle(remainingDeadEnds, rng);
  for (const cell of remainingDeadEnds) {
    if (boxTiles.length >= AMMO_BOX_COUNT) break;
    boxTiles.push({ tx: cell.tx, tz: cell.tz });
  }

  if (boxTiles.length < AMMO_BOX_COUNT) {
    const rest: Array<{ tx: number; tz: number }> = [];
    for (let cy = 0; cy < maze.rows; cy++) {
      for (let cx = 0; cx < maze.cols; cx++) {
        const idx = cy * maze.cols + cx;
        if (used.has(idx)) continue;
        rest.push({ tx: cx * 2 + 1, tz: cy * 2 + 1 });
      }
    }
    shuffle(rest, rng);
    for (const cell of rest) {
      if (boxTiles.length >= AMMO_BOX_COUNT) break;
      boxTiles.push(cell);
    }
  }

  const ammoBoxes: AmmoBox[] = boxTiles.map((cell, id) => {
    const world = tileToWorld(maze, cell.tx, cell.tz);
    return { id, x: world.x, z: world.z, collected: false };
  });

  return { ammoBoxes, keyItem, exitDoor, mapItem };
}

function makeZombie(id: number, type: ZombieType, x: number, z: number, rng: () => number): Zombie {
  const cfg = ZOMBIE_CONFIGS.find((c) => c.type === type) ?? ZOMBIE_CONFIGS[0];
  return {
    id,
    type: cfg.type,
    x,
    z,
    yaw: rng() * Math.PI * 2,
    hp: cfg.hp,
    maxHp: cfg.hp,
    radius: cfg.radius,
    speed: cfg.speed,
    damage: cfg.damage,
    attackInterval: cfg.attackInterval,
    attackCooldown: 0,
    attackAnim: 0,
    hitFlash: 0,
    alive: true,
    deathTimer: 0,
    alert: false,
    moving: false,
    zigzag: cfg.zigzag,
    ranged: cfg.ranged,
    growlTimer: 1.2 + rng() * 3.2,
    spitCooldown: 1.0 + rng() * 1.2,
    bobPhase: rng() * Math.PI * 2,
    bodyY: cfg.bodyY,
    bodyRadius: cfg.bodyRadius,
    headY: cfg.headY,
    headRadius: cfg.headRadius,
  };
}

function spawnZombies(
  maze: Maze,
  level: { ammoBoxes: AmmoBox[]; keyItem: KeyItem; exitDoor: ExitDoor; mapItem: MapItem },
  rng: () => number,
): Zombie[] {
  const startIdx = cellIndex(maze, maze.startTileX, maze.startTileZ);
  const reserved = new Set<number>([
    startIdx,
    cellIndexFromWorld(maze, level.exitDoor.cellX, level.exitDoor.cellZ),
    cellIndexFromWorld(maze, level.keyItem.x, level.keyItem.z),
    cellIndexFromWorld(maze, level.mapItem.x, level.mapItem.z),
  ]);
  for (const box of level.ammoBoxes) reserved.add(cellIndexFromWorld(maze, box.x, box.z));

  const dist = computeCellDistances(maze, (maze.startTileX - 1) / 2, (maze.startTileZ - 1) / 2);
  const farCells: Array<{ tx: number; tz: number }> = [];
  const nearCells: Array<{ tx: number; tz: number }> = [];
  for (let cy = 0; cy < maze.rows; cy++) {
    for (let cx = 0; cx < maze.cols; cx++) {
      const idx = cy * maze.cols + cx;
      if (idx === startIdx || reserved.has(idx)) continue;
      const cell = { tx: cx * 2 + 1, tz: cy * 2 + 1 };
      if (dist[idx] >= ZOMBIE_MIN_SPAWN_DISTANCE) farCells.push(cell);
      else nearCells.push(cell);
    }
  }
  shuffle(farCells, rng);
  shuffle(nearCells, rng);
  const pool = farCells.concat(nearCells);

  const zombies: Zombie[] = [];
  for (let i = 0; i < ZOMBIE_COUNT; i++) {
    const cfg = ZOMBIE_CONFIGS[i % ZOMBIE_CONFIGS.length];
    let cell = pool[i];
    if (!cell) {
      // Praktis tidak terjadi di labirin 9x9; jaring pengaman terakhir.
      for (let cy = 0; cy < maze.rows && !cell; cy++) {
        for (let cx = 0; cx < maze.cols && !cell; cx++) {
          const tx = cx * 2 + 1;
          const tz = cy * 2 + 1;
          const idx = cy * maze.cols + cx;
          if (idx === startIdx) continue;
          const world = tileToWorld(maze, tx, tz);
          if (zombies.some((z) => Math.abs(z.x - world.x) < 0.01 && Math.abs(z.z - world.z) < 0.01)) {
            continue;
          }
          cell = { tx, tz };
        }
      }
    }
    const tx = cell ? cell.tx : maze.startTileX;
    const tz = cell ? cell.tz : maze.startTileZ;
    const world = tileToWorld(maze, tx, tz);
    zombies.push(makeZombie(i + 1, cfg.type, world.x, world.z, rng));
  }
  return zombies;
}

export function createInitialState(
  seed: number = Math.floor(Math.random() * 0xffffffff),
): SimState {
  const maze = generateMaze({ seed });
  const start = tileToWorld(maze, maze.startTileX, maze.startTileZ);
  const openDirs = getOpenDirections(maze, maze.startTileX, maze.startTileZ);

  let yaw = 0;
  if (openDirs.length > 0) {
    const dir = openDirs[0];
    yaw = Math.atan2(-dir.dx, -dir.dz);
  }

  const level = buildLevel(maze);
  const visited = new Uint8Array(maze.width * maze.height);
  visited[maze.startTileZ * maze.width + maze.startTileX] = 1;

  const zombieRng = createRng((seed ^ 0x5bd1e995) >>> 0);
  const zombies = spawnZombies(maze, level, zombieRng);
  const flowField = new Int16Array(maze.width * maze.height).fill(32767);

  return {
    seed,
    maze,
    status: 'playing',

    playerX: start.x,
    playerZ: start.z,
    playerYaw: yaw,
    playerPitch: 0,
    playerSpeed: PLAYER_SPEED,
    playerRadius: PLAYER_RADIUS,
    playerMoving: false,
    bobPhase: 0,

    playerHp: PLAYER_MAX_HP,
    playerMaxHp: PLAYER_MAX_HP,
    playerInvuln: 0,
    playerHurtFlash: 0,
    screenShake: 0,

    ammo: START_AMMO,
    maxAmmo: MAX_AMMO,
    shotCooldown: 0,
    shotsFired: 0,
    hasKey: false,

    meleeCooldown: 0,
    meleeAnim: 0,

    hitMarker: 0,
    hitMarkerHead: false,

    zombies,
    zombiesKilled: 0,
    projectiles: [],
    ammoDrops: [],
    flowField,
    flowTimer: 0,
    nextEntityId: 1000,

    ammoBoxes: level.ammoBoxes,
    ammoBoxesCollected: 0,
    keyItem: level.keyItem,
    exitDoor: level.exitDoor,

    hasMap: false,
    mapItem: level.mapItem,
    visited,

    tracers: [],
    impacts: [],

    toastText: '',
    toastTimer: 0,
    promptText: '',

    soundEvents: [],
    elapsed: 0,
    rng: createRng((seed ^ 0x9e3779b9) >>> 0),
  };
}

function showToast(state: SimState, text: string, duration = 2.2): void {
  state.toastText = text;
  state.toastTimer = duration;
}

/** Mouse look diterapkan sekali per frame (bukan per sub-step fisika). */
export function applyLook(state: SimState, input: InputState): void {
  if (input.lookDX === 0 && input.lookDY === 0) return;
  state.playerYaw -= input.lookDX * LOOK_SENSITIVITY;
  state.playerPitch = Math.max(
    -PITCH_LIMIT,
    Math.min(PITCH_LIMIT, state.playerPitch - input.lookDY * LOOK_SENSITIVITY),
  );
}

function getViewDirection(state: SimState): { x: number; y: number; z: number } {
  const cosPitch = Math.cos(state.playerPitch);
  return {
    x: -Math.sin(state.playerYaw) * cosPitch,
    y: Math.sin(state.playerPitch),
    z: -Math.cos(state.playerYaw) * cosPitch,
  };
}

function spawnImpact(
  state: SimState,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  kind: ImpactKind,
  ttl: number,
): void {
  state.impacts.push({ x, y, z, nx, ny, nz, kind, ttl, maxTtl: ttl });
  if (state.impacts.length > MAX_ACTIVE_IMPACTS) {
    state.impacts.splice(0, state.impacts.length - MAX_ACTIVE_IMPACTS);
  }
}

interface ShotTarget {
  zombie: Zombie;
  t: number;
  head: boolean;
}

/** Interseksi sinar dengan bola; null jika tidak kena di depan origin. */
function raySphere(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
): number | null {
  const mx = ox - cx;
  const my = oy - cy;
  const mz = oz - cz;
  const b = mx * dx + my * dy + mz * dz;
  const c = mx * mx + my * my + mz * mz - radius * radius;
  if (c > 0 && b > 0) return null;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  if (t >= 0) return t;
  // Origin berada di dalam bola (mis. zombie menempel sangat dekat).
  return c <= 0 ? 0 : null;
}

function findShotTarget(
  state: SimState,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance: number,
): ShotTarget | null {
  let best: ShotTarget | null = null;
  for (const zombie of state.zombies) {
    if (!zombie.alive) continue;
    const headT = raySphere(ox, oy, oz, dx, dy, dz, zombie.x, zombie.headY, zombie.z, zombie.headRadius);
    const bodyT = raySphere(ox, oy, oz, dx, dy, dz, zombie.x, zombie.bodyY, zombie.z, zombie.bodyRadius);

    let t: number | null = null;
    let head = false;
    if (headT !== null && bodyT !== null) {
      if (headT <= bodyT) {
        t = headT;
        head = true;
      } else {
        t = bodyT;
      }
    } else if (headT !== null) {
      t = headT;
      head = true;
    } else if (bodyT !== null) {
      t = bodyT;
    }

    if (t === null || t < 0 || t > maxDistance) continue;
    if (!best || t < best.t) best = { zombie, t, head };
  }
  return best;
}

function applyZombieDamage(state: SimState, zombie: Zombie, damage: number, headshot: boolean): void {
  if (!zombie.alive) return;

  zombie.hp -= damage;
  zombie.hitFlash = 0.16;
  zombie.alert = true;
  state.hitMarker = 0.26;
  state.hitMarkerHead = headshot;
  state.soundEvents.push('hit');

  if (zombie.hp > 0) return;

  zombie.hp = 0;
  zombie.alive = false;
  zombie.deathTimer = DEATH_ANIM_TIME;
  zombie.attackAnim = 0;
  zombie.moving = false;
  state.zombiesKilled += 1;
  state.soundEvents.push('zombieDeath', 'kill');

  if (state.rng() < AMMO_DROP_CHANCE) {
    const amount = state.rng() < 0.5 ? 1 : 2;
    state.ammoDrops.push({
      id: state.nextEntityId++,
      x: zombie.x,
      z: zombie.z,
      amount,
      collected: false,
    });
  }
}

function tryFire(state: SimState): boolean {
  if (state.shotCooldown > 0) return false;

  if (state.ammo <= 0) {
    state.soundEvents.push('empty');
    showToast(state, 'Amunisi habis!', 1.4);
    return false;
  }

  state.ammo -= 1;
  state.shotsFired += 1;
  state.shotCooldown = FIRE_COOLDOWN;
  state.soundEvents.push('shoot');

  const dir = getViewDirection(state);
  const wallHit = raycastMaze(
    state.maze,
    state.playerX,
    EYE_HEIGHT,
    state.playerZ,
    dir.x,
    dir.y,
    dir.z,
    SHOOT_RANGE,
  );
  const wallDistance = wallHit ? wallHit.distance : SHOOT_RANGE;
  const target = findShotTarget(
    state,
    state.playerX,
    EYE_HEIGHT,
    state.playerZ,
    dir.x,
    dir.y,
    dir.z,
    wallDistance,
  );

  let endDistance = wallDistance;
  if (target) {
    endDistance = target.t;
    const hx = state.playerX + dir.x * target.t;
    const hy = EYE_HEIGHT + dir.y * target.t;
    const hz = state.playerZ + dir.z * target.t;
    spawnImpact(state, hx, hy, hz, -dir.x, -dir.y, -dir.z, 'blood', 0.26);
    applyZombieDamage(
      state,
      target.zombie,
      target.head ? BULLET_HEAD_DAMAGE : BULLET_BODY_DAMAGE,
      target.head,
    );
  } else if (wallHit) {
    spawnImpact(
      state,
      wallHit.x + wallHit.nx * 0.02,
      wallHit.y + wallHit.ny * 0.02,
      wallHit.z + wallHit.nz * 0.02,
      wallHit.nx,
      wallHit.ny,
      wallHit.nz,
      'spark',
      0.2,
    );
  }

  const rightX = Math.cos(state.playerYaw);
  const rightZ = -Math.sin(state.playerYaw);
  const tracerTtl = 0.07;
  state.tracers.push({
    fromX: state.playerX + rightX * 0.16 + dir.x * 0.55,
    fromY: EYE_HEIGHT - 0.14 + dir.y * 0.55,
    fromZ: state.playerZ + rightZ * 0.16 + dir.z * 0.55,
    toX: state.playerX + dir.x * endDistance,
    toY: EYE_HEIGHT + dir.y * endDistance,
    toZ: state.playerZ + dir.z * endDistance,
    ttl: tracerTtl,
    maxTtl: tracerTtl,
  });
  if (state.tracers.length > MAX_ACTIVE_TRACERS) {
    state.tracers.splice(0, state.tracers.length - MAX_ACTIVE_TRACERS);
  }

  return true;
}

function tryMelee(state: SimState): void {
  if (state.meleeCooldown > 0) return;

  state.meleeCooldown = MELEE_COOLDOWN;
  state.meleeAnim = 0.26;
  state.soundEvents.push('knife');

  const viewX = -Math.sin(state.playerYaw);
  const viewZ = -Math.cos(state.playerYaw);

  let best: Zombie | null = null;
  let bestDist = Infinity;
  for (const zombie of state.zombies) {
    if (!zombie.alive) continue;
    const dx = zombie.x - state.playerX;
    const dz = zombie.z - state.playerZ;
    const dist = Math.hypot(dx, dz);
    if (dist > MELEE_RANGE) continue;
    if (dist > 1e-4 && (dx * viewX + dz * viewZ) / dist < MELEE_ARC_COS) continue;
    if (dist < bestDist) {
      bestDist = dist;
      best = zombie;
    }
  }
  if (!best) return;

  spawnImpact(state, best.x, best.bodyY + 0.1, best.z, -viewX, 0, -viewZ, 'blood', 0.26);
  applyZombieDamage(state, best, MELEE_DAMAGE, false);
}

function hurtPlayer(state: SimState, damage: number, sourceX: number, sourceZ: number): void {
  if (state.playerInvuln > 0 || state.status !== 'playing') return;

  state.playerHp = Math.max(0, state.playerHp - damage);
  state.playerInvuln = PLAYER_INVULN_TIME;
  state.playerHurtFlash = 0.65;
  state.screenShake = Math.max(state.screenShake, 0.5);
  state.soundEvents.push('hurt');

  // Knockback kecil, tetap menghormati tabrakan dinding.
  const kx = state.playerX - sourceX;
  const kz = state.playerZ - sourceZ;
  const kLen = Math.hypot(kx, kz);
  if (kLen > 1e-4) {
    const push = 0.3;
    const nx = state.playerX + (kx / kLen) * push;
    if (!collidesWithWalls(state.maze, nx, state.playerZ, state.playerRadius)) state.playerX = nx;
    const nz = state.playerZ + (kz / kLen) * push;
    if (!collidesWithWalls(state.maze, state.playerX, nz, state.playerRadius)) state.playerZ = nz;
  }

  if (state.playerHp <= 0) {
    state.status = 'lost';
    state.playerMoving = false;
    state.promptText = '';
    state.screenShake = 0.9;
    state.playerHurtFlash = 1;
    state.soundEvents.push('lose');
  }
}

function spawnSpit(state: SimState, zombie: Zombie, dirX: number, dirZ: number): void {
  const sx = zombie.x + dirX * (zombie.radius + 0.12);
  const sz = zombie.z + dirZ * (zombie.radius + 0.12);
  const sy = 1.15;
  const dx = state.playerX - sx;
  const dy = 1.05 - sy;
  const dz = state.playerZ - sz;
  const len = Math.hypot(dx, dy, dz) || 1;
  const speed = 9.5;

  state.projectiles.push({
    id: state.nextEntityId++,
    x: sx,
    y: sy,
    z: sz,
    vx: (dx / len) * speed,
    vy: (dy / len) * speed,
    vz: (dz / len) * speed,
    ttl: 3.5,
  });
  state.soundEvents.push('spit');
}

function approachAngle(current: number, target: number, alpha: number): number {
  let delta = target - current;
  delta = Math.atan2(Math.sin(delta), Math.cos(delta));
  return current + delta * alpha;
}

/** Arah gradien flow field tile menuju pemain. */
function tileFlowDir(
  state: SimState,
  x: number,
  z: number,
  targetX: number,
  targetZ: number,
): { x: number; z: number } {
  const maze = state.maze;
  const tile = worldToTile(maze, x, z);
  const tx = Math.max(0, Math.min(maze.width - 1, tile.tx));
  const tz = Math.max(0, Math.min(maze.height - 1, tile.tz));
  const curDist = state.flowField[tz * maze.width + tx];
  let bestDist = curDist;
  let bestTx = -1;
  let bestTz = -1;

  for (const dir of CELL_DIRS) {
    const nx = tx + dir.dx;
    const nz = tz + dir.dz;
    if (nx < 0 || nz < 0 || nx >= maze.width || nz >= maze.height) continue;
    const idx = nz * maze.width + nx;
    if (maze.walls[idx] === 1) continue;
    const d = state.flowField[idx];
    if (d < bestDist) {
      bestDist = d;
      bestTx = nx;
      bestTz = nz;
    }
  }

  let dx: number;
  let dz: number;
  if (bestTx >= 0) {
    const center = tileToWorld(maze, bestTx, bestTz);
    dx = center.x - x;
    dz = center.z - z;
  } else {
    dx = targetX - x;
    dz = targetZ - z;
  }
  let len = Math.hypot(dx, dz);
  if (len < 1e-5) {
    dx = targetX - x;
    dz = targetZ - z;
    len = Math.hypot(dx, dz);
    if (len < 1e-5) return { x: 0, z: 0 };
  }
  return { x: dx / len, z: dz / len };
}

function moveZombie(state: SimState, zombie: Zombie, dirX: number, dirZ: number, dt: number): void {
  const len = Math.hypot(dirX, dirZ);
  if (len < 1e-5) return;
  let vx = dirX / len;
  let vz = dirZ / len;

  if (zombie.zigzag) {
    const zig = Math.sin(zombie.bobPhase * 2.1) * 0.55;
    const tx = -vz;
    const tz = vx;
    vx += tx * zig;
    vz += tz * zig;
    const l2 = Math.hypot(vx, vz) || 1;
    vx /= l2;
    vz /= l2;
  }

  const step = zombie.speed * dt;
  const maze = state.maze;
  const nx = zombie.x + vx * step;
  if (!collidesWithWalls(maze, nx, zombie.z, zombie.radius)) zombie.x = nx;
  const nz = zombie.z + vz * step;
  if (!collidesWithWalls(maze, zombie.x, nz, zombie.radius)) zombie.z = nz;

  zombie.bobPhase += dt * (4 + zombie.speed * 2.2);
  zombie.moving = true;
  zombie.yaw = approachAngle(zombie.yaw, Math.atan2(vx, vz), Math.min(1, dt * 9));
}

function updateZombies(state: SimState, dt: number, gunshotHeard: boolean): void {
  const maze = state.maze;

  for (const zombie of state.zombies) {
    if (!zombie.alive) continue;

    if (zombie.attackCooldown > 0) zombie.attackCooldown = Math.max(0, zombie.attackCooldown - dt);
    if (zombie.attackAnim > 0) zombie.attackAnim = Math.max(0, zombie.attackAnim - dt);
    if (zombie.hitFlash > 0) zombie.hitFlash = Math.max(0, zombie.hitFlash - dt);
    zombie.spitCooldown -= dt;
    zombie.moving = false;

    const dx = state.playerX - zombie.x;
    const dz = state.playerZ - zombie.z;
    const dist = Math.hypot(dx, dz);
    const los = hasLineOfSight(maze, zombie.x, zombie.z, state.playerX, state.playerZ);

    if (!zombie.alert) {
      const sees = dist <= ZOMBIE_VISION && los;
      const hears = gunshotHeard && dist <= GUNSHOT_HEAR_RADIUS;
      if (sees || hears) {
        zombie.alert = true;
        zombie.growlTimer = 1.6 + state.rng() * 1.5;
        if (!state.soundEvents.includes('groan')) state.soundEvents.push('groan');
      }
    }
    if (!zombie.alert) continue;

    if (zombie.growlTimer > 0) zombie.growlTimer -= dt;
    if (zombie.growlTimer <= 0) {
      zombie.growlTimer = 2.6 + state.rng() * 3.0;
      if (dist < 13 && !state.soundEvents.includes('groan')) state.soundEvents.push('groan');
    }

    const dirX = dist > 1e-4 ? dx / dist : 0;
    const dirZ = dist > 1e-4 ? dz / dist : 1;
    const reach = zombie.radius + state.playerRadius + 0.4;
    const facePlayer = (rate: number): void => {
      zombie.yaw = approachAngle(zombie.yaw, Math.atan2(dirX, dirZ), Math.min(1, dt * rate));
    };

    if (zombie.ranged) {
      if (zombie.spitCooldown <= 0 && los && dist >= 3 && dist <= 11) {
        zombie.spitCooldown = 2.0;
        zombie.attackAnim = Math.max(zombie.attackAnim, 0.34);
        spawnSpit(state, zombie, dirX, dirZ);
      }

      if (dist <= reach + 0.05) {
        facePlayer(10);
        if (zombie.attackCooldown <= 0) {
          zombie.attackCooldown = zombie.attackInterval;
          zombie.attackAnim = 0.38;
          if (!state.soundEvents.includes('zombieAttack')) state.soundEvents.push('zombieAttack');
          hurtPlayer(state, zombie.damage, zombie.x, zombie.z);
        }
      } else if (dist < 3.0) {
        // Terlalu dekat: mundur sambil tetap menghadap pemain.
        moveZombie(state, zombie, -dirX, -dirZ, dt);
        facePlayer(10);
      } else if (dist > 8.0 || !los) {
        const flow = tileFlowDir(state, zombie.x, zombie.z, state.playerX, state.playerZ);
        moveZombie(state, zombie, flow.x, flow.z, dt);
      } else {
        facePlayer(8);
      }
      continue;
    }

    if (dist <= reach + 0.05) {
      facePlayer(10);
      if (zombie.attackCooldown <= 0) {
        zombie.attackCooldown = zombie.attackInterval;
        zombie.attackAnim = 0.38;
        if (!state.soundEvents.includes('zombieAttack')) state.soundEvents.push('zombieAttack');
        hurtPlayer(state, zombie.damage, zombie.x, zombie.z);
      }
    } else {
      const flow = tileFlowDir(state, zombie.x, zombie.z, state.playerX, state.playerZ);
      moveZombie(state, zombie, flow.x, flow.z, dt);
    }
  }

  // Pemisahan sederhana supaya zombie tidak menumpuk di satu titik.
  for (let i = 0; i < state.zombies.length; i++) {
    const a = state.zombies[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < state.zombies.length; j++) {
      const b = state.zombies[j];
      if (!b.alive) continue;
      let sx = b.x - a.x;
      let sz = b.z - a.z;
      const d = Math.hypot(sx, sz);
      const minDist = a.radius + b.radius + 0.08;
      if (d >= minDist) continue;
      if (d < 1e-4) {
        sx = 1;
        sz = 0;
      } else {
        sx /= d;
        sz /= d;
      }
      const push = (minDist - d) * 0.5;
      const ax = a.x - sx * push;
      if (!collidesWithWalls(maze, ax, a.z, a.radius)) a.x = ax;
      const az = a.z - sz * push;
      if (!collidesWithWalls(maze, a.x, az, a.radius)) a.z = az;
      const bx = b.x + sx * push;
      if (!collidesWithWalls(maze, bx, b.z, b.radius)) b.x = bx;
      const bz = b.z + sz * push;
      if (!collidesWithWalls(maze, b.x, bz, b.radius)) b.z = bz;
    }
  }

  // Animasi roboh lalu bersihkan zombie yang sudah selesai.
  let removed = false;
  for (const zombie of state.zombies) {
    if (zombie.alive) continue;
    if (zombie.deathTimer > 0) zombie.deathTimer = Math.max(0, zombie.deathTimer - dt);
    if (zombie.deathTimer === 0) removed = true;
  }
  if (removed) state.zombies = state.zombies.filter((z) => z.alive || z.deathTimer > 0);
}

function updateProjectiles(state: SimState, dt: number): void {
  if (state.projectiles.length === 0) return;
  const maze = state.maze;
  const remaining: Projectile[] = [];

  for (const p of state.projectiles) {
    p.ttl -= dt;
    let dead = p.ttl <= 0;
    let exploded = false;

    if (!dead) {
      const nx = p.x + p.vx * dt;
      const ny = p.y + p.vy * dt;
      const nz = p.z + p.vz * dt;
      const hitWall =
        collidesWithWalls(maze, nx, nz, 0.12) || ny < 0.1 || ny > maze.wallHeight - 0.1;

      if (hitWall) {
        dead = true;
        exploded = true;
        spawnImpact(state, p.x, p.y, p.z, -p.vx, -p.vy, -p.vz, 'acid', 0.3);
      } else {
        p.x = nx;
        p.y = ny;
        p.z = nz;
        const dx = state.playerX - p.x;
        const dz = state.playerZ - p.z;
        const hitRadius = state.playerRadius + 0.2;
        if (dx * dx + dz * dz <= hitRadius * hitRadius && p.y >= 0.15 && p.y <= 1.95) {
          dead = true;
          exploded = true;
          spawnImpact(state, p.x, p.y, p.z, -p.vx, -p.vy, -p.vz, 'acid', 0.32);
          hurtPlayer(state, SPITTER_DAMAGE, p.x, p.z);
        }
      }
    }

    if (exploded && !state.soundEvents.includes('acidHit')) state.soundEvents.push('acidHit');
    if (!dead) remaining.push(p);
  }

  state.projectiles = remaining;
}

function decayEffects(state: SimState, dt: number): void {
  if (state.tracers.length > 0) {
    for (const tracer of state.tracers) tracer.ttl -= dt;
    state.tracers = state.tracers.filter((tracer) => tracer.ttl > 0);
  }
  if (state.impacts.length > 0) {
    for (const impact of state.impacts) impact.ttl -= dt;
    state.impacts = state.impacts.filter((impact) => impact.ttl > 0);
  }
  if (state.playerInvuln > 0) state.playerInvuln = Math.max(0, state.playerInvuln - dt);
  if (state.playerHurtFlash > 0) state.playerHurtFlash = Math.max(0, state.playerHurtFlash - dt);
  if (state.screenShake > 0) state.screenShake = Math.max(0, state.screenShake - dt);
  if (state.meleeCooldown > 0) state.meleeCooldown = Math.max(0, state.meleeCooldown - dt);
  if (state.meleeAnim > 0) state.meleeAnim = Math.max(0, state.meleeAnim - dt);
  if (state.hitMarker > 0) state.hitMarker = Math.max(0, state.hitMarker - dt);
}

function handlePickups(state: SimState): void {
  for (const box of state.ammoBoxes) {
    if (box.collected || state.ammo >= state.maxAmmo) continue;
    const dx = box.x - state.playerX;
    const dz = box.z - state.playerZ;
    if (dx * dx + dz * dz > AMMO_PICKUP_RADIUS_SQ) continue;

    box.collected = true;
    const added = Math.min(AMMO_PER_BOX, state.maxAmmo - state.ammo);
    state.ammo += added;
    state.ammoBoxesCollected += 1;
    showToast(state, `Kotak amunisi: +${added} peluru`);
    state.soundEvents.push('pickupAmmo');
  }

  if (state.ammoDrops.length > 0) {
    let collectedAny = false;
    for (const drop of state.ammoDrops) {
      if (drop.collected || state.ammo >= state.maxAmmo) continue;
      const dx = drop.x - state.playerX;
      const dz = drop.z - state.playerZ;
      if (dx * dx + dz * dz > AMMO_PICKUP_RADIUS_SQ) continue;

      drop.collected = true;
      collectedAny = true;
      const added = Math.min(drop.amount, state.maxAmmo - state.ammo);
      state.ammo += added;
      showToast(state, `Drop amunisi: +${added} peluru`);
      state.soundEvents.push('pickupAmmo');
    }
    if (collectedAny) state.ammoDrops = state.ammoDrops.filter((drop) => !drop.collected);
  }

  if (!state.keyItem.collected) {
    const keyDx = state.keyItem.x - state.playerX;
    const keyDz = state.keyItem.z - state.playerZ;
    if (keyDx * keyDx + keyDz * keyDz <= KEY_PICKUP_RADIUS_SQ) {
      state.keyItem.collected = true;
      state.hasKey = true;
      showToast(state, 'Kunci ditemukan! Cari pintu keluar.', 2.8);
      state.soundEvents.push('pickupKey');
    }
  }

  if (state.mapItem.collected) return;
  const mapDx = state.mapItem.x - state.playerX;
  const mapDz = state.mapItem.z - state.playerZ;
  if (mapDx * mapDx + mapDz * mapDz > MAP_PICKUP_RADIUS_SQ) return;

  state.mapItem.collected = true;
  state.hasMap = true;
  showToast(state, 'Peta dungeon ditemukan! Minimap aktif.', 2.8);
  state.soundEvents.push('pickupMap');
}

function markVisited(state: SimState): void {
  const tile = worldToTile(state.maze, state.playerX, state.playerZ);
  if (tile.tx < 0 || tile.tz < 0 || tile.tx >= state.maze.width || tile.tz >= state.maze.height) {
    return;
  }
  state.visited[tile.tz * state.maze.width + tile.tx] = 1;
}

function updateDoor(state: SimState, interact: boolean): void {
  state.promptText = '';

  const door = state.exitDoor;
  const dx = door.x - state.playerX;
  const dz = door.z - state.playerZ;
  const dist = Math.hypot(dx, dz);
  if (dist > DOOR_INTERACT_DISTANCE || dist < 1e-4) return;

  const viewX = -Math.sin(state.playerYaw);
  const viewZ = -Math.cos(state.playerYaw);
  const facing = (dx / dist) * viewX + (dz / dist) * viewZ;
  if (facing < 0.2) return;

  state.promptText = state.hasKey ? 'Tekan E untuk membuka pintu' : 'Pintu terkunci — cari kunci';
  if (!interact) return;

  if (state.hasKey) {
    state.status = 'won';
    state.promptText = '';
    state.soundEvents.push('doorOpen', 'win');
    showToast(state, 'Kamu berhasil keluar dari dungeon!', 3);
  } else {
    state.soundEvents.push('doorLocked');
    showToast(state, 'Pintu terkunci. Cari kunci dulu.', 2);
  }
}

export function stepSimulation(state: SimState, input: InputState, dt: number): void {
  if (!input.pointerLocked || state.status !== 'playing') {
    state.playerMoving = false;
    return;
  }

  state.elapsed += dt;

  if (state.shotCooldown > 0) {
    state.shotCooldown = Math.max(0, state.shotCooldown - dt);
  }
  if (state.toastTimer > 0) {
    state.toastTimer = Math.max(0, state.toastTimer - dt);
    if (state.toastTimer === 0) state.toastText = '';
  }
  decayEffects(state, dt);

  // Flow field tile menuju pemain, diperbarui berkala.
  state.flowTimer -= dt;
  if (state.flowTimer <= 0) {
    state.flowTimer = FLOW_UPDATE_INTERVAL;
    const playerTile = worldToTile(state.maze, state.playerX, state.playerZ);
    state.flowField = computeTileDistances(state.maze, playerTile.tx, playerTile.tz);
  }

  let moveForward = 0;
  let moveRight = 0;
  if (input.forward) moveForward += 1;
  if (input.backward) moveForward -= 1;
  if (input.right) moveRight += 1;
  if (input.left) moveRight -= 1;

  const length = Math.hypot(moveForward, moveRight);
  state.playerMoving = length > 0;
  if (length > 0) {
    moveForward /= length;
    moveRight /= length;

    const sin = Math.sin(state.playerYaw);
    const cos = Math.cos(state.playerYaw);
    // Depan kamera = (-sin, -cos), kanan kamera = (cos, -sin).
    const dirX = -sin * moveForward + cos * moveRight;
    const dirZ = -cos * moveForward - sin * moveRight;
    const step = state.playerSpeed * dt;

    const nextX = state.playerX + dirX * step;
    if (!collidesWithWalls(state.maze, nextX, state.playerZ, state.playerRadius)) {
      state.playerX = nextX;
    }

    const nextZ = state.playerZ + dirZ * step;
    if (!collidesWithWalls(state.maze, state.playerX, nextZ, state.playerRadius)) {
      state.playerZ = nextZ;
    }

    state.bobPhase += dt * 9;
  }

  markVisited(state);

  let shotFired = false;
  if (input.shoot) shotFired = tryFire(state);
  if (input.melee) tryMelee(state);

  updateZombies(state, dt, shotFired);
  updateProjectiles(state, dt);

  if (state.status !== 'playing') {
    state.playerMoving = false;
    state.promptText = '';
    return;
  }

  handlePickups(state);
  updateDoor(state, input.interact);
}
