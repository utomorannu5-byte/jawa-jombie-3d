import * as THREE from 'three';
import { createRng } from './maze';

export type DecalKind = 'puddle' | 'moss' | 'blood' | 'grime';

const SURFACE_SIZE = 256;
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

function rgb(r: number, g: number, b: number): string {
  return `rgb(${clampByte(r)}, ${clampByte(g)}, ${clampByte(b)})`;
}

function surfaceTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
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

/** Stud plastik ringan: highlight kiri-atas dan bayangan kanan-bawah. */
function drawStud(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  lightAlpha: number,
  darkAlpha: number,
): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 255, 255, ${lightAlpha * 0.35})`;
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.24);
  ctx.strokeStyle = `rgba(255, 255, 255, ${lightAlpha})`;
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI * 0.95, Math.PI * 1.75);
  ctx.stroke();
  ctx.strokeStyle = `rgba(0, 0, 0, ${darkAlpha})`;
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI * -0.08, Math.PI * 0.72);
  ctx.stroke();
}

/** Dinding blok batu tua bergaya Roblox: 2×4 blok ber-bevel dengan stud aus, lumut, dan retakan. */
export function createWallTexture(seed: number): THREE.CanvasTexture {
  const rng = createRng(seed);
  const { canvas, ctx } = makeCanvas(SURFACE_SIZE);
  const cols = 2;
  const rows = 4;
  const blockW = SURFACE_SIZE / cols;
  const blockH = SURFACE_SIZE / rows;
  const mortar = 5;

  ctx.fillStyle = 'rgb(11, 13, 17)';
  ctx.fillRect(0, 0, SURFACE_SIZE, SURFACE_SIZE);

  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : -blockW / 2;
    const shades: number[] = [];
    for (let col = 0; col < cols; col++) shades.push(50 + rng() * 22);

    for (let col = -1; col <= cols; col++) {
      const shade = shades[((col % cols) + cols) % cols];
      const bx = col * blockW + offset + mortar / 2;
      const by = row * blockH + mortar / 2;
      const w = blockW - mortar;
      const h = blockH - mortar;

      const grad = ctx.createLinearGradient(0, by, 0, by + h);
      grad.addColorStop(0, rgb(shade + 8, shade + 18, shade + 28));
      grad.addColorStop(1, rgb(shade - 6, shade + 2, shade + 10));
      ctx.fillStyle = grad;
      ctx.fillRect(bx, by, w, h);

      // Bevel tipis: highlight kiri-atas, bayangan kanan-bawah.
      ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.fillRect(bx, by, w, 3);
      ctx.fillRect(bx, by, 3, h);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
      ctx.fillRect(bx, by + h - 3, w, 3);
      ctx.fillRect(bx + w - 3, by, 3, h);

      // Sisa stud Roblox yang sudah aus.
      drawStud(ctx, bx + w / 2, by + h / 2, Math.min(w, h) * 0.09, 0.12, 0.2);
    }
  }

  // Patina kusam: lumut, rembesan kotor, dan retakan rambatan.
  for (let i = 0; i < 5; i++) {
    const cx = 24 + rng() * (SURFACE_SIZE - 48);
    const cy = 24 + rng() * (SURFACE_SIZE - 48);
    const rx = 30 + rng() * 55;
    const ry = 24 + rng() * 46;
    softBlob(ctx, cx, cy, rx, ry, '10, 16, 10', 0.32);
    softBlob(ctx, cx, cy, rx * 0.65, ry * 0.65, '32, 44, 24', 0.18);
  }
  for (let i = 0; i < 10; i++) {
    const cx = rng() * SURFACE_SIZE;
    const cy = rng() * SURFACE_SIZE;
    const r = 5 + rng() * 13;
    softBlob(ctx, cx, cy, r, r * 0.8, '30, 44, 22', 0.24);
  }
  for (let i = 0; i < 3; i++) {
    let x = 24 + rng() * (SURFACE_SIZE - 48);
    let y = 20 + rng() * (SURFACE_SIZE - 40);
    ctx.strokeStyle = 'rgba(4, 5, 7, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let seg = 0; seg < 5; seg++) {
      x += (rng() - 0.5) * 34;
      y += 8 + rng() * 18;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  return surfaceTexture(canvas);
}

/** Lantai ubin baseplate tua: 4×4 ubin dengan 2×2 stud aus, lumut di sela, dan noda. */
export function createFloorTexture(seed: number): THREE.CanvasTexture {
  const rng = createRng(seed);
  const { canvas, ctx } = makeCanvas(SURFACE_SIZE);
  const tiles = 4;
  const tileSize = SURFACE_SIZE / tiles;
  const seam = 3;

  ctx.fillStyle = 'rgb(12, 15, 20)';
  ctx.fillRect(0, 0, SURFACE_SIZE, SURFACE_SIZE);

  for (let row = 0; row < tiles; row++) {
    for (let col = 0; col < tiles; col++) {
      const shade = 64 + rng() * 20;
      const bx = col * tileSize + seam / 2;
      const by = row * tileSize + seam / 2;
      const w = tileSize - seam;
      const h = tileSize - seam;

      const grad = ctx.createLinearGradient(0, by, 0, by + h);
      grad.addColorStop(0, rgb(shade + 6, shade + 15, shade + 25));
      grad.addColorStop(1, rgb(shade - 8, shade - 2, shade + 8));
      ctx.fillStyle = grad;
      ctx.fillRect(bx, by, w, h);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.fillRect(bx, by, w, 2);
      ctx.fillRect(bx, by, 2, h);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
      ctx.fillRect(bx, by + h - 2, w, 2);
      ctx.fillRect(bx + w - 2, by, 2, h);

      const studStep = tileSize / 2;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const cx = col * tileSize + studStep * (sx + 0.5);
          const cy = row * tileSize + studStep * (sy + 0.5);
          drawStud(ctx, cx, cy, 6, 0.13, 0.22);
        }
      }
    }
  }

  // Genangan kotor, lumut di celah ubin, dan goresan.
  for (let i = 0; i < 4; i++) {
    const cx = 32 + rng() * (SURFACE_SIZE - 64);
    const cy = 32 + rng() * (SURFACE_SIZE - 64);
    const rx = 34 + rng() * 54;
    const ry = 28 + rng() * 48;
    softBlob(ctx, cx, cy, rx, ry, '8, 12, 14', 0.34);
    softBlob(ctx, cx, cy, rx * 0.6, ry * 0.6, '28, 40, 22', 0.16);
  }
  for (let i = 0; i < 14; i++) {
    const edge = Math.floor(rng() * 4) * tileSize + (rng() - 0.5) * 8;
    const along = rng() * SURFACE_SIZE;
    const r = 4 + rng() * 10;
    softBlob(ctx, edge, along, r * 1.4, r * 0.7, '28, 42, 20', 0.24);
  }
  for (let i = 0; i < 4; i++) {
    const sx = rng() * SURFACE_SIZE;
    const sy = rng() * SURFACE_SIZE;
    ctx.strokeStyle = 'rgba(4, 6, 8, 0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + (rng() - 0.5) * 50, sy + (rng() - 0.5) * 50);
    ctx.stroke();
  }

  return surfaceTexture(canvas);
}

/** Plafon panel batu gelap: 4×4 panel ber-bevel dengan stud aus, jelaga, dan retakan. */
export function createCeilingTexture(seed: number): THREE.CanvasTexture {
  const rng = createRng(seed);
  const { canvas, ctx } = makeCanvas(SURFACE_SIZE);
  const tiles = 4;
  const tileSize = SURFACE_SIZE / tiles;
  const seam = 4;

  ctx.fillStyle = 'rgb(7, 9, 13)';
  ctx.fillRect(0, 0, SURFACE_SIZE, SURFACE_SIZE);

  for (let row = 0; row < tiles; row++) {
    for (let col = 0; col < tiles; col++) {
      const shade = 32 + rng() * 12;
      const bx = col * tileSize + seam / 2;
      const by = row * tileSize + seam / 2;
      const w = tileSize - seam;
      const h = tileSize - seam;

      const grad = ctx.createLinearGradient(0, by, 0, by + h);
      grad.addColorStop(0, rgb(shade + 5, shade + 10, shade + 17));
      grad.addColorStop(1, rgb(shade - 5, shade - 2, shade + 5));
      ctx.fillStyle = grad;
      ctx.fillRect(bx, by, w, h);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.fillRect(bx, by, w, 2);
      ctx.fillRect(bx, by, 2, h);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      ctx.fillRect(bx, by + h - 2, w, 2);
      ctx.fillRect(bx + w - 2, by, 2, h);

      drawStud(ctx, bx + w / 2, by + h / 2, 6, 0.09, 0.2);
    }
  }

  // Jelaga dan rembesan air di plafon.
  for (let i = 0; i < 6; i++) {
    const cx = rng() * SURFACE_SIZE;
    const cy = rng() * SURFACE_SIZE;
    const rx = 28 + rng() * 56;
    const ry = 20 + rng() * 46;
    softBlob(ctx, cx, cy, rx, ry, rng() < 0.55 ? '3, 4, 6' : '34, 28, 20', 0.3);
  }
  for (let i = 0; i < 4; i++) {
    let x = rng() * SURFACE_SIZE;
    let y = rng() * SURFACE_SIZE;
    ctx.strokeStyle = 'rgba(2, 3, 4, 0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let seg = 0; seg < 5; seg++) {
      x += (rng() - 0.5) * 42;
      y += (rng() - 0.5) * 42;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  return surfaceTexture(canvas);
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
