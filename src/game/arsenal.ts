import { EYE_HEIGHT, SHOOT_RANGE } from './config';
import { applyZombieDamage, findShotTarget, getViewDirection, spawnImpact } from './combat';
import { shootGhost } from './ghosts';
import { collidesWithWalls, hasLineOfSight, raycastMaze, tileToWorld } from './maze';
import { showToast } from './toast';
import type { SimState } from './types';

/** Senjata temuan (revolver, pistol suar): peluru sisa saja, tanpa isi ulang. Bebas DOM. */
export interface Loot {
  type: 'revolver' | 'flare';
  x: number;
  z: number;
  taken: boolean;
}

export interface Flare {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  ttl: number;
  burn: number;
}

export type Weapon = 'shotgun' | 'knife' | 'revolver' | 'flare';

/** Tempatkan senjata di jalan buntu yang jauh dari titik awal. */
export function placeLoot(state: Pick<SimState, 'maze' | 'rng'>): Loot[] {
  const { maze, rng } = state;
  const wall = (x: number, z: number): number => (maze.walls[z * maze.width + x] === 1 ? 1 : 0);
  const ends: [number, number][] = [];
  const others: [number, number][] = [];
  for (let z = 1; z < maze.height - 1; z++) {
    for (let x = 1; x < maze.width - 1; x++) {
      if (wall(x, z) || Math.abs(x - maze.startTileX) + Math.abs(z - maze.startTileZ) < 5) continue;
      (wall(x + 1, z) + wall(x - 1, z) + wall(x, z + 1) + wall(x, z - 1) >= 3 ? ends : others).push([x, z]);
    }
  }
  const take = (): [number, number] => {
    const list = ends.length ? ends : others;
    return list.splice(Math.floor(rng() * list.length), 1)[0];
  };
  const types: Loot['type'][] = rng() < 0.6 ? ['revolver', 'flare'] : ['revolver'];
  return types.map((type) => ({ type, ...tileToWorld(maze, ...take()), taken: false }));
}

/** slot 1-4 memilih senjata; 5 = senjata berikutnya. Hanya yang sudah dimiliki. */
export function selectWeapon(state: SimState, slot: number): Weapon {
  const order: Weapon[] = ['shotgun', 'knife', 'revolver', 'flare'];
  const owned = (w: Weapon): boolean => (w === 'revolver' ? state.revolverAmmo >= 0 : w === 'flare' ? state.flareAmmo > 0 : true);
  if (slot === 5) {
    const from = order.indexOf(state.weapon);
    return [1, 2, 3, 4].map((i) => order[(from + i) % 4]).find(owned) ?? state.weapon;
  }
  const wanted = order[slot - 1];
  return wanted && owned(wanted) ? wanted : state.weapon;
}

export function fireRevolver(state: SimState): boolean {
  if (state.shotCooldown > 0) return false;
  if (state.revolverAmmo <= 0) {
    state.soundEvents.push('empty');
    return false;
  }
  state.revolverAmmo -= 1;
  state.shotsFired += 1;
  state.shotCooldown = 0.55;
  state.soundEvents.push('shoot');
  const d = getViewDirection(state);
  shootGhost(state, d.x, d.z);
  const wall = raycastMaze(state.maze, state.playerX, EYE_HEIGHT, state.playerZ, d.x, d.y, d.z, SHOOT_RANGE);
  const range = wall ? wall.distance : SHOOT_RANGE;
  const target = findShotTarget(state, state.playerX, EYE_HEIGHT, state.playerZ, d.x, d.y, d.z, range);
  const end = target ? target.t : range;
  const x = state.playerX + d.x * end;
  const y = EYE_HEIGHT + d.y * end;
  const z = state.playerZ + d.z * end;
  if (target) {
    // Satu peluru di kepala membunuh walker.
    const damage = target.head ? (target.zombie.type === 'walker' ? 9999 : 45) : 18;
    applyZombieDamage(state, target.zombie, damage, target.head);
    spawnImpact(state, x, y, z, -d.x, -d.y, -d.z, 'blood', 0.26);
  } else if (wall) {
    spawnImpact(state, x, y, z, wall.nx, wall.ny, wall.nz, 'spark', 0.2);
  }
  state.tracers.push({ fromX: state.playerX + d.x * 0.6, fromY: EYE_HEIGHT - 0.14, fromZ: state.playerZ + d.z * 0.6, toX: x, toY: y, toZ: z, ttl: 0.07, maxTtl: 0.07 });
  return true;
}

export function fireFlare(state: SimState): boolean {
  if (state.shotCooldown > 0 || state.flareAmmo <= 0) return false;
  state.flareAmmo -= 1;
  state.shotsFired += 1;
  state.shotCooldown = 1;
  const d = getViewDirection(state);
  state.flares.push({ x: state.playerX, y: 1.4, z: state.playerZ, vx: d.x * 12, vz: d.z * 12, ttl: 8, burn: 0 });
  return true;
}

export function updateArsenal(state: SimState, dt: number): void {
  for (const item of state.loot) {
    if (item.taken || Math.hypot(item.x - state.playerX, item.z - state.playerZ) > 1.2) continue;
    item.taken = true;
    if (item.type === 'revolver') {
      state.revolverAmmo = 2 + Math.floor(state.rng() * 4);
      showToast(state, `Revolver tua, sisa ${state.revolverAmmo} peluru (tombol 3)`, 3);
    } else {
      state.flareAmmo = 1 + Math.floor(state.rng() * 3);
      showToast(state, `Pistol suar, sisa ${state.flareAmmo} suar (tombol 4)`, 3);
    }
  }
  // Suar habis: kembali ke shotgun setelah tembakan selesai.
  if (state.weapon === 'flare' && state.flareAmmo === 0 && state.shotCooldown === 0) {
    state.weapon = 'shotgun';
    state.switchTimer = 0.3;
  }

  for (const f of state.flares) {
    f.ttl -= dt;
    f.burn -= dt;
    const nx = f.x + f.vx * dt;
    const nz = f.z + f.vz * dt;
    if (collidesWithWalls(state.maze, nx, nz, 0.25)) f.vx = f.vz = 0;
    else {
      f.x = nx;
      f.z = nz;
    }
    f.y = Math.max(0.12, f.y - dt * 2);
    f.vx *= 1 - dt * 1.5;
    f.vz *= 1 - dt * 1.5;
    const tick = f.burn <= 0;
    if (tick) f.burn = 0.6;
    for (const z of state.zombies) {
      if (!z.alive) continue;
      const dist = Math.hypot(z.x - f.x, z.z - f.z);
      if (dist > 5 || !hasLineOfSight(state.maze, f.x, f.z, z.x, z.z)) continue;
      // Zombie takut cahaya suar: menjauh, jatuh dari dinding, batal meledak.
      z.fear = 0.4;
      z.fearX = f.x;
      z.fearZ = f.z;
      z.climb = 0;
      z.leap = 0;
      if (z.swell && z.swell < 0.9) z.swell = 0;
      if (tick && dist < 1.3) applyZombieDamage(state, z, 6, false);
    }
  }
  state.flares = state.flares.filter((f) => f.ttl > 0);
}
