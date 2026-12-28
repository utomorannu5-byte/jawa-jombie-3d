import { type SimState } from './types';

export function showToast(state: SimState, text: string, duration = 2.2): void {
  state.toastText = text;
  state.toastTimer = duration;
}
