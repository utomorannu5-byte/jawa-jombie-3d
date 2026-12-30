import * as THREE from 'three';

/** Baca kecerahan tekstur albedo (0..1) sebagai peta ketinggian. */
function readHeight(source: THREE.CanvasTexture): { size: [number, number]; data: Float32Array } {
  const canvas = source.image as HTMLCanvasElement;
  const { width, height } = canvas;
  const px = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) {
    data[i] = (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) / 255;
  }
  return { size: [width, height], data };
}

function build(
  source: THREE.CanvasTexture,
  pixel: (x: number, y: number, h: (x: number, y: number) => number) => [number, number, number],
): THREE.CanvasTexture {
  const { size: [w, h], data } = readHeight(source);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(w, h);
  const at = (x: number, y: number): number => data[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      image.data.set([...pixel(x, y, at), 255], (y * w + x) * 4);
    }
  }
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = source.wrapS;
  texture.wrapT = source.wrapT;
  texture.repeat.copy(source.repeat);
  texture.anisotropy = source.anisotropy;
  return texture;
}

export function createNormalMap(source: THREE.CanvasTexture, strength: number): THREE.CanvasTexture {
  return build(source, (x, y, h) => {
    const nx = (h(x - 1, y) - h(x + 1, y)) * strength;
    // Sumbu Y tekstur terbalik terhadap baris canvas.
    const ny = (h(x, y + 1) - h(x, y - 1)) * strength;
    const len = Math.hypot(nx, ny, 1);
    return [(nx / len) * 127.5 + 127.5, (ny / len) * 127.5 + 127.5, (1 / len) * 127.5 + 127.5];
  });
}

/** Area gelap (noda, retakan) dibuat lebih licin, seperti lembap. */
export function createRoughnessMap(source: THREE.CanvasTexture, base: number): THREE.CanvasTexture {
  return build(source, (x, y, h) => {
    const v = Math.min(1, base * (0.65 + h(x, y) * 0.7)) * 255;
    return [v, v, v];
  });
}
