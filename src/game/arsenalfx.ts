import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { SimState } from './types';
import { enableDepth, hand } from './viewmodel';

function gun(type: 'revolver' | 'flare'): THREE.Group {
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial(type === 'revolver' ? { color: 0x3a3d40, metalness: 0.75, roughness: 0.45 } : { color: 0x8a2a14, metalness: 0.4, roughness: 0.6 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a2c18, roughness: 0.75 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0): void => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    m.renderOrder = 1000;
    g.add(m);
  };
  const r = type === 'revolver' ? 0.018 : 0.036;
  const len = type === 'revolver' ? 0.22 : 0.2;
  add(new THREE.CylinderGeometry(r, r, len, 18).rotateX(Math.PI / 2), metal, 0, 0.04, -0.14);
  add(new RoundedBoxGeometry(0.05, 0.065, 0.12, 3, 0.018), metal, 0, 0.018, 0.02);
  if (type === 'revolver') add(new THREE.CylinderGeometry(0.038, 0.038, 0.075, 12).rotateX(Math.PI / 2), metal, 0, 0.03, -0.005);
  add(new RoundedBoxGeometry(0.044, 0.13, 0.058, 3, 0.02), wood, 0, -0.055, 0.085, -0.35);
  add(new THREE.TorusGeometry(0.028, 0.005, 8, 20).rotateY(Math.PI / 2), metal, 0, -0.035, 0.028);
  const h = hand(1, true);
  h.position.set(0.004, -0.09, 0.1);
  g.add(h);
  enableDepth(g);
  return g;
}

/** Barang temuan di lantai gua. */
function pickup(type: 'revolver' | 'flare'): THREE.Group {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, glow = 0.15): THREE.Mesh => {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, roughness: 0.8 }));
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };
  add(new THREE.BoxGeometry(0.34, 0.07, 0.07), type === 'revolver' ? 0x8a8f96 : 0xc03a18, 0, type === 'revolver' ? 0.06 : 0.29, 0, 0.5);
  if (type === 'revolver') {
    // Kerangka tentara: tengkorak dan rusuk.
    add(new THREE.SphereGeometry(0.13, 14, 10), 0xbdb39a, -0.38, 0.13, 0.1);
    for (let i = 0; i < 4; i++) add(new THREE.TorusGeometry(0.13, 0.016, 6, 16, Math.PI), 0xbdb39a, -0.14 + i * 0.09, 0.03, 0.22).rotation.y = Math.PI / 2;
  } else {
    add(new THREE.BoxGeometry(0.55, 0.25, 0.36), 0x4a331d, 0, 0.125, 0, 0.1);
  }
  return g;
}

export class ArsenalFx {
  private readonly guns = { revolver: gun('revolver'), flare: gun('flare') };
  private readonly items = new Map<object, THREE.Group>();
  private readonly balls: THREE.Mesh[] = [];
  // Satu lampu tetap agar shader tidak dikompilasi ulang.
  private readonly light = new THREE.PointLight(0xff5a2a, 0, 14, 1.4);
  private readonly ball = new THREE.SphereGeometry(0.09, 10, 8);
  private readonly ballMat = new THREE.MeshBasicMaterial({ color: 0xffb070 });
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene, viewParent: THREE.Object3D) {
    this.scene = scene;
    scene.add(this.light);
    viewParent.add(this.guns.revolver, this.guns.flare);
  }

  /** `base` = posisi dasar senjata; `lower` = turun saat ganti senjata. */
  public update(state: SimState, time: number, base: THREE.Vector3): void {
    const kick = Math.max(0, state.shotCooldown - 0.35);
    for (const type of ['revolver', 'flare'] as const) {
      const g = this.guns[type];
      g.visible = state.weapon === type;
      g.position.set(base.x - 0.04, base.y + 0.02 - state.switchTimer + Math.sin(time * 1.7) * 0.004, base.z + kick * 0.15);
      g.rotation.set(kick * 0.9, 0.04, 0);
    }
    // Permainan baru: buang barang dari run sebelumnya.
    for (const [key, mesh] of this.items) {
      if ((state.loot as object[]).includes(key)) continue;
      this.scene.remove(mesh);
      this.items.delete(key);
    }
    for (const item of state.loot) {
      let mesh = this.items.get(item);
      if (!mesh) {
        mesh = pickup(item.type);
        mesh.position.set(item.x, 0, item.z);
        this.items.set(item, mesh);
        this.scene.add(mesh);
      }
      mesh.visible = !item.taken;
    }
    while (this.balls.length < state.flares.length) {
      const m = new THREE.Mesh(this.ball, this.ballMat);
      this.balls.push(m);
      this.scene.add(m);
    }
    this.balls.forEach((m, i) => {
      const f = state.flares[i];
      m.visible = !!f;
      if (f) m.position.set(f.x, f.y, f.z);
    });
    const last = state.flares[state.flares.length - 1];
    this.light.intensity = last ? Math.min(1, last.ttl) * (14 + Math.sin(time * 30) * 3) : 0;
    if (last) this.light.position.set(last.x, Math.max(0.6, last.y), last.z);
  }

  public dispose(): void {
    // Restart membuat state baru: buang barang lama.
    for (const mesh of this.items.values()) this.scene.remove(mesh);
    this.items.clear();
  }
}
