import { fireFlare, fireRevolver, placeLoot, selectWeapon, updateArsenal } from './arsenal';
import { updateGhost } from './ghosts';
import { hurtPlayer } from './combat';
import { tryFire, tryMelee, tryReload, updateReload } from './combat';
import { CLIP_SIZE, FLOW_UPDATE_INTERVAL, LOOK_SENSITIVITY, MAX_AMMO, PITCH_LIMIT, PLAYER_MAX_HP, PLAYER_RADIUS, PLAYER_SPEED } from './config';
import { DIFFICULTIES, type Difficulty } from './config';
import { buildLevel, spawnZombies } from './level';
import { collidesWithWalls, computeTileDistances, createRng, generateMaze, getOpenDirections, tileToWorld, worldToTile } from './maze';
import { type InputState, type SimState } from './types';
import { decayEffects, handlePickups, markVisited, updateDoor, updateProjectiles } from './world';
import { updateZombies } from './zombies';

// Ekspor ulang konstanta supaya renderer/HUD/main tidak perlu diubah.
export * from './config';

export function createInitialState(
  seed: number = Math.floor(Math.random() * 0xffffffff),
  difficulty: Difficulty = 'normal',
): SimState {
  const maze = generateMaze({ seed });
  const start = tileToWorld(maze, maze.startTileX, maze.startTileZ);
  const openDirs = getOpenDirections(maze, maze.startTileX, maze.startTileZ);

  let yaw = 0;
  if (openDirs.length > 0) {
    const dir = openDirs[0];
    yaw = Math.atan2(-dir.dx, -dir.dz);
  }

  const level = buildLevel(maze);
  const visited = new Uint8Array(maze.width * maze.height);
  visited[maze.startTileZ * maze.width + maze.startTileX] = 1;

  const zombieRng = createRng((seed ^ 0x5bd1e995) >>> 0);
  const { zombieCount, damageMul, startAmmo } = DIFFICULTIES[difficulty];
  const zombies = spawnZombies(maze, level, zombieRng, zombieCount);
  for (const zombie of zombies) zombie.damage = Math.round(zombie.damage * damageMul);
  const flowField = new Int16Array(maze.width * maze.height).fill(32767);

  const state: SimState = {
    seed,
    maze,
    status: 'playing',

    playerX: start.x,
    playerZ: start.z,
    playerYaw: yaw,
    playerPitch: 0,
    playerSpeed: PLAYER_SPEED,
    playerRadius: PLAYER_RADIUS,
    playerMoving: false,
    bobPhase: 0,

    playerHp: PLAYER_MAX_HP,
    playerMaxHp: PLAYER_MAX_HP,
    playerInvuln: 0,
    playerHurtFlash: 0,
    screenShake: 0,

    ammo: startAmmo - CLIP_SIZE,
    clip: CLIP_SIZE,
    reloadTimer: 0,
    weapon: 'shotgun',
    revolverAmmo: -1,
    flareAmmo: 0,
    loot: [],
    flares: [],
    switchTimer: 0,
    hurtFromX: 0,
    hurtFromZ: 0,
    ghost: null,
    ghostTimer: 35,
    ghostBullets: 0,
    ghostsOff: false,
    acidPools: [],
    maxAmmo: MAX_AMMO,
    shotCooldown: 0,
    shotsFired: 0,
    hasKey: false,

    meleeCooldown: 0,
    meleeAnim: 0,

    hitMarker: 0,
    hitMarkerHead: false,

    zombies,
    zombiesKilled: 0,
    zombieCount,
    damageMul,
    projectiles: [],
    ammoDrops: [],
    flowField,
    flowTimer: 0,
    nextEntityId: 1000,

    // Sulit: kotak amunisi lebih sedikit.
    ammoBoxes: difficulty === 'hard' ? level.ammoBoxes.slice(0, 6) : level.ammoBoxes,
    ammoBoxesCollected: 0,
    keyItem: level.keyItem,
    exitDoor: level.exitDoor,

    hasMap: false,
    mapItem: level.mapItem,
    visited,

    tracers: [],
    impacts: [],

    toastText: '',
    toastTimer: 0,
    promptText: '',

    soundEvents: [],
    elapsed: 0,
    rng: createRng((seed ^ 0x9e3779b9) >>> 0),
  };
  state.loot = placeLoot(state);
  return state;
}

/** Mouse look diterapkan sekali per frame (bukan per sub-step fisika). */
export function applyLook(state: SimState, input: InputState): void {
  if (input.lookDX === 0 && input.lookDY === 0) return;
  state.playerYaw -= input.lookDX * LOOK_SENSITIVITY;
  state.playerPitch = Math.max(
    -PITCH_LIMIT,
    Math.min(PITCH_LIMIT, state.playerPitch - input.lookDY * LOOK_SENSITIVITY),
  );
}

export function stepSimulation(state: SimState, input: InputState, dt: number): void {
  if (!input.pointerLocked || state.status !== 'playing') {
    state.playerMoving = false;
    return;
  }

  state.elapsed += dt;

  if (state.shotCooldown > 0) {
    state.shotCooldown = Math.max(0, state.shotCooldown - dt);
  }
  if (state.toastTimer > 0) {
    state.toastTimer = Math.max(0, state.toastTimer - dt);
    if (state.toastTimer === 0) state.toastText = '';
  }
  decayEffects(state, dt);

  // Flow field tile menuju pemain, diperbarui berkala.
  state.flowTimer -= dt;
  if (state.flowTimer <= 0) {
    state.flowTimer = FLOW_UPDATE_INTERVAL;
    const playerTile = worldToTile(state.maze, state.playerX, state.playerZ);
    state.flowField = computeTileDistances(state.maze, playerTile.tx, playerTile.tz);
  }

  let moveForward = 0;
  let moveRight = 0;
  if (input.forward) moveForward += 1;
  if (input.backward) moveForward -= 1;
  if (input.right) moveRight += 1;
  if (input.left) moveRight -= 1;

  const length = Math.hypot(moveForward, moveRight);
  state.playerMoving = length > 0;
  if (length > 0) {
    moveForward /= length;
    moveRight /= length;

    const sin = Math.sin(state.playerYaw);
    const cos = Math.cos(state.playerYaw);
    // Depan kamera = (-sin, -cos), kanan kamera = (cos, -sin).
    const dirX = -sin * moveForward + cos * moveRight;
    const dirZ = -cos * moveForward - sin * moveRight;
    const step = state.playerSpeed * dt;

    const nextX = state.playerX + dirX * step;
    if (!collidesWithWalls(state.maze, nextX, state.playerZ, state.playerRadius)) {
      state.playerX = nextX;
    }

    const nextZ = state.playerZ + dirZ * step;
    if (!collidesWithWalls(state.maze, state.playerX, nextZ, state.playerRadius)) {
      state.playerZ = nextZ;
    }

    state.bobPhase += dt * 9;
  }

  markVisited(state);

  let shotFired = false;
  state.switchTimer = Math.max(0, state.switchTimer - dt);
  const wanted = input.slot ? selectWeapon(state, input.slot) : state.weapon;
  if (wanted !== state.weapon) {
    state.weapon = wanted;
    state.switchTimer = 0.3;
    state.reloadTimer = 0;
  }
  updateReload(state, dt);
  updateGhost(state, dt);
  updateArsenal(state, dt);
  for (const pool of state.acidPools) {
    pool.ttl -= dt;
    if (Math.hypot(pool.x - state.playerX, pool.z - state.playerZ) < 1.3) hurtPlayer(state, 5, pool.x, pool.z);
  }
  state.acidPools = state.acidPools.filter((p) => p.ttl > 0);
  if (input.shoot && state.switchTimer === 0) {
    if (state.weapon === 'knife') tryMelee(state);
    else if (state.weapon === 'revolver') shotFired = fireRevolver(state);
    else if (state.weapon === 'flare') shotFired = fireFlare(state);
    else shotFired = tryFire(state);
  }
  if (input.melee) {
    state.reloadTimer = 0; // Pisau membatalkan reload.
    tryMelee(state);
  }
  // Reload manual (R), atau otomatis saat laras kosong.
  if (state.weapon === 'shotgun' && (input.reload || (state.clip === 0 && state.shotCooldown === 0 && !input.melee && state.meleeCooldown === 0))) {
    tryReload(state);
  }

  updateZombies(state, dt, shotFired);
  updateProjectiles(state, dt);

  if (state.status !== 'playing') {
    state.playerMoving = false;
    state.promptText = '';
    return;
  }

  handlePickups(state);
  updateDoor(state, input.interact);
}
