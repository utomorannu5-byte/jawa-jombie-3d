import { ZOMBIE_COUNT } from '../game/simulation';
import type { SimState } from '../game/types';
import { createMinimap } from './minimap';

export interface HudCallbacks {
  onStart: () => void;
  onRestart: () => void;
}

export interface HudController {
  update(state: SimState, locked: boolean, toggleMap?: boolean): void;
  dispose(): void;
}

function formatTime(seconds: number): string {
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60)
    .toString()
    .padStart(2, '0');
  const secs = (total % 60).toString().padStart(2, '0');
  return `${minutes}:${secs}`;
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

export function createHud(root: HTMLElement, callbacks: HudCallbacks): HudController {
  root.innerHTML = `
    <div class="hurt-vignette" data-role="hurt" aria-hidden="true"></div>
    <div class="hud-panel">
      <div class="hud-title">DUNGEON ESCAPE</div>
      <div class="hud-row"><span>Nyawa</span><strong data-role="hp">100 / 100</strong></div>
      <div class="hp-bar"><div class="hp-fill" data-role="hp-fill"></div></div>
      <div class="hud-row"><span>Amunisi</span><strong data-role="ammo">10 / 40</strong></div>
      <div class="hud-row"><span>Kunci</span><strong data-role="key">Belum</strong></div>
      <div class="hud-row"><span>Zombie</span><strong data-role="zombies">0 / 5</strong></div>
      <div class="hud-row"><span>Waktu</span><strong data-role="time">00:00</strong></div>
      <div class="hud-objective" data-role="objective">Cari kunci, lalu buka pintu keluar.</div>
    </div>
    <div class="crosshair" aria-hidden="true"></div>
    <div class="hitmarker" data-role="hitmarker" aria-hidden="true"></div>
    <div class="interact-hint" data-role="hint" hidden></div>
    <div class="toast" data-role="toast" hidden></div>
    <div class="overlay" data-role="overlay">
      <div class="overlay-card">
        <h1 data-role="ov-title">Dungeon Escape</h1>
        <p class="overlay-sub" data-role="ov-sub">Kamu terperangkap di labirin bawah tanah. Cari kunci, lalu buka pintu keluar.</p>
        <p class="overlay-cta" data-role="cta">Klik di mana saja untuk mulai</p>
        <div class="result" data-role="result" hidden>
          <div class="result-row"><span>Waktu</span><strong data-role="res-time">00:00</strong></div>
          <div class="result-row"><span>Zombie dibunuh</span><strong data-role="res-kills">0</strong></div>
          <div class="result-row"><span>Amunisi sisa</span><strong data-role="res-ammo">0</strong></div>
          <div class="result-row"><span>Kotak amunisi</span><strong data-role="res-boxes">0 / 0</strong></div>
          <div class="result-row"><span>Tembakan</span><strong data-role="res-shots">0</strong></div>
        </div>
        <div class="controls" data-role="controls">
          <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Gerak</span>
          <span><kbd>Mouse</kbd> Lihat</span>
          <span><kbd>Klik kiri</kbd> Tembak</span>
          <span><kbd>F</kbd> Pisau</span>
          <span><kbd>E</kbd> Buka pintu</span>
          <span><kbd>M</kbd> Perbesar peta</span>
          <span><kbd>Esc</kbd> Lepas mouse</span>
        </div>
      </div>
    </div>
  `;

  const minimap = createMinimap(root);

  const q = <T extends HTMLElement>(role: string): T => {
    const el = root.querySelector<T>(`[data-role="${role}"]`);
    if (!el) throw new Error(`Elemen HUD "${role}" tidak ditemukan`);
    return el;
  };

  const overlay = q('overlay');
  const title = q('ov-title');
  const sub = q('ov-sub');
  const cta = q('cta');
  const controls = q('controls');
  const result = q('result');
  const resTime = q('res-time');
  const resKills = q('res-kills');
  const resAmmo = q('res-ammo');
  const resBoxes = q('res-boxes');
  const resShots = q('res-shots');
  const hpEl = q('hp');
  const hpFill = q('hp-fill');
  const ammoEl = q('ammo');
  const keyEl = q('key');
  const zombiesEl = q('zombies');
  const timeEl = q('time');
  const objectiveEl = q('objective');
  const hintEl = q('hint');
  const toastEl = q('toast');
  const hitmarkerEl = q('hitmarker');
  const hurtEl = q('hurt');

  let started = false;
  let currentStatus: SimState['status'] = 'playing';

  const onOverlayClick = (): void => {
    if (currentStatus === 'playing') {
      callbacks.onStart();
    } else {
      callbacks.onRestart();
    }
  };
  overlay.addEventListener('click', onOverlayClick);

  const fillResult = (state: SimState): void => {
    setText(resTime, formatTime(state.elapsed));
    setText(resKills, `${state.zombiesKilled} / ${ZOMBIE_COUNT}`);
    setText(resAmmo, `${state.ammo} peluru`);
    setText(resBoxes, `${state.ammoBoxesCollected} / ${state.ammoBoxes.length}`);
    setText(resShots, `${state.shotsFired}`);
  };

  return {
    update(state, locked, toggleMap = false) {
      if (toggleMap) minimap.toggleExpanded();
      minimap.update(state);

      if (locked) started = true;
      currentStatus = state.status;

      const playing = state.status === 'playing';
      root.classList.toggle('locked', locked && playing);
      overlay.classList.toggle('hidden', locked && playing);
      overlay.classList.toggle('win', state.status === 'won');
      overlay.classList.toggle('lose', state.status === 'lost');

      if (!locked || !playing) {
        if (state.status === 'won') {
          setText(title, 'Kamu Berhasil Keluar!');
          setText(sub, 'Pintu akhirnya terbuka. Kamu meninggalkan dungeon dengan selamat.');
          setText(cta, 'Klik untuk main lagi');
          controls.hidden = true;
          result.hidden = false;
          fillResult(state);
        } else if (state.status === 'lost') {
          setText(title, 'Kamu Gugur');
          setText(sub, 'Dungeon mengalahkanmu kali ini. Coba lagi!');
          setText(cta, 'Klik untuk coba lagi');
          controls.hidden = true;
          result.hidden = false;
          fillResult(state);
        } else {
          setText(title, 'Dungeon Escape');
          setText(
            sub,
            'Kamu terperangkap di labirin bawah tanah bersama kawanan zombie. Cari kunci, lalu buka pintu keluar.',
          );
          setText(cta, started ? 'Klik untuk melanjutkan' : 'Klik di mana saja untuk mulai');
          controls.hidden = false;
          result.hidden = true;
        }
      }

      const hp = Math.max(0, Math.ceil(state.playerHp));
      const maxHp = state.playerMaxHp;
      setText(hpEl, `${hp} / ${maxHp}`);
      const hpRatio = Math.max(0, Math.min(1, state.playerHp / Math.max(1, maxHp)));
      hpFill.style.width = `${(hpRatio * 100).toFixed(1)}%`;
      hpFill.classList.toggle('warn', hpRatio <= 0.6 && hpRatio > 0.3);
      hpFill.classList.toggle('danger', hpRatio <= 0.3);
      hpEl.classList.toggle('danger-text', hpRatio <= 0.3);

      setText(ammoEl, `${state.ammo} / ${state.maxAmmo}`);
      setText(keyEl, state.hasKey ? 'Dibawa' : 'Belum');
      keyEl.classList.toggle('found', state.hasKey);

      let alive = 0;
      for (const zombie of state.zombies) if (zombie.alive) alive++;
      const killed = Math.min(ZOMBIE_COUNT, state.zombiesKilled);
      setText(zombiesEl, `${killed} / ${ZOMBIE_COUNT}`);
      zombiesEl.classList.toggle('clear', killed >= ZOMBIE_COUNT);

      setText(timeEl, formatTime(state.elapsed));

      if (state.status === 'won') {
        setText(objectiveEl, 'Kamu berhasil keluar!');
      } else if (state.status === 'lost') {
        setText(objectiveEl, 'Kamu gugur di dalam dungeon.');
      } else if (state.hasKey) {
        setText(objectiveEl, 'Kunci dibawa! Cari pintu keluar dan tekan E.');
      } else if (alive === 0) {
        setText(objectiveEl, 'Semua zombie tumbang. Cari kunci, lalu buka pintu keluar.');
      } else {
        setText(objectiveEl, 'Cari kunci, lalu buka pintu keluar. Waspadai zombie!');
      }

      const showHint = locked && playing && state.promptText.length > 0;
      hintEl.hidden = !showHint;
      if (showHint) setText(hintEl, state.promptText);

      const showToast = state.toastTimer > 0 && state.toastText.length > 0;
      toastEl.hidden = !showToast;
      if (showToast) setText(toastEl, state.toastText);

      const showHit = playing && state.hitMarker > 0;
      hitmarkerEl.classList.toggle('visible', showHit);
      hitmarkerEl.classList.toggle('head', showHit && state.hitMarkerHead);

      const hurtOpacity = playing ? Math.min(1, state.playerHurtFlash * 1.35) : 0;
      hurtEl.style.opacity = hurtOpacity.toFixed(3);
    },
    dispose() {
      overlay.removeEventListener('click', onOverlayClick);
      minimap.dispose();
      root.innerHTML = '';
      root.classList.remove('locked');
    },
  };
}
