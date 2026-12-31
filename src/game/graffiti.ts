import * as THREE from 'three';
import { caveWallPoint } from './cave';
import { createRng, tileToWorld, type Maze } from './maze';

const COLORS = ['#8dff4a', '#ffe14a', '#4af0ff', '#ff5a9e', '#ff9a3c', '#c77dff'];
const MAX_GRAFFITI = 10;
const CANVAS_W = 512;
const CANVAS_H = 192;

/** Coretan nama pemain bergaya spraycan neon dengan overspray dan tetesan cat. */
export function createGraffitiTexture(name: string, seed: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const g = canvas.getContext('2d')!;
  const rng = createRng(seed >>> 0);
  const color = COLORS[Math.floor(rng() * COLORS.length)];
  const fontSize = Math.min(108, Math.floor(430 / Math.max(1, name.length * 0.6)));
  g.font = `900 ${fontSize}px "Oswald", "Arial Black", Impact, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  g.save();
  g.translate(CANVAS_W / 2, CANVAS_H / 2 + 2);
  g.rotate((rng() - 0.5) * 0.14);

  // Halo semprotan lembut.
  g.shadowColor = color;
  g.shadowBlur = 26;
  g.fillStyle = color;
  g.globalAlpha = 0.55;
  for (let i = 0; i < 3; i++) g.fillText(name, 0, 0);

  // Inti teks: garis tepi gelap supaya terbaca di batu.
  g.shadowBlur = 0;
  g.globalAlpha = 1;
  g.lineJoin = 'round';
  g.lineWidth = Math.max(4, fontSize * 0.07);
  g.strokeStyle = 'rgba(8, 8, 6, 0.72)';
  g.strokeText(name, 0, 0);
  g.fillStyle = color;
  g.globalAlpha = 0.94;
  g.fillText(name, 0, 0);

  const width = Math.min(CANVAS_W - 24, g.measureText(name).width + 60);
  const height = fontSize * 1.25;

  // Titik overspray di sekitar huruf.
  for (let i = 0; i < 360; i++) {
    const a = rng() * Math.PI * 2;
    const r = 0.65 + rng() * 0.55;
    const x = Math.cos(a) * width * 0.5 * r;
    const y = Math.sin(a) * height * 0.5 * r;
    g.fillStyle = color;
    g.globalAlpha = 0.06 + rng() * 0.2;
    const s = 1 + rng() * 2.6;
    g.fillRect(x, y, s, s);
  }

  // Tetesan cat di bagian bawah.
  for (let i = 0; i < 4; i++) {
    const x = (rng() - 0.5) * width * 0.86;
    const start = height * 0.32 + rng() * 8;
    const len = 12 + rng() * 46;
    g.strokeStyle = color;
    g.globalAlpha = 0.75;
    g.lineWidth = 2 + rng() * 3;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x, start);
    g.lineTo(x + (rng() - 0.5) * 4, start + len);
    g.stroke();
  }
  g.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

interface WallFace {
  tx: number;
  tz: number;
  dx: number;
  dz: number;
}

/** Menggambar nama pemain di dinding-dinding lorong, mengikuti kontur batu gua. */
export function buildGraffiti(
  maze: Maze,
  door: { x: number; z: number },
  names: readonly string[],
): THREE.Group {
  const group = new THREE.Group();
  const unique = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  if (unique.length === 0) return group;

  const seed = ((maze.seed ^ 0x51a7e123) >>> 0) || 1;
  const rng = createRng(seed);
  const half = maze.tileSize / 2;
  const isWall = (tx: number, tz: number): boolean => {
    if (tx < 0 || tz < 0 || tx >= maze.width || tz >= maze.height) return true;
    return maze.walls[tz * maze.width + tx] === 1;
  };
  const dirs = [
    { dx: 1, dz: 0 },
    { dx: -1, dz: 0 },
    { dx: 0, dz: 1 },
    { dx: 0, dz: -1 },
  ];
  const start = tileToWorld(maze, maze.startTileX, maze.startTileZ);
  const faces: WallFace[] = [];

  for (let tz = 0; tz < maze.height; tz++) {
    for (let tx = 0; tx < maze.width; tx++) {
      if (isWall(tx, tz)) continue;
      const center = tileToWorld(maze, tx, tz);
      if (Math.hypot(center.x - start.x, center.z - start.z) < 3.2) continue;
      if (Math.hypot(center.x - door.x, center.z - door.z) < 4.5) continue;
      let open = 0;
      for (const dir of dirs) if (!isWall(tx + dir.dx, tz + dir.dz)) open++;
      if (open <= 1) continue; // ujung buntu dipakai obor
      for (const dir of dirs) {
        if (isWall(tx + dir.dx, tz + dir.dz)) faces.push({ tx, tz, dx: dir.dx, dz: dir.dz });
      }
    }
  }

  shuffle(faces, rng);
  const chosenNames = shuffle([...unique], rng);
  const count = Math.min(MAX_GRAFFITI, faces.length, chosenNames.length);

  for (let i = 0; i < count; i++) {
    const face = faces[i];
    const name = chosenNames[i];
    const center = tileToWorld(maze, face.tx, face.tz);
    const nx = -face.dx;
    const nz = -face.dz;
    const yaw = Math.atan2(nx, nz);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const width = 1.35 + rng() * 0.45;
    const height = width / 2.45;
    const centerY = 1.25 + rng() * 0.32;
    const tilt = (rng() - 0.5) * 0.2;
    const lift = 0.055;
    const wallX = center.x + face.dx * half;
    const wallZ = center.z + face.dz * half;

    const geometry = new THREE.PlaneGeometry(width, height, 6, 3);
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const cosTilt = Math.cos(tilt);
    const sinTilt = Math.sin(tilt);
    for (let v = 0; v < position.count; v++) {
      const lx = position.getX(v);
      const ly = position.getY(v);
      const tx = lx * cosTilt - ly * sinTilt;
      const ty = lx * sinTilt + ly * cosTilt;
      const rawX = wallX + rightX * tx;
      const rawZ = wallZ + rightZ * tx;
      const worldY = centerY + ty;
      const point = caveWallPoint(rawX, worldY, rawZ, door);
      position.setXYZ(v, point.x + nx * lift, worldY, point.z + nz * lift);
    }
    position.needsUpdate = true;
    geometry.computeBoundingSphere();

    const material = new THREE.MeshBasicMaterial({
      map: createGraffitiTexture(name, (seed + i * 7919) >>> 0),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 1;
    group.add(mesh);
  }
  return group;
}

export function disposeGraffiti(group: THREE.Group): void {
  group.traverse((object) => {
    const mesh = object as Partial<THREE.Mesh>;
    mesh.geometry?.dispose();
    const material = mesh.material;
    if (!material) return;
    const materials = Array.isArray(material) ? material : [material];
    for (const mat of materials) {
      const map = (mat as THREE.MeshBasicMaterial).map;
      map?.dispose();
      mat.dispose();
    }
  });
  group.removeFromParent();
}
