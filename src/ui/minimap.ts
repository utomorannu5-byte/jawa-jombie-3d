import type { SimState } from '../game/types';

export interface MinimapController {
  update(state: SimState): void;
  toggleExpanded(): void;
  dispose(): void;
}

const NORMAL_SIZE = 200;
const EXPANDED_SIZE = 380;
const PADDING = 8;

export function createMinimap(root: HTMLElement): MinimapController {
  const container = document.createElement('div');
  container.className = 'minimap';
  container.setAttribute('aria-hidden', 'true');
  container.innerHTML = `
    <div class="minimap-head">
      <span>PETA DUNGEON</span>
      <span class="minimap-toggle"><kbd>M</kbd></span>
    </div>
    <canvas></canvas>
  `;
  root.appendChild(container);

  const canvas = container.querySelector<HTMLCanvasElement>('canvas');
  if (!canvas) throw new Error('Canvas minimap tidak ditemukan');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak tersedia');

  // Di HP peta kecil dan tombol Peta hanya menampilkan/menyembunyikan.
  const touch = document.documentElement.classList.contains('touch');
  let visible = false;
  let expanded = false;
  let lastSize = 0;
  let lastDpr = 0;

  const draw = (state: SimState): void => {
    const size = touch
      ? Math.round(Math.min(130, Math.max(90, window.innerHeight * 0.27)))
      : expanded ? EXPANDED_SIZE : NORMAL_SIZE;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (size !== lastSize || dpr !== lastDpr) {
      lastSize = size;
      lastDpr = dpr;
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const maze = state.maze;
    const mapSpan = size - PADDING * 2;
    const tilePx = mapSpan / Math.max(maze.width, maze.height);
    const offsetX = (size - maze.width * tilePx) / 2;
    const offsetY = (size - maze.height * tilePx) / 2;

    ctx.fillStyle = 'rgba(6, 9, 16, 0.92)';
    ctx.fillRect(0, 0, size, size);

    // Denah: dinding gelap, lorong abu-abu, tile yang sudah dilewati biru terang.
    for (let tz = 0; tz < maze.height; tz++) {
      for (let tx = 0; tx < maze.width; tx++) {
        const idx = tz * maze.width + tx;
        if (maze.walls[idx] === 1) {
          ctx.fillStyle = '#1c2537';
        } else if (state.visited[idx] === 1) {
          ctx.fillStyle = '#38bdf8';
        } else {
          ctx.fillStyle = '#4b5b73';
        }
        ctx.fillRect(offsetX + tx * tilePx, offsetY + tz * tilePx, tilePx + 0.5, tilePx + 0.5);
      }
    }

    const toPx = (worldX: number, worldZ: number): { px: number; py: number } => ({
      px: offsetX + (worldX / maze.tileSize + maze.width / 2) * tilePx,
      py: offsetY + (worldZ / maze.tileSize + maze.height / 2) * tilePx,
    });

    // Marker pintu keluar hanya muncul setelah kunci dibawa.
    if (state.hasKey) {
      const doorPos = toPx(state.exitDoor.cellX, state.exitDoor.cellZ);
      const markerSize = Math.max(8, tilePx * 1.5);
      const pulse = 0.75 + 0.25 * Math.sin(performance.now() / 220);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.fillStyle = '#22c55e';
      ctx.strokeStyle = '#052e16';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.rect(
        doorPos.px - markerSize / 2,
        doorPos.py - markerSize / 2,
        markerSize,
        markerSize,
      );
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#052e16';
      ctx.fillRect(
        doorPos.px - markerSize * 0.16,
        doorPos.py - markerSize * 0.08,
        markerSize * 0.32,
        markerSize * 0.4,
      );
      ctx.restore();
    }

    // Panah pemain (north-up; yaw 0 menghadap ke atas peta).
    const player = toPx(state.playerX, state.playerZ);
    const arrow = Math.max(9, tilePx * 1.5);
    ctx.save();
    ctx.translate(player.px, player.py);
    ctx.rotate(-state.playerYaw);
    ctx.beginPath();
    ctx.moveTo(0, -arrow * 0.72);
    ctx.lineTo(arrow * 0.5, arrow * 0.55);
    ctx.lineTo(0, arrow * 0.25);
    ctx.lineTo(-arrow * 0.5, arrow * 0.55);
    ctx.closePath();
    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#1f1300';
    ctx.lineWidth = 1.4;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };

  return {
    update(state) {
      const show = state.hasMap;
      if (show !== visible) {
        visible = show;
        container.classList.toggle('visible', visible);
        container.setAttribute('aria-hidden', visible ? 'false' : 'true');
      }
      if (!visible) return;
      draw(state);
    },
    toggleExpanded() {
      if (!visible) return;
      if (touch) {
        container.classList.toggle('touch-hidden');
        return;
      }
      expanded = !expanded;
      container.classList.toggle('expanded', expanded);
    },
    dispose() {
      container.remove();
    },
  };
}
