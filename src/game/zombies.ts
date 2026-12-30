import { hurtPlayer, spawnSpit } from './combat';
import { GUNSHOT_HEAR_RADIUS, ZOMBIE_VISION } from './config';
import { CELL_DIRS, collidesWithWalls, computeTileDistances, hasLineOfSight, tileToWorld, worldToTile } from './maze';
import { type SimState, type Zombie } from './types';

export function approachAngle(current: number, target: number, alpha: number): number {
  let delta = target - current;
  delta = Math.atan2(Math.sin(delta), Math.cos(delta));
  return current + delta * alpha;
}

/** Arah gradien flow field tile menuju pemain. */
export function tileFlowDir(
  state: SimState,
  x: number,
  z: number,
  targetX: number,
  targetZ: number,
  field: Int16Array = state.flowField,
): { x: number; z: number } {
  const maze = state.maze;
  const tile = worldToTile(maze, x, z);
  const tx = Math.max(0, Math.min(maze.width - 1, tile.tx));
  const tz = Math.max(0, Math.min(maze.height - 1, tile.tz));
  const curDist = field[tz * maze.width + tx];
  let bestDist = curDist;
  let bestTx = -1;
  let bestTz = -1;

  for (const dir of CELL_DIRS) {
    const nx = tx + dir.dx;
    const nz = tz + dir.dz;
    if (nx < 0 || nz < 0 || nx >= maze.width || nz >= maze.height) continue;
    const idx = nz * maze.width + nx;
    if (maze.walls[idx] === 1) continue;
    const d = field[idx];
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

export function moveZombie(state: SimState, zombie: Zombie, dirX: number, dirZ: number, dt: number): void {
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

export function tryZombieAttack(state: SimState, zombie: Zombie): void {
  if (zombie.attackCooldown > 0) return;
  zombie.attackCooldown = zombie.attackInterval;
  zombie.attackAnim = 0.38;
  if (!state.soundEvents.includes('zombieAttack')) state.soundEvents.push('zombieAttack');
  hurtPlayer(state, zombie.damage, zombie.x, zombie.z);
}

/** Menuju posisi terakhir pemain, lalu menyisir sekitarnya sampai menyerah. */
function searchPlayer(state: SimState, zombie: Zombie, dt: number): void {
  const maze = state.maze;
  zombie.memory = (zombie.memory ?? 0) - dt;
  if (zombie.memory <= 0) {
    zombie.alert = false;
    zombie.memory = undefined;
    return;
  }
  let tx = zombie.lastX ?? zombie.x;
  let tz = zombie.lastZ ?? zombie.z;
  if (Math.hypot(tx - zombie.x, tz - zombie.z) < 0.7) {
    // Sudah sampai: pilih titik acak di dekatnya.
    const x = zombie.x + (state.rng() - 0.5) * maze.tileSize * 4;
    const z = zombie.z + (state.rng() - 0.5) * maze.tileSize * 4;
    if (!collidesWithWalls(maze, x, z, zombie.radius)) {
      zombie.lastX = x;
      zombie.lastZ = z;
    }
    return;
  }
  const goal = worldToTile(maze, tx, tz);
  const field = computeTileDistances(maze, goal.tx, goal.tz);
  const flow = tileFlowDir(state, zombie.x, zombie.z, tx, tz, field);
  moveZombie(state, zombie, flow.x, flow.z, dt);
}

export function updateZombies(state: SimState, dt: number, gunshotHeard: boolean): void {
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

    const sees = los && dist <= (zombie.alert ? ZOMBIE_VISION + 5 : ZOMBIE_VISION);
    // Suara merambat lewat lorong, bukan menembus dinding.
    const here = worldToTile(maze, zombie.x, zombie.z);
    const pathDist = state.flowField[here.tz * maze.width + here.tx] * maze.tileSize;
    const hears = gunshotHeard && pathDist <= GUNSHOT_HEAR_RADIUS;
    if (sees || hears || (zombie.alert && zombie.memory === undefined)) {
      zombie.lastX = state.playerX;
      zombie.lastZ = state.playerZ;
      zombie.memory = 8;
    }

    if (!zombie.alert) {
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

    if (!sees && dist > reach + 0.05) {
      searchPlayer(state, zombie, dt);
      continue;
    }

    if (zombie.ranged) {
      if (zombie.spitCooldown <= 0 && los && dist >= 3 && dist <= 11) {
        zombie.spitCooldown = 2.0;
        zombie.attackAnim = Math.max(zombie.attackAnim, 0.34);
        spawnSpit(state, zombie, dirX, dirZ);
      }

      if (dist <= reach + 0.05) {
        facePlayer(10);
        tryZombieAttack(state, zombie);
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
      tryZombieAttack(state, zombie);
    } else {
      const flow = tileFlowDir(state, zombie.x, zombie.z, state.playerX, state.playerZ);
      // Mengepung: sebagian menyerang dari kiri, sebagian dari kanan.
      const side = dist < 5 && dist > 1.8 ? (zombie.id % 2 === 0 ? 0.7 : -0.7) : 0;
      moveZombie(state, zombie, flow.x - flow.z * side, flow.z + flow.x * side, dt);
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
