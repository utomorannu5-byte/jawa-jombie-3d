import * as THREE from 'three';
import { raycastMaze } from './maze';
import type { SimState } from './types';

interface Bit { mesh: THREE.Mesh; v: THREE.Vector3; ttl: number; }

/** Ledakan brute: gumpalan terlontar, noda di lantai/dinding/atap, dan cipratan layar. */
export class BlastFx {
  private seen = new WeakSet<object>();
  private bits: Bit[] = [];
  private splats: { mesh: THREE.Mesh; age: number; drip: number }[] = [];
  private readonly blob = new THREE.IcosahedronGeometry(0.07, 0);
  private readonly disc = new THREE.CircleGeometry(0.22, 9);
  private readonly acid = new THREE.MeshBasicMaterial({ color: 0x6dff22 });
  private readonly flesh = new THREE.MeshStandardMaterial({ color: 0x5a1a10, roughness: 0.6 });
  private readonly screen = document.createElement('div');
  private screenAge = 9;
  private screenPower = 0;
  private last = 0;
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.screen.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:5;opacity:0';
    document.body.append(this.screen);
  }

  private burst(state: SimState, x: number, z: number, amount: number, calm: boolean): void {
    for (let i = 0; i < amount; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.4, Math.random() - 0.5).normalize();
      const mesh = new THREE.Mesh(this.blob, i % 3 === 0 ? this.flesh : this.acid);
      mesh.position.set(x, 1.2, z);
      mesh.scale.setScalar(0.5 + Math.random() * 1.6);
      this.scene.add(mesh);
      this.bits.push({ mesh, v: dir.clone().multiplyScalar(3 + Math.random() * 5), ttl: 1.2 });

      const hit = raycastMaze(state.maze, x, 1.2, z, dir.x, dir.y, dir.z, 5);
      if (!hit) continue;
      const splat = new THREE.Mesh(this.disc, new THREE.MeshBasicMaterial({ color: 0x54d916, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
      // Digeser dari permukaan agar tidak tenggelam di batu yang tidak rata.
      const lift = hit.ny < -0.5 ? 0.37 : hit.ny > 0.5 ? 0.05 : 0.2;
      splat.position.set(hit.x + hit.nx * lift, hit.y + hit.ny * lift, hit.z + hit.nz * lift);
      splat.lookAt(splat.position.x + hit.nx, splat.position.y + hit.ny, splat.position.z + hit.nz);
      splat.scale.set(0.5 + Math.random() * 1.6, 0.4 + Math.random() * 1.2, 1);
      splat.rotateZ(Math.random() * 6);
      this.scene.add(splat);
      this.splats.push({ mesh: splat, age: 0, drip: hit.ny < -0.5 ? Math.random() : 99 });
    }
    const dist = Math.hypot(x - state.playerX, z - state.playerZ);
    if (dist < 4) {
      this.screenAge = 0;
      this.screenPower = (dist < 2 ? 0.85 : 0.45) * (calm ? 0.35 : 1);
      this.screen.style.background = Array.from({ length: 14 }, () => {
        const px = Math.random() * 100;
        const py = Math.random() * 100;
        const r = dist < 2 ? 4 + Math.random() * 14 : 2 + Math.random() * 7;
        return `radial-gradient(circle at ${px}% ${py}%, #7dff2aee 0, #3a9c0caa ${r * 0.6}%, transparent ${r}%)`;
      }).join(',');
    }
  }

  public update(state: SimState, time: number, detail: number, calm: boolean): void {
    const dt = Math.min(0.05, time - this.last);
    this.last = time;
    for (const pool of state.acidPools) {
      if (this.seen.has(pool)) continue;
      this.seen.add(pool);
      this.burst(state, pool.x, pool.z, detail >= 4 ? 70 : detail >= 2 ? 45 : 22, calm);
    }
    this.screenAge += dt;
    this.screen.style.opacity = state.status === 'playing' ? String(this.screenPower * Math.max(0, 1 - this.screenAge / 2.2)) : '0';

    for (const s of this.splats) {
      s.age += dt;
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.85, (8 - s.age) / 2);
      s.drip -= dt;
      if (s.drip <= 0 && s.age < 6) {
        s.drip = 0.5 + Math.random();
        const mesh = new THREE.Mesh(this.blob, this.acid);
        mesh.position.copy(s.mesh.position);
        mesh.scale.set(0.4, 0.9, 0.4);
        this.scene.add(mesh);
        this.bits.push({ mesh, v: new THREE.Vector3(), ttl: 0.8 });
      }
    }
    for (const b of this.bits) {
      b.ttl -= dt;
      b.v.y -= 12 * dt;
      b.mesh.position.addScaledVector(b.v, dt);
      if (b.mesh.position.y < 0.05) {
        b.mesh.position.y = 0.05;
        b.v.set(0, 0, 0);
      }
    }
    this.bits = this.bits.filter((b) => b.ttl > 0 || (this.scene.remove(b.mesh), false));
    this.splats = this.splats.filter((s) => {
      if (s.age < 8) return true;
      this.scene.remove(s.mesh);
      (s.mesh.material as THREE.Material).dispose();
      return false;
    });
  }

  public dispose(): void {
    this.screen.remove();
  }
}
