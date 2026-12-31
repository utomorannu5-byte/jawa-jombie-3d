import * as THREE from 'three';
import { createRng, tileToWorld, type Maze } from './maze';

const AMP = 0.18; // tonjolan maksimum, di bawah radius pemain (0.4)

const wave = (x: number, y: number, z: number): number =>
  (Math.sin(x * 2.1 + y * 1.3) + Math.sin(z * 2.7 - y * 2.2) + Math.sin((x + z) * 4.3 + y * 3.1) * 0.6) / 2.6;

/** Titik permukaan dinding gua setelah digeser gelombang, dipakai juga oleh graffiti. */
export function caveWallPoint(
  x: number,
  y: number,
  z: number,
  door: { x: number; z: number },
): { x: number; z: number } {
  const fade = THREE.MathUtils.smoothstep(Math.hypot(x - door.x, z - door.z), 0.9, 2);
  return {
    x: x + wave(x, y, z) * AMP * fade,
    z: z + wave(z + 5, y, x + 9) * AMP * fade,
  };
}

function rockTexture(base: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = `rgb(${base},${base - 8},${base - 16})`;
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1400; i++) {
    const v = base - 45 + Math.random() * 80;
    g.fillStyle = `rgba(${v},${v - 6},${v - 14},0.35)`;
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const r = 2 + Math.random() ** 3 * 26;
    for (const dx of [-256, 0, 256]) {
      g.beginPath();
      g.ellipse(x + dx, y, r, r * 0.55, Math.random() * 3, 0, 7);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Dinding, lantai, dan plafon gua. Collision tetap memakai grid. */
export function buildCave(scene: THREE.Scene, maze: Maze, door: { x: number; z: number }) {
  const { tileSize: ts, wallHeight: h } = maze;
  const rock = (v: number): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ map: rockTexture(v), roughness: 0.85, side: THREE.DoubleSide });
  const isWall = (x: number, z: number): boolean =>
    x < 0 || z < 0 || x >= maze.width || z >= maze.height || maze.walls[z * maze.width + x] === 1;

  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const N = 10;
  for (let tz = 0; tz < maze.height; tz++) {
    for (let tx = 0; tx < maze.width; tx++) {
      if (!isWall(tx, tz)) continue;
      const c = tileToWorld(maze, tx, tz);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (isWall(tx + dx, tz + dz)) continue;
        const start = position.length / 3;
        for (let j = 0; j <= N; j++) {
          for (let i = 0; i <= N; i++) {
            const s = (i / N - 0.5) * ts;
            const x = c.x + (dx * ts) / 2 + dz * s;
            const z = c.z + (dz * ts) / 2 - dx * s;
            const y = (j / N) * h;
            // Geseran hanya bergantung posisi dunia, jadi sambungan tidak retak.
            const point = caveWallPoint(x, y, z, door);
            position.push(point.x, y, point.z);
            uv.push((x + z) / 3, y / 3);
          }
        }
        for (let j = 0; j < N; j++) {
          for (let i = 0; i < N; i++) {
            const a = start + j * (N + 1) + i;
            index.push(a, a + 1, a + N + 1, a + 1, a + N + 2, a + N + 1);
          }
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  const walls = new THREE.Mesh(geo, rock(105));

  const w = maze.width * ts;
  const d = maze.height * ts;
  const plane = (y: number, rx: number, bump: number, v: number): THREE.Mesh => {
    const g = new THREE.PlaneGeometry(w, d, maze.width * 8, maze.height * 8).rotateX(rx);
    const p = g.getAttribute('position');
    const t = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
      p.setY(i, y - Math.abs(wave(p.getX(i), y, p.getZ(i))) * bump);
      t.setXY(i, t.getX(i) * (w / 3), t.getY(i) * (d / 3));
    }
    g.computeVertexNormals();
    return new THREE.Mesh(g, rock(v));
  };
  const floor = plane(0.02, -Math.PI / 2, 0.02, 80);
  const ceiling = plane(h, Math.PI / 2, 0.35, 70);

  // Stalaktit dan batu lepas di dekat dinding.
  const rng = createRng((maze.seed ^ 0x7f4a7c15) >>> 0);
  const spikes = new THREE.InstancedMesh(new THREE.ConeGeometry(0.11, 0.6, 7).rotateX(Math.PI), rock(60), 220);
  const stones = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.13), walls.material, 220);
  const o = new THREE.Object3D();
  for (let i = 0; i < 220; ) {
    const tx = Math.floor(rng() * maze.width);
    const tz = Math.floor(rng() * maze.height);
    if (isWall(tx, tz)) continue;
    const c = tileToWorld(maze, tx, tz);
    const edge = (): number => (rng() < 0.5 ? -1 : 1) * ts * (0.3 + rng() * 0.17);
    const size = 0.4 + rng();
    o.position.set(c.x + edge(), h - 0.3 * size, c.z + edge());
    o.scale.setScalar(size);
    o.rotation.set(0, rng() * 6, 0);
    o.updateMatrix();
    spikes.setMatrixAt(i, o.matrix);
    o.position.set(c.x + edge(), 0.05, c.z + edge());
    o.scale.set(size, size * 0.6, size);
    o.updateMatrix();
    stones.setMatrixAt(i, o.matrix);
    i++;
  }
  for (const m of [walls, floor, ceiling, spikes, stones]) {
    m.receiveShadow = true;
    m.frustumCulled = false;
  }
  walls.castShadow = true;
  scene.add(walls, floor, ceiling, spikes, stones);
  return [walls, floor, ceiling];
}
