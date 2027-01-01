import * as THREE from 'three';
import type { SimState } from './types';

function cloth(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c9c6b8';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = i % 9 === 0 ? 'rgba(70,20,10,0.5)' : 'rgba(80,65,40,0.25)';
    g.beginPath();
    g.ellipse(Math.random() * 128, 40 + Math.random() ** 0.5 * 90, 2 + Math.random() * 9, 2 + Math.random() * 14, 0, 0, 7);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function build(type: 'pocong' | 'kunti', map: THREE.Texture): THREE.Group {
  const group = new THREE.Group();
  const std = (color: number, glow: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, roughness: 0.95, transparent: true, side: THREE.DoubleSide, ...extra });
  const white = std(0xffffff, 0.12, { map });
  const dark = std(0x080606, 0);
  const pale = std(0x8d9684, 0.15);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };
  const lathe = (points: [number, number][]): THREE.LatheGeometry => new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 24);
  const head = new THREE.SphereGeometry(0.17, 20, 16);
  const face = add(head, pale, 0, 1.6, 0.04);
  face.scale.set(0.9, 1.1, 0.9);
  for (const x of [-0.06, 0.06]) add(new THREE.SphereGeometry(0.038, 10, 8), dark, x, 1.63, 0.17);
  add(new THREE.SphereGeometry(0.04, 10, 8), dark, 0, 1.52, 0.17).scale.set(1, 1.6, 0.6);

  if (type === 'pocong') {
    // Kafan terikat di kaki, leher, dan ujung kepala.
    add(lathe([[0.03, 0.02], [0.13, 0.1], [0.08, 0.2], [0.2, 0.45], [0.23, 0.9], [0.3, 1.25], [0.22, 1.42], [0.13, 1.46]]), white, 0, 0, 0);
    add(new THREE.SphereGeometry(0.21, 24, 16, Math.PI * 0.78, Math.PI * 1.44), white, 0, 1.61, 0.02);
    add(new THREE.ConeGeometry(0.1, 0.22, 10), white, 0, 1.9, 0);
    for (const [y, r] of [[0.2, 0.09], [1.45, 0.14], [1.82, 0.07]]) add(new THREE.TorusGeometry(r, 0.022, 8, 20).rotateX(Math.PI / 2), white, 0, y, 0);
  } else {
    const dress = lathe([[0.42, 0.25], [0.3, 0.6], [0.17, 1], [0.21, 1.32], [0.07, 1.48]]);
    // Ujung gaun robek-robek.
    const p = dress.getAttribute('position');
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.3) p.setY(i, 0.1 + Math.random() * 0.45);
    dress.computeVertexNormals();
    add(dress, white, 0, 0, 0);
    for (const x of [-0.24, 0.24]) {
      add(new THREE.CylinderGeometry(0.06, 0.09, 0.55, 10, 1, true), white, x, 1.08, 0.02).rotation.z = x * 0.8;
      add(new THREE.CapsuleGeometry(0.022, 0.22, 4, 8), pale, x * 1.22, 0.72, 0.03);
    }
    const hair = std(0x0a0807, 0);
    add(new THREE.SphereGeometry(0.19, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), hair, 0, 1.64, 0.02);
    for (let i = 0; i < 90; i++) {
      // Rambut panjang; sebagian menutupi wajah.
      const a = (i / 90) * Math.PI * 2;
      const front = Math.cos(a) > 0.75;
      if (front && i % 3 === 0) continue;
      const len = 0.55 + Math.random() * 0.55;
      add(new THREE.ConeGeometry(0.018, len, 4).rotateX(Math.PI), hair, Math.sin(a) * 0.17, 1.74 - len / 2, Math.cos(a) * (front ? 0.2 : 0.17));
    }
  }
  return group;
}

/** Menampilkan hantu figuran. */
export class GhostFx {
  private readonly models: Record<'pocong' | 'kunti', THREE.Group>;

  constructor(scene: THREE.Scene) {
    const map = cloth();
    this.models = { pocong: build('pocong', map), kunti: build('kunti', map) };
    scene.add(this.models.pocong, this.models.kunti);
  }

  public update(state: SimState, calm: boolean): void {
    const g = calm || state.status !== 'playing' ? null : state.ghost;
    for (const type of ['pocong', 'kunti'] as const) {
      const model = this.models[type];
      model.visible = !!g && g.type === type;
      if (!g || !model.visible) continue;
      const fade = Math.max(0, Math.min(1, g.age * (type === 'kunti' ? 20 : 3), (g.life - g.age) * 7));
      const hop = type === 'pocong' ? 0 : 0.15;
      model.position.set(g.x, hop, g.z);
      model.rotation.y = Math.atan2(state.playerX - g.x, state.playerZ - g.z);
      // Saat ditembak: mengembang seperti asap lalu hilang.
      model.scale.setScalar(g.hit ? 1 + (1 - fade) * 0.5 : 1);
      model.traverse((o) => {
        if (o instanceof THREE.Mesh) (o.material as THREE.Material).opacity = g.hit ? fade * 0.6 : fade;
      });
    }
  }

  public dispose(): void {}
}
