export interface MazeOptions {
  cols?: number;
  rows?: number;
  tileSize?: number;
  wallHeight?: number;
  loopChance?: number;
  seed?: number;
}

export interface Maze {
  /** Jumlah tile horizontal (2 * cols + 1). */
  width: number;
  /** Jumlah tile vertikal (2 * rows + 1). */
  height: number;
  cols: number;
  rows: number;
  tileSize: number;
  wallHeight: number;
  /** 1 = dinding, 0 = lorong. Indeks = tz * width + tx. */
  walls: Uint8Array;
  startTileX: number;
  startTileZ: number;
  seed: number;
}

export interface GridDir {
  dx: number;
  dz: number;
}

export interface DeadEndCell {
  tx: number;
  tz: number;
  /** Arah menuju dinding tempat obor bisa ditempel. */
  wallDir: GridDir;
}

export const CELL_DIRS: readonly GridDir[] = [
  { dx: 1, dz: 0 },
  { dx: -1, dz: 0 },
  { dx: 0, dz: 1 },
  { dx: 0, dz: -1 },
];

/** RNG deterministik mulberry32. */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateMaze(options: MazeOptions = {}): Maze {
  const cols = options.cols ?? 9;
  const rows = options.rows ?? 9;
  const tileSize = options.tileSize ?? 3;
  const wallHeight = options.wallHeight ?? 3.2;
  const loopChance = options.loopChance ?? 0.12;
  const seed = (options.seed ?? Math.floor(Math.random() * 0xffffffff)) >>> 0;
  const rng = createRng(seed);

  const width = cols * 2 + 1;
  const height = rows * 2 + 1;
  const walls = new Uint8Array(width * height).fill(1);
  const tileIndex = (tx: number, tz: number): number => tz * width + tx;

  // Recursive backtracker (iteratif)
  const visited = new Uint8Array(cols * rows);
  const startCx = Math.floor(rng() * cols);
  const startCy = Math.floor(rng() * rows);
  const stack: Array<{ cx: number; cy: number }> = [{ cx: startCx, cy: startCy }];
  visited[startCy * cols + startCx] = 1;
  walls[tileIndex(startCx * 2 + 1, startCy * 2 + 1)] = 0;

  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const candidates: GridDir[] = [];
    for (const dir of CELL_DIRS) {
      const nx = current.cx + dir.dx;
      const nz = current.cy + dir.dz;
      if (nx < 0 || nz < 0 || nx >= cols || nz >= rows) continue;
      if (visited[nz * cols + nx] === 0) candidates.push(dir);
    }
    if (candidates.length === 0) {
      stack.pop();
      continue;
    }
    const dir = candidates[Math.floor(rng() * candidates.length)];
    const nx = current.cx + dir.dx;
    const nz = current.cy + dir.dz;
    const cxTile = current.cx * 2 + 1;
    const czTile = current.cy * 2 + 1;
    walls[tileIndex(cxTile + dir.dx, czTile + dir.dz)] = 0;
    walls[tileIndex(nx * 2 + 1, nz * 2 + 1)] = 0;
    visited[nz * cols + nx] = 1;
    stack.push({ cx: nx, cy: nz });
  }

  // Buat beberapa jalur loop supaya labirin tidak hanya pohon buntu.
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const tx = cx * 2 + 1;
      const tz = cy * 2 + 1;
      if (cx + 1 < cols && rng() < loopChance) walls[tileIndex(tx + 1, tz)] = 0;
      if (cy + 1 < rows && rng() < loopChance) walls[tileIndex(tx, tz + 1)] = 0;
    }
  }

  // Titik start dipilih dari sel buntu (dead-end) acak.
  const deadEnds: Array<{ cx: number; cy: number }> = [];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const tx = cx * 2 + 1;
      const tz = cy * 2 + 1;
      let open = 0;
      for (const dir of CELL_DIRS) {
        if (walls[tileIndex(tx + dir.dx, tz + dir.dz)] === 0) open++;
      }
      if (open === 1) deadEnds.push({ cx, cy });
    }
  }
  const chosen =
    deadEnds.length > 0 ? deadEnds[Math.floor(rng() * deadEnds.length)] : { cx: 0, cy: 0 };

  return {
    width,
    height,
    cols,
    rows,
    tileSize,
    wallHeight,
    walls,
    startTileX: chosen.cx * 2 + 1,
    startTileZ: chosen.cy * 2 + 1,
    seed,
  };
}

/** Arah tile (dx/dz = +/-1) dari sebuah sel menuju tetangga yang terbuka. */
export function getOpenDirections(maze: Maze, tx: number, tz: number): GridDir[] {
  const dirs: GridDir[] = [];
  for (const dir of CELL_DIRS) {
    const wx = tx + dir.dx;
    const wz = tz + dir.dz;
    if (wx < 0 || wz < 0 || wx >= maze.width || wz >= maze.height) continue;
    if (maze.walls[wz * maze.width + wx] === 0) dirs.push(dir);
  }
  return dirs;
}

export function getDeadEndCells(maze: Maze): DeadEndCell[] {
  const result: DeadEndCell[] = [];
  for (let cy = 0; cy < maze.rows; cy++) {
    for (let cx = 0; cx < maze.cols; cx++) {
      const tx = cx * 2 + 1;
      const tz = cy * 2 + 1;
      const open = getOpenDirections(maze, tx, tz);
      if (open.length === 1) {
        result.push({ tx, tz, wallDir: { dx: -open[0].dx, dz: -open[0].dz } });
      }
    }
  }
  return result;
}

export function tileToWorld(maze: Maze, tx: number, tz: number): { x: number; z: number } {
  const centerX = (maze.width - 1) / 2;
  const centerZ = (maze.height - 1) / 2;
  return {
    x: (tx - centerX) * maze.tileSize,
    z: (tz - centerZ) * maze.tileSize,
  };
}

export function worldToTile(maze: Maze, x: number, z: number): { tx: number; tz: number } {
  const centerX = (maze.width - 1) / 2;
  const centerZ = (maze.height - 1) / 2;
  return {
    tx: Math.floor(x / maze.tileSize + centerX + 0.5),
    tz: Math.floor(z / maze.tileSize + centerZ + 0.5),
  };
}

export function isWallTile(maze: Maze, tx: number, tz: number): boolean {
  if (tx < 0 || tz < 0 || tx >= maze.width || tz >= maze.height) return true;
  return maze.walls[tz * maze.width + tx] === 1;
}

/** Tabrakan lingkaran (pemain) terhadap tile dinding. */
export function collidesWithWalls(maze: Maze, x: number, z: number, radius: number): boolean {
  const min = worldToTile(maze, x - radius, z - radius);
  const max = worldToTile(maze, x + radius, z + radius);
  const half = maze.tileSize / 2;
  const radiusSq = radius * radius;

  for (let tz = min.tz; tz <= max.tz; tz++) {
    for (let tx = min.tx; tx <= max.tx; tx++) {
      if (!isWallTile(maze, tx, tz)) continue;
      const center = tileToWorld(maze, tx, tz);
      const closestX = Math.max(center.x - half, Math.min(x, center.x + half));
      const closestZ = Math.max(center.z - half, Math.min(z, center.z + half));
      const dx = x - closestX;
      const dz = z - closestZ;
      if (dx * dx + dz * dz < radiusSq) return true;
    }
  }
  return false;
}

/** Jarak BFS (jumlah langkah sel) dari satu sel ke seluruh sel. -1 = tak terjangkau. */
export function computeCellDistances(maze: Maze, fromCx: number, fromCy: number): Int32Array {
  const dist = new Int32Array(maze.cols * maze.rows).fill(-1);
  if (fromCx < 0 || fromCy < 0 || fromCx >= maze.cols || fromCy >= maze.rows) return dist;

  const queue = new Int32Array(maze.cols * maze.rows);
  let head = 0;
  let tail = 0;
  const start = fromCy * maze.cols + fromCx;
  dist[start] = 0;
  queue[tail++] = start;

  while (head < tail) {
    const current = queue[head++];
    const cx = current % maze.cols;
    const cy = Math.floor(current / maze.cols);
    const tx = cx * 2 + 1;
    const tz = cy * 2 + 1;
    for (const dir of CELL_DIRS) {
      const nx = cx + dir.dx;
      const nz = cy + dir.dz;
      if (nx < 0 || nz < 0 || nx >= maze.cols || nz >= maze.rows) continue;
      if (maze.walls[(tz + dir.dz) * maze.width + (tx + dir.dx)] !== 0) continue;
      const next = nz * maze.cols + nx;
      if (dist[next] !== -1) continue;
      dist[next] = dist[current] + 1;
      queue[tail++] = next;
    }
  }
  return dist;
}

/** Jarak BFS per tile (bukan per sel) dari satu tile target; 32767 = tak terjangkau. */
export function computeTileDistances(maze: Maze, targetTx: number, targetTz: number): Int16Array {
  const total = maze.width * maze.height;
  const dist = new Int16Array(total).fill(32767);
  if (
    targetTx < 0 ||
    targetTz < 0 ||
    targetTx >= maze.width ||
    targetTz >= maze.height ||
    maze.walls[targetTz * maze.width + targetTx] === 1
  ) {
    return dist;
  }

  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const start = targetTz * maze.width + targetTx;
  dist[start] = 0;
  queue[tail++] = start;

  while (head < tail) {
    const current = queue[head++];
    const tx = current % maze.width;
    const tz = (current / maze.width) | 0;
    const nextDist = dist[current] + 1;
    for (const dir of CELL_DIRS) {
      const nx = tx + dir.dx;
      const nz = tz + dir.dz;
      if (nx < 0 || nz < 0 || nx >= maze.width || nz >= maze.height) continue;
      const next = nz * maze.width + nx;
      if (maze.walls[next] === 1 || dist[next] !== 32767) continue;
      dist[next] = nextDist;
      queue[tail++] = next;
    }
  }
  return dist;
}

/** Apakah garis pandang 2D antara dua titik bebas dinding? */
export function hasLineOfSight(maze: Maze, x1: number, z1: number, x2: number, z2: number): boolean {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-4) return true;
  const hit = raycastMaze(maze, x1, 1.2, z1, dx / dist, 0, dz / dist, dist);
  return hit === null || hit.distance >= dist - 1e-3;
}

export interface RaycastHit {
  distance: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Raycast terhadap dinding, lantai, dan langit-langit labirin.
 * Arah (dx, dy, dz) harus sudah ternormalisasi.
 */
export function raycastMaze(
  maze: Maze,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance: number,
): RaycastHit | null {
  let bestDistance = maxDistance;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  let found = false;

  // Lantai & langit-langit.
  if (dy < -1e-6) {
    const t = -oy / dy;
    if (t >= 0 && t < bestDistance) {
      bestDistance = t;
      nx = 0;
      ny = 1;
      nz = 0;
      found = true;
    }
  } else if (dy > 1e-6) {
    const t = (maze.wallHeight - oy) / dy;
    if (t >= 0 && t < bestDistance) {
      bestDistance = t;
      nx = 0;
      ny = -1;
      nz = 0;
      found = true;
    }
  }

  // DDA 2D pada grid tile untuk dinding.
  const centerX = (maze.width - 1) / 2;
  const centerZ = (maze.height - 1) / 2;
  let tx = Math.floor(ox / maze.tileSize + centerX + 0.5);
  let tz = Math.floor(oz / maze.tileSize + centerZ + 0.5);

  const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

  let tMaxX = Infinity;
  let tDeltaX = Infinity;
  if (stepX !== 0) {
    const boundaryX = (tx - centerX + (stepX > 0 ? 0.5 : -0.5)) * maze.tileSize;
    tMaxX = (boundaryX - ox) / dx;
    tDeltaX = maze.tileSize / Math.abs(dx);
  }

  let tMaxZ = Infinity;
  let tDeltaZ = Infinity;
  if (stepZ !== 0) {
    const boundaryZ = (tz - centerZ + (stepZ > 0 ? 0.5 : -0.5)) * maze.tileSize;
    tMaxZ = (boundaryZ - oz) / dz;
    tDeltaZ = maze.tileSize / Math.abs(dz);
  }

  while (true) {
    let t: number;
    let hitAxisX: boolean;
    if (tMaxX < tMaxZ) {
      t = tMaxX;
      tMaxX += tDeltaX;
      tx += stepX;
      hitAxisX = true;
    } else {
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      tz += stepZ;
      hitAxisX = false;
    }
    if (t >= bestDistance) break;
    if (tx < 0 || tz < 0 || tx >= maze.width || tz >= maze.height) break;

    if (maze.walls[tz * maze.width + tx] === 1) {
      bestDistance = t;
      found = true;
      if (hitAxisX) {
        nx = -stepX;
        ny = 0;
        nz = 0;
      } else {
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }
      break;
    }
  }

  if (!found) return null;
  return {
    distance: bestDistance,
    x: ox + dx * bestDistance,
    y: oy + dy * bestDistance,
    z: oz + dz * bestDistance,
    nx,
    ny,
    nz,
  };
}
