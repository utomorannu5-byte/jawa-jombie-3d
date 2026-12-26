import { GameAudio } from './game/audio';
import { GameInput } from './game/input';
import { GameRenderer } from './game/renderer';
import { applyLook, createInitialState, FIXED_DT, stepSimulation } from './game/simulation';
import { createHud } from './ui/hud';

const container = document.getElementById('app');
const hud = document.getElementById('hud');
if (!container || !hud) {
  throw new Error('Elemen #app atau #hud tidak ditemukan');
}

const state = createInitialState();
const gameRenderer = new GameRenderer(container, state);
const input = new GameInput(gameRenderer.domElement);
const audio = new GameAudio();
const hudController = createHud(hud, {
  onStart: () => {
    audio.resume();
    input.requestPointerLock();
  },
  onRestart: () => window.location.reload(),
});

let lastTime = performance.now();
let accumulator = 0;
let rafId = 0;
// Simpan input sekali-tekan sampai ada sub-step fisika yang memprosesnya.
let pendingShoot = false;
let pendingInteract = false;
let pendingMelee = false;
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
  pendingToggleMap = pendingToggleMap || currentInput.toggleMap;
  applyLook(state, currentInput);

  while (accumulator >= FIXED_DT) {
    // Event sekali tekan (tembak/pisau/interaksi) hanya diproses satu sub-step.
    currentInput.shoot = pendingShoot;
    currentInput.interact = pendingInteract;
    currentInput.melee = pendingMelee;
    pendingShoot = false;
    pendingInteract = false;
    pendingMelee = false;

    stepSimulation(state, currentInput, FIXED_DT);
    currentInput.shoot = false;
    currentInput.interact = false;
    currentInput.melee = false;
    accumulator -= FIXED_DT;
  }

  const toggleMapNow = pendingToggleMap;
  pendingToggleMap = false;

  if (state.soundEvents.length > 0) {
    for (const sound of state.soundEvents) audio.play(sound);
    state.soundEvents.length = 0;
  }

  if (state.status !== 'playing' && input.isPointerLocked()) {
    document.exitPointerLock();
  }

  const locked = input.isPointerLocked();
  gameRenderer.syncAndRender(state);
  hudController.update(state, locked, toggleMapNow && locked && state.status === 'playing');
  rafId = requestAnimationFrame(frame);
}

rafId = requestAnimationFrame(frame);

window.addEventListener('beforeunload', () => {
  cancelAnimationFrame(rafId);
  input.dispose();
  hudController.dispose();
  gameRenderer.dispose();
});
