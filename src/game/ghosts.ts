import { hasLineOfSight, tileToWorld } from './maze';
import type { SimState } from './types';

/** Hantu figuran: tanpa damage, kebal peluru, muncul sekelebat. Bebas DOM dan three. */
export interface Ghost {
  type: 'pocong' | 'kunti';
  x: number;
  z: number;
  vx: number;
  vz: number;
  age: number;
  life: number;
  /** Pocong: umur saat ia mulai menyadari pemain; 0 = masih diam. */
  alertAt: number;
  hit: boolean;
}

const STARE = 0.3; // detik menatap sebelum kabur
const FLEE = 0.5;

function spawn(state: SimState): Ghost | null {
  const maze = state.maze;
  const fx = -Math.sin(state.playerYaw);
  const fz = -Math.cos(state.playerYaw);
  const type = state.rng() < 0.5 ? 'pocong' : 'kunti';
  const wall = (tx: number, tz: number): number => (maze.walls[tz * maze.width + tx] === 1 ? 1 : 0);
  for (let i = 0; i < 200; i++) {
    const tx = 1 + Math.floor(state.rng() * (maze.width - 2));
    const tz = 1 + Math.floor(state.rng() * (maze.height - 2));
    if (wall(tx, tz)) continue;
    let { x, z } = tileToWorld(maze, tx, tz);
    if (type === 'pocong') {
      // Pocong menunggu di pojok: butuh dinding di dua sisi yang bertemu.
      const sx = wall(tx + 1, tz) - wall(tx - 1, tz);
      const sz = wall(tx, tz + 1) - wall(tx, tz - 1);
      if (!sx || !sz) continue;
      x += sx * maze.tileSize * 0.22;
      z += sz * maze.tileSize * 0.22;
    }
    const dx = x - state.playerX;
    const dz = z - state.playerZ;
    const dist = Math.hypot(dx, dz);
    if (type === 'kunti' ? dist < 2.5 || dist > 5 : dist < 6 || dist > 12) continue;
    if ((dx * fx + dz * fz) / dist < (type === 'kunti' ? 0.75 : 0.5)) continue;
    if (!hasLineOfSight(maze, state.playerX, state.playerZ, x, z)) continue;
    if (type === 'pocong') return { type, x, z, vx: 0, vz: 0, age: 0, life: 20, alertAt: 0, hit: false };
    // Kuntilanak melesat menyilang melewati titik tersebut.
    const side = state.rng() < 0.5 ? 1 : -1;
    const vx = (-dz / dist) * 6 * side;
    const vz = (dx / dist) * 6 * side;
    const sx = x - vx * 0.22;
    const sz = z - vz * 0.22;
    const free = hasLineOfSight(maze, x, z, sx, sz);
    return { type, x: free ? sx : x, z: free ? sz : z, vx, vz, age: 0, life: 0.5, alertAt: 0, hit: false };
  }
  return null;
}

export function updateGhost(state: SimState, dt: number): void {
  const g = state.ghost;
  if (g) {
    g.age += dt;
    const dx = g.x - state.playerX;
    const dz = g.z - state.playerZ;
    const dist = Math.hypot(dx, dz) || 1;
    if (g.type === 'pocong' && !g.hit) {
      if (!g.alertAt && dist < 4.8 && hasLineOfSight(state.maze, state.playerX, state.playerZ, g.x, g.z)) {
        g.alertAt = g.age;
        g.life = g.age + STARE + FLEE;
      }
      if (g.alertAt && g.age > g.alertAt + STARE) {
        g.vx = (dx / dist) * 7;
        g.vz = (dz / dist) * 7;
      }
    }
    const nx = g.x + g.vx * dt;
    const nz = g.z + g.vz * dt;
    // Tidak menembus dinding.
    if ((g.vx || g.vz) && hasLineOfSight(state.maze, g.x, g.z, nx, nz)) {
      g.x = nx;
      g.z = nz;
    }
    if (g.age >= g.life) state.ghost = null;
    return;
  }
  if (state.ghostsOff) return;
  state.ghostTimer -= dt;
  if (state.ghostTimer > 0) return;
  // Tidak muncul saat amunisi menipis atau pemain sedang dikeroyok.
  const busy = state.zombies.some((z) => z.alive && (z.swell || (z.alert && Math.hypot(z.x - state.playerX, z.z - state.playerZ) < 5)));
  const ghost = state.ammo + state.clip > 2 && !busy ? spawn(state) : null;
  state.ghost = ghost;
  state.ghostTimer = ghost ? 45 + state.rng() * 45 : 3;
}

/** Dipanggil tiap tembakan: bila mengarah ke hantu, ia lenyap dan peluru tercatat terbuang. */
export function shootGhost(state: SimState, aimX: number, aimZ: number): void {
  const g = state.ghost;
  if (!g || g.hit || g.age < 0) return;
  const dx = g.x - state.playerX;
  const dz = g.z - state.playerZ;
  const dist = Math.hypot(dx, dz);
  const cos = (dx * aimX + dz * aimZ) / (dist * Math.hypot(aimX, aimZ) || 1);
  if (Math.acos(Math.min(1, cos)) > 0.1 + 0.3 / dist) return;
  g.hit = true;
  g.life = g.age + 0.25;
  state.ghostBullets += 1;
}
