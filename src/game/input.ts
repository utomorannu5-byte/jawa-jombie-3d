import type { InputState } from './types';

const MOVEMENT_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export class GameInput {
  private readonly pressed = new Set<string>();
  private lookDX = 0;
  private lookDY = 0;
  private shootRequested = false;
  private interactRequested = false;
  private meleeRequested = false;
  private toggleMapRequested = false;
  private reloadRequested = false;
  private slotRequested = 0;
  private locked = false;
  private touch = false;

  public enableTouch(): void {
    this.touch = true;
  }

  public hold(code: string, down: boolean): void {
    if (down) this.pressed.add(code);
    else this.pressed.delete(code);
  }

  public addLook(dx: number, dy: number): void {
    this.lookDX += dx;
    this.lookDY += dy;
  }

  public tap(action: 'shoot' | 'reload' | 'melee' | 'interact' | 'map' | 'gunSlot' | 'knifeSlot'): void {
    if (!this.locked) return;
    if (action === 'shoot') this.shootRequested = true;
    else if (action === 'reload') this.reloadRequested = true;
    else if (action === 'melee') this.meleeRequested = true;
    else if (action === 'interact') this.interactRequested = true;
    else if (action === 'map') this.toggleMapRequested = true;
    else this.slotRequested = action === 'gunSlot' ? 1 : 2;
  }

  /** Lepas kendali (jeda). Di HP tidak ada pointer lock. */
  public release(): void {
    if (this.touch) {
      this.locked = false;
      this.pressed.clear();
      this.lookDX = this.lookDY = 0;
    } else {
      document.exitPointerLock();
    }
  }

  constructor(private readonly element: HTMLElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('mousedown', this.onMouseDown);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    element.addEventListener('contextmenu', this.onContextMenu);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
      return;
    }
    if (MOVEMENT_KEYS.has(event.code)) event.preventDefault();
    if (event.repeat) return;
    this.pressed.add(event.code);
    if (this.locked && event.code === 'KeyE') {
      this.interactRequested = true;
    }
    if (this.locked && event.code === 'KeyF') {
      this.meleeRequested = true;
    }
    if (this.locked && (event.code === 'Digit1' || event.code === 'Digit2')) {
      this.slotRequested = event.code === 'Digit1' ? 1 : 2;
    }
    if (this.locked && event.code === 'KeyR') {
      this.reloadRequested = true;
    }
    if (this.locked && event.code === 'KeyM') {
      this.toggleMapRequested = true;
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.pressed.delete(event.code);
  };

  private onBlur = (): void => {
    if (this.touch) this.locked = false; // pindah aplikasi = jeda
    this.pressed.clear();
  };

  private onMouseMove = (event: MouseEvent): void => {
    if (!this.locked) return;
    this.lookDX += event.movementX;
    this.lookDY += event.movementY;
  };

  private onMouseDown = (event: MouseEvent): void => {
    if (this.touch || !this.locked || event.button !== 0) return;
    this.shootRequested = true;
  };

  private onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private onPointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.element;
    if (!this.locked) {
      this.pressed.clear();
      this.lookDX = 0;
      this.lookDY = 0;
      this.shootRequested = false;
      this.interactRequested = false;
      this.meleeRequested = false;
      this.toggleMapRequested = false;
      this.reloadRequested = false;
      this.slotRequested = 0;
    }
  };

  public requestPointerLock(): void {
    if (this.locked) return;
    if (this.touch) {
      this.locked = true;
      // Layar penuh bila didukung (Android); iPhone mengabaikannya.
      document.documentElement.requestFullscreen?.().catch(() => undefined);
      return;
    }
    try {
      const result = this.element.requestPointerLock() as unknown;
      if (result instanceof Promise) {
        result.catch(() => {
          /* browser menolak pointer lock; pemain bisa klik lagi */
        });
      }
    } catch {
      /* abaikan */
    }
  }

  public isPointerLocked(): boolean {
    return this.locked;
  }

  public read(): InputState {
    if (!this.locked) {
      return {
        forward: false,
        backward: false,
        left: false,
        right: false,
        lookDX: 0,
        lookDY: 0,
        shoot: false,
        interact: false,
        melee: false,
        toggleMap: false,
        reload: false,
        slot: 0,
        pointerLocked: false,
      };
    }

    const lookDX = this.lookDX;
    const lookDY = this.lookDY;
    const shoot = this.shootRequested;
    const interact = this.interactRequested;
    const melee = this.meleeRequested;
    const toggleMap = this.toggleMapRequested;
    const reload = this.reloadRequested;
    this.reloadRequested = false;
    const slot = this.slotRequested;
    this.slotRequested = 0;
    this.lookDX = 0;
    this.lookDY = 0;
    this.shootRequested = false;
    this.interactRequested = false;
    this.meleeRequested = false;
    this.toggleMapRequested = false;

    return {
      forward: this.pressed.has('KeyW') || this.pressed.has('ArrowUp'),
      backward: this.pressed.has('KeyS') || this.pressed.has('ArrowDown'),
      left: this.pressed.has('KeyA') || this.pressed.has('ArrowLeft'),
      right: this.pressed.has('KeyD') || this.pressed.has('ArrowRight'),
      lookDX,
      lookDY,
      shoot,
      interact,
      melee,
      toggleMap,
      reload,
      slot,
      pointerLocked: true,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('mousemove', this.onMouseMove);
    document.removeEventListener('mousedown', this.onMouseDown);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.element.removeEventListener('contextmenu', this.onContextMenu);
  }
}
