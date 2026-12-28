import * as THREE from 'three';
import { createRng, getDeadEndCells, tileToWorld, type Maze } from './maze';
import { DEATH_ANIM_TIME, EYE_HEIGHT, FIRE_COOLDOWN } from './simulation';
import type { SimState, ZombieType } from './types';

const MAX_TORCH_LIGHTS = 10;
const MAX_TRACERS = 48;
const MAX_IMPACTS = 16;
const MELEE_ANIM_TIME = 0.26;
const FOG_COLOR = 0x05060a;

interface Torch {
  light: THREE.PointLight | null;
  baseIntensity: number;
  phase: number;
  flame: THREE.Mesh;
}

interface AmmoVisual {
  group: THREE.Group;
  glow: THREE.Sprite;
}

interface DoorVisual {
  slabMat: THREE.MeshStandardMaterial;
  glow: THREE.Sprite;
  light: THREE.PointLight;
}

interface ZombieMat {
  mat: THREE.MeshStandardMaterial;
  emissive: number;
  emissiveIntensity: number;
  glow: boolean;
}

interface ZombieVisual {
  group: THREE.Group;
  rig: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armBaseL: number;
  armBaseR: number;
  mats: ZombieMat[];
  lean: number;
  phase: number;
}

interface ProjectileVisual {
  group: THREE.Group;
  core: THREE.Mesh;
  glow: THREE.Sprite;
}

interface DropVisual {
  group: THREE.Group;
  glow: THREE.Sprite;
}

function createStoneTexture(seed: number, rows: number, bricksPerRow: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak tersedia');

  const rng = createRng(seed);
  ctx.fillStyle = '#121318';
  ctx.fillRect(0, 0, size, size);

  const rowHeight = size / rows;
  const brickWidth = size / bricksPerRow;

  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 0 ? 0 : -brickWidth / 2;
    const shades: number[] = [];
    for (let i = 0; i < bricksPerRow; i++) {
      shades.push(62 + Math.floor(rng() * 38));
    }
    for (let col = -1; col <= bricksPerRow; col++) {
      const x = col * brickWidth + offset;
      const y = row * rowHeight;
      const shade = shades[((col % bricksPerRow) + bricksPerRow) % bricksPerRow];
      ctx.fillStyle = `rgb(${shade + 6}, ${shade + 2}, ${shade - 3})`;
      ctx.fillRect(x + 2, y + 2, brickWidth - 4, rowHeight - 4);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.fillRect(x + 2, y + 2, brickWidth - 4, 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
      ctx.fillRect(x + 2, y + rowHeight - 4, brickWidth - 4, 2);
    }
  }

  for (let i = 0; i < 260; i++) {
    const x = Math.floor(rng() * size);
    const y = Math.floor(rng() * size);
    const dark = rng() < 0.6;
    ctx.fillStyle = dark ? 'rgba(0, 0, 0, 0.18)' : 'rgba(255, 255, 255, 0.05)';
    ctx.fillRect(x, y, 2 + Math.floor(rng() * 3), 1 + Math.floor(rng() * 2));
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createGlowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak tersedia');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.35, 'rgba(255, 255, 255, 0.55)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Warna dinding berbeda per kuadran labirin sebagai patokan arah. */
function quadrantTint(x: number, z: number, variation: number): THREE.Color {
  let r = 1;
  let g = 1;
  let b = 1;
  if (x >= 0 && z >= 0) {
    r = 1.0;
    g = 0.93;
    b = 0.8;
  } else if (x < 0 && z >= 0) {
    r = 0.8;
    g = 0.92;
    b = 1.0;
  } else if (x < 0 && z < 0) {
    r = 0.82;
    g = 1.0;
    b = 0.84;
  } else {
    r = 1.0;
    g = 0.82;
    b = 0.82;
  }
  return new THREE.Color(r * variation, g * variation, b * variation);
}

export class GameRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly torches: Torch[] = [];

  private readonly glowTexture: THREE.CanvasTexture;
  private readonly ammoVisuals = new Map<number, AmmoVisual>();
  private readonly keyGroup: THREE.Group;
  private readonly mapGroup: THREE.Group;
  private readonly doorVisual: DoorVisual;

  private readonly gunGroup: THREE.Group;
  private readonly gunBase = new THREE.Vector3(0.27, -0.23, -0.5);
  private readonly muzzleFlash: THREE.Sprite;
  private readonly muzzleLight: THREE.PointLight;

  private readonly tracerLines: THREE.LineSegments;
  private readonly tracerPositions: Float32Array;
  private readonly impactSprites: THREE.Sprite[] = [];

  private readonly zombieVisuals = new Map<number, ZombieVisual>();
  private readonly projectileVisuals = new Map<number, ProjectileVisual>();
  private readonly dropVisuals = new Map<number, DropVisual>();
  private readonly knifeGroup: THREE.Group;

  public reduceEffects = false;

  constructor(container: HTMLElement, state: SimState) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(FOG_COLOR);
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, 0.036);

    this.camera = new THREE.PerspectiveCamera(
      75,
      container.clientWidth / Math.max(container.clientHeight, 1),
      0.05,
      150,
    );
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.glowTexture = createGlowTexture();

    // Cahaya lingkungan sangat redup: suasana gelap, sisanya dari senter & obor.
    this.scene.add(new THREE.HemisphereLight(0x5d6f96, 0x0b0b12, 0.38));

    // Senter yang menempel di kamera.
    const flashlight = new THREE.SpotLight(0xfff2d8, 48, 32, 0.52, 0.6, 1.3);
    flashlight.position.set(0.18, -0.16, 0.05);
    flashlight.target.position.set(0, 0, -1);
    this.camera.add(flashlight, flashlight.target);

    const nearGlow = new THREE.PointLight(0xc9d8ff, 1.4, 6, 1.6);
    nearGlow.position.set(0, 0.1, -0.2);
    this.camera.add(nearGlow);

    this.buildDungeon(state.maze);
    this.buildTorches(state);

    // Objek gameplay
    this.buildAmmoBoxes(state);
    this.keyGroup = this.buildKey(state);
    this.mapGroup = this.buildMapScroll(state);
    this.doorVisual = this.buildDoor(state).visual;

    // Efek tembakan
    const gun = this.buildGun();
    this.gunGroup = gun.group;
    this.muzzleFlash = gun.muzzleFlash;
    this.muzzleLight = gun.muzzleLight;
    this.camera.add(this.gunGroup);
    this.camera.add(this.muzzleLight);
    this.knifeGroup = this.buildKnife();
    this.camera.add(this.knifeGroup);

    this.tracerPositions = new Float32Array(MAX_TRACERS * 6);
    const tracerGeo = new THREE.BufferGeometry();
    const positionAttr = new THREE.BufferAttribute(this.tracerPositions, 3);
    positionAttr.setUsage(THREE.DynamicDrawUsage);
    tracerGeo.setAttribute('position', positionAttr);
    tracerGeo.setDrawRange(0, 0);
    this.tracerLines = new THREE.LineSegments(
      tracerGeo,
      new THREE.LineBasicMaterial({
        color: 0xffd166,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.tracerLines.frustumCulled = false;
    this.scene.add(this.tracerLines);

    this.buildImpactPool();

    window.addEventListener('resize', this.onResize);
  }

  public get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  private onResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    const width = parent.clientWidth;
    const height = Math.max(parent.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private createGlowSprite(color: number, scaleX: number, scaleY: number, opacity: number): THREE.Sprite {
    const material = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(scaleX, scaleY, 1);
    return sprite;
  }

  private buildDungeon(maze: Maze): void {
    const wallTexture = createStoneTexture((maze.seed ^ 0x9e3779b9) >>> 0, 8, 4);
    const floorTexture = createStoneTexture((maze.seed ^ 0x51ed270b) >>> 0, 6, 4);

    const wallGeo = new THREE.BoxGeometry(maze.tileSize, maze.wallHeight, maze.tileSize);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTexture,
      roughness: 0.95,
      metalness: 0.02,
    });

    let wallCount = 0;
    for (let i = 0; i < maze.walls.length; i++) {
      if (maze.walls[i] === 1) wallCount++;
    }

    const wallMesh = new THREE.InstancedMesh(wallGeo, wallMat, wallCount);
    wallMesh.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const tintRng = createRng((maze.seed ^ 0x2545f491) >>> 0);
    let instance = 0;

    for (let tz = 0; tz < maze.height; tz++) {
      for (let tx = 0; tx < maze.width; tx++) {
        if (maze.walls[tz * maze.width + tx] !== 1) continue;
        const world = tileToWorld(maze, tx, tz);
        dummy.position.set(world.x, maze.wallHeight / 2, world.z);
        dummy.updateMatrix();
        wallMesh.setMatrixAt(instance, dummy.matrix);
        wallMesh.setColorAt(instance, quadrantTint(world.x, world.z, 0.84 + tintRng() * 0.14));
        instance++;
      }
    }
    wallMesh.instanceMatrix.needsUpdate = true;
    if (wallMesh.instanceColor) wallMesh.instanceColor.needsUpdate = true;
    this.scene.add(wallMesh);

    const worldSize = maze.width * maze.tileSize;

    floorTexture.repeat.set(maze.width, maze.height);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(worldSize, worldSize),
      new THREE.MeshStandardMaterial({ map: floorTexture, roughness: 0.96, metalness: 0 }),
    );
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);

    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(worldSize, worldSize),
      new THREE.MeshStandardMaterial({ color: 0x15161f, roughness: 1 }),
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = maze.wallHeight;
    this.scene.add(ceiling);
  }

  private buildTorches(state: SimState): void {
    const maze = state.maze;
    const deadEnds = getDeadEndCells(maze);

    const poleGeo = new THREE.CylinderGeometry(0.045, 0.07, 1.55, 6);
    const cupGeo = new THREE.CylinderGeometry(0.17, 0.09, 0.22, 8);
    const flameGeo = new THREE.ConeGeometry(0.15, 0.45, 8);
    const coreGeo = new THREE.SphereGeometry(0.07, 6, 6);

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2b2118, roughness: 0.7, metalness: 0.5 });
    const cupMat = new THREE.MeshStandardMaterial({ color: 0x3a2c1d, roughness: 0.55, metalness: 0.6 });
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xff9a3c, toneMapped: false });
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffe9a8, toneMapped: false });

    for (const cell of deadEnds) {
      const center = tileToWorld(maze, cell.tx, cell.tz);

      // Sel pintu keluar tidak diberi obor (pintunya sendiri yang menjadi penanda).
      if (
        Math.abs(center.x - state.exitDoor.cellX) < 0.01 &&
        Math.abs(center.z - state.exitDoor.cellZ) < 0.01
      ) {
        continue;
      }

      const offset = maze.tileSize / 2 - 0.32;
      const x = center.x + cell.wallDir.dx * offset;
      const z = center.z + cell.wallDir.dz * offset;

      const group = new THREE.Group();
      group.position.set(x, 0, z);

      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = 0.775;
      const cup = new THREE.Mesh(cupGeo, cupMat);
      cup.position.y = 1.6;
      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.position.y = 1.95;
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.position.y = 1.82;
      group.add(pole, cup, flame, core);
      this.scene.add(group);

      const torchIndex = this.torches.length;
      let light: THREE.PointLight | null = null;
      const baseIntensity = 16;
      if (torchIndex < MAX_TORCH_LIGHTS) {
        light = new THREE.PointLight(0xff9d45, baseIntensity, 16, 1.8);
        light.position.set(x, 2.2, z);
        this.scene.add(light);
      }

      this.torches.push({ light, baseIntensity, phase: torchIndex * 1.7, flame });
    }
  }

  private buildAmmoBoxes(state: SimState): void {
    const bodyGeo = new THREE.BoxGeometry(0.5, 0.34, 0.36);
    const bandGeo = new THREE.BoxGeometry(0.52, 0.09, 0.38);
    const lidGeo = new THREE.BoxGeometry(0.54, 0.06, 0.4);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x7a4a21, roughness: 0.75, metalness: 0.1 });
    const bandMat = new THREE.MeshStandardMaterial({
      color: 0xd9a321,
      roughness: 0.4,
      metalness: 0.6,
      emissive: 0x6b4a00,
      emissiveIntensity: 0.9,
    });

    for (const box of state.ammoBoxes) {
      const group = new THREE.Group();
      group.position.set(box.x, 0.32, box.z);

      const body = new THREE.Mesh(bodyGeo, bodyMat);
      const band = new THREE.Mesh(bandGeo, bandMat);
      const lid = new THREE.Mesh(lidGeo, bodyMat);
      lid.position.y = 0.17;
      const glow = this.createGlowSprite(0xffcc55, 1.15, 1.15, 0.32);
      glow.position.y = 0.12;
      group.add(body, band, lid, glow);

      this.scene.add(group);
      this.ammoVisuals.set(box.id, { group, glow });
    }
  }

  private buildKey(state: SimState): THREE.Group {
    const gold = new THREE.MeshStandardMaterial({
      color: 0xffcc33,
      metalness: 0.85,
      roughness: 0.25,
      emissive: 0x7a5200,
      emissiveIntensity: 0.9,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.045, 8, 18), gold);
    ring.position.x = -0.22;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.5, 8), gold);
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = 0.12;
    const toothA = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.05), gold);
    toothA.position.set(0.3, -0.09, 0);
    const toothB = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.05), gold);
    toothB.position.set(0.19, -0.07, 0);

    const glow = this.createGlowSprite(0xffd24d, 1.6, 1.6, 0.5);

    const group = new THREE.Group();
    group.add(ring, shaft, toothA, toothB, glow);
    group.position.set(state.keyItem.x, 1.05, state.keyItem.z);
    this.scene.add(group);
    return group;
  }

  private buildMapScroll(state: SimState): THREE.Group {
    const parchment = new THREE.MeshStandardMaterial({
      color: 0xf1e0b0,
      roughness: 0.85,
      metalness: 0,
      emissive: 0x5c4a22,
      emissiveIntensity: 0.55,
    });
    const ribbonMat = new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      roughness: 0.5,
      metalness: 0.2,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.4,
    });

    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.46, 14), parchment);
    roll.rotation.z = Math.PI / 2;
    const innerRoll = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.5, 10), parchment);
    innerRoll.rotation.z = Math.PI / 2;
    innerRoll.position.set(0, 0.07, 0.03);

    const ribbon = new THREE.Mesh(new THREE.TorusGeometry(0.092, 0.022, 8, 18), ribbonMat);
    ribbon.rotation.y = Math.PI / 2;
    ribbon.position.x = 0.05;
    const ribbon2 = ribbon.clone();
    ribbon2.position.x = -0.1;

    const glow = this.createGlowSprite(0x9ad7ff, 1.5, 1.5, 0.42);

    const group = new THREE.Group();
    group.add(roll, innerRoll, ribbon, ribbon2, glow);
    group.position.set(state.mapItem.x, 1.0, state.mapItem.z);
    this.scene.add(group);
    return group;
  }

  private buildDoor(state: SimState): { group: THREE.Group; visual: DoorVisual } {
    const door = state.exitDoor;
    const group = new THREE.Group();
    group.position.set(door.x, 0, door.z);
    group.rotation.y = Math.atan2(door.normalX, door.normalZ);

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x2b303c, metalness: 0.6, roughness: 0.45 });
    const slabMat = new THREE.MeshStandardMaterial({
      color: 0x2a1114,
      emissive: 0x991b1b,
      emissiveIntensity: 0.95,
      roughness: 0.5,
      metalness: 0.3,
    });
    const handleMat = new THREE.MeshStandardMaterial({ color: 0xffcc33, metalness: 0.85, roughness: 0.25 });

    const pillarGeo = new THREE.BoxGeometry(0.22, 2.8, 0.34);
    const left = new THREE.Mesh(pillarGeo, frameMat);
    left.position.set(-0.95, 1.4, 0.02);
    const right = new THREE.Mesh(pillarGeo, frameMat);
    right.position.set(0.95, 1.4, 0.02);
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.28, 0.38), frameMat);
    lintel.position.set(0, 2.66, 0.02);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(1.68, 2.52, 0.14), slabMat);
    slab.position.set(0, 1.26, 0);
    const handle = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), handleMat);
    handle.position.set(0.55, 1.25, 0.12);

    const glow = this.createGlowSprite(0xef4444, 3.4, 3.8, 0.45);
    glow.position.set(0, 1.5, 0.3);
    const light = new THREE.PointLight(0xef4444, 7, 9, 1.8);
    light.position.set(0, 1.8, 0.9);

    group.add(left, right, lintel, slab, handle, glow, light);
    this.scene.add(group);

    return { group, visual: { slabMat, glow, light } };
  }

  private buildGun(): { group: THREE.Group; muzzleFlash: THREE.Sprite; muzzleLight: THREE.PointLight } {
    // Material viewmodel: selalu tampil di atas dunia (tidak menembus dinding).
    const viewMat = (color: number, metalness: number, roughness: number): THREE.MeshStandardMaterial => {
      const mat = new THREE.MeshStandardMaterial({ color, metalness, roughness });
      mat.depthTest = false;
      mat.depthWrite = false;
      return mat;
    };
    const bodyMat = viewMat(0x3b4252, 0.5, 0.4);
    const slideMat = viewMat(0x4b5563, 0.6, 0.35);
    const barrelMat = viewMat(0x2a2f3a, 0.7, 0.3);
    const gripMat = viewMat(0x6b4a35, 0.1, 0.8);

    const addPart = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.renderOrder = 1000;
      return mesh;
    };

    const group = new THREE.Group();
    group.position.copy(this.gunBase);

    const body = addPart(new THREE.BoxGeometry(0.12, 0.15, 0.44), bodyMat, 0, 0, 0);
    const slide = addPart(new THREE.BoxGeometry(0.09, 0.05, 0.4), slideMat, 0, 0.095, -0.01);
    const barrel = addPart(new THREE.CylinderGeometry(0.03, 0.03, 0.24, 10), barrelMat, 0, 0.03, -0.32);
    barrel.rotation.x = Math.PI / 2;
    const grip = addPart(new THREE.BoxGeometry(0.1, 0.22, 0.12), gripMat, 0, -0.16, 0.14);
    grip.rotation.x = -0.25;
    const sight = addPart(new THREE.BoxGeometry(0.025, 0.03, 0.05), barrelMat, 0, 0.135, -0.17);
    group.add(body, slide, barrel, grip, sight);

    const muzzleFlash = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: 0xffc24d,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    muzzleFlash.position.set(0, 0.03, -0.52);
    muzzleFlash.scale.set(0.5, 0.5, 1);
    muzzleFlash.renderOrder = 1001;
    muzzleFlash.visible = false;
    group.add(muzzleFlash);

    const muzzleLight = new THREE.PointLight(0xffb347, 0, 14, 2);
    muzzleLight.position.set(0.27, -0.2, -0.85);

    return { group, muzzleFlash, muzzleLight };
  }

  private buildKnife(): THREE.Group {
    const viewMat = (color: number, metalness: number, roughness: number): THREE.MeshStandardMaterial => {
      const mat = new THREE.MeshStandardMaterial({ color, metalness, roughness });
      mat.depthTest = false;
      mat.depthWrite = false;
      return mat;
    };
    const bladeMat = viewMat(0xd7dde6, 0.9, 0.2);
    const handleMat = viewMat(0x2b2118, 0.1, 0.85);
    const guardMat = viewMat(0x8a7332, 0.8, 0.35);

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.renderOrder = 1002;
      return mesh;
    };

    const group = new THREE.Group();
    const handle = add(new THREE.BoxGeometry(0.055, 0.17, 0.06), handleMat, 0, 0, 0.06);
    const guard = add(new THREE.BoxGeometry(0.15, 0.03, 0.045), guardMat, 0, 0, -0.035);
    const blade = add(new THREE.BoxGeometry(0.065, 0.018, 0.34), bladeMat, 0, 0, -0.21);
    const tip = add(new THREE.ConeGeometry(0.046, 0.13, 4), bladeMat, 0, 0, -0.445);
    tip.rotation.x = -Math.PI / 2;
    tip.rotation.y = Math.PI / 4;
    group.add(handle, guard, blade, tip);
    group.position.set(-0.32, -0.34, -0.46);
    group.rotation.set(0.25, -0.5, 0.45);
    group.visible = false;
    return group;
  }

  private buildZombieVisual(type: ZombieType, phase: number): ZombieVisual {
    const mats: ZombieMat[] = [];
    const makeMat = (
      color: number,
      opts: {
        emissive?: number;
        intensity?: number;
        roughness?: number;
        metalness?: number;
        glow?: boolean;
      } = {},
    ): ZombieMat => {
      const emissive = opts.emissive ?? 0x000000;
      const emissiveIntensity = opts.intensity ?? 0;
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: opts.roughness ?? 0.85,
        metalness: opts.metalness ?? 0.04,
        emissive,
        emissiveIntensity,
      });
      const entry: ZombieMat = { mat, emissive, emissiveIntensity, glow: opts.glow ?? false };
      mats.push(entry);
      return entry;
    };

    const add = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      parent: THREE.Object3D,
      x: number,
      y: number,
      z: number,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };

    const group = new THREE.Group();
    const rig = new THREE.Group();
    group.add(rig);

    const armL = new THREE.Group();
    const armR = new THREE.Group();
    const legL = new THREE.Group();
    const legR = new THREE.Group();

    let armBase = -1.1;
    let lean = 0.05;

    if (type === 'crawler') {
      const skin = makeMat(0x71805a);
      const dark = makeMat(0x343b2b);
      const bone = makeMat(0xcfc7a4, { roughness: 0.6 });
      const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffe066, toneMapped: false });

      add(new THREE.BoxGeometry(0.46, 0.26, 0.8), skin.mat, rig, 0, 0.36, 0);
      const hump = add(new THREE.SphereGeometry(0.24, 10, 8), dark.mat, rig, 0, 0.46, -0.14);
      hump.scale.set(1, 0.7, 1.1);

      const head = new THREE.Group();
      head.position.set(0, 0.78, 0.36);
      rig.add(head);
      add(new THREE.SphereGeometry(0.2, 12, 10), skin.mat, head, 0, 0, 0);
      add(new THREE.BoxGeometry(0.2, 0.08, 0.14), dark.mat, head, 0, -0.1, 0.13);
      add(new THREE.SphereGeometry(0.034, 8, 6), eyeMat, head, -0.08, 0.04, 0.175);
      add(new THREE.SphereGeometry(0.034, 8, 6), eyeMat, head, 0.08, 0.04, 0.175);
      add(new THREE.BoxGeometry(0.52, 0.05, 0.06), bone.mat, rig, 0, 0.51, 0.16);

      armBase = 0;
      lean = 0;
    } else {
      interface Dims {
        skin: number;
        cloth: number;
        eye: number;
        torso: [number, number, number];
        torsoY: number;
        hipY: number;
        hip: [number, number, number];
        shoulderY: number;
        shoulderX: number;
        armW: number;
        armLen: number;
        hipX: number;
        legW: number;
        legLen: number;
        headY: number;
        headR: number;
        armBase: number;
        lean: number;
      }

      const table: Record<Exclude<ZombieType, 'crawler'>, Dims> = {
        walker: {
          skin: 0x7c8a63,
          cloth: 0x3d3a2e,
          eye: 0xffe9a8,
          torso: [0.62, 0.76, 0.4],
          torsoY: 1.0,
          hipY: 0.58,
          hip: [0.5, 0.24, 0.36],
          shoulderY: 1.3,
          shoulderX: 0.4,
          armW: 0.16,
          armLen: 0.66,
          hipX: 0.18,
          legW: 0.2,
          legLen: 0.56,
          headY: 1.58,
          headR: 0.24,
          armBase: -1.15,
          lean: 0.05,
        },
        runner: {
          skin: 0xa9b59b,
          cloth: 0x4a1f1f,
          eye: 0xff6b5b,
          torso: [0.42, 0.64, 0.26],
          torsoY: 0.9,
          hipY: 0.54,
          hip: [0.4, 0.2, 0.28],
          shoulderY: 1.14,
          shoulderX: 0.28,
          armW: 0.11,
          armLen: 0.64,
          hipX: 0.12,
          legW: 0.14,
          legLen: 0.52,
          headY: 1.4,
          headR: 0.21,
          armBase: -1.35,
          lean: 0.17,
        },
        brute: {
          skin: 0x6b5a4c,
          cloth: 0x2c2622,
          eye: 0xff3b30,
          torso: [1.1, 1.0, 0.76],
          torsoY: 1.15,
          hipY: 0.64,
          hip: [0.86, 0.3, 0.62],
          shoulderY: 1.48,
          shoulderX: 0.72,
          armW: 0.3,
          armLen: 0.92,
          hipX: 0.3,
          legW: 0.36,
          legLen: 0.62,
          headY: 2.02,
          headR: 0.3,
          armBase: -0.72,
          lean: 0.06,
        },
        spitter: {
          skin: 0x7c9a5e,
          cloth: 0x2f3b2a,
          eye: 0x9dff4f,
          torso: [0.54, 0.8, 0.4],
          torsoY: 0.96,
          hipY: 0.55,
          hip: [0.46, 0.22, 0.34],
          shoulderY: 1.26,
          shoulderX: 0.37,
          armW: 0.14,
          armLen: 0.7,
          hipX: 0.16,
          legW: 0.18,
          legLen: 0.55,
          headY: 1.55,
          headR: 0.23,
          armBase: -0.92,
          lean: 0.07,
        },
      };
      const d = table[type];
      armBase = d.armBase;
      lean = d.lean;

      const skin = makeMat(d.skin);
      const cloth = makeMat(d.cloth);
      const dark = makeMat(0x1a1714, { roughness: 0.95 });
      const eyeMat = new THREE.MeshBasicMaterial({ color: d.eye, toneMapped: false });

      add(new THREE.BoxGeometry(d.torso[0], d.torso[1], d.torso[2]), cloth.mat, rig, 0, d.torsoY, 0);
      add(new THREE.BoxGeometry(d.hip[0], d.hip[1], d.hip[2]), cloth.mat, rig, 0, d.hipY, 0);

      // Bahu & rompi kulit untuk brute
      if (type === 'brute') {
        add(new THREE.SphereGeometry(d.armW * 0.62, 12, 10), skin.mat, rig, -d.shoulderX, d.shoulderY + 0.05, 0);
        add(new THREE.SphereGeometry(d.armW * 0.62, 12, 10), skin.mat, rig, d.shoulderX, d.shoulderY + 0.05, 0);
        add(new THREE.BoxGeometry(d.torso[0] * 0.78, d.torso[1] * 0.34, d.torso[2] + 0.06), dark.mat, rig, 0, d.torsoY + 0.2, 0);
      }
      if (type === 'spitter') {
        const glow = makeMat(0x8be05a, { emissive: 0x39ff14, intensity: 1.35, roughness: 0.45, glow: true });
        const sac = add(new THREE.SphereGeometry(0.26, 14, 12), glow.mat, rig, 0, 1.0, 0.25);
        sac.scale.set(1, 1.1, 0.85);
        const sac2 = add(new THREE.SphereGeometry(0.13, 10, 8), glow.mat, rig, 0.14, 1.2, 0.18);
        sac2.scale.set(1, 1, 0.8);
      }

      // Kepala
      const head = new THREE.Group();
      head.position.set(0, d.headY, 0.03);
      rig.add(head);
      add(new THREE.SphereGeometry(d.headR, 14, 12), skin.mat, head, 0, 0, 0);
      add(new THREE.BoxGeometry(d.headR * 1.05, d.headR * 0.32, d.headR * 0.55), dark.mat, head, 0, -d.headR * 0.62, d.headR * 0.66);
      const eyeZ = d.headR * 0.86;
      const eyeGeo = new THREE.SphereGeometry(d.headR * 0.13, 8, 6);
      add(eyeGeo, eyeMat, head, -d.headR * 0.36, d.headR * 0.12, eyeZ);
      add(eyeGeo.clone(), eyeMat, head, d.headR * 0.36, d.headR * 0.12, eyeZ);
      if (type === 'spitter') {
        const mouthMat = makeMat(0x8be05a, { emissive: 0x39ff14, intensity: 1.6, roughness: 0.4, glow: true });
        add(new THREE.SphereGeometry(d.headR * 0.42, 10, 8), mouthMat.mat, head, 0, -d.headR * 0.28, d.headR * 0.78);
      }

      // Lengan
      const buildArm = (arm: THREE.Group, side: number): void => {
        arm.position.set(side * d.shoulderX, d.shoulderY, 0);
        add(new THREE.BoxGeometry(d.armW, d.armLen, d.armW), type === 'brute' ? skin.mat : cloth.mat, arm, 0, -d.armLen / 2, 0);
        add(new THREE.SphereGeometry(d.armW * 0.56, 10, 8), skin.mat, arm, 0, -d.armLen - d.armW * 0.2, 0);
        arm.rotation.x = d.armBase;
        rig.add(arm);
      };
      buildArm(armL, -1);
      buildArm(armR, 1);

      // Kaki
      const buildLeg = (leg: THREE.Group, side: number): void => {
        leg.position.set(side * d.hipX, d.hipY, 0);
        add(new THREE.BoxGeometry(d.legW, d.legLen, d.legW * 1.08), cloth.mat, leg, 0, -d.legLen / 2, 0);
        add(new THREE.BoxGeometry(d.legW * 1.05, 0.1, d.legW * 1.55), dark.mat, leg, 0, -d.legLen + 0.02, 0.07);
        rig.add(leg);
      };
      buildLeg(legL, -1);
      buildLeg(legR, 1);
    }

    // Untuk crawler, bangun ulang empat tungkai dengan referensi yang benar.
    if (type === 'crawler') {
      const dark = mats[1];
      const skin = mats[0];
      rig.remove(armL, armR, legL, legR);
      const limb = (x: number, z: number, target: THREE.Group): void => {
        target.position.set(x, 0.4, z);
        add(new THREE.BoxGeometry(0.1, 0.38, 0.11), dark.mat, target, 0, -0.19, 0);
        add(new THREE.BoxGeometry(0.13, 0.08, 0.18), skin.mat, target, 0, -0.38, 0.05);
        rig.add(target);
      };
      limb(-0.27, 0.24, armL);
      limb(0.27, 0.24, armR);
      limb(-0.27, -0.22, legL);
      limb(0.27, -0.22, legR);
    }

    return {
      group,
      rig,
      armL,
      armR,
      legL,
      legR,
      armBaseL: armBase,
      armBaseR: armBase,
      mats,
      lean,
      phase,
    };
  }

  private buildProjectileVisual(): ProjectileVisual {
    const group = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0x9dff4f, toneMapped: false }),
    );
    const glow = this.createGlowSprite(0x56ff2e, 0.95, 0.95, 0.8);
    group.add(core, glow);
    this.scene.add(group);
    return { group, core, glow };
  }

  private buildDropVisual(): DropVisual {
    const group = new THREE.Group();
    const brass = new THREE.MeshStandardMaterial({
      color: 0xffc83d,
      metalness: 0.85,
      roughness: 0.3,
      emissive: 0x7a5200,
      emissiveIntensity: 0.9,
    });
    const casingGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.17, 8);
    const bulletGeo = new THREE.ConeGeometry(0.035, 0.08, 8);
    const positions: Array<[number, number]> = [
      [-0.06, 0],
      [0.06, 0.02],
      [0, -0.07],
    ];
    for (const [x, z] of positions) {
      const casing = new THREE.Mesh(casingGeo, brass);
      casing.position.set(x, 0, z);
      const tip = new THREE.Mesh(bulletGeo, brass);
      tip.position.set(x, 0.125, z);
      group.add(casing, tip);
    }
    const glow = this.createGlowSprite(0xffd166, 0.9, 0.9, 0.5);
    glow.position.y = 0.08;
    group.add(glow);
    this.scene.add(group);
    return { group, glow };
  }

  /** Buang objek dari scene tanpa menyentuh tekstur bersama (glowTexture). */
  private destroyObject(root: THREE.Object3D): void {
    root.removeFromParent();
    root.traverse((object) => {
      const mesh = object as Partial<THREE.Mesh> & { material?: THREE.Material | THREE.Material[] };
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of materials) mat.dispose();
      }
    });
  }

  private buildImpactPool(): void {
    for (let i = 0; i < MAX_IMPACTS; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glowTexture,
          color: 0xffcf6e,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      sprite.visible = false;
      this.scene.add(sprite);
      this.impactSprites.push(sprite);
    }
  }

  private syncEffects(state: SimState, time: number): void {
    // Tracer peluru
    let count = 0;
    for (const tracer of state.tracers) {
      if (count >= MAX_TRACERS) break;
      const o = count * 6;
      this.tracerPositions[o] = tracer.fromX;
      this.tracerPositions[o + 1] = tracer.fromY;
      this.tracerPositions[o + 2] = tracer.fromZ;
      this.tracerPositions[o + 3] = tracer.toX;
      this.tracerPositions[o + 4] = tracer.toY;
      this.tracerPositions[o + 5] = tracer.toZ;
      count++;
    }
    const tracerGeo = this.tracerLines.geometry;
    tracerGeo.setDrawRange(0, count * 2);
    const attr = tracerGeo.getAttribute('position') as THREE.BufferAttribute;
    attr.needsUpdate = true;
    this.tracerLines.visible = count > 0;

    // Percikan impact (yang terbaru ditampilkan lebih dulu).
    const impactStart = Math.max(0, state.impacts.length - MAX_IMPACTS);
    for (let i = 0; i < MAX_IMPACTS; i++) {
      const sprite = this.impactSprites[i];
      const impact = state.impacts[impactStart + i];
      if (!impact) {
        sprite.visible = false;
        continue;
      }
      const progress = 1 - impact.ttl / impact.maxTtl;
      sprite.visible = true;
      sprite.position.set(impact.x, impact.y, impact.z);
      const mat = sprite.material as THREE.SpriteMaterial;
      let scale = 0.22 + progress * 0.42;
      if (impact.kind === 'blood') {
        mat.color.setHex(0xff2f2f);
        scale = 0.26 + progress * 0.45;
      } else if (impact.kind === 'acid') {
        mat.color.setHex(0x6dff3a);
        scale = 0.34 + progress * 0.58;
      } else {
        mat.color.setHex(0xffcf6e);
      }
      sprite.scale.set(scale, scale, 1);
      mat.opacity = Math.max(0, 1 - progress) * 0.95;
    }

    // Senjata: recoil dari sisa cooldown + sway saat berjalan
    const kick = THREE.MathUtils.clamp(state.shotCooldown / FIRE_COOLDOWN, 0, 1);
    const swayX = state.playerMoving ? Math.sin(state.bobPhase * 0.5) * 0.008 : 0;
    const swayY = state.playerMoving ? Math.abs(Math.sin(state.bobPhase)) * 0.008 : 0;
    this.gunGroup.position.set(
      this.gunBase.x + swayX,
      this.gunBase.y + swayY - kick * 0.012,
      this.gunBase.z + kick * 0.07,
    );
    this.gunGroup.rotation.x = kick * 0.24;
    this.gunGroup.rotation.z = swayX * 0.6;

    const flashActive =
      state.status === 'playing' && state.shotCooldown > FIRE_COOLDOWN - 0.055;
    this.muzzleFlash.visible = flashActive;
    if (flashActive) {
      const flashScale = 0.4 + (state.shotCooldown - (FIRE_COOLDOWN - 0.055)) * 3.5;
      this.muzzleFlash.scale.set(flashScale, flashScale, 1);
      const flashMat = this.muzzleFlash.material as THREE.SpriteMaterial;
      flashMat.rotation = (state.shotsFired * 2.399) % (Math.PI * 2);
      flashMat.opacity = 0.95;
    }
    this.muzzleLight.intensity = flashActive ? (this.reduceEffects ? 4 : 18) : 0;

    // Pisau (F): slash dari kiri bawah ke kanan.
    const knifeActive = state.status === 'playing' && state.meleeAnim > 0;
    this.knifeGroup.visible = knifeActive;
    if (knifeActive) {
      const progress = 1 - Math.min(1, Math.max(0, state.meleeAnim / MELEE_ANIM_TIME));
      const swing = Math.sin(progress * Math.PI);
      this.knifeGroup.position.set(
        -0.34 + progress * 0.58,
        -0.36 + swing * 0.26,
        -0.44 - swing * 0.14,
      );
      this.knifeGroup.rotation.set(0.3 + swing * 0.45, -0.9 + progress * 1.35, 0.55 - progress * 1.25);
    }

    // Kedipan pintu keluar
    const doorAccent = state.hasKey ? 0x22c55e : 0xef4444;
    const pulse = 0.85 + 0.15 * Math.sin(time * 3.2);
    this.doorVisual.slabMat.emissive.setHex(state.hasKey ? 0x15803d : 0x991b1b);
    this.doorVisual.slabMat.emissiveIntensity = (state.hasKey ? 1.5 : 0.95) * pulse;
    this.doorVisual.glow.material.color.setHex(doorAccent);
    this.doorVisual.glow.material.opacity = 0.45 * pulse;
    this.doorVisual.light.color.setHex(doorAccent);
    this.doorVisual.light.intensity = (state.hasKey ? 12 : 7) * pulse;

    // Kunci berputar & melayang
    this.keyGroup.visible = !state.keyItem.collected;
    if (this.keyGroup.visible) {
      this.keyGroup.position.y = 1.05 + Math.sin(time * 2.4) * 0.08;
      this.keyGroup.rotation.y = time * 1.6;
    }

    // Peta Tua berputar & melayang
    this.mapGroup.visible = !state.mapItem.collected;
    if (this.mapGroup.visible) {
      this.mapGroup.position.y = 1.0 + Math.sin(time * 2 + 1.3) * 0.08;
      this.mapGroup.rotation.y = -time * 1.2;
    }

    // Kotak amunisi
    for (const box of state.ammoBoxes) {
      const visual = this.ammoVisuals.get(box.id);
      if (!visual) continue;
      visual.group.visible = !box.collected;
      if (box.collected) continue;
      visual.group.position.y = 0.32 + Math.sin(time * 2.2 + box.id) * 0.05;
      visual.group.rotation.y = time * 0.7 + box.id * 1.3;
      visual.glow.material.opacity = 0.28 + 0.1 * Math.sin(time * 3 + box.id);
    }
  }

  private syncZombies(state: SimState, time: number): void {
    const active = new Set<number>();

    for (const zombie of state.zombies) {
      active.add(zombie.id);
      let visual = this.zombieVisuals.get(zombie.id);
      if (!visual) {
        visual = this.buildZombieVisual(zombie.type, zombie.id * 1.37);
        this.zombieVisuals.set(zombie.id, visual);
        this.scene.add(visual.group);
      }

      const group = visual.group;
      group.visible = true;
      group.position.set(zombie.x, 0, zombie.z);
      group.rotation.y = zombie.yaw;

      if (!zombie.alive) {
        const collapse = Math.min(1, Math.max(0, 1 - zombie.deathTimer / DEATH_ANIM_TIME));
        visual.rig.position.set(0, collapse * 0.1, 0);
        visual.rig.rotation.set(collapse * 1.42, 0, collapse * 0.15);
        visual.armL.rotation.set(visual.armBaseL - collapse * 0.7, 0, -0.15 - collapse * 0.5);
        visual.armR.rotation.set(visual.armBaseR - collapse * 0.7, 0, 0.15 + collapse * 0.5);
        visual.legL.rotation.x = collapse * 0.25;
        visual.legR.rotation.x = -collapse * 0.2;
        for (const entry of visual.mats) {
          entry.mat.emissive.setHex(entry.emissive);
          entry.mat.emissiveIntensity = entry.emissiveIntensity * 0.5;
        }
        continue;
      }

      const walk = zombie.moving ? Math.sin(zombie.bobPhase * 1.9) : 0;
      const bob = zombie.moving
        ? Math.abs(Math.sin(zombie.bobPhase * 1.9)) * 0.055
        : Math.sin(time * 1.8 + visual.phase) * 0.012;
      const attackProgress =
        zombie.attackAnim > 0 ? Math.min(1, Math.max(0, 1 - zombie.attackAnim / 0.38)) : 0;
      const lunge = zombie.attackAnim > 0 ? Math.sin(attackProgress * Math.PI) : 0;

      visual.rig.position.set(0, bob, lunge * 0.24);
      visual.rig.rotation.set(
        visual.lean + lunge * 0.14,
        0,
        Math.sin(time * 1.5 + visual.phase) * 0.025,
      );
      visual.legL.rotation.set(walk * 0.55, 0, 0);
      visual.legR.rotation.set(-walk * 0.55, 0, 0);
      visual.armL.rotation.set(visual.armBaseL - walk * 0.22 - lunge * 0.75, 0, -0.07 - walk * 0.05);
      visual.armR.rotation.set(visual.armBaseR + walk * 0.22 - lunge * 0.75, 0, 0.07 - walk * 0.05);

      for (const entry of visual.mats) {
        if (zombie.hitFlash > 0) {
          entry.mat.emissive.setHex(0xff2a2a);
          entry.mat.emissiveIntensity = 1.5;
        } else {
          entry.mat.emissive.setHex(entry.emissive);
          entry.mat.emissiveIntensity = entry.glow
            ? entry.emissiveIntensity * (0.82 + 0.28 * Math.sin(time * 4.2 + visual.phase))
            : entry.emissiveIntensity;
        }
      }
    }

    for (const [id, visual] of this.zombieVisuals) {
      if (active.has(id)) continue;
      this.destroyObject(visual.group);
      this.zombieVisuals.delete(id);
    }
  }

  private syncProjectiles(state: SimState, time: number): void {
    const active = new Set<number>();
    for (const projectile of state.projectiles) {
      active.add(projectile.id);
      let visual = this.projectileVisuals.get(projectile.id);
      if (!visual) {
        visual = this.buildProjectileVisual();
        this.projectileVisuals.set(projectile.id, visual);
      }
      visual.group.visible = true;
      visual.group.position.set(projectile.x, projectile.y, projectile.z);
      const pulse = 0.9 + 0.18 * Math.sin(time * 24 + projectile.id);
      visual.core.scale.setScalar(pulse);
      visual.glow.scale.set(0.95 * pulse, 0.95 * pulse, 1);
    }
    for (const [id, visual] of this.projectileVisuals) {
      if (active.has(id)) continue;
      this.destroyObject(visual.group);
      this.projectileVisuals.delete(id);
    }
  }

  private syncDrops(state: SimState, time: number): void {
    const active = new Set<number>();
    for (const drop of state.ammoDrops) {
      active.add(drop.id);
      let visual = this.dropVisuals.get(drop.id);
      if (!visual) {
        visual = this.buildDropVisual();
        this.dropVisuals.set(drop.id, visual);
      }
      visual.group.visible = true;
      visual.group.position.set(drop.x, 0.26 + Math.sin(time * 3 + drop.id) * 0.05, drop.z);
      visual.group.rotation.y = time * 1.8 + drop.id;
      visual.glow.material.opacity = 0.4 + 0.15 * Math.sin(time * 4 + drop.id);
    }
    for (const [id, visual] of this.dropVisuals) {
      if (active.has(id)) continue;
      this.destroyObject(visual.group);
      this.dropVisuals.delete(id);
    }
  }

  public syncAndRender(state: SimState): void {
    const time = performance.now() / 1000;
    const bob = state.playerMoving ? Math.sin(state.bobPhase) * 0.035 : 0;
    const shake = this.reduceEffects ? 0 : Math.max(0, state.screenShake);
    const shakeX = shake > 0 ? Math.sin(time * 63) * 0.022 * shake : 0;
    const shakeY = shake > 0 ? Math.cos(time * 71) * 0.016 * shake : 0;
    const shakeRoll = shake > 0 ? Math.sin(time * 57) * 0.035 * shake : 0;
    this.camera.position.set(state.playerX, EYE_HEIGHT + bob + shakeY * 0.4, state.playerZ);
    this.camera.rotation.set(state.playerPitch + shakeY, state.playerYaw + shakeX, shakeRoll);

    for (const torch of this.torches) {
      const flicker =
        0.86 + 0.1 * Math.sin(time * 11 + torch.phase) + 0.04 * Math.sin(time * 23.7 + torch.phase * 1.9);
      if (torch.light) torch.light.intensity = torch.baseIntensity * flicker;
      torch.flame.scale.set(
        1 + 0.06 * Math.sin(time * 17 + torch.phase),
        0.9 + 0.16 * flicker,
        1 + 0.06 * Math.cos(time * 13 + torch.phase),
      );
    }

    this.syncZombies(state, time);
    this.syncProjectiles(state, time);
    this.syncDrops(state, time);
    this.syncEffects(state, time);
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.scene.traverse((object) => {
      const mesh = object as Partial<THREE.Mesh>;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = mesh.material;
      if (!material) return;
      const materials = Array.isArray(material) ? material : [material];
      for (const mat of materials) {
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture) value.dispose();
        }
        mat.dispose();
      }
    });
    this.glowTexture.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
