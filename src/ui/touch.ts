import { hasLineOfSight } from '../game/maze';
import type { GameInput } from '../game/input';
import type { SimState } from '../game/types';

export const isTouchDevice = (): boolean => navigator.maxTouchPoints > 0 && window.matchMedia('(pointer: coarse)').matches;

const CSS = `
html.touch, html.touch body { overscroll-behavior:none; -webkit-user-select:none; user-select:none; -webkit-touch-callout:none; }
#touch { position:fixed; inset:0; z-index:20; touch-action:none; font:600 13px 'Oswald',sans-serif; color:#fff; }
#touch[hidden] { display:none; }
#touch .move { position:absolute; left:0; bottom:0; width:45%; height:75%; }
#touch .look { position:absolute; right:0; top:0; width:55%; height:100%; }
#touch .stick { position:absolute; width:96px; height:96px; margin:-48px; opacity:.5; border:2px solid #fff5; border-radius:50%; pointer-events:none; left:110px; top:calc(100% - 90px); }
#touch .stick i { position:absolute; left:29px; top:29px; width:34px; height:34px; border-radius:50%; background:#a6ff4d99; }
#touch button { position:absolute; width:46px; height:46px; opacity:.5; border-radius:50%; border:2px solid #fff6; background:#0008; color:#fff; font:inherit; touch-action:none; }
#touch button:active { opacity:.95; }
#touch .fire { width:70px; height:70px; right:calc(16px + env(safe-area-inset-right)); bottom:40px; background:#8a1208aa; }
#touch .reload { right:96px; bottom:14px; }
#touch .knife { right:102px; bottom:72px; }
#touch .swap { right:20px; bottom:122px; }
#touch .use { right:80px; bottom:132px; }
#touch .pause { right:16px; top:10px; width:44px; height:44px; }
#touch .map { right:70px; top:10px; width:44px; height:44px; }
html.touch #hud :is(.vital) { left:12px; top:62px; bottom:auto; width:150px; }
html.touch #hud .weapon-box { left:50%; right:auto; translate:-50% 0; bottom:8px; font-size:20px; }
html.touch #hud .controls { display:none; }
html.touch #hud .minimap { top:58px; right:calc(10px + env(safe-area-inset-right)); left:auto; bottom:auto; padding:2px; opacity:.8; }
html.touch #hud .minimap-head { display:none; }
html.touch #hud .minimap.touch-hidden { display:none; }
@media (max-height:500px) {
  html.touch #hud .screen h1 { font-size:56px; }
  html.touch #hud .screen { gap:6px; }
  html.touch #hud .screen .press { margin-top:12px; }
  html.touch #hud .overlay-card { max-height:94vh; overflow-y:auto; padding:10px 18px; }
  html.touch #hud .overlay-card h1 { font-size:34px; }
  html.touch #hud .menu-btn, html.touch #hud .overlay-cta { padding:6px; margin:5px auto; }
}
#rotate { display:none; position:fixed; inset:0; z-index:50; background:#000; color:#a6ff4d; font:24px 'Special Elite',serif; place-items:center; text-align:center; }
@media (orientation:portrait) { html.touch #rotate { display:grid; } }
`;

export function createTouchControls(input: GameInput) {
  input.enableTouch();
  document.documentElement.classList.add('touch');
  const style = document.createElement('style');
  style.textContent = CSS;
  const rotate = document.createElement('div');
  rotate.id = 'rotate';
  rotate.textContent = 'Putar HP ke posisi mendatar';
  const root = document.createElement('div');
  root.id = 'touch';
  root.hidden = true;
  root.innerHTML = '<div class="move"><div class="stick"><i></i></div></div><div class="look"></div>';
  document.head.append(style);
  document.body.append(root, rotate);
  const move = root.querySelector<HTMLElement>('.move')!;
  const look = root.querySelector<HTMLElement>('.look')!;
  const knob = root.querySelector<HTMLElement>('.stick i')!;
  let weapon: SimState['weapon'] = 'shotgun';

  /** Lacak satu jari per elemen; geser dilaporkan sebagai selisih. */
  const drag = (el: HTMLElement, start: () => void, moved: (dx: number, dy: number, x: number, y: number) => void, end: () => void): void => {
    let id: number | null = null;
    let px = 0;
    let py = 0;
    let sx = 0;
    let sy = 0;
    el.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      id = e.pointerId;
      el.setPointerCapture(id);
      px = sx = e.clientX;
      py = sy = e.clientY;
      start();
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      moved(e.clientX - px, e.clientY - py, e.clientX - sx, e.clientY - sy);
      px = e.clientX;
      py = e.clientY;
    });
    const stop = (e: PointerEvent): void => {
      if (e.pointerId !== id) return;
      id = null;
      end();
    };
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
    el.addEventListener('lostpointercapture', stop);
  };

  const steer = (x: number, y: number): void => {
    const len = Math.hypot(x, y);
    const k = len > 40 ? 40 / len : 1;
    knob.style.translate = `${x * k}px ${y * k}px`;
    input.hold('KeyW', y < -14);
    input.hold('KeyS', y > 14);
    input.hold('KeyA', x < -18);
    input.hold('KeyD', x > 18);
  };
  drag(move, () => {}, (_dx, _dy, x, y) => steer(x, y), () => steer(0, 0));
  const aim = (dx: number, dy: number): void => input.addLook(dx * 2.2, dy * 2.2);
  drag(look, () => {}, aim, () => {});

  const button = (cls: string, label: string, press: () => void, dragAim = false): void => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    root.append(b);
    drag(b, press, dragAim ? aim : () => {}, () => {});
  };
  button('fire', 'TEMBAK', () => input.tap('shoot'), true);
  button('reload', 'RELOAD', () => input.tap('reload'));
  button('knife', 'PISAU', () => input.tap('melee'));
  button('swap', 'GANTI', () => input.tap(weapon === 'shotgun' ? 'knifeSlot' : 'gunSlot'));
  button('use', 'BUKA', () => input.tap('interact'));
  button('map', 'PETA', () => input.tap('map'));
  button('pause', 'II', () => input.release());

  return {
    update(state: SimState, playing: boolean): void {
      weapon = state.weapon;
      if (root.hidden === playing) {
        root.hidden = !playing;
        if (!playing) steer(0, 0);
      }
      if (!playing) return;
      // Bantuan bidik ringan: tarik sedikit ke zombie yang dekat dengan crosshair.
      for (const z of state.zombies) {
        if (!z.alive) continue;
        const wanted = Math.atan2(state.playerX - z.x, state.playerZ - z.z);
        const diff = Math.atan2(Math.sin(wanted - state.playerYaw), Math.cos(wanted - state.playerYaw));
        if (Math.abs(diff) < 0.14 && hasLineOfSight(state.maze, state.playerX, state.playerZ, z.x, z.z)) {
          state.playerYaw += diff * 0.06;
          break;
        }
      }
    },
  };
}
