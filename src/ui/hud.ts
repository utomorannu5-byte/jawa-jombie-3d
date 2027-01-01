import type { Difficulty } from '../game/config';
import type { GraphicsQuality, Settings } from '../settings';
import { computeScore } from '../game/score';
import type { SimState } from '../game/types';
import { installMenu } from './menu';
import { createMinimap } from './minimap';
import { isValidUsername, leaderboard, normalizeUsername } from './leaderboard';

export interface HudCallbacks {
  onStart: () => void;
  onSettings: (patch: Partial<Settings>) => void;
}

export interface HudController {
  update(state: SimState, locked: boolean, toggleMap?: boolean): void;
  reset(): void;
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

// Cegah klik tembakan yang "kebablasan" langsung me-restart dan melewati layar hasil.
const RESTART_DELAY_MS = 1000;

export function createHud(root: HTMLElement, callbacks: HudCallbacks, settings: Settings): HudController {
  root.innerHTML = `
    <div class="hurt-vignette" data-role="hurt" aria-hidden="true"></div>
    <div class="hud-panel">
      <div class="hud-title">JAWA JOMBIE 3D</div>
      <div class="hud-row"><span>Nyawa</span><strong data-role="hp">100 / 100</strong></div>
      <div class="hp-bar"><div class="hp-fill" data-role="hp-fill"></div></div>
      <div class="hud-row"><span>Amunisi</span><strong data-role="ammo">10 / 40</strong></div>
      <div class="hud-row"><span>Kunci</span><strong data-role="key">Belum</strong></div>
      <div class="hud-row"><span>Zombie</span><strong data-role="zombies">0 / 5</strong></div>
      <div class="hud-row"><span>Waktu</span><strong data-role="time">00:00</strong></div>
      <div class="hud-objective" data-role="objective">Cari kunci, lalu buka pintu keluar.</div>
    </div>
    <div class="crosshair" data-role="crosshair" aria-hidden="true"></div>
    <div class="damage-dir" data-role="damage" hidden><i></i></div>
    <div class="weapon-box" data-role="weapon"></div>
    <style>
      #hud .damage-dir { position:absolute; left:50%; top:50%; width:0; height:0; pointer-events:none; }
      #hud .damage-dir i { position:absolute; left:-28px; top:-130px; border-left:28px solid transparent; border-right:28px solid transparent; border-bottom:26px solid #e0342b; }
      #hud .weapon-box { position:absolute; right:24px; bottom:20px; text-align:right; white-space:pre; font:700 28px/1.3 system-ui; color:#f4e7c5; text-shadow:0 2px 6px #000; }
    </style>
    <div class="hitmarker" data-role="hitmarker" aria-hidden="true"></div>
    <div class="interact-hint" data-role="hint" hidden></div>
    <div class="toast" data-role="toast" hidden></div>
    <div class="overlay" data-role="overlay">
      <div class="overlay-card">
        <h1 data-role="ov-title">Jawa Jombie 3D</h1>
        <p class="overlay-sub" data-role="ov-sub">Kamu terperangkap di labirin bawah tanah. Cari kunci, lalu buka pintu keluar.</p>
        <div class="menu-main">
          <label class="name-field">
            <span>Nama pemain</span>
            <input data-role="username" type="text" maxlength="16" autocomplete="nickname" spellcheck="false" />
          </label>
          <p class="name-hint">Isi nama dulu sebelum mulai — nama tampil di papan skor dan dinding gua.</p>
          <p class="name-warn" data-role="name-warn" hidden>Isi username dulu sebelum main (minimal 2 karakter).</p>
          <div class="top5" data-role="top5">
            <div class="top5-title">5 Peringkat Teratas</div>
            <div class="top5-rows" data-role="top5-rows"></div>
          </div>
        </div>
        <p class="overlay-cta" data-role="cta">Mulai</p>
        <div class="result" data-role="result" hidden>
          <div class="result-row"><span>Skor</span><strong data-role="res-score">0</strong></div>
          <div class="result-row"><span>Waktu</span><strong data-role="res-time">00:00</strong></div>
          <div class="result-row"><span>Zombie dibunuh</span><strong data-role="res-kills">0</strong></div>
          <div class="result-row"><span>Amunisi sisa</span><strong data-role="res-ammo">0</strong></div>
          <div class="result-row"><span>Kotak amunisi</span><strong data-role="res-boxes">0 / 0</strong></div>
          <div class="result-row"><span>Tembakan</span><strong data-role="res-shots">0</strong></div>
        </div>
        <div class="result-row best-row"><span>Rekor tercepat</span><strong data-role="best">-</strong></div>
        <div class="level-picker panel" data-role="level-picker">
          <h2 class="panel-title">Pilih Tingkat Kesulitan</h2>
          <p class="panel-note">Pilih level untuk memulai permainan baru.</p>
          <div class="level-options">
            <button type="button" class="level-option" data-level="easy"><strong>Mudah</strong><span>3 zombie · serangan ringan · amunisi awal 16</span></button>
            <button type="button" class="level-option" data-level="normal"><strong>Normal</strong><span>8 zombie · serangan normal · amunisi awal 10</span></button>
            <button type="button" class="level-option" data-level="hard"><strong>Sulit</strong><span>12 zombie · serangan berat · amunisi awal 8</span></button>
          </div>
        </div>
        <div class="settings panel" data-role="settings">
          <h2 class="panel-title">Pengaturan</h2>
          <p class="panel-note">Level dipilih saat menekan Mulai.</p>
          <div class="quality-field">
            <span class="field-label">Kualitas grafis</span>
            <div class="quality-options">
              <button type="button" class="quality-option" data-quality="low" aria-pressed="false"><strong>Rendah</strong><span>Paling ringan, tanpa bayangan &amp; bloom</span></button>
              <button type="button" class="quality-option" data-quality="medium" aria-pressed="false"><strong>Sedang</strong><span>Normal map, bloom, bayangan senter</span></button>
              <button type="button" class="quality-option" data-quality="high" aria-pressed="false"><strong>Tinggi</strong><span>Roughness map, bayangan lebih tajam, partikel lebih banyak</span></button>
            </div>
          </div>
          <label>Volume <input type="range" min="0" max="1" step="0.05" data-role="set-volume"></label>
          <label>Bisukan suara <input type="checkbox" data-role="set-muted"></label>
          <label>Sensitivitas mouse <input type="range" min="0.3" max="2.5" step="0.1" data-role="set-sensitivity"></label>
          <label>Kurangi guncangan &amp; kilatan <input type="checkbox" data-role="set-reduce"></label>
          <button type="button" data-role="new-game">Mulai Baru</button>
        </div>
        <div class="controls panel" data-role="controls">
          <h2 class="panel-title">Cara Bermain</h2>
          <p class="help-goal"><strong>Tujuan:</strong> keluar dari dungeon. Telusuri labirin, cari <b>kunci</b>, lalu buka <b>pintu keluar</b> sebelum nyawamu habis diserang zombie.</p>
          <ul class="help-notes">
            <li>Ambil <b>peta</b> yang berserakan untuk melihat rute, kunci, dan pintu keluar.</li>
            <li><b>Kotak amunisi</b> menambah peluru. Shotgun kuat dari dekat; pisau hemat peluru tetapi jangkauannya pendek.</li>
            <li>Tekan <b>E / Buka</b> untuk mengambil item atau membuka pintu keluar saat sudah membawa kunci.</li>
          </ul>
          <div class="help-device help-pc">
            <h3>Kontrol di PC / Laptop</h3>
            <div class="controls-pc">
              <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Gerak</span>
              <span><kbd>Mouse</kbd> Lihat sekeliling</span>
              <span><kbd>Klik kiri</kbd> Tembak shotgun</span>
              <span><kbd>R</kbd> Isi ulang peluru</span>
              <span><kbd>1</kbd><kbd>2</kbd> Pilih shotgun / pisau</span>
              <span><kbd>F</kbd> Tebas dengan pisau</span>
              <span><kbd>E</kbd> Ambil item / buka pintu</span>
              <span><kbd>M</kbd> Perbesar peta</span>
              <span><kbd>Esc</kbd> Lepas mouse / jeda</span>
            </div>
          </div>
          <div class="help-device help-touch">
            <h3>Kontrol di HP (Layar Sentuh)</h3>
            <div class="controls-touch">
              <span><kbd>Joystick kiri</kbd> Gerak</span>
              <span><kbd>Geser kanan</kbd> Lihat sekeliling</span>
              <span><kbd>TEMBAK</kbd> Tembak (geser untuk membidik)</span>
              <span><kbd>RELOAD</kbd> Isi ulang peluru</span>
              <span><kbd>PISAU</kbd> Tebas dengan pisau</span>
              <span><kbd>GANTI</kbd> Ganti shotgun / pisau</span>
              <span><kbd>BUKA</kbd> Ambil item / buka pintu</span>
              <span><kbd>PETA</kbd> Perbesar peta</span>
              <span><kbd>II</kbd> Jeda / lepas kendali</span>
            </div>
          </div>
        </div>
        <div class="leaderboard panel" data-role="leaderboard">
          <h2 class="panel-title">Papan Skor</h2>
          <div class="lb-head"><span>#</span><span>Pemain</span><span>Skor</span><span>Waktu</span><span>Mode</span></div>
          <div class="lb-rows" data-role="lb-rows"></div>
          <div class="lb-status" data-role="lb-status"></div>
        </div>
      </div>
    </div>
  `;

  const minimap = createMinimap(root);
  const menu = installMenu(root);

  const q = <T extends HTMLElement>(role: string): T => {
    const el = root.querySelector<T>(`[data-role="${role}"]`);
    if (!el) throw new Error(`Elemen HUD "${role}" tidak ditemukan`);
    return el;
  };

  const overlay = q('overlay');
  const title = q('ov-title');
  const sub = q('ov-sub');
  const cta = q('cta');
  const result = q('result');
  const resScore = q('res-score');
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
  const crosshairEl = q('crosshair');
  const damageEl = q('damage');
  const weaponEl = q('weapon');

  const volume = q<HTMLInputElement>('set-volume');
  const muted = q<HTMLInputElement>('set-muted');
  const sensitivity = q<HTMLInputElement>('set-sensitivity');
  const reduce = q<HTMLInputElement>('set-reduce');
  const bestEl = q('best');
  const usernameInput = q<HTMLInputElement>('username');
  const nameWarn = q('name-warn');
  const top5Rows = q('top5-rows');
  const lbRows = q('lb-rows');
  const lbStatus = q('lb-status');
  let showNameWarning = false;

  const syncNameWarning = (): void => {
    const valid = isValidUsername(usernameInput.value);
    if (valid) {
      showNameWarning = false;
      nameWarn.hidden = true;
      usernameInput.classList.remove('invalid');
      return;
    }
    nameWarn.hidden = !showNameWarning;
    usernameInput.classList.toggle('invalid', showNameWarning);
  };

  const requireName = (): boolean => {
    if (isValidUsername(usernameInput.value)) return true;
    showNameWarning = true;
    syncNameWarning();
    usernameInput.focus();
    return false;
  };

  usernameInput.value = leaderboard.getPlayerName();
  usernameInput.addEventListener('input', () => {
    leaderboard.setPlayerName(usernameInput.value);
    syncNameWarning();
  });
  usernameInput.addEventListener('blur', () => {
    const normalized = normalizeUsername(usernameInput.value);
    if (normalized !== usernameInput.value) usernameInput.value = normalized;
    leaderboard.setPlayerName(normalized);
    syncNameWarning();
  });
  usernameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      usernameInput.blur();
    }
  });

  const difficultyLabel: Record<Difficulty, string> = { easy: 'Mudah', normal: 'Normal', hard: 'Sulit' };
  const renderTop5 = (): void => {
    top5Rows.replaceChildren();
    const entries = leaderboard.getEntries().slice(0, 5);
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'top5-empty';
      empty.textContent = 'Belum ada skor.';
      top5Rows.append(empty);
      return;
    }
    entries.forEach((entry, index) => {
      const row = document.createElement('div');
      row.className = 'top5-row';
      const rank = document.createElement('span');
      rank.textContent = String(index + 1);
      const name = document.createElement('span');
      name.className = 'top5-name';
      name.textContent = entry.username;
      const score = document.createElement('span');
      score.textContent = entry.score.toLocaleString('id-ID');
      row.append(rank, name, score);
      top5Rows.append(row);
    });
  };

  const renderLeaderboard = (): void => {
    renderTop5();
    lbRows.replaceChildren();
    const entries = leaderboard.getEntries().slice(0, 20);
    if (entries.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'lb-empty';
      empty.textContent = 'Belum ada pemain. Jadilah yang pertama!';
      lbRows.append(empty);
    } else {
      entries.forEach((entry, index) => {
        const row = document.createElement('div');
        row.className = 'lb-row';
        const rank = document.createElement('span');
        rank.textContent = String(index + 1);
        const name = document.createElement('span');
        name.className = 'lb-name';
        name.textContent = entry.username;
        name.title = `${entry.username} · ${entry.won ? 'Menang' : 'Gugur'}`;
        const score = document.createElement('span');
        score.textContent = entry.score.toLocaleString('id-ID');
        const time = document.createElement('span');
        time.textContent = formatTime(entry.time);
        const mode = document.createElement('span');
        mode.textContent = difficultyLabel[entry.difficulty];
        row.append(rank, name, score, time, mode);
        lbRows.append(row);
      });
    }
    if (leaderboard.error) lbStatus.textContent = leaderboard.error;
    else if (leaderboard.backend === 'firebase') lbStatus.textContent = 'Papan skor global aktif.';
    else lbStatus.textContent = 'Mode lokal — sambungkan Firebase untuk papan skor global.';
  };
  const unsubscribeLeaderboard = leaderboard.subscribe(() => {
    renderLeaderboard();
    if (document.activeElement !== usernameInput) usernameInput.value = leaderboard.getPlayerName();
    syncNameWarning();
  });
  renderLeaderboard();
  volume.value = String(settings.volume);
  muted.checked = settings.muted;
  sensitivity.value = String(settings.sensitivity);
  reduce.checked = settings.reduceEffects;
  // Klik di panel pengaturan tidak boleh memulai permainan.
  q('settings').addEventListener('click', (event) => event.stopPropagation());
  const qualityOptions = root.querySelectorAll<HTMLElement>('.quality-option');
  const syncQuality = (): void => {
    for (const option of qualityOptions) {
      const active = option.dataset.quality === settings.quality;
      option.classList.toggle('active', active);
      option.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  };
  qualityOptions.forEach((option) => {
    option.addEventListener('click', () => {
      callbacks.onSettings({ quality: option.dataset.quality as GraphicsQuality });
      syncQuality();
    });
  });
  syncQuality();
  volume.addEventListener('input', () => callbacks.onSettings({ volume: Number(volume.value) }));
  muted.addEventListener('change', () => callbacks.onSettings({ muted: muted.checked }));
  sensitivity.addEventListener('input', () => callbacks.onSettings({ sensitivity: Number(sensitivity.value) }));
  reduce.addEventListener('change', () => callbacks.onSettings({ reduceEffects: reduce.checked }));
  const openLevelPicker = (): void => {
    if (!requireName()) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    menu.tab('level');
  };

  const chooseLevel = (level: Difficulty): void => {
    if (!requireName()) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    menu.tab('');
    callbacks.onSettings({ difficulty: level });
    callbacks.onStart();
  };

  root.querySelectorAll<HTMLElement>('.level-option').forEach((option) => {
    option.addEventListener('click', () => chooseLevel(option.dataset.level as Difficulty));
  });

  q('new-game').addEventListener('click', () => openLevelPicker());

  let started = false;
  let submitted = false;
  let currentStatus: SimState['status'] = 'playing';

  let endedAt = 0;

  const onOverlayClick = (event: Event): void => {
    // Hanya tombol Mulai/Lanjutkan yang boleh memulai permainan.
    if (!(event.target as HTMLElement).closest('[data-role=cta]')) return;
    if (currentStatus === 'playing' && started) {
      if (!requireName()) return;
      menu.tab('');
      callbacks.onStart();
    } else if (currentStatus !== 'playing') {
      if (performance.now() - endedAt >= RESTART_DELAY_MS) openLevelPicker();
    } else {
      openLevelPicker();
    }
  };
  overlay.addEventListener('click', onOverlayClick);

  const fillResult = (state: SimState): void => {
    setText(resScore, computeScore(state).toLocaleString('id-ID'));
    setText(resTime, formatTime(state.elapsed));
    setText(resKills, `${state.zombiesKilled} / ${state.zombieCount}`);
    setText(resAmmo, `${state.ammo + state.clip} peluru`);
    setText(resBoxes, `${state.ammoBoxesCollected} / ${state.ammoBoxes.length}`);
    setText(resShots, `${state.shotsFired} (terbuang ke hantu: ${state.ghostBullets})`);
  };

  return {
    update(state, locked, toggleMap = false) {
      if (toggleMap) minimap.toggleExpanded();
      minimap.update(state);

      if (locked) started = true;
      if (currentStatus === 'playing' && state.status !== 'playing') {
        endedAt = performance.now();
        if (!submitted) {
          submitted = true;
          void leaderboard.submitRun(state, settings.difficulty);
        }
      }
      currentStatus = state.status;

      const playing = state.status === 'playing';
      const hideOverlay = locked && playing;
      root.classList.toggle('locked', hideOverlay);
      overlay.classList.toggle('hidden', hideOverlay);
      // Overlay transparan tetap punya kontrol form; inert mencegah fokus keyboard
      // (Tab/Space/Enter) menyentuh pengaturan atau tombol restart saat bermain.
      overlay.inert = hideOverlay;
      overlay.setAttribute('aria-hidden', hideOverlay ? 'true' : 'false');
      if (hideOverlay && document.activeElement instanceof HTMLElement && overlay.contains(document.activeElement)) {
        document.activeElement.blur();
      }
      overlay.classList.toggle('win', state.status === 'won');
      overlay.classList.toggle('lose', state.status === 'lost');

      if (!locked || !playing) {
        const best = settings.best[settings.difficulty];
        setText(bestEl, best === undefined ? '-' : formatTime(best));
        if (state.status === 'won') {
          setText(title, 'Kamu Berhasil Keluar!');
          setText(sub, 'Pintu akhirnya terbuka. Kamu meninggalkan dungeon dengan selamat.');
          setText(cta, 'Main Lagi');
          result.hidden = false;
          fillResult(state);
        } else if (state.status === 'lost') {
          setText(title, 'Kamu Gugur');
          setText(sub, 'Dungeon mengalahkanmu kali ini. Coba lagi!');
          setText(cta, 'Coba Lagi');
          result.hidden = false;
          fillResult(state);
        } else {
          setText(title, 'Jawa Jombie');
          setText(
            sub,
            'Gua Belanda Bojong Kenyot. Cari kunci, lalu temukan pintu keluar.',
          );
          setText(cta, started ? 'Lanjutkan' : 'Mulai');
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

      setText(ammoEl, state.reloadTimer > 0 ? `Reload... | ${state.ammo}` : `${state.clip} | ${state.ammo}`);
      const knife = state.weapon === 'knife';
      const shells = '▮'.repeat(state.clip) + '▯'.repeat(Math.max(0, 2 - state.clip));
      const ammoText = state.reloadTimer > 0 ? 'RELOAD' : shells;
      setText(
        weaponEl,
        knife
          ? '2 · PISAU'
          : state.weapon === 'revolver'
            ? `3 · REVOLVER\n${state.revolverAmmo} peluru`
            : state.weapon === 'flare'
              ? `4 · PISTOL SUAR\n${state.flareAmmo} suar`
              : `1 · SHOTGUN\n${ammoText}  ${state.ammo}`,
      );
      // Crosshair melebar saat bergerak dan sesaat setelah menembak.
      const spread = knife ? 0.7 : 1.4 + (state.playerMoving ? 0.35 : 0) + Math.min(1, state.shotCooldown / 0.55) * 0.9;
      crosshairEl.style.scale = String(spread);
      damageEl.hidden = state.playerHurtFlash <= 0;
      const dx = state.hurtFromX - state.playerX;
      const dz = state.hurtFromZ - state.playerZ;
      const sin = Math.sin(state.playerYaw);
      const cos = Math.cos(state.playerYaw);
      damageEl.style.rotate = `${Math.atan2(dx * cos - dz * sin, -dx * sin - dz * cos)}rad`;
      setText(keyEl, state.hasKey ? 'Dibawa' : 'Belum');
      keyEl.classList.toggle('found', state.hasKey);

      let alive = 0;
      for (const zombie of state.zombies) if (zombie.alive) alive++;
      const killed = Math.min(state.zombieCount, state.zombiesKilled);
      setText(zombiesEl, `${killed} / ${state.zombieCount}`);
      zombiesEl.classList.toggle('clear', killed >= state.zombieCount);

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

      const showToast = playing && state.toastTimer > 0 && state.toastText.length > 0;
      toastEl.hidden = !showToast;
      if (showToast) setText(toastEl, state.toastText);

      const showHit = playing && state.hitMarker > 0;
      hitmarkerEl.classList.toggle('visible', showHit);
      hitmarkerEl.classList.toggle('head', showHit && state.hitMarkerHead);

      const hurtOpacity = playing ? Math.min(1, state.playerHurtFlash * 1.35) * (settings.reduceEffects ? 0.3 : 1) : 0;
      hurtEl.style.opacity = hurtOpacity.toFixed(3);
    },
    reset() {
      started = false;
      submitted = false;
      currentStatus = 'playing';
    },
    dispose() {
      unsubscribeLeaderboard();
      overlay.removeEventListener('click', onOverlayClick);
      menu.dispose();
      minimap.dispose();
      root.innerHTML = '';
      root.classList.remove('locked');
    },
  };
}
