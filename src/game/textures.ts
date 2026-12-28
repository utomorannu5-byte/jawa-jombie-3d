import * as THREE from 'three';
import { createRng } from './maze';

export interface SurfaceTextures {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export type DecalKind = 'puddle' | 'moss' | 'blood' | 'grime';

const SIZE = 512;
const DECAL_SIZE = 256;

interface CanvasPair {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

function makeCanvas(size: number): CanvasPair {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak tersedia');
  return { canvas, ctx };
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function gray(value: number): string {
  const v = clampByte(value);
  return `rgb(${v}, ${v}, ${v})`;
}

function rgb(r: number, g: number, b: number): string {
  return `rgb(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)})`;
}

function surfaceTexture(canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function decalTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Tambahkan grain halus ke seluruh kanal RGB kanvas. */
function addGrain(ctx: CanvasRenderingContext2D, rng: () => number, amount: number): void {
  const width = ctx.canvas.width;
  const height = ctx.canvas.height;
  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (rng() - 0.5) * 2 * amount;
    data[i] = clampByte(data[i] + n);
    data[i + 1] = clampByte(data[i + 1] + n);
    data[i + 2] = clampByte(data[i + 2] + n);
  }
  ctx.putImageData(image, 0, 0);
}

/** Gradien radial lembut; rx/ry membentuk elips. */
function softBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, `rgba(${color}, ${alpha})`);
  gradient.addColorStop(0.55, `rgba(${color}, ${alpha * 0.65})`);
  gradient.addColorStop(1, `rgba(${color}, 0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function packTextures(color: CanvasPair, height: CanvasPair, rough: CanvasPair): SurfaceTextures {
  return {
    map: surfaceTexture(color.canvas, true),
    bumpMap: surfaceTexture(height.canvas, false),
    roughnessMap: surfaceTexture(rough.canvas, false),
  };
}

/** Dinding bata batu: albedo, bump, dan roughness dari tata letak yang sama. */
export function createWallTextures(seed: number): SurfaceTextures {
  const rng = createRng(seed);
  const rows = 8;
  const cols = 4;
  const color = makeCanvas(SIZE);
  const height = makeCanvas(SIZE);
  const rough = makeCanvas(SIZE);

  color.ctx.fillStyle = 'rgb(18, 17, 21)';
  color.ctx.fillRect(0, 0, SIZE, SIZE);
  height.ctx.fillStyle = gray(34);
  height.ctx.fillRect(0, 0, SIZE, SIZE);
  rough.ctx.fillStyle = gray(240);
  rough.ctx.fillRect(0, 0, SIZE, SIZE);

  const rowH = SIZE / rows;
  const brickW = SIZE / cols;
  const gap = 6;

  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : -brickW / 2;
    const y = row * rowH;
    const params: Array<{ shade: number; warm: number; cool: number; h: number; r: number }> = [];
    for (let i = 0; i < cols; i++) {
      params.push({
        shade: 78 + rng() * 30,
        warm: rng() * 16 - 4,
        cool: rng() * 10,
        h: 155 + rng() * 50,
        r: 138 + rng() * 46,
      });
    }

    for (let col = -1; col <= cols; col++) {
      const idx = ((col % cols) + cols) % cols;
      const p = params[idx];
      const x = col * brickW + offset;
      const bx = x + gap / 2;
      const by = y + gap / 2;
      const bw = brickW - gap;
      const bh = rowH - gap;

      // Albedo bata dengan gradasi vertikal halus.
      const grad = color.ctx.createLinearGradient(0, by, 0, by + bh);
      const r = p.shade + p.warm + 6;
      const g = p.shade + 2;
      const b = p.shade - 4 + p.cool;
      grad.addColorStop(0, rgb(r + 8, g + 8, b + 8));
      grad.addColorStop(0.5, rgb(r, g, b));
      grad.addColorStop(1, rgb(r - 10, g - 10, b - 8));
      color.ctx.fillStyle = grad;
      color.ctx.fillRect(bx, by, bw, bh);

      color.ctx.save();
      color.ctx.beginPath();
      color.ctx.rect(bx, by, bw, bh);
      color.ctx.clip();

      // Bercak gelap/terang dan goresan batu.
      for (let k = 0; k < 3; k++) {
        const sx = bx + rng() * bw;
        const sy = by + rng() * bh;
        const sr = 8 + rng() * 24;
        const dark = rng() < 0.6;
        const gr = color.ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
        gr.addColorStop(0, dark ? 'rgba(8, 10, 12, 0.34)' : 'rgba(200, 192, 174, 0.12)');
        gr.addColorStop(1, 'rgba(0, 0, 0, 0)');
        color.ctx.fillStyle = gr;
        color.ctx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
      }
      color.ctx.strokeStyle = 'rgba(0, 0, 0, 0.24)';
      color.ctx.lineWidth = 1;
      for (let k = 0; k < 2; k++) {
        const sx = bx + rng() * bw;
        const sy = by + rng() * bh;
        color.ctx.beginPath();
        color.ctx.moveTo(sx, sy);
        color.ctx.lineTo(sx + (rng() - 0.5) * 34, sy + (rng() - 0.5) * 18);
        color.ctx.stroke();
      }
      color.ctx.restore();

      // Bevel: sisi atas lebih terang, bawah lebih gelap.
      color.ctx.fillStyle = 'rgba(255, 238, 210, 0.10)';
      color.ctx.fillRect(bx, by, bw, 3);
      color.ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
      color.ctx.fillRect(bx, by + bh - 4, bw, 4);
      color.ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
      color.ctx.fillRect(bx, by, 3, bh);
      color.ctx.fillStyle = 'rgba(255, 238, 210, 0.05)';
      color.ctx.fillRect(bx + bw - 2, by, 2, bh);

      // Height map: bata menonjol dengan tepi miring dan lubang kecil.
      height.ctx.fillStyle = gray(p.h);
      height.ctx.fillRect(bx, by, bw, bh);
      const hg = height.ctx.createLinearGradient(0, by, 0, by + bh);
      hg.addColorStop(0, 'rgba(255, 255, 255, 0.18)');
      hg.addColorStop(0.18, 'rgba(255, 255, 255, 0)');
      hg.addColorStop(0.8, 'rgba(0, 0, 0, 0)');
      hg.addColorStop(1, 'rgba(0, 0, 0, 0.34)');
      height.ctx.fillStyle = hg;
      height.ctx.fillRect(bx, by, bw, bh);
      height.ctx.save();
      height.ctx.beginPath();
      height.ctx.rect(bx, by, bw, bh);
      height.ctx.clip();
      for (let k = 0; k < 4; k++) {
        const px = bx + rng() * bw;
        const py = by + rng() * bh;
        const pr = 3 + rng() * 9;
        softBlob(height.ctx, px, py, pr, pr, '0, 0, 0', 0.28);
      }
      height.ctx.restore();

      // Roughness map: bata sedikit lebih halus dari mortar, bervariasi per bata.
      rough.ctx.fillStyle = gray(p.r);
      rough.ctx.fillRect(bx, by, bw, bh);
    }
  }

  // Bercak lembap dan lumut yang melintasi beberapa bata.
  for (let i = 0; i < 4; i++) {
    const cx = 70 + rng() * (SIZE - 140);
    const cy = 70 + rng() * (SIZE - 140);
    const rx = 60 + rng() * 90;
    const ry = 50 + rng() * 90;
    softBlob(color.ctx, cx, cy, rx, ry, '16, 30, 20', 0.34);
    softBlob(color.ctx, cx, cy, rx * 0.7, ry * 0.7, '34, 54, 28', 0.22);
    softBlob(rough.ctx, cx, cy, rx, ry, '64, 64, 64', 0.6);
    softBlob(height.ctx, cx, cy, rx * 0.8, ry * 0.8, '0, 0, 0', 0.18);
  }
  for (let i = 0; i < 18; i++) {
    const cx = 20 + rng() * (SIZE - 40);
    const cy = 20 + rng() * (SIZE - 40);
    const r = 6 + rng() * 16;
    softBlob(color.ctx, cx, cy, r, r * (0.6 + rng() * 0.6), '42, 68, 30', 0.3);
  }

  // Retakan panjang.
  for (let i = 0; i < 3; i++) {
    let x = 40 + rng() * (SIZE - 80);
    let y = 30 + rng() * (SIZE - 60);
    color.ctx.strokeStyle = 'rgba(6, 7, 9, 0.55)';
    height.ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
    color.ctx.lineWidth = 1.4;
    height.ctx.lineWidth = 1.6;
    color.ctx.beginPath();
    height.ctx.beginPath();
    color.ctx.moveTo(x, y);
    height.ctx.moveTo(x, y);
    for (let seg = 0; seg < 5; seg++) {
      x += (rng() - 0.5) * 50 + 12;
      y += 14 + rng() * 26;
      color.ctx.lineTo(x, y);
      height.ctx.lineTo(x, y);
    }
    color.ctx.stroke();
    height.ctx.stroke();
  }

  addGrain(color.ctx, rng, 8);
  addGrain(height.ctx, rng, 12);
  addGrain(rough.ctx, rng, 10);

  return packTextures(color, height, rough);
}

/** Lantai ubin batu besar dengan celah kotor, lumut, dan genangan tipis. */
export function createFloorTextures(seed: number): SurfaceTextures {
  const rng = createRng(seed);
  const tiles = 4;
  const color = makeCanvas(SIZE);
  const height = makeCanvas(SIZE);
  const rough = makeCanvas(SIZE);

  color.ctx.fillStyle = 'rgb(17, 16, 18)';
  color.ctx.fillRect(0, 0, SIZE, SIZE);
  height.ctx.fillStyle = gray(28);
  height.ctx.fillRect(0, 0, SIZE, SIZE);
  rough.ctx.fillStyle = gray(242);
  rough.ctx.fillRect(0, 0, SIZE, SIZE);

  const tileSize = SIZE / tiles;
  const gap = 8;

  for (let row = 0; row < tiles; row++) {
    for (let col = 0; col < tiles; col++) {
      const bx = col * tileSize + gap / 2;
      const by = row * tileSize + gap / 2;
      const bw = tileSize - gap;
      const bh = tileSize - gap;

      const shade = 64 + rng() * 32;
      const warm = rng() * 12 - 3;
      const cool = rng() * 12;
      const grad = color.ctx.createLinearGradient(bx, by, bx + bw, by + bh);
      grad.addColorStop(0, rgb(shade + warm + 8, shade + 4, shade - 2 + cool));
      grad.addColorStop(0.55, rgb(shade + warm + 2, shade + 1, shade - 5 + cool));
      grad.addColorStop(1, rgb(shade + warm - 10, shade - 8, shade - 10 + cool));
      color.ctx.fillStyle = grad;
      color.ctx.fillRect(bx, by, bw, bh);

      color.ctx.save();
      color.ctx.beginPath();
      color.ctx.rect(bx, by, bw, bh);
      color.ctx.clip();

      // Noda tanah dan keausan.
      for (let k = 0; k < 5; k++) {
        const sx = bx + rng() * bw;
        const sy = by + rng() * bh;
        const sr = 12 + rng() * 46;
        const dark = rng() < 0.62;
        const gr = color.ctx.createRadialGradient(sx, sy, 0, sx, sy, sr);
        gr.addColorStop(0, dark ? 'rgba(12, 10, 8, 0.34)' : 'rgba(176, 168, 150, 0.1)');
        gr.addColorStop(1, 'rgba(0, 0, 0, 0)');
        color.ctx.fillStyle = gr;
        color.ctx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
      }

      // Goresan dan retak halus.
      color.ctx.strokeStyle = 'rgba(8, 8, 10, 0.34)';
      color.ctx.lineWidth = 1;
      for (let k = 0; k < 2; k++) {
        const sx = bx + rng() * bw;
        const sy = by + rng() * bh;
        color.ctx.beginPath();
        color.ctx.moveTo(sx, sy);
        color.ctx.lineTo(sx + (rng() - 0.5) * 70, sy + (rng() - 0.5) * 70);
        color.ctx.stroke();
      }
      color.ctx.restore();

      // Tepi ubin: highlight tipis dan bayangan sisi.
      color.ctx.fillStyle = 'rgba(230, 220, 198, 0.08)';
      color.ctx.fillRect(bx, by, bw, 3);
      color.ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      color.ctx.fillRect(bx, by + bh - 4, bw, 4);
      color.ctx.fillRect(bx, by, 3, bh);
      color.ctx.fillStyle = 'rgba(255, 240, 214, 0.05)';
      color.ctx.fillRect(bx + bw - 2, by, 2, bh);

      // Height: ubin rata dengan permukaan sedikit acak dan tepi miring.
      height.ctx.fillStyle = gray(176 + rng() * 26);
      height.ctx.fillRect(bx, by, bw, bh);
      const hg = height.ctx.createLinearGradient(bx, by, bx + bw, by + bh);
      hg.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
      hg.addColorStop(0.25, 'rgba(255, 255, 255, 0)');
      hg.addColorStop(0.8, 'rgba(0, 0, 0, 0)');
      hg.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
      height.ctx.fillStyle = hg;
      height.ctx.fillRect(bx, by, bw, bh);
      height.ctx.save();
      height.ctx.beginPath();
      height.ctx.rect(bx, by, bw, bh);
      height.ctx.clip();
      for (let k = 0; k < 6; k++) {
        const px = bx + rng() * bw;
        const py = by + rng() * bh;
        const pr = 4 + rng() * 14;
        softBlob(height.ctx, px, py, pr, pr, '0, 0, 0', 0.22);
      }
      height.ctx.restore();

      rough.ctx.fillStyle = gray(156 + rng() * 48);
      rough.ctx.fillRect(bx, by, bw, bh);
    }
  }

  // Lumut di sela ubin dan area lembap yang lebih mengkilap.
  for (let i = 0; i < 5; i++) {
    const cx = 50 + rng() * (SIZE - 100);
    const cy = 50 + rng() * (SIZE - 100);
    const rx = 50 + rng() * 80;
    const ry = 40 + rng() * 80;
    softBlob(color.ctx, cx, cy, rx, ry, '14, 22, 15', 0.4);
    softBlob(color.ctx, cx, cy, rx * 0.55, ry * 0.55, '38, 58, 30', 0.2);
    softBlob(rough.ctx, cx, cy, rx, ry, '58, 58, 58', 0.7);
    softBlob(height.ctx, cx, cy, rx * 0.6, ry * 0.6, '0, 0, 0', 0.14);
  }
  for (let i = 0; i < 28; i++) {
    const edge = Math.floor(rng() * 4) * (SIZE / tiles) + (rng() - 0.5) * 10;
    const along = rng() * SIZE;
    const cx = edge;
    const cy = along;
    const r = 5 + rng() * 14;
    softBlob(color.ctx, cx, cy, r * 1.5, r * 0.8, '36, 58, 28', 0.28);
  }

  addGrain(color.ctx, rng, 9);
  addGrain(height.ctx, rng, 14);
  addGrain(rough.ctx, rng, 12);

  return packTextures(color, height, rough);
}

/** Plafon batu kapur gelap dengan noda dan retakan halus. */
export function createCeilingTextures(seed: number): SurfaceTextures {
  const rng = createRng(seed);
  const color = makeCanvas(SIZE);
  const height = makeCanvas(SIZE);
  const rough = makeCanvas(SIZE);

  color.ctx.fillStyle = 'rgb(25, 26, 31)';
  color.ctx.fillRect(0, 0, SIZE, SIZE);
  height.ctx.fillStyle = gray(140);
  height.ctx.fillRect(0, 0, SIZE, SIZE);
  rough.ctx.fillStyle = gray(238);
  rough.ctx.fillRect(0, 0, SIZE, SIZE);

  // Bercak besar kapur dan jelaga.
  for (let i = 0; i < 46; i++) {
    const cx = rng() * SIZE;
    const cy = rng() * SIZE;
    const rx = 30 + rng() * 90;
    const ry = 20 + rng() * 70;
    const warm = rng() < 0.5;
    softBlob(color.ctx, cx, cy, rx, ry, warm ? '52, 44, 34' : '30, 36, 44', 0.24);
    softBlob(height.ctx, cx, cy, rx * 0.8, ry * 0.8, warm ? '255, 255, 255' : '0, 0, 0', 0.12);
  }

  // Retakan bercabang.
  for (let i = 0; i < 7; i++) {
    let x = rng() * SIZE;
    let y = rng() * SIZE;
    color.ctx.strokeStyle = 'rgba(4, 5, 7, 0.5)';
    height.ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
    color.ctx.lineWidth = 1 + rng() * 1.2;
    height.ctx.lineWidth = 1.5;
    color.ctx.beginPath();
    height.ctx.beginPath();
    color.ctx.moveTo(x, y);
    height.ctx.moveTo(x, y);
    for (let seg = 0; seg < 6; seg++) {
      x += (rng() - 0.5) * 70;
      y += (rng() - 0.5) * 70;
      color.ctx.lineTo(x, y);
      height.ctx.lineTo(x, y);
    }
    color.ctx.stroke();
    height.ctx.stroke();
  }

  addGrain(color.ctx, rng, 7);
  addGrain(height.ctx, rng, 16);
  addGrain(rough.ctx, rng, 10);

  return packTextures(color, height, rough);
}

function scatterDroplets(
  ctx: CanvasRenderingContext2D,
  rng: () => number,
  count: number,
  color: string,
  maxAlpha: number,
): void {
  for (let i = 0; i < count; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = 24 + rng() * 82;
    const x = DECAL_SIZE / 2 + Math.cos(angle) * dist;
    const y = DECAL_SIZE / 2 + Math.sin(angle) * dist;
    const r = 1.5 + rng() * 6;
    softBlob(ctx, x, y, r, r * (0.6 + rng() * 0.5), color, maxAlpha * (0.4 + rng() * 0.6));
  }
}

/** Awan kabut tipis transparan untuk bidang mist rendah di lantai dungeon. */
export function createMistTexture(seed: number): THREE.CanvasTexture {
  const rng = createRng(seed >>> 0);
  const { canvas, ctx } = makeCanvas(256);
  const c = 128;
  for (let i = 0; i < 14; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = 8 + rng() * 30;
    const r = 26 + rng() * 24;
    softBlob(
      ctx,
      c + Math.cos(angle) * dist,
      c + Math.sin(angle) * dist,
      r * (0.85 + rng() * 0.35),
      r * (0.6 + rng() * 0.35),
      rng() < 0.5 ? '200, 214, 236' : '176, 194, 222',
      0.16 + rng() * 0.1,
    );
  }
  return decalTexture(canvas);
}

/** Tekstur decal transparan: genangan, lumut, darah lama, atau rembesan dinding. */
export function createDecalTexture(kind: DecalKind, seed: number): THREE.CanvasTexture {
  const rng = createRng(seed);
  const { canvas, ctx } = makeCanvas(DECAL_SIZE);
  const c = DECAL_SIZE / 2;

  if (kind === 'puddle') {
    for (let i = 0; i < 5; i++) {
      const angle = rng() * Math.PI * 2;
      const dist = i === 0 ? 0 : 14 + rng() * 26;
      softBlob(
        ctx,
        c + Math.cos(angle) * dist,
        c + Math.sin(angle) * dist,
        42 + rng() * 24,
        32 + rng() * 24,
        '10, 18, 26',
        0.68,
      );
    }
    softBlob(ctx, c - 12, c - 10, 34, 22, '4, 8, 12', 0.46);
    // Pantulan tipis di permukaan air.
    softBlob(ctx, c - 18, c - 16, 22, 8, '150, 178, 200', 0.14);
    softBlob(ctx, c + 16, c + 12, 16, 6, '120, 150, 172', 0.1);
    scatterDroplets(ctx, rng, 8, '10, 18, 26', 0.5);
  } else if (kind === 'moss') {
    for (let i = 0; i < 10; i++) {
      const angle = rng() * Math.PI * 2;
      const dist = rng() * 54;
      const r = 12 + rng() * 26;
      softBlob(
        ctx,
        c + Math.cos(angle) * dist,
        c + Math.sin(angle) * dist,
        r,
        r * (0.6 + rng() * 0.5),
        rng() < 0.5 ? '34, 58, 28' : '48, 74, 32',
        0.42,
      );
    }
    for (let i = 0; i < 130; i++) {
      const angle = rng() * Math.PI * 2;
      const dist = rng() * 86;
      const x = c + Math.cos(angle) * dist;
      const y = c + Math.sin(angle) * dist;
      const r = 1.5 + rng() * 4.5;
      softBlob(ctx, x, y, r, r, rng() < 0.75 ? '32, 56, 26' : '62, 86, 40', 0.5);
    }
  } else if (kind === 'blood') {
    for (let i = 0; i < 6; i++) {
      const angle = rng() * Math.PI * 2;
      const dist = i === 0 ? 0 : 10 + rng() * 34;
      softBlob(
        ctx,
        c + Math.cos(angle) * dist,
        c + Math.sin(angle) * dist,
        30 + rng() * 26,
        24 + rng() * 24,
        rng() < 0.6 ? '64, 10, 9' : '84, 16, 12',
        0.66,
      );
    }
    softBlob(ctx, c, c + 4, 28, 22, '34, 5, 5', 0.5);
    scatterDroplets(ctx, rng, 14, '66, 10, 9', 0.72);
  } else {
    // Rembesan air kotor dan lumut yang menjalar turun di dinding.
    for (let i = 0; i < 5; i++) {
      const x = c + (rng() - 0.5) * 78;
      const top = 26 + rng() * 46;
      const bottom = 150 + rng() * 84;
      const width = 10 + rng() * 16;
      const blob = (y: number, rx: number, ry: number, alpha: number): void => {
        softBlob(ctx, x + (rng() - 0.5) * 12, y, rx, ry, '22, 26, 18', alpha);
      };
      blob(top, width * 0.8, 26, 0.35);
      blob((top + bottom) / 2, width, (bottom - top) / 2, 0.42);
      blob(bottom, width * 1.1, 18, 0.38);
    }
    for (let i = 0; i < 7; i++) {
      const x = c + (rng() - 0.5) * 110;
      const y = 140 + rng() * 90;
      const r = 12 + rng() * 26;
      softBlob(ctx, x, y, r, r * 0.8, rng() < 0.5 ? '36, 56, 28' : '50, 70, 34', 0.36);
    }
    for (let i = 0; i < 60; i++) {
      const x = c + (rng() - 0.5) * 150;
      const y = 30 + rng() * 200;
      const r = 1.5 + rng() * 3.5;
      softBlob(ctx, x, y, r, r * 1.6, '34, 50, 26', 0.34);
    }
  }

  return decalTexture(canvas);
}
