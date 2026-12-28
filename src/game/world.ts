import { hurtPlayer, spawnImpact } from './combat';
import { AMMO_PER_BOX, AMMO_PICKUP_RADIUS_SQ, DOOR_INTERACT_DISTANCE, KEY_PICKUP_RADIUS_SQ, MAP_PICKUP_RADIUS_SQ, SPITTER_DAMAGE } from './config';
import { collidesWithWalls, worldToTile } from './maze';
import { showToast } from './toast';
import { type Projectile, type SimState } from './types';

export function updateProjectiles(state: SimState, dt: number): void {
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
          hurtPlayer(state, Math.round(SPITTER_DAMAGE * state.damageMul), p.x, p.z);
        }
      }
    }

    if (exploded && !state.soundEvents.includes('acidHit')) state.soundEvents.push('acidHit');
    if (!dead) remaining.push(p);
  }

  state.projectiles = remaining;
}

export function decayEffects(state: SimState, dt: number): void {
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

export function handlePickups(state: SimState): void {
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

export function markVisited(state: SimState): void {
  const tile = worldToTile(state.maze, state.playerX, state.playerZ);
  if (tile.tx < 0 || tile.tz < 0 || tile.tx >= state.maze.width || tile.tz >= state.maze.height) {
    return;
  }
  state.visited[tile.tz * state.maze.width + tile.tx] = 1;
}

export function updateDoor(state: SimState, interact: boolean): void {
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
