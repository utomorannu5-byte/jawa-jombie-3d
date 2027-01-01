import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/** Tekstur kusam: warna dasar, bercak, lalu goresan. */
function worn(base: string, blot: string, scratch: string, grain = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 700; i++) {
    g.globalAlpha = 0.05 + Math.random() * 0.2;
    g.fillStyle = blot;
    g.beginPath();
    g.arc(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 9, 0, 7);
    g.fill();
  }
  g.strokeStyle = scratch;
  for (let i = 0; i < 90; i++) {
    g.globalAlpha = 0.1 + Math.random() * 0.35;
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (grain ? 90 : 14 * Math.random()), y + (grain ? 3 : 8 * Math.random()));
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const material = (map: THREE.Texture, metalness: number, roughness: number): THREE.MeshStandardMaterial =>
  new THREE.MeshStandardMaterial({ map, metalness, roughness });

function add(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.x = rx;
  m.renderOrder = 1000;
  parent.add(m);
  return m;
}

const box = (w: number, h: number, d: number): THREE.BufferGeometry => new RoundedBoxGeometry(w, h, d, 3, Math.min(w, h, d) * 0.4);

function tube(r: number, len: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r, r, len, 20).rotateX(Math.PI / 2);
}

type V = [number, number, number];

/** Ruas jari melengkung dengan ujung membulat. */
function finger(g: THREE.Group, a: V, b: V, c: V, r: number, glove: THREE.Material, skin: THREE.Material): void {
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(...a), new THREE.Vector3(...b), new THREE.Vector3(...c));
  const mid = curve.getPoint(0.55);
  // Sarung tangan tanpa ujung jari: pangkal kulit sarung, ujung kulit tangan.
  const half = (from: number, to: number): THREE.CatmullRomCurve3 =>
    new THREE.CatmullRomCurve3(Array.from({ length: 6 }, (_, i) => curve.getPoint(from + ((to - from) * i) / 5)));
  add(g, new THREE.TubeGeometry(half(0, 0.55), 10, r * 1.12, 10), glove, 0, 0, 0);
  add(g, new THREE.TubeGeometry(half(0.55, 1), 10, r * 0.95, 10), skin, 0, 0, 0);
  add(g, new THREE.SphereGeometry(r * 1.2, 10, 8), glove, mid.x, mid.y, mid.z);
  add(g, new THREE.SphereGeometry(r * 0.95, 10, 8), skin, ...c);
}

/** Tabung meruncing sepanjang +z, dengan lipatan bila `wrinkle` > 0. */
function limb(from: number, to: number, start: number, end: number, wrinkle = 0): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(end, start, to - from, 20, 16).rotateX(Math.PI / 2).translate(0, 0, (from + to) / 2);
  const p = geo.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const k = 1 + Math.sin(p.getZ(i) * 85 + Math.atan2(p.getY(i), p.getX(i)) * 2) * wrinkle;
    p.setXY(i, p.getX(i) * k, p.getY(i) * k);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Tangan bersarung yang menggenggam: telapak di titik asal, benda berada di atasnya. */
export function hand(side: 1 | -1, trigger = false): THREE.Group {
  const skin = material(worn('#8f6a50', '#3a140e', '#5a0a06'), 0, 0.75);
  const glove = material(worn('#2e2218', '#0d0906', '#6b5236'), 0.05, 0.85);
  const jacket = material(worn('#3d4236', '#171a12', '#6b6f5c'), 0, 0.95);
  const bandage = material(worn('#a89c84', '#4a0a06', '#6b5f48'), 0, 1);
  const g = new THREE.Group();
  const f = -side; // sisi tempat jari melingkar
  add(g, box(0.082, 0.042, 0.1), glove, 0, -0.008, 0);
  for (let i = 0; i < 4; i++) {
    const z = -0.038 + i * 0.026;
    if (trigger && i === 0) finger(g, [0.025, -0.005, -0.035], [0.042, 0.008, -0.075], [-0.004, 0.016, -0.078], 0.012, glove, skin);
    else finger(g, [f * 0.025, -0.014, z], [f * 0.075, -0.012, z], [f * 0.054, 0.052 - i * 0.003, z], 0.0122, glove, skin);
  }
  finger(g, [-f * 0.028, -0.008, 0.025], [-f * 0.074, 0.008, -0.005], [-f * 0.05, 0.05, -0.045], 0.015, glove, skin);

  const arm = new THREE.Group();
  arm.position.set(side * 0.012, -0.022, 0.04);
  const dir = new THREE.Vector3(side * (side > 0 ? 0.34 : 0.55), -0.46, 0.8).normalize();
  arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
  add(arm, limb(0, 0.2, 0.032, 0.054), skin, 0, 0, 0);
  add(arm, new THREE.TorusGeometry(0.035, 0.008, 8, 24), glove, 0, 0, 0.012);
  add(arm, limb(0.17, 0.72, 0.064, 0.092, 0.07), jacket, 0, 0, 0);
  // Manset tergulung.
  for (const [z, r] of [[0.175, 0.058], [0.2, 0.063]]) add(arm, new THREE.TorusGeometry(r, 0.013, 8, 24), jacket, 0, 0, z);
  if (side > 0) {
    for (let i = 0; i < 5; i++) {
      add(arm, new THREE.TorusGeometry(0.04 + i * 0.0026, 0.006, 6, 24), bandage, 0, 0, 0.065 + i * 0.015).rotation.y = i % 2 ? 0.12 : -0.08;
    }
  } else {
    // Jam tangan tua.
    add(arm, new THREE.TorusGeometry(0.038, 0.01, 8, 24), glove, 0, 0, 0.055);
    const brass = material(worn('#8a6a2c', '#3a2a10', '#e0c070'), 0.8, 0.45);
    add(arm, new THREE.CylinderGeometry(0.022, 0.022, 0.012, 20), brass, 0, 0.047, 0.055);
    add(arm, new THREE.CircleGeometry(0.017, 20).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xcfc6a8, roughness: 0.3 }), 0, 0.0545, 0.055);
  }
  g.add(arm);
  // Ukuran tangan tidak ikut mengecil bersama senjata.
  g.scale.setScalar(1.3);
  return g;
}

interface Rig {
  left: THREE.Group;
  shells: THREE.Mesh[];
  yaw: number;
  sway: number;
}

/** Mengisi `group` dengan shotgun dan kedua tangan; mengembalikan bagian laras. */
export function buildShotgun(group: THREE.Group): THREE.Group {
  const steel = material(worn('#4b4d4f', '#5a2f18', '#b9bcc0'), 0.75, 0.55);
  const dark = material(worn('#26282b', '#3c2010', '#8a8d90'), 0.7, 0.6);
  const wood = material(worn('#5b3a22', '#1e1008', '#2a170b', true), 0.05, 0.75);
  const shellMat = material(worn('#8e2a20', '#3a100c', '#d09070'), 0.2, 0.6);

  add(group, box(0.125, 0.128, 0.2), steel, 0, 0.01, 0.04);
  add(group, new THREE.TorusGeometry(0.042, 0.007, 8, 24).rotateY(Math.PI / 2), dark, 0, -0.07, 0.06);
  add(group, box(0.012, 0.05, 0.014), steel, 0, -0.065, 0.05, -0.3);
  for (const x of [-0.062, 0.062]) add(group, new THREE.SphereGeometry(0.012, 10, 8), dark, x, 0, -0.02);

  // Popor melengkung dari profil samping (x = ke belakang).
  const s = new THREE.Shape();
  s.moveTo(0, 0.035);
  s.quadraticCurveTo(0.12, -0.02, 0.33, -0.03);
  s.lineTo(0.34, -0.17);
  s.quadraticCurveTo(0.17, -0.11, 0.09, -0.09);
  s.quadraticCurveTo(0.04, -0.07, 0, -0.045);
  const stock = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelThickness: 0.018, bevelSize: 0.014, bevelSegments: 4, curveSegments: 16 });
  stock.translate(0, 0, -0.025).rotateY(-Math.PI / 2);
  // UV bawaan ExtrudeGeometry dalam satuan dunia; perbesar agar serat terlihat.
  const uv = stock.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 3);
  add(group, stock, wood, 0, 0, 0.13);

  const barrels = new THREE.Group();
  barrels.position.set(0, 0, -0.05);
  for (const x of [-0.032, 0.032]) {
    add(barrels, tube(0.03, 0.5), steel, x, 0.035, -0.25);
    add(barrels, new THREE.TorusGeometry(0.026, 0.006, 8, 20), dark, x, 0.035, -0.5);
    add(barrels, new THREE.CircleGeometry(0.02, 20), new THREE.MeshBasicMaterial({ color: 0x050505 }), x, 0.035, -0.501).rotation.y = Math.PI;
  }
  add(barrels, box(0.018, 0.012, 0.48), dark, 0, 0.068, -0.25);
  add(barrels, new THREE.SphereGeometry(0.008, 8, 8), steel, 0, 0.08, -0.49);
  add(barrels, box(0.12, 0.06, 0.22), wood, 0, -0.008, -0.16);
  group.add(barrels);

  const right = hand(1, true);
  right.position.set(0.01, -0.085, 0.15);
  const left = hand(-1);
  group.add(right, left);

  const shells = [-0.032, 0.032].map(() => add(group, tube(0.022, 0.09), shellMat, 0, 0, 0));
  group.scale.setScalar(0.74);
  group.userData.rig = { left, shells, yaw: 0, sway: 0 } satisfies Rig;
  return barrels;
}

/** Interpolasi halus antar keyframe [waktu, nilai]. */
function key(p: number, frames: [number, number][]): number {
  for (let i = 1; i < frames.length; i++) {
    const [t0, a] = frames[i - 1];
    const [t1, b] = frames[i];
    if (p <= t1) return a + (b - a) * THREE.MathUtils.smoothstep(p, t0, t1);
  }
  return frames[frames.length - 1][1];
}

/** p = kemajuan reload 0..1 (0 = tidak reload). Dipanggil setelah posisi dasar senjata diatur. */
export function animateViewModel(group: THREE.Group, barrels: THREE.Group, p: number, yaw: number, time: number, moving: boolean, hp: number, kick: number): void {
  const rig = group.userData.rig as Rig;
  const open = key(p, [[0, 0], [0.1, 0], [0.24, 1.1], [0.31, 0.95], [0.82, 1], [0.9, -0.06], [1, 0]]);
  const tilt = key(p, [[0, 0], [0.18, 1], [0.8, 1], [1, 0]]);
  const jolt = key(p, [[0, 0], [0.86, 0], [0.91, 1], [1, 0]]);
  barrels.rotation.x = -open * 0.6;

  // Napas, ayunan langkah, hentakan tembakan, dan gemetar saat HP rendah.
  const shake = hp < 0.35 ? (0.35 - hp) * 0.012 : 0;
  group.position.x += (moving ? Math.sin(time * 7.5) * 0.007 : 0) + Math.sin(time * 41) * shake;
  group.position.y += Math.sin(time * 1.7) * 0.004 + (moving ? Math.abs(Math.cos(time * 7.5)) * 0.008 : 0) + Math.sin(time * 53) * shake;
  group.rotation.x += kick * 0.05;

  // Senjata tertinggal sedikit saat pemain menoleh.
  const turn = Math.atan2(Math.sin(yaw - rig.yaw), Math.cos(yaw - rig.yaw));
  rig.yaw = yaw;
  rig.sway = THREE.MathUtils.clamp(rig.sway * 0.85 - turn * 0.35, -0.12, 0.12);
  group.rotation.y += rig.sway;
  group.rotation.z += tilt * 0.35;
  group.rotation.x += tilt * 0.12 - jolt * 0.08;
  group.position.y += -tilt * 0.035 + jolt * 0.025;

  // Tangan kiri: pelindung laras -> ambil peluru di bawah -> masukkan -> kembali.
  const lx = key(p, [[0, 0], [0.3, 0], [0.45, -0.18], [0.66, -0.02], [0.78, 0]]);
  const ly = key(p, [[0, -0.05], [0.3, -0.08], [0.45, -0.34], [0.66, 0.09], [0.74, 0.04], [0.85, -0.075], [1, -0.05]]);
  const lz = key(p, [[0, -0.2], [0.3, -0.2], [0.45, 0.05], [0.66, 0.02], [0.76, -0.02], [0.86, -0.2], [1, -0.2]]);
  rig.left.position.set(lx, ly, lz + kick * 0.025);

  rig.shells.forEach((shell, i) => {
    const x = i === 0 ? -0.032 : 0.032;
    if (p > 0.24 && p < 0.45) {
      // Selongsong kosong terlontar ke belakang.
      const k = (p - 0.24) / 0.21;
      shell.visible = true;
      shell.position.set(x * (1 + k * 4), 0.05 + k * 0.22 - k * k * 0.5, -0.02 + k * 0.3);
      shell.rotation.set(k * 7, 0, x * k * 90);
    } else if (p >= 0.46 && p < 0.8) {
      // Dua peluru baru mengikuti tangan lalu masuk ke laras.
      const k = THREE.MathUtils.smoothstep(p, 0.66, 0.77);
      shell.visible = true;
      shell.position.set(THREE.MathUtils.lerp(lx + x, x, k), THREE.MathUtils.lerp(ly + 0.05, 0.035, k), THREE.MathUtils.lerp(lz, -0.08, k));
      shell.rotation.set(0, 0, 0);
    } else {
      shell.visible = false;
    }
  });
}

export function addKnifeArm(knife: THREE.Group): void {
  // Bilah berkarat dan sedikit lebih besar.
  const rust = worn('#8b8e90', '#5a2a10', '#e8ecee');
  knife.traverse((o) => {
    if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial && o.material.metalness > 0.4) {
      o.material.map = rust;
    }
  });
  knife.scale.setScalar(1.2);
  const h = hand(1);
  h.position.set(0, -0.045, 0.08);
  h.scale.setScalar(1.05);
  knife.add(h);
}

/** Depth test aktif agar tangan dan senjata saling menutupi dengan benar. */
export function enableDepth(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mat = o.material as THREE.Material;
    mat.depthTest = mat.depthWrite = true;
  });
}
