import { applyZombieDamage } from './combat';
import { spawnImpact } from './combat';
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
    // Luruskan dulu ke tengah lorong sebelum berbelok agar bahu tidak tersangkut.
    const own = tileToWorld(maze, tx, tz);
    if (bestTx !== tx && Math.abs(z - own.z) > 0.3) [dx, dz] = [0, own.z - z];
    else if (bestTz !== tz && Math.abs(x - own.x) > 0.3) [dx, dz] = [own.x - x, 0];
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

  // Macet: arahkan kembali ke tengah petak sebentar.
  const here = worldToTile(state.maze, zombie.x, zombie.z);
  const mid = tileToWorld(state.maze, here.tx, here.tz);
  if ((zombie.escape ?? 0) > 0) {
    zombie.escape = (zombie.escape ?? 0) - dt;
    const l = Math.hypot(mid.x - zombie.x, mid.z - zombie.z);
    if (l > 0.1) {
      vx = (mid.x - zombie.x) / l;
      vz = (mid.z - zombie.z) / l;
    }
  }
  // Gerak menyamping hanya bila tidak mepet dinding.
  const open = !collidesWithWalls(state.maze, zombie.x, zombie.z, zombie.radius + 0.3);

  if (zombie.type === 'runner' && open) {
    zombie.weaveTimer = (zombie.weaveTimer ?? 0) - dt;
    if (zombie.weaveTimer <= 0) {
      zombie.weaveTimer = 0.25 + state.rng() * 0.5;
      zombie.weave = (state.rng() - 0.5) * 2.4;
    }
    const w = zombie.weave ?? 0;
    [vx, vz] = [vx - vz * w, vz + vx * w];
    const l3 = Math.hypot(vx, vz) || 1;
    vx /= l3;
    vz /= l3;
  }

  if (zombie.zigzag && open) {
    const zig = Math.sin(zombie.bobPhase * 2.1) * 0.55;
    const tx = -vz;
    const tz = vx;
    vx += tx * zig;
    vz += tz * zig;
    const l2 = Math.hypot(vx, vz) || 1;
    vx /= l2;
    vz /= l2;
  }

  const legs = (zombie.lostLegL ? 1 : 0) + (zombie.lostLegR ? 1 : 0);
  const step = zombie.speed * dt * (legs === 2 ? 0.3 : legs === 1 ? 0.55 : 1);
  const startX = zombie.x;
  const startZ = zombie.z;
  const maze = state.maze;
  const nx = zombie.x + vx * step;
  if (!collidesWithWalls(maze, nx, zombie.z, zombie.radius)) zombie.x = nx;
  const nz = zombie.z + vz * step;
  if (!collidesWithWalls(maze, zombie.x, nz, zombie.radius)) zombie.z = nz;

  const moved = Math.hypot(zombie.x - startX, zombie.z - startZ);
  zombie.stuck = moved < step * 0.35 ? (zombie.stuck ?? 0) + dt : 0;
  if (zombie.stuck > 0.35) {
    zombie.stuck = 0;
    zombie.escape = 0.5;
  }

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

/** Brute membengkak lalu meledak. true = sedang membengkak. */
function updateBrute(state: SimState, z: Zombie, dist: number, sees: boolean, dt: number): boolean {
  if (!z.swell && !((sees && dist < 3) || z.hp < z.maxHp * 0.25)) return false;
  if (!z.swell && !state.soundEvents.includes('groan')) state.soundEvents.push('groan');
  z.swell = (z.swell ?? 0) + dt / 2.2;
  if (z.swell < 1) return true;
  if (dist < 4 && hasLineOfSight(state.maze, z.x, z.z, state.playerX, state.playerZ)) {
    const damage = dist < 2 ? 35 : 25 - (dist - 2) * 5;
    hurtPlayer(state, Math.round(damage * state.damageMul), z.x, z.z);
  }
  if (dist < 7) state.screenShake = Math.max(state.screenShake, 1);
  // Zombie di sekitarnya ikut terkena; walker hanya kehilangan anggota tubuh.
  for (const other of state.zombies) {
    if (other === z || !other.alive || Math.hypot(other.x - z.x, other.z - z.z) > 3) continue;
    if (!hasLineOfSight(state.maze, z.x, z.z, other.x, other.z)) continue;
    if (other.type === 'walker') {
      if (state.rng() < 0.5) other.lostArmL = true;
      else other.lostLegR = true;
    }
    applyZombieDamage(state, other, 30, false);
  }
  state.acidPools.push({ x: z.x, z: z.z, ttl: 5 });
  for (let i = 0; i < 24; i++) {
    const a = state.rng() * Math.PI * 2;
    const r = state.rng() * 2.2;
    spawnImpact(state, z.x + Math.sin(a) * r, 0.2 + state.rng() * 2, z.z + Math.cos(a) * r, Math.sin(a), 0.5, Math.cos(a), 'acid', 0.6);
  }
  state.soundEvents.push('spit');
  applyZombieDamage(state, z, 9999, false);
  return true;
}

/** Arah dinding di sebelah petak ini, atau null. */
function wallBeside(state: SimState, x: number, z: number): [number, number] | null {
  const { tx, tz } = worldToTile(state.maze, x, z);
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    if (state.maze.walls[(tz + dz) * state.maze.width + tx + dx] === 1) return [dx, dz];
  }
  return null;
}

/** Crawler merayap di dinding (±70%) atau atap, lalu menerkam. true = gerakan sudah ditangani. */
function updateCrawler(state: SimState, z: Zombie, dist: number, sees: boolean, dirX: number, dirZ: number, dt: number): boolean {
  const maze = state.maze;
  let climb = z.climb ?? 0;
  let leap = z.leap ?? 0;
  if (leap > 0) {
    leap += dt;
    if (leap > 0.4) {
      const nx = z.x + (z.leapX ?? 0) * 8 * dt;
      const nz = z.z + (z.leapZ ?? 0) * 8 * dt;
      if (!collidesWithWalls(maze, nx, nz, z.radius)) {
        z.x = nx;
        z.z = nz;
      }
      climb = Math.max(0, climb - dt * 5);
      if (Math.hypot(state.playerX - z.x, state.playerZ - z.z) < 1) {
        hurtPlayer(state, Math.round(12 * state.damageMul), z.x, z.z);
        leap = 9;
      }
      if (leap > 0.9) {
        leap = 0;
        climb = 0;
        z.attackCooldown = 2;
      }
    }
  } else if (sees && dist < 8 && z.attackCooldown <= 0) {
    if (climb === 0) {
      const wall = wallBeside(state, z.x, z.z);
      const roof = state.rng() < 0.3;
      // Tanpa dinding di dekatnya (dan tidak memilih atap) ia tetap di lantai.
      if (!wall && !roof) return false;
      [z.wallX, z.wallZ] = roof || !wall ? [0, 0] : wall;
    }
    const wx = z.wallX ?? 0;
    const wz = z.wallZ ?? 0;
    const onWall = wx !== 0 || wz !== 0;
    const top = onWall ? 1.5 : maze.wallHeight - 1.2;
    let mx = dirX;
    let mz = dirZ;
    if (onWall) {
      const { tx, tz } = worldToTile(maze, z.x, z.z);
      if (maze.walls[(tz + wz) * maze.width + tx + wx] !== 1) {
        // Dinding habis: turun.
        z.climb = 0;
        z.bodyY = 0.38;
        z.headY = 0.8;
        return false;
      }
      // Rapat ke dinding sambil menyusurinya ke arah pemain.
      const c = tileToWorld(maze, tx, tz);
      const edge = maze.tileSize / 2 - z.radius - 0.02;
      const step = z.speed * dt;
      if (wx !== 0) {
        z.x += clampStep(c.x + wx * edge - z.x, step);
        mx = 0;
        mz = Math.sign(dirZ);
      } else {
        z.z += clampStep(c.z + wz * edge - z.z, step);
        mz = 0;
        mx = Math.sign(dirX);
      }
    }
    climb = Math.min(top, climb + dt * 3);
    if (climb >= top && dist < 3.8) {
      leap = 0.001;
      z.leapX = dirX;
      z.leapZ = dirZ;
    } else if (dist > 2) {
      const nx = z.x + mx * z.speed * dt;
      const nz = z.z + mz * z.speed * dt;
      if (!collidesWithWalls(maze, nx, nz, z.radius)) {
        z.x = nx;
        z.z = nz;
        z.moving = true;
        z.bobPhase += dt * 11;
      }
    }
    z.yaw = Math.atan2(mx || (onWall ? 0 : dirX), mz || (onWall && wx !== 0 ? 1 : 0));
  } else {
    climb = Math.max(0, climb - dt * 4);
  }
  z.climb = climb;
  z.leap = leap;
  z.bodyY = 0.38 + climb;
  z.headY = (climb > 0.5 ? 0.2 : 0.8) + climb;
  return leap > 0 || (sees && climb > 0);
}

const clampStep = (value: number, max: number): number => Math.max(-max, Math.min(max, value));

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
    if ((zombie.stagger ?? 0) > 0) {
      zombie.stagger = (zombie.stagger ?? 0) - dt;
      continue;
    }
    if ((zombie.fear ?? 0) > 0) {
      zombie.fear = (zombie.fear ?? 0) - dt;
      const ax = zombie.x - (zombie.fearX ?? zombie.x);
      const az = zombie.z - (zombie.fearZ ?? zombie.z);
      const l = Math.hypot(ax, az) || 1;
      zombie.bodyY = zombie.type === 'crawler' ? 0.38 : zombie.bodyY;
      zombie.headY = zombie.type === 'crawler' ? 0.8 : zombie.headY;
      moveZombie(state, zombie, ax / l, az / l, dt);
      continue;
    }
    if (zombie.type === 'brute' && updateBrute(state, zombie, dist, sees, dt)) continue;
    if (zombie.type === 'crawler' && updateCrawler(state, zombie, dist, sees, dirX, dirZ, dt)) continue;
    if ((zombie.windup ?? 0) > 0) {
      zombie.windup = (zombie.windup ?? 0) - dt;
      zombie.yaw = approachAngle(zombie.yaw, Math.atan2(dirX, dirZ), Math.min(1, dt * 10));
      if (zombie.windup <= 0 && los) {
        zombie.attackAnim = 0.34;
        spawnSpit(state, zombie, dirX, dirZ);
      }
      continue;
    }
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
        zombie.spitCooldown = 2.6;
        zombie.windup = 0.6;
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
