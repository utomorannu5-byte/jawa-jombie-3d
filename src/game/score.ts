import type { SimState } from './types';

/** Skor akhir satu run: menang bernilai besar, membunuh zombie dan waktu memberi bonus. */
export function computeScore(state: SimState): number {
  const kills = state.zombiesKilled * 100;
  if (state.status === 'won') {
    const timeBonus = Math.max(0, Math.round(1200 - state.elapsed * 6));
    return Math.max(0, Math.round((3000 + kills + timeBonus) * state.damageMul));
  }
  const base = kills + Math.floor(state.elapsed) * 2;
  return Math.max(0, Math.round(base * state.damageMul));
}
