import type { Maze } from './maze';

export interface InputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  lookDX: number;
  lookDY: number;
  /** true sekali pada frame ketika pemain menekan klik kiri. */
  shoot: boolean;
  /** true sekali pada frame ketika pemain menekan E. */
  interact: boolean;
  /** true sekali pada frame ketika pemain menekan F (pisau). */
  melee: boolean;
  /** true sekali saat R ditekan. */
  reload: boolean;
  /** 1 = shotgun, 2 = pisau, 0 = tidak ganti. */
  slot: number;
  /** true sekali pada frame ketika pemain menekan M (perbesar peta). */
  toggleMap: boolean;
  pointerLocked: boolean;
}

export type GameStatus = 'playing' | 'won' | 'lost';

export type SoundName =
  | 'shoot'
  | 'empty'
  | 'pickupAmmo'
  | 'pickupKey'
  | 'doorLocked'
  | 'doorOpen'
  | 'pickupMap'
  | 'win'
  | 'lose'
  | 'hit'
  | 'kill'
  | 'hurt'
  | 'groan'
  | 'zombieAttack'
  | 'zombieDeath'
  | 'spit'
  | 'acidHit'
  | 'knife'
  | 'reload';

export interface AmmoBox {
  id: number;
  x: number;
  z: number;
  collected: boolean;
}

export interface AmmoDrop {
  id: number;
  x: number;
  z: number;
  amount: number;
  collected: boolean;
}

export interface KeyItem {
  x: number;
  z: number;
  collected: boolean;
}

export interface MapItem {
  x: number;
  z: number;
  collected: boolean;
}

export interface ExitDoor {
  /** Posisi panel pintu (di permukaan dinding ujung sel buntu). */
  x: number;
  z: number;
  /** Normal menghadap ke lorong (dari pintu menuju pemain). */
  normalX: number;
  normalZ: number;
  /** Pusat sel tempat pintu berada (untuk melewati obor di sel itu). */
  cellX: number;
  cellZ: number;
}

export interface Tracer {
  fromX: number;
  fromY: number;
  fromZ: number;
  toX: number;
  toY: number;
  toZ: number;
  ttl: number;
  maxTtl: number;
}

export type ImpactKind = 'spark' | 'blood' | 'acid';

export interface Impact {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  kind: ImpactKind;
  ttl: number;
  maxTtl: number;
}

export type ZombieType = 'walker' | 'runner' | 'brute' | 'spitter' | 'crawler';

export interface Zombie {
  id: number;
  type: ZombieType;
  x: number;
  z: number;
  /** Arah hadap: (sin yaw, cos yaw) = arah depan zombie. */
  yaw: number;
  hp: number;
  maxHp: number;
  radius: number;
  speed: number;
  damage: number;
  attackInterval: number;
  attackCooldown: number;
  attackAnim: number;
  hitFlash: number;
  alive: boolean;
  deathTimer: number;
  alert: boolean;
  moving: boolean;
  zigzag: boolean;
  ranged: boolean;
  growlTimer: number;
  spitCooldown: number;
  bobPhase: number;
  /** Ingatan AI: posisi terakhir pemain dan sisa waktu mencari. */
  /** Walker: anggota tubuh yang sudah putus/terluka. */
  lostArmL?: boolean;
  lostArmR?: boolean;
  lostLegL?: boolean;
  lostLegR?: boolean;
  stagger?: number;
  swell?: number;
  climb?: number;
  /** Takut suar: sisa waktu dan sumber cahaya. */
  fear?: number;
  fearX?: number;
  fearZ?: number;
  /** Arah dinding tempat crawler menempel (0,0 = atap). */
  wallX?: number;
  wallZ?: number;
  leap?: number;
  leapX?: number;
  leapZ?: number;
  windup?: number;
  weave?: number;
  weaveTimer?: number;
  stuck?: number;
  escape?: number;
  lastX?: number;
  lastZ?: number;
  memory?: number;
  /** Sphere badan & kepala (posisi y lokal, radius). */
  bodyY: number;
  bodyRadius: number;
  headY: number;
  headRadius: number;
}

export interface Projectile {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ttl: number;
}

export interface SimState {
  seed: number;
  maze: Maze;
  status: GameStatus;

  playerX: number;
  playerZ: number;
  /** Rotasi kamera terhadap sumbu Y (radian). 0 = menghadap -Z. */
  playerYaw: number;
  /** Rotasi kamera terhadap sumbu X (radian). */
  playerPitch: number;
  playerSpeed: number;
  playerRadius: number;
  playerMoving: boolean;
  bobPhase: number;

  playerHp: number;
  playerMaxHp: number;
  playerInvuln: number;
  playerHurtFlash: number;
  screenShake: number;

  /** Peluru cadangan (di luar laras). */
  ammo: number;
  clip: number;
  /** Sisa waktu reload; 0 = tidak sedang reload. */
  reloadTimer: number;
  weapon: import('./arsenal').Weapon;
  /** -1 = revolver belum ditemukan. */
  revolverAmmo: number;
  flareAmmo: number;
  loot: import('./arsenal').Loot[];
  flares: import('./arsenal').Flare[];
  switchTimer: number;
  hurtFromX: number;
  hurtFromZ: number;
  ghost: import('./ghosts').Ghost | null;
  ghostTimer: number;
  ghostBullets: number;
  /** Mode tenang: hantu tidak muncul. */
  ghostsOff: boolean;
  acidPools: { x: number; z: number; ttl: number }[];
  maxAmmo: number;
  shotCooldown: number;
  shotsFired: number;
  hasKey: boolean;

  meleeCooldown: number;
  meleeAnim: number;

  hitMarker: number;
  hitMarkerHead: boolean;

  zombies: Zombie[];
  zombiesKilled: number;
  zombieCount: number;
  damageMul: number;
  projectiles: Projectile[];
  ammoDrops: AmmoDrop[];
  flowField: Int16Array;
  flowTimer: number;
  nextEntityId: number;

  ammoBoxes: AmmoBox[];
  ammoBoxesCollected: number;
  keyItem: KeyItem;
  exitDoor: ExitDoor;

  /** Peta Tua: harus ditemukan dulu sebelum minimap muncul. */
  hasMap: boolean;
  mapItem: MapItem;
  /** Tile yang pernah dilalui pemain (indeks = tz * width + tx). */
  visited: Uint8Array;

  tracers: Tracer[];
  impacts: Impact[];

  toastText: string;
  toastTimer: number;
  promptText: string;

  soundEvents: SoundName[];
  elapsed: number;
  /** RNG simulasi (drop, variasi AI); tidak memengaruhi bentuk labirin. */
  rng: () => number;
}
