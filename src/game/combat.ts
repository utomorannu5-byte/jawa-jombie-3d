import { AMMO_DROP_CHANCE, BULLET_BODY_DAMAGE, BULLET_HEAD_DAMAGE, DEATH_ANIM_TIME, EYE_HEIGHT, FIRE_COOLDOWN, MAX_ACTIVE_IMPACTS, MAX_ACTIVE_TRACERS, MELEE_ARC_COS, MELEE_COOLDOWN, MELEE_DAMAGE, MELEE_RANGE, PLAYER_INVULN_TIME, SHOOT_RANGE } from './config';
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

export function applyZombieDamage(state: SimState, zombie: Zombie, damage: number, headshot: boolean): void {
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

export function tryFire(state: SimState): boolean {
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
  applyZombieDamage(state, best, MELEE_DAMAGE, false);
}

export function hurtPlayer(state: SimState, damage: number, sourceX: number, sourceZ: number): void {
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
