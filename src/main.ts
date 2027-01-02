import { createTouchControls, isTouchDevice } from './ui/touch';
import { GameAudio } from './game/audio';
import { GameInput } from './game/input';
import { GameRenderer } from './game/renderer';
import { applyLook, createInitialState, FIXED_DT, stepSimulation } from './game/simulation';
import { loadSettings, saveSettings } from './settings';
import { createHud } from './ui/hud';
import { leaderboard } from './ui/leaderboard';

const touchDevice = isTouchDevice();
if (touchDevice) document.documentElement.classList.add('touch');

// Menu ringkas di landing (HP) ditutup setelah memilih tautan.
document.querySelector('.lp-menu')?.addEventListener('click', (event) => {
  const menu = event.currentTarget as HTMLDetailsElement;
  if ((event.target as HTMLElement).closest('a')) menu.open = false;
});

// Game baru di-boot setelah pengunjung menekan tombol mulai di landing.
let booted = false;
function startGame(): void {
  if (booted) return;
  booted = true;
  document.getElementById('landing')?.remove();
  document.body.classList.add('playing');
  window.scrollTo(0, 0);

  const container = document.getElementById('app');
  const hud = document.getElementById('hud');
  if (!container || !hud) {
    throw new Error('Elemen #app atau #hud tidak ditemukan');
  }

  const app = container;
  const settings = loadSettings();
  const newState = () => createInitialState(undefined, settings.difficulty);
  let state = newState();
  void leaderboard.init();
  let gameRenderer = new GameRenderer(app, state, settings.quality, touchDevice);
  gameRenderer.reduceEffects = settings.reduceEffects;
  gameRenderer.setGraffitiNames(leaderboard.getNames());
  leaderboard.subscribe(() => gameRenderer.setGraffitiNames(leaderboard.getNames()));
  void document.fonts?.ready.then(() => gameRenderer.setGraffitiNames(leaderboard.getNames(), true));
  const input = new GameInput(app);
  const touch = touchDevice
    ? createTouchControls(input, settings.touchLayout, (touchLayout) => {
        settings.touchLayout = touchLayout;
        saveSettings(settings);
      })
    : null;
  const audio = new GameAudio();
  audio.setVolume(settings.volume);
  audio.setMuted(settings.muted);
  audio.setReduceEffects(settings.reduceEffects);

  function newGame(): void {
    audio.stopAll();
    gameRenderer.dispose();
    state = newState();
    gameRenderer = new GameRenderer(app, state, settings.quality, touchDevice);
    gameRenderer.reduceEffects = settings.reduceEffects;
    gameRenderer.setGraffitiNames(leaderboard.getNames());
    accumulator = 0;
    pendingShoot = pendingInteract = pendingMelee = pendingReload = pendingToggleMap = false;
    hudController.reset();
  }

  const hudController = createHud(hud, {
    onStart: () => {
      audio.resume();
      void leaderboard.recordStart(settings.difficulty);
      input.requestPointerLock();
    },
    onSettings: (patch) => {
      Object.assign(settings, patch);
      saveSettings(settings);
      audio.setVolume(settings.volume);
      audio.setMuted(settings.muted);
      audio.setReduceEffects(settings.reduceEffects);
      gameRenderer.reduceEffects = settings.reduceEffects;
      if (patch.quality) gameRenderer.setQuality(settings.quality);
      if (patch.difficulty) newGame();
    },
    onEditTouchLayout: () => touch?.openLayoutEditor(),
  }, settings);

  let lastTime = performance.now();
  let lastMenuRender = 0;
  let accumulator = 0;
  let rafId = 0;
  // Simpan input sekali-tekan sampai ada sub-step fisika yang memprosesnya.
  let pendingShoot = false;
  let pendingInteract = false;
  let pendingMelee = false;
  let pendingReload = false;
  let pendingSlot = 0;
  let pendingToggleMap = false;

  function frame(now: number): void {
    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    const clampedDt = Math.min(rawDt, 0.05);
    accumulator += clampedDt;

    const currentInput = input.read();
    pendingShoot = pendingShoot || currentInput.shoot;
    pendingInteract = pendingInteract || currentInput.interact;
    pendingMelee = pendingMelee || currentInput.melee;
    pendingReload = pendingReload || currentInput.reload;
    pendingSlot = currentInput.slot || pendingSlot;
    pendingToggleMap = pendingToggleMap || currentInput.toggleMap;
    currentInput.lookDX *= settings.sensitivity;
    currentInput.lookDY *= settings.sensitivity;
    applyLook(state, currentInput);

    while (accumulator >= FIXED_DT) {
      // Event sekali tekan (tembak/pisau/interaksi) hanya diproses satu sub-step.
      currentInput.shoot = pendingShoot;
      currentInput.interact = pendingInteract;
      currentInput.melee = pendingMelee;
      currentInput.reload = pendingReload;
      currentInput.slot = pendingSlot;
      pendingShoot = false;
      pendingInteract = false;
      pendingMelee = false;
      pendingReload = false;
      pendingSlot = 0;

      stepSimulation(state, currentInput, FIXED_DT);
      currentInput.shoot = false;
      currentInput.interact = false;
      currentInput.melee = false;
      currentInput.reload = false;
      currentInput.slot = 0;
      accumulator -= FIXED_DT;
    }

    const toggleMapNow = pendingToggleMap;
    pendingToggleMap = false;

    const best = settings.best[settings.difficulty];
    if (state.status === 'won' && (best === undefined || state.elapsed < best)) {
      settings.best[settings.difficulty] = state.elapsed;
      saveSettings(settings);
    }

    if (state.soundEvents.length > 0) {
      for (const sound of state.soundEvents) audio.play(sound);
      state.soundEvents.length = 0;
    }

    if (state.status !== 'playing' && input.isPointerLocked()) {
      input.release();
    }

    const locked = input.isPointerLocked();
    touch?.update(state, locked && state.status === 'playing');
    const moving =
      locked &&
      state.status === 'playing' &&
      (currentInput.forward || currentInput.backward || currentInput.left || currentInput.right);
    audio.update(clampedDt, moving, state.playerHp / Math.max(1, state.playerMaxHp));
    if (locked && state.status === 'playing') audio.updateWorld(clampedDt, state);
    else audio.calm();
    // Di menu/jeda cukup ~8 fps.
    if (locked || now - lastMenuRender > 120) {
      lastMenuRender = now;
      gameRenderer.syncAndRender(state);
    }
    hudController.update(state, locked, toggleMapNow && locked && state.status === 'playing');
    rafId = requestAnimationFrame(frame);
  }

  rafId = requestAnimationFrame(frame);

  window.addEventListener('beforeunload', () => {
    cancelAnimationFrame(rafId);
    input.dispose();
    hudController.dispose();
    audio.dispose();
    gameRenderer.dispose();
  });
}

document.querySelectorAll<HTMLElement>('[data-start]').forEach((button) => {
  button.addEventListener('click', startGame);
});
