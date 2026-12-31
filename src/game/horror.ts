import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

function canvas(draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function blob(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  const f = g.createRadialGradient(x, y, 0, x, y, r);
  f.addColorStop(0, color);
  f.addColorStop(1, 'transparent');
  g.fillStyle = f;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

let grime: THREE.CanvasTexture | null = null;
let face: THREE.CanvasTexture | null = null;

const grimeTexture = (): THREE.CanvasTexture =>
  (grime ??= canvas((g) => {
    g.fillStyle = '#d8d2c4';
    g.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 90; i++) blob(g, Math.random() * 128, Math.random() * 128, 4 + Math.random() * 18, i % 6 === 0 ? '#4a0604ee' : '#3a2f1c99');
    g.strokeStyle = '#31303a99';
    for (let i = 0; i < 14; i++) {
      let x = Math.random() * 128;
      let y = Math.random() * 128;
      g.beginPath();
      g.moveTo(x, y);
      for (let j = 0; j < 5; j++) g.lineTo((x += Math.random() * 14 - 7), (y += Math.random() * 10));
      g.stroke();
    }
  }));

/** Rongga mata cekung, luka pipi, dan mulut berdarah (bagian lain transparan). */
const faceTexture = (): THREE.CanvasTexture =>
  (face ??= canvas((g) => {
    for (const x of [36, 92]) {
      blob(g, x, 50, 26, '#0a0302ee');
      g.clearRect(x - 7, 46, 14, 8);
    }
    blob(g, 100, 82, 20, '#5a0503ff');
    blob(g, 64, 96, 30, '#2a0201ee');
    g.strokeStyle = '#4a0302';
    g.lineWidth = 3;
    for (let i = 0; i < 9; i++) {
      const x = 40 + Math.random() * 48;
      g.beginPath();
      g.moveTo(x, 96);
      g.lineTo(x + Math.random() * 4 - 2, 106 + Math.random() * 22);
      g.stroke();
    }
  }));

/** Membuat zombie kusam, lalu menambah rambut kusut dan wajah seram. */
export function decorateZombie(body: THREE.Object3D, head: THREE.Object3D, id: number, detail: number, female: boolean): void {
  body.traverse((o) => {
    if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
      o.material.map = grimeTexture();
      o.material.roughness = 0.95;
    }
  });

  let skull: THREE.Mesh | null = null;
  let best = 0;
  const size = new THREE.Vector3();
  for (const child of head.children) {
    if (!(child instanceof THREE.Mesh)) continue;
    child.geometry.computeBoundingBox();
    child.geometry.boundingBox!.getSize(size);
    const volume = size.x * size.y * size.z;
    if (volume > best) {
      best = volume;
      skull = child;
    }
  }
  if (!skull) return;
  skull.geometry.boundingBox!.getSize(size);
  const { x: cx, y: cy, z: cz } = skull.position;

  const mask = new THREE.Mesh(
    new THREE.PlaneGeometry(size.x * 0.86, size.y * 0.86),
    new THREE.MeshStandardMaterial({ map: faceTexture(), transparent: true, depthWrite: false, roughness: 0.6 }),
  );
  mask.position.set(cx, cy, cz + size.z / 2 + 0.006);
  head.add(mask);

  const hair = new THREE.MeshStandardMaterial({ color: id % 3 === 0 ? 0x55504a : 0x14100c, roughness: 1 });
  const top = new THREE.Mesh(new RoundedBoxGeometry(size.x * 1.04, size.y * 0.2, size.z * 0.85, 2, 0.03), hair);
  top.position.set(cx, cy + size.y * 0.45, cz - size.z * 0.1);
  head.add(top);
  const count = detail * (female ? 34 : 18);
  for (let i = 0; i < count; i++) {
    // Helai menjuntai di samping dan belakang, sedikit di dahi.
    const a = Math.PI * (0.35 + (i / count) * 1.3);
    const len = size.y * (female ? 1.5 + Math.random() * 0.6 : 0.35 + Math.random() * (id % 2 ? 0.75 : 0.4));
    const strand = new THREE.Mesh(new THREE.ConeGeometry(female ? 0.022 : 0.014, len, 4).rotateX(Math.PI), hair);
    strand.position.set(cx + Math.sin(a) * size.x * 0.52, cy + size.y * 0.45 - len / 2, cz + Math.cos(a) * size.z * 0.52);
    strand.rotation.set((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3);
    head.add(strand);
  }
}

/** Brute: perut buncit berurat dengan bisul hijau, kepala tampak kecil, bahu tebal. */
export function addBruteBelly(group: THREE.Object3D, torso: THREE.Object3D, head: THREE.Object3D, arms: THREE.Object3D[]): void {
  const belly = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: 0x7d8a62, map: grimeTexture(), roughness: 0.7 });
  const boil = new THREE.MeshStandardMaterial({ color: 0x8cff3a, emissive: 0x3cb300, emissiveIntensity: 0.6, roughness: 0.3 });
  const main = new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 16), skin);
  main.scale.set(1.1, 1, 0.95);
  belly.add(main);
  for (let i = 0; i < 14; i++) {
    const a = (Math.random() - 0.5) * 2.4;
    const b = (Math.random() - 0.5) * 1.8;
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.03 + Math.random() * 0.05, 8, 6), boil);
    m.position.set(Math.sin(a) * Math.cos(b) * 0.46, Math.sin(b) * 0.42, Math.cos(a) * Math.cos(b) * 0.4);
    belly.add(m);
  }
  belly.position.set(0, -0.08, 0.16);
  torso.add(belly);
  head.scale.setScalar(0.82);
  for (const arm of arms) arm.scale.set(1.35, 1, 1.35);
  group.userData.belly = belly;
}
