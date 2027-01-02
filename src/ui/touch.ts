import { hasLineOfSight } from '../game/maze';
import type { GameInput } from '../game/input';
import type { SimState } from '../game/types';
import { TOUCH_CONTROL_IDS, type TouchControlId, type TouchLayout, type TouchPoint } from '../settings';

export const isTouchDevice = (): boolean => navigator.maxTouchPoints > 0 && window.matchMedia('(pointer: coarse)').matches;

/** Diameter visual tiap kontrol; tombol tetap, joystick memakai ring 96px di dalam area sentuh 132px. */
const CONTROL_SIZE: Record<TouchControlId, number> = { stick: 96, fire: 70, reload: 46, knife: 46, swap: 46, use: 46 };
const STICK_HIT = 132;
const EDGE = 10;
const COLLISION_GAP = 6;
/** Tinggi bar atas mode atur (top 8 + tinggi 44 + jarak 8). */
const TOOLBAR_CLEAR = 60;

const CSS = `
html.touch, html.touch body { overscroll-behavior:none; -webkit-user-select:none; user-select:none; -webkit-touch-callout:none; }
#touch { position:fixed; inset:0; z-index:20; touch-action:none; font:600 13px 'Oswald',sans-serif; color:#fff; }
#touch[hidden] { display:none; }
#touch.editing { background:#04060ad9; }
#touch .look { position:absolute; inset:0; }
#touch .stick { position:absolute; left:110px; top:calc(100% - 90px); translate:-50% -50%; width:${STICK_HIT}px; height:${STICK_HIT}px; z-index:2; touch-action:none; }
#touch .stick-ring { position:absolute; inset:18px; opacity:.5; border:2px solid #fff5; border-radius:50%; pointer-events:none; }
#touch .stick i { position:absolute; left:29px; top:29px; width:34px; height:34px; border-radius:50%; background:#a6ff4d99; }
#touch .stick-label { display:none; position:absolute; left:50%; top:calc(100% - 4px); translate:-50% 0; padding:1px 7px; border-radius:4px; background:#000c; font-size:10px; letter-spacing:1px; pointer-events:none; }
#touch.editing .stick-label { display:block; }
#touch .tc-btn { position:absolute; z-index:2; width:46px; height:46px; padding:0; opacity:.5; border-radius:50%; border:2px solid #fff6; background:#0008; color:#fff; font:inherit; touch-action:none; }
#touch .tc-btn:active { opacity:.95; }
#touch .fire { width:70px; height:70px; right:calc(16px + env(safe-area-inset-right)); bottom:40px; background:#8a1208aa; }
#touch .reload { right:96px; bottom:14px; }
#touch .knife { right:102px; bottom:72px; }
#touch .swap { right:20px; bottom:122px; }
#touch .use { right:80px; bottom:132px; }
#touch .pause { right:16px; top:10px; width:44px; height:44px; }
#touch .map { right:70px; top:10px; width:44px; height:44px; }
#touch .tc-btn[data-custom], #touch .stick[data-custom] { left:calc(var(--x) * 100%); top:calc(var(--y) * 100%); right:auto; bottom:auto; translate:-50% -50%; }
#touch.editing .fixed { opacity:.25; pointer-events:none; }
#touch.editing .stick-ring { opacity:.9; border-color:#fff; }
#touch.editing .tc-btn.t-move { opacity:.9; border-color:#fffc; }
#touch.editing .fire.t-move { background:#8a1208cc; }
#touch.editing .dragging { z-index:4; }
#touch.editing .tc-btn.blocked, #touch.editing .stick.blocked .stick-ring { border-color:#ff6b57; box-shadow:0 0 0 4px #ff6b5766; opacity:1; }
#touch .edit-bar { display:none; position:absolute; z-index:5; left:calc(10px + env(safe-area-inset-left)); right:calc(124px + env(safe-area-inset-right)); top:calc(8px + env(safe-area-inset-top)); height:44px; box-sizing:border-box; align-items:center; gap:6px; padding:0 6px 0 10px; background:#120c08f2; border:1px solid #6fae2f; border-radius:8px; box-shadow:0 4px 16px #000a; }
#touch.editing .edit-bar { display:flex; }
#touch .edit-title { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:12px; letter-spacing:.5px; color:#f1ead8; }
#touch .edit-btn { flex:none; box-sizing:border-box; height:32px; padding:0 10px; border-radius:6px; border:1px solid #6b3520; background:#1c100b; color:#f1ead8; font:600 12px 'Oswald',sans-serif; letter-spacing:.5px; text-transform:uppercase; touch-action:manipulation; }
#touch .edit-btn.save { background:#2f5a12; border-color:#a6ff4d; color:#f4ffe6; }
html.touch #hud :is(.vital) { left:12px; top:62px; bottom:auto; width:150px; }
html.touch #hud .weapon-box { left:50%; right:auto; translate:-50% 0; bottom:8px; font-size:20px; }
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

interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface DraftLayout {
  stick: TouchPoint;
  fire: TouchPoint;
  reload: TouchPoint;
  knife: TouchPoint;
  swap: TouchPoint;
  use: TouchPoint;
}

function readInsets(): Insets {
  const probe = document.createElement('div');
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);';
  document.body.append(probe);
  const cs = getComputedStyle(probe);
  const inset = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  probe.remove();
  return inset;
}

export function createTouchControls(input: GameInput, initialLayout: TouchLayout, onLayoutChange: (layout: TouchLayout) => void) {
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
  root.innerHTML =
    '<div class="look"></div><div class="stick t-move" data-control="stick" role="group" aria-label="Joystick gerak"><span class="stick-ring"><i></i></span><span class="stick-label">GERAK</span></div>';
  document.head.append(style);
  document.body.append(root, rotate);

  const look = root.querySelector<HTMLElement>('.look')!;
  const stick = root.querySelector<HTMLElement>('.stick')!;
  const knob = stick.querySelector<HTMLElement>('i')!;
  const controls = new Map<TouchControlId, HTMLElement>([['stick', stick]]);
  let editing = false;

  /** Lacak satu jari per elemen; geser dilaporkan sebagai selisih. */
  const drag = (el: HTMLElement, start: () => void, moved: (dx: number, dy: number, x: number, y: number) => void, end: () => void): void => {
    let id: number | null = null;
    let px = 0;
    let py = 0;
    let sx = 0;
    let sy = 0;
    el.addEventListener('pointerdown', (e) => {
      if (editing || id !== null) return;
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
  drag(stick, () => {}, (_dx, _dy, x, y) => steer(x, y), () => steer(0, 0));
  const aim = (dx: number, dy: number): void => input.addLook(dx * 2.2, dy * 2.2);
  drag(look, () => {}, aim, () => {});

  const button = (cls: string, label: string, press: () => void, dragAim = false, movable: TouchControlId | null = null): void => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `tc-btn ${cls}${movable ? ' t-move' : ' fixed'}`;
    b.textContent = label;
    if (movable) b.dataset.control = movable;
    root.append(b);
    if (movable) controls.set(movable, b);
    drag(b, press, dragAim ? aim : () => {}, () => {});
    if (movable) startEditDrag(b, movable);
  };

  // Tata letak: koordinat pusat relatif layar (0..1) dan penyimpanan ke Settings.
  const radius = (id: TouchControlId): number => CONTROL_SIZE[id] / 2;
  let insets = readInsets();
  let layout: TouchLayout = {};
  for (const id of TOUCH_CONTROL_IDS) {
    const point = initialLayout[id];
    if (point) layout[id] = { x: point.x, y: point.y };
  }
  let draft: DraftLayout = defaultDraft();
  let draftCleared = false;
  let playingNow = false;

  function clampPoint(id: TouchControlId, xPx: number, yPx: number, reserveToolbar: boolean): TouchPoint {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const r = radius(id);
    const minX = insets.left + EDGE + r;
    const maxX = w - insets.right - EDGE - r;
    const minY = insets.top + (reserveToolbar ? TOOLBAR_CLEAR : EDGE) + r;
    const maxY = h - insets.bottom - EDGE - r;
    const x = maxX < minX ? (minX + maxX) / 2 : Math.min(maxX, Math.max(minX, xPx));
    const y = maxY < minY ? (minY + maxY) / 2 : Math.min(maxY, Math.max(minY, yPx));
    return { x: x / w, y: y / h };
  }

  function defaultCenterPx(id: TouchControlId): TouchPoint {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    switch (id) {
      case 'stick':
        return { x: 110, y: h - 90 };
      case 'fire':
        return { x: w - insets.right - 16 - 35, y: h - 40 - 35 };
      case 'reload':
        return { x: w - 96 - 23, y: h - 14 - 23 };
      case 'knife':
        return { x: w - 102 - 23, y: h - 72 - 23 };
      case 'swap':
        return { x: w - 20 - 23, y: h - 122 - 23 };
      case 'use':
        return { x: w - 80 - 23, y: h - 132 - 23 };
    }
  }

  function defaultDraft(): DraftLayout {
    const next = {} as DraftLayout;
    for (const id of TOUCH_CONTROL_IDS) {
      const center = defaultCenterPx(id);
      next[id] = clampPoint(id, center.x, center.y, false);
    }
    return next;
  }

  function place(el: HTMLElement, point: TouchPoint): void {
    el.dataset.custom = '1';
    el.style.setProperty('--x', String(point.x));
    el.style.setProperty('--y', String(point.y));
  }

  function clearPlace(el: HTMLElement): void {
    delete el.dataset.custom;
    el.style.removeProperty('--x');
    el.style.removeProperty('--y');
  }

  function applyLayout(target: TouchLayout): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    for (const id of TOUCH_CONTROL_IDS) {
      const el = controls.get(id)!;
      const point = target[id];
      if (point) place(el, clampPoint(id, point.x * w, point.y * h, false));
      else clearPlace(el);
    }
  }

  function applyDraft(): void {
    for (const id of TOUCH_CONTROL_IDS) place(controls.get(id)!, draft[id]);
  }

  function collides(id: TouchControlId, point: TouchPoint): boolean {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const x = point.x * w;
    const y = point.y * h;
    const r = radius(id);
    for (const other of TOUCH_CONTROL_IDS) {
      if (other === id) continue;
      const op = draft[other];
      const distance = Math.hypot(x - op.x * w, y - op.y * h);
      if (distance < r + radius(other) + COLLISION_GAP) return true;
    }
    return false;
  }

  interface EditDrag {
    id: TouchControlId;
    pointerId: number;
    startX: number;
    startY: number;
    startPoint: TouchPoint;
    moved: boolean;
  }

  function startEditDrag(el: HTMLElement, controlId: TouchControlId): void {
    let active: EditDrag | null = null;
    el.addEventListener('pointerdown', (e) => {
      if (!editing || active) return;
      e.preventDefault();
      active = {
        id: controlId,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startPoint: { ...draft[controlId] },
        moved: false,
      };
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
      el.classList.remove('blocked');
    });
    el.addEventListener('pointermove', (e) => {
      if (!editing || !active || e.pointerId !== active.pointerId) return;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      const point = clampPoint(
        active.id,
        active.startPoint.x * w + (e.clientX - active.startX),
        active.startPoint.y * h + (e.clientY - active.startY),
        true,
      );
      if (point.x !== active.startPoint.x || point.y !== active.startPoint.y) active.moved = true;
      draft[active.id] = point;
      place(el, point);
      el.classList.toggle('blocked', collides(active.id, point));
    });
    const finish = (e: PointerEvent, cancelled: boolean): void => {
      if (!active || e.pointerId !== active.pointerId) return;
      const current = active;
      active = null;
      el.classList.remove('dragging', 'blocked');
      if (cancelled || collides(current.id, draft[current.id])) {
        draft[current.id] = current.startPoint;
        place(el, current.startPoint);
      } else if (current.moved) {
        draftCleared = false;
      }
    };
    el.addEventListener('pointerup', (e) => finish(e, false));
    el.addEventListener('pointercancel', (e) => finish(e, true));
    el.addEventListener('lostpointercapture', (e) => finish(e, true));
  }

  function resetDraft(): void {
    draft = defaultDraft();
    draftCleared = true;
    for (const id of TOUCH_CONTROL_IDS) {
      const el = controls.get(id)!;
      el.classList.remove('blocked', 'dragging');
      place(el, draft[id]);
    }
  }

  function closeEditor(): void {
    editing = false;
    root.classList.remove('editing');
    for (const id of TOUCH_CONTROL_IDS) controls.get(id)!.classList.remove('blocked', 'dragging');
    applyLayout(layout);
    syncVisibility();
  }

  function saveDraft(): void {
    if (draftCleared) {
      layout = {};
    } else {
      const next: TouchLayout = {};
      for (const id of TOUCH_CONTROL_IDS) {
        next[id] = { x: Number(draft[id].x.toFixed(5)), y: Number(draft[id].y.toFixed(5)) };
      }
      layout = next;
    }
    applyLayout(layout);
    onLayoutChange(layout);
    closeEditor();
  }

  function openLayoutEditor(): void {
    if (editing) return;
    insets = readInsets();
    draft = {} as DraftLayout;
    const defaults = defaultDraft();
    for (const id of TOUCH_CONTROL_IDS) {
      const point = layout[id];
      draft[id] = point
        ? clampPoint(id, point.x * window.innerWidth, point.y * window.innerHeight, true)
        : defaults[id];
    }
    draftCleared = false;
    editing = true;
    root.classList.add('editing');
    syncVisibility();
    applyDraft();
  }

  // Kontrol tetap (tidak ikut digeser).
  button('pause', 'II', () => input.release());
  button('map', 'PETA', () => input.tap('map'));
  // Kontrol yang bisa diatur pemain.
  button('fire', 'TEMBAK', () => input.tap('shoot'), true, 'fire');
  button('reload', 'RELOAD', () => input.tap('reload'), false, 'reload');
  button('knife', 'PISAU', () => input.tap('melee'), false, 'knife');
  button('swap', 'GANTI', () => input.tap('nextSlot'), false, 'swap');
  button('use', 'BUKA', () => input.tap('interact'), false, 'use');
  startEditDrag(stick, 'stick');

  const bar = document.createElement('div');
  bar.className = 'edit-bar';
  bar.innerHTML =
    '<span class="edit-title">Atur Posisi Tombol</span>' +
    '<button type="button" class="edit-btn" data-edit="reset">Reset</button>' +
    '<button type="button" class="edit-btn" data-edit="cancel">Batal</button>' +
    '<button type="button" class="edit-btn save" data-edit="save">Simpan</button>';
  root.append(bar);
  bar.querySelector<HTMLElement>('[data-edit="reset"]')!.addEventListener('click', resetDraft);
  bar.querySelector<HTMLElement>('[data-edit="cancel"]')!.addEventListener('click', () => {
    applyLayout(layout);
    closeEditor();
  });
  bar.querySelector<HTMLElement>('[data-edit="save"]')!.addEventListener('click', saveDraft);

  function syncVisibility(): void {
    const visible = playingNow || editing;
    if (root.hidden === visible) {
      root.hidden = !visible;
      if (!playingNow) steer(0, 0);
    }
  }

  window.addEventListener('resize', () => {
    insets = readInsets();
    if (editing) {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      for (const id of TOUCH_CONTROL_IDS) {
        draft[id] = clampPoint(id, draft[id].x * w, draft[id].y * h, true);
        place(controls.get(id)!, draft[id]);
      }
    } else {
      applyLayout(layout);
    }
  });

  applyLayout(layout);

  return {
    openLayoutEditor,
    update(state: SimState, playing: boolean): void {
      playingNow = playing;
      syncVisibility();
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
