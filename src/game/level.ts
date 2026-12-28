import { AMMO_BOX_COUNT, MAP_MIN_DISTANCE, ZOMBIE_CONFIGS, ZOMBIE_MIN_SPAWN_DISTANCE } from './config';
import { CELL_DIRS, computeCellDistances, createRng, getDeadEndCells, getOpenDirections, tileToWorld, type DeadEndCell, type GridDir, type Maze, worldToTile } from './maze';
import { type AmmoBox, type ExitDoor, type KeyItem, type MapItem, type Zombie, type ZombieType } from './types';

export function shuffle<T>(items: T[], rng: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i];
    items[i] = items[j];
    items[j] = tmp;
  }
}

export function cellIndex(maze: Maze, tx: number, tz: number): number {
  return ((tz - 1) / 2) * maze.cols + (tx - 1) / 2;
}

export function cellIndexFromWorld(maze: Maze, x: number, z: number): number {
  const tile = worldToTile(maze, x, z);
  return cellIndex(maze, tile.tx, tile.tz);
}

/** Cari satu arah dinding (neighbor tertutup) dari sebuah sel; null jika semua sisi terbuka. */
export function findClosedDir(maze: Maze, tx: number, tz: number): GridDir | null {
  const open = getOpenDirections(maze, tx, tz);
  for (const dir of CELL_DIRS) {
    if (!open.some((o) => o.dx === dir.dx && o.dz === dir.dz)) return dir;
  }
  return null;
}

export function collectDeadEndCandidates(maze: Maze): DeadEndCell[] {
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

export function buildLevel(maze: Maze): {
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

  // Hanya ada satu sel buntu selain start: cari sel lain agar kunci tidak menempel di pintu.
  if (keyCell === exitCell) {
    for (let idx = 0; idx < distFromStart.length; idx++) {
      const score = distFromStart[idx] + distFromExit[idx];
      if (idx === exitIdx || idx === startIdx || score <= keyBest) continue;
      keyBest = score;
      const tx = (idx % maze.cols) * 2 + 1;
      const tz = Math.floor(idx / maze.cols) * 2 + 1;
      keyCell = { tx, tz, wallDir: exitCell.wallDir };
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

export function makeZombie(id: number, type: ZombieType, x: number, z: number, rng: () => number): Zombie {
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

export function spawnZombies(
  maze: Maze,
  level: { ammoBoxes: AmmoBox[]; keyItem: KeyItem; exitDoor: ExitDoor; mapItem: MapItem },
  rng: () => number,
  count: number,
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
  for (let i = 0; i < count; i++) {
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
