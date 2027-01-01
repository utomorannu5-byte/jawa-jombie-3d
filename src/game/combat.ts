import { shootGhost } from './ghosts';
import { AMMO_DROP_CHANCE, BULLET_BODY_DAMAGE, BULLET_HEAD_DAMAGE, CLIP_SIZE, PELLET_COUNT, PELLET_SPREAD, RELOAD_TIME, DEATH_ANIM_TIME, EYE_HEIGHT, FIRE_COOLDOWN, MAX_ACTIVE_IMPACTS, MAX_ACTIVE_TRACERS, MELEE_ARC_COS, MELEE_COOLDOWN, MELEE_DAMAGE, MELEE_RANGE, PLAYER_INVULN_TIME, SHOOT_RANGE } from './config';
import { collidesWithWalls, raycastMaze } from './maze';
import { showToast } from './toast';
import { type ImpactKind, type SimState, type Zombie } from './types';

export function getViewDirection(state: SimState): { x: number; y: number; z: number } {
  const cosPitch = Math.cos(state.playerPitch);
  return {
    x: -Math.sin(state.playerYaw) * cosPitch,
    y: Math.sin(state.playerPitch),
    z: -Math.cos(state.playerYaw) * cosPitch,
  };
}

export function spawnImpact(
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

export interface ShotTarget {
  zombie: Zombie;
  t: number;
  head: boolean;
}

/** Interseksi sinar dengan bola; null jika tidak kena di depan origin. */
export function raySphere(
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

export function findShotTarget(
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
    let bodyT = raySphere(ox, oy, oz, dx, dy, dz, zombie.x, zombie.bodyY, zombie.z, zombie.bodyRadius);
    // Walker punya area kaki tersendiri.
    if (bodyT === null && zombie.type === 'walker') bodyT = raySphere(ox, oy, oz, dx, dy, dz, zombie.x, 0.4, zombie.z, 0.34);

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

const LETHAL = 9999;

/** Tentukan anggota tubuh walker yang kena dari titik tumbukan. */
function maimWalker(z: Zombie, x: number, y: number, pz: number): void {
  // Sisi kiri/kanan menurut arah hadap zombie (+ = kiri zombie).
  const side = (x - z.x) * Math.cos(z.yaw) - (pz - z.z) * Math.sin(z.yaw);
  if (y < 0.75) {
    if (side >= 0) z.lostLegL = true;
    else z.lostLegR = true;
  } else if (y < 1.45 && Math.abs(side) > 0.2) {
    if (side >= 0) z.lostArmL = true;
    else z.lostArmR = true;
  }
}

export function applyZombieDamage(state: SimState, zombie: Zombie, damage: number, headshot: boolean): void {
  if (!zombie.alive) return;

  if (zombie.type === 'walker' && damage < LETHAL) zombie.stagger = 0.35;
  else zombie.hp -= damage;
  // Crawler yang menempel jatuh bila tertembak.
  zombie.climb = 0;
  zombie.leap = 0;
  zombie.bodyY = zombie.type === 'crawler' ? 0.38 : zombie.bodyY;
  zombie.headY = zombie.type === 'crawler' ? 0.8 : zombie.headY;
  zombie.hitFlash = 0.16;
  zombie.alert = true;
  zombie.memory = undefined; // perbarui posisi pemain di ingatan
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

  // Sulit: peluang drop lebih kecil.
  if (state.rng() < (state.damageMul > 1 ? 0.3 : AMMO_DROP_CHANCE)) {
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

export function tryReload(state: SimState): void {
  if (state.reloadTimer > 0 || state.clip >= CLIP_SIZE || state.ammo <= 0) return;
  state.reloadTimer = RELOAD_TIME;
  state.soundEvents.push('reload');
}

export function updateReload(state: SimState, dt: number): void {
  if (state.reloadTimer <= 0) return;
  state.reloadTimer = Math.max(0, state.reloadTimer - dt);
  if (state.reloadTimer > 0) return;
  const loaded = Math.min(CLIP_SIZE - state.clip, state.ammo);
  state.clip += loaded;
  state.ammo -= loaded;
}

export function tryFire(state: SimState): boolean {
  if (state.shotCooldown > 0 || state.reloadTimer > 0) return false;

  if (state.clip <= 0) {
    state.soundEvents.push('empty');
    showToast(state, 'Amunisi habis!', 1.4);
    return false;
  }

  state.clip -= 1;
  state.shotsFired += 1;
  state.shotCooldown = FIRE_COOLDOWN;
  state.soundEvents.push('shoot');

  const aim = getViewDirection(state);
  shootGhost(state, aim.x, aim.z);
  const rightX = Math.cos(state.playerYaw);
  const rightZ = -Math.sin(state.playerYaw);
  // Damage per zombie dijumlahkan dulu agar suara kena hanya sekali.
  const hits = new Map<Zombie, { damage: number; heads: number }>();

  for (let i = 0; i < PELLET_COUNT; i++) {
    const x = aim.x + (state.rng() - 0.5) * 2 * PELLET_SPREAD;
    const y = aim.y + (state.rng() - 0.5) * 2 * PELLET_SPREAD;
    const z = aim.z + (state.rng() - 0.5) * 2 * PELLET_SPREAD;
    const len = Math.hypot(x, y, z);
    const dir = { x: x / len, y: y / len, z: z / len };

    const wall = raycastMaze(state.maze, state.playerX, EYE_HEIGHT, state.playerZ, dir.x, dir.y, dir.z, SHOOT_RANGE);
    const wallDistance = wall ? wall.distance : SHOOT_RANGE;
    const target = findShotTarget(state, state.playerX, EYE_HEIGHT, state.playerZ, dir.x, dir.y, dir.z, wallDistance);
    const end = target ? target.t : wallDistance;

    if (target) {
      const hit = hits.get(target.zombie) ?? { damage: 0, heads: 0 };
      hit.damage += target.head ? BULLET_HEAD_DAMAGE : BULLET_BODY_DAMAGE;
      if (target.head) hit.heads += 1;
      else if (target.zombie.type === 'walker') maimWalker(target.zombie, state.playerX + dir.x * end, EYE_HEIGHT + dir.y * end, state.playerZ + dir.z * end);
      hits.set(target.zombie, hit);
      spawnImpact(state, state.playerX + dir.x * end, EYE_HEIGHT + dir.y * end, state.playerZ + dir.z * end, -dir.x, -dir.y, -dir.z, 'blood', 0.26);
    } else if (wall) {
      spawnImpact(state, wall.x + wall.nx * 0.02, wall.y + wall.ny * 0.02, wall.z + wall.nz * 0.02, wall.nx, wall.ny, wall.nz, 'spark', 0.2);
    }

    state.tracers.push({
      fromX: state.playerX + rightX * 0.16 + dir.x * 0.55,
      fromY: EYE_HEIGHT - 0.14 + dir.y * 0.55,
      fromZ: state.playerZ + rightZ * 0.16 + dir.z * 0.55,
      toX: state.playerX + dir.x * end,
      toY: EYE_HEIGHT + dir.y * end,
      toZ: state.playerZ + dir.z * end,
      ttl: 0.07,
      maxTtl: 0.07,
    });
  }

  for (const [zombie, hit] of hits) {
    // Walker hanya mati bila minimal 2 pelet mengenai kepala.
    const lethal = zombie.type === 'walker' && hit.heads >= 2;
    applyZombieDamage(state, zombie, lethal ? LETHAL : hit.damage, hit.heads > 0);
  }
  if (state.tracers.length > MAX_ACTIVE_TRACERS) {
    state.tracers.splice(0, state.tracers.length - MAX_ACTIVE_TRACERS);
  }
  return true;
}

export function tryMelee(state: SimState): void {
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
  // Tusukan dari belakang mematikan walker.
  const back = best.type === 'walker' && Math.sin(best.yaw) * viewX + Math.cos(best.yaw) * viewZ > 0.3;
  applyZombieDamage(state, best, back ? LETHAL : MELEE_DAMAGE, false);
}

export function hurtPlayer(state: SimState, damage: number, sourceX: number, sourceZ: number): void {
  if (state.playerInvuln > 0 || state.status !== 'playing') return;

  state.playerHp = Math.max(0, state.playerHp - damage);
  state.playerInvuln = PLAYER_INVULN_TIME;
  state.playerHurtFlash = 0.65;
  state.screenShake = Math.max(state.screenShake, 0.5);
  state.hurtFromX = sourceX;
  state.hurtFromZ = sourceZ;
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

export function spawnSpit(state: SimState, zombie: Zombie, dirX: number, dirZ: number): void {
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
