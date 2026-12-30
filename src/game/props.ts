import * as THREE from 'three';
import { tileToWorld, type Maze } from './maze';

function texture(bg: string, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 128, 128);
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Peninggalan kolonial: lengkungan bata, rel berkarat, lentera, dan peti. */
export function buildProps(scene: THREE.Scene, maze: Maze): void {
  const { tileSize: ts, wallHeight: h } = maze;
  const brick = texture('#2b1b14', (g) => {
    for (let y = 0; y < 128; y += 16) {
      for (let x = y % 32 ? -16 : 0; x < 128; x += 32) {
        g.fillStyle = `rgb(${80 + Math.random() * 45},${40 + Math.random() * 20},28)`;
        g.fillRect(x + 1, y + 1, 29, 13);
      }
    }
  });
  const crate = texture('#4a331d', (g) => {
    g.strokeStyle = '#1d1208';
    g.lineWidth = 8;
    g.strokeRect(4, 4, 120, 120);
    g.fillStyle = '#140b04';
    g.font = 'bold 26px serif';
    g.textAlign = 'center';
    g.fillText('GEVAAR', 64, 60);
    g.fillText('1918', 64, 92);
  });
  const std = (o: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ roughness: 0.9, ...o });
  const brickMat = std({ map: brick });
  const crateMat = std({ map: crate });
  const rust = std({ color: 0x5a2c14, metalness: 0.5, roughness: 0.7 });
  const lamp = std({ color: 0x2a1a05, emissive: 0xffa030, emissiveIntensity: 1.6 });
  const spring = h * 0.55;
  const half = ts / 2 - 0.1;
  const post = new THREE.BoxGeometry(0.22, spring, 0.3);
  const arch = new THREE.TorusGeometry(half, 0.12, 6, 20, Math.PI);
  const rail = new THREE.BoxGeometry(0.06, 0.05, ts);
  const sleeper = new THREE.BoxGeometry(0.9, 0.03, 0.14);
  const lantern = new THREE.CylinderGeometry(0.07, 0.07, 0.16, 8);
  const box = new THREE.BoxGeometry(0.34, 0.34, 0.34);
  const wall = (x: number, z: number): boolean => maze.walls[z * maze.width + x] === 1;

  for (let tz = 1; tz < maze.height - 1; tz++) {
    for (let tx = 1; tx < maze.width - 1; tx++) {
      if (wall(tx, tz)) continue;
      const alongZ = wall(tx - 1, tz) && wall(tx + 1, tz);
      const alongX = wall(tx, tz - 1) && wall(tx, tz + 1);
      if (!alongZ && !alongX) continue;
      const g = new THREE.Group();
      const c = tileToWorld(maze, tx, tz);
      g.position.set(c.x, 0, c.z);
      if (alongX) g.rotation.y = Math.PI / 2;
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): void => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.receiveShadow = true;
        g.add(m);
      };
      for (const x of [-0.35, 0.35]) add(rail, rust, x, 0.06, 0);
      for (let z = -ts / 2 + 0.2; z < ts / 2; z += 0.5) add(sleeper, crateMat, 0, 0.035, z);
      const pick = (tx * 7 + tz * 13) % 5;
      if (pick < 2) {
        add(post, brickMat, -half, spring / 2, 0);
        add(post, brickMat, half, spring / 2, 0);
        const top = new THREE.Mesh(arch, brickMat);
        top.position.y = spring;
        top.scale.y = Math.min(1, (h - spring - 0.1) / half);
        g.add(top);
        if (pick === 0) add(lantern, lamp, half - 0.2, spring, 0);
      } else if (pick === 2) {
        add(box, crateMat, half - 0.18, 0.17, 0.3);
      }
      scene.add(g);
    }
  }
}
