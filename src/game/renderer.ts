import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { createRng, getDeadEndCells, tileToWorld, type Maze } from './maze';
import { DEATH_ANIM_TIME, EYE_HEIGHT, FIRE_COOLDOWN } from './simulation';
import { AtmosphereParticles, type TorchEmitter } from './particles';
import {
  createCeilingTextures,
  createDecalTexture,
  createFloorTextures,
  createMistTexture,
  createWallTextures,
} from './textures';
import type { Impact, SimState, ZombieType } from './types';
import type { GraphicsQuality } from '../settings';

const MAX_TORCH_LIGHTS = 10;
const MAX_TRACERS = 48;
const MAX_IMPACTS = 16;
const MAX_IMPACT_BURST = 72;
const MAX_MIST_PATCHES = 12;
const MELEE_ANIM_TIME = 0.26;
const FOG_COLOR = 0x060810;
const TORCH_SHADOW_INTERVAL = 0.05;

interface QualityProfile {
  pixelRatio: number;
  msaa: number;
  shadows: boolean;
  flashlightShadowSize: number;
  torchShadowCount: number;
  torchShadowSize: number;
  embers: number;
  emberRate: number;
  smoke: number;
  smokeRate: number;
  dust: number;
  impactDroplets: number;
  mist: boolean;
  bloom: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  grain: number;
  vignette: number;
}

const QUALITY_PROFILES: Record<GraphicsQuality, QualityProfile> = {
  high: {
    pixelRatio: 2,
    msaa: 4,
    shadows: true,
    flashlightShadowSize: 1024,
    torchShadowCount: 2,
    torchShadowSize: 512,
    embers: 56,
    emberRate: 2.4,
    smoke: 32,
    smokeRate: 1.2,
    dust: 160,
    impactDroplets: 5,
    mist: true,
    bloom: true,
    bloomStrength: 0.62,
    bloomRadius: 0.5,
    bloomThreshold: 0.82,
    grain: 0.04,
    vignette: 0.55,
  },
  medium: {
    pixelRatio: 1.5,
    msaa: 2,
    shadows: true,
    flashlightShadowSize: 1024,
    torchShadowCount: 1,
    torchShadowSize: 256,
    embers: 32,
    emberRate: 1.8,
    smoke: 18,
    smokeRate: 0.9,
    dust: 80,
    impactDroplets: 2,
    mist: true,
    bloom: true,
    bloomStrength: 0.42,
    bloomRadius: 0.45,
    bloomThreshold: 0.88,
    grain: 0.03,
    vignette: 0.5,
  },
  low: {
    pixelRatio: 1,
    msaa: 0,
    shadows: false,
    flashlightShadowSize: 512,
    torchShadowCount: 0,
    torchShadowSize: 256,
    embers: 14,
    emberRate: 1.2,
    smoke: 0,
    smokeRate: 0,
    dust: 0,
    impactDroplets: 0,
    mist: false,
    bloom: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1,
    grain: 0,
    vignette: 0.4,
  },
};

/** Warna HDR (di atas 1.0) agar material hanya bercahaya melewati ambang bloom. */
function hdrColor(hex: number, intensity: number): THREE.Color {
  return new THREE.Color(hex).multiplyScalar(intensity);
}

/** Color grading ringan, vignette, grain film halus, dan denyut merah saat HP rendah. */
const GradeShader = {
  name: 'GradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uGrain: { value: 0 },
    uVignette: { value: 0.55 },
    uHurt: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uHurt;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 col = texel.rgb;

      // Kontras & saturasi lembut.
      col = (col - 0.5) * 1.06 + 0.5;
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(luma), col, 1.05);

      // Split toning: bayangan kebiruan, sorotan hangat.
      vec3 shadowTint = vec3(0.93, 0.98, 1.08);
      vec3 highlightTint = vec3(1.06, 1.01, 0.93);
      col *= mix(shadowTint, highlightTint, smoothstep(0.08, 0.72, luma));

      // Vignette sinematik.
      vec2 centered = vUv - 0.5;
      float dist = length(centered * vec2(1.0, 0.85));
      float vig = smoothstep(0.82, 0.24, dist);
      col *= mix(1.0, vig, uVignette);

      // HP rendah: tepi layar memerah dan berdenyut.
      float edge = smoothstep(0.28, 0.7, dist);
      col = mix(col, col * 0.45 + vec3(0.52, 0.02, 0.02), edge * uHurt);

      // Grain film halus.
      float n = hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 97.0) - 0.5;
      col += n * uGrain * (1.0 - 0.45 * luma);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), texel.a);
    }
  `,
};

interface Torch {
  light: THREE.PointLight | null;
  x: number;
  z: number;
  baseIntensity: number;
  phase: number;
  flameOuter: THREE.Mesh;
  flameInner: THREE.Mesh;
  core: THREE.Mesh;
  glow: THREE.Sprite;
}

interface MistPatch {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  baseX: number;
  baseZ: number;
  baseRot: number;
  baseOpacity: number;
  phase: number;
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
  head: THREE.Group;
  jaw: THREE.Mesh;
  armL: THREE.Group;
  armR: THREE.Group;
  forearmL: THREE.Group | null;
  forearmR: THREE.Group | null;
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
  /** Scene terpisah untuk viewmodel senjata agar tidak mengotori bloom dunia & tetap terbaca. */
  private readonly viewScene: THREE.Scene;
  private readonly viewCamera: THREE.PerspectiveCamera;
  private readonly flashlight: THREE.SpotLight;
  private readonly torches: Torch[] = [];
  private readonly mists: MistPatch[] = [];
  private readonly particles: AtmosphereParticles;
  private readonly forwardVec = new THREE.Vector3();
  private profile: QualityProfile = QUALITY_PROFILES.high;
  private lastRenderTime = 0;
  private lastTorchShadowTime = -1;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private gradePass: ShaderPass | null = null;
  private composerSamples = -1;

  private readonly glowTexture: THREE.CanvasTexture;
  private readonly ammoVisuals = new Map<number, AmmoVisual>();
  private readonly keyGroup: THREE.Group;
  private readonly mapGroup: THREE.Group;
  private readonly doorVisual: DoorVisual;

  private readonly gunGroup: THREE.Group;
  private readonly gunBase = new THREE.Vector3(0.27, -0.23, -0.5);
  private readonly gunSlide: THREE.Group;
  private readonly muzzleFlash: THREE.Sprite;
  private readonly muzzleCore: THREE.Sprite;
  private readonly muzzleLight: THREE.PointLight;

  private readonly tracerLines: THREE.LineSegments;
  private readonly tracerPositions: Float32Array;
  private readonly impactSprites: THREE.Sprite[] = [];
  private readonly impactBurstPositions = new Float32Array(MAX_IMPACT_BURST * 3);
  private readonly impactBurstColors = new Float32Array(MAX_IMPACT_BURST * 3);
  private readonly impactBurstVel = new Float32Array(MAX_IMPACT_BURST * 3);
  private readonly impactBurstLife = new Float32Array(MAX_IMPACT_BURST);
  private readonly impactBurstMaxLife = new Float32Array(MAX_IMPACT_BURST);
  private impactBurstCursor = 0;
  private readonly impactBurst: THREE.Points;
  private readonly seenImpacts = new WeakSet<object>();

  private readonly zombieVisuals = new Map<number, ZombieVisual>();
  private readonly projectileVisuals = new Map<number, ProjectileVisual>();
  private readonly dropVisuals = new Map<number, DropVisual>();
  private readonly knifeGroup: THREE.Group;
  private readonly knifeArc: THREE.Mesh;

  public reduceEffects = false;

  constructor(container: HTMLElement, state: SimState, quality: GraphicsQuality = 'high') {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY_PROFILES[quality].pixelRatio));
    this.renderer.setSize(container.clientWidth, Math.max(container.clientHeight, 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(FOG_COLOR);
    this.scene.fog = new THREE.FogExp2(FOG_COLOR, 0.034);

    this.camera = new THREE.PerspectiveCamera(
      75,
      container.clientWidth / Math.max(container.clientHeight, 1),
      0.05,
      150,
    );
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);

    this.viewScene = new THREE.Scene();
    this.viewCamera = new THREE.PerspectiveCamera(
      75,
      container.clientWidth / Math.max(container.clientHeight, 1),
      0.01,
      10,
    );
    this.viewScene.add(this.viewCamera);
    this.viewScene.add(new THREE.HemisphereLight(0xf2f4ff, 0x5a4a3c, 2.4));
    const viewKeyLight = new THREE.DirectionalLight(0xfff1dd, 3.0);
    viewKeyLight.position.set(0.5, 0.6, 1.0);
    viewKeyLight.target.position.set(0.27, -0.23, -0.5);
    this.viewScene.add(viewKeyLight, viewKeyLight.target);
    const viewRimLight = new THREE.DirectionalLight(0xc9d4e8, 1.2);
    viewRimLight.position.set(-1.0, 0.2, 0.5);
    viewRimLight.target.position.set(0.27, -0.23, -0.5);
    this.viewScene.add(viewRimLight, viewRimLight.target);

    this.glowTexture = createGlowTexture();

    // Cahaya lingkungan redup bernuansa biru dingin: suasana gelap, sisanya dari senter & obor.
    this.scene.add(new THREE.HemisphereLight(0x6b80b2, 0x100d12, 0.33));

    // Senter yang menempel di kamera dan membentuk bayangan dunia.
    const flashlight = new THREE.SpotLight(0xfff1d4, 48, 32, 0.52, 0.6, 1.3);
    flashlight.position.set(0.18, -0.16, 0.05);
    flashlight.target.position.set(0, 0, -1);
    flashlight.shadow.mapSize.set(1024, 1024);
    flashlight.shadow.camera.near = 0.15;
    flashlight.shadow.camera.far = 34;
    flashlight.shadow.bias = -0.0006;
    flashlight.shadow.normalBias = 0.035;
    this.flashlight = flashlight;
    this.camera.add(flashlight, flashlight.target);

    const nearGlow = new THREE.PointLight(0xc9d8ff, 1.4, 6, 1.6);
    nearGlow.position.set(0, 0.1, -0.2);
    this.camera.add(nearGlow);

    this.buildDungeon(state.maze);
    this.buildTorches(state);

    const emitters: TorchEmitter[] = this.torches.map((torch) => ({ x: torch.x, y: 1.9, z: torch.z }));
    this.particles = new AtmosphereParticles(
      this.glowTexture,
      emitters,
      state.maze.wallHeight,
      (state.maze.seed ^ 0x91e10da5) >>> 0,
      state.playerX,
      state.playerZ,
    );
    this.particles.addTo(this.scene);

    // Objek gameplay
    this.buildAmmoBoxes(state);
    this.keyGroup = this.buildKey(state);
    this.mapGroup = this.buildMapScroll(state);
    this.doorVisual = this.buildDoor(state).visual;

    // Efek tembakan
    const gun = this.buildGun();
    this.gunGroup = gun.group;
    this.gunSlide = gun.slide;
    this.muzzleFlash = gun.muzzleFlash;
    this.muzzleCore = gun.muzzleCore;
    this.muzzleLight = gun.muzzleLight;
    this.viewCamera.add(this.gunGroup);
    this.camera.add(this.muzzleLight);
    this.knifeGroup = this.buildKnife();
    this.knifeArc = this.buildKnifeArc();
    this.viewCamera.add(this.knifeGroup, this.knifeArc);

    this.tracerPositions = new Float32Array(MAX_TRACERS * 6);
    const tracerGeo = new THREE.BufferGeometry();
    const positionAttr = new THREE.BufferAttribute(this.tracerPositions, 3);
    positionAttr.setUsage(THREE.DynamicDrawUsage);
    tracerGeo.setAttribute('position', positionAttr);
    tracerGeo.setDrawRange(0, 0);
    this.tracerLines = new THREE.LineSegments(
      tracerGeo,
      new THREE.LineBasicMaterial({
        color: hdrColor(0xffd166, 2.2),
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.tracerLines.frustumCulled = false;
    this.scene.add(this.tracerLines);

    const burstGeo = new THREE.BufferGeometry();
    const burstPosAttr = new THREE.BufferAttribute(this.impactBurstPositions, 3);
    const burstColAttr = new THREE.BufferAttribute(this.impactBurstColors, 3);
    burstPosAttr.setUsage(THREE.DynamicDrawUsage);
    burstColAttr.setUsage(THREE.DynamicDrawUsage);
    burstGeo.setAttribute('position', burstPosAttr);
    burstGeo.setAttribute('color', burstColAttr);
    this.impactBurst = new THREE.Points(
      burstGeo,
      new THREE.PointsMaterial({
        map: this.glowTexture,
        size: 0.055,
        sizeAttenuation: true,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );
    this.impactBurst.frustumCulled = false;
    this.scene.add(this.impactBurst);

    this.buildImpactPool();
    this.setQuality(quality);

    window.addEventListener('resize', this.onResize);
  }

  public get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** Ubah kualitas grafis saat bermain tanpa membuat ulang permainan. */
  public setQuality(quality: GraphicsQuality): void {
    const profile = QUALITY_PROFILES[quality];
    this.profile = profile;

    const dpr = Math.min(window.devicePixelRatio || 1, profile.pixelRatio);
    if (Math.abs(this.renderer.getPixelRatio() - dpr) > 0.001) {
      this.renderer.setPixelRatio(dpr);
    }

    this.ensureComposer(profile.msaa);
    if (this.bloomPass) {
      this.bloomPass.enabled = profile.bloom;
      this.bloomPass.strength = profile.bloomStrength;
      this.bloomPass.radius = profile.bloomRadius;
      this.bloomPass.threshold = profile.bloomThreshold;
    }
    this.resizeRenderer();

    this.flashlight.castShadow = profile.shadows;
    if (profile.shadows) {
      this.applyShadowMapSize(this.flashlight, profile.flashlightShadowSize);
    }
    for (const torch of this.torches) {
      if (!torch.light) continue;
      torch.light.castShadow = false;
      if (profile.shadows) {
        this.applyShadowMapSize(torch.light, profile.torchShadowSize);
      }
    }
    this.lastTorchShadowTime = -1;

    this.particles.setBudget({
      embers: profile.embers,
      emberRate: profile.emberRate,
      smoke: profile.smoke,
      smokeRate: profile.smokeRate,
      dust: profile.dust,
    });
    for (const mist of this.mists) mist.mesh.visible = profile.mist;
  }

  private applyShadowMapSize(light: THREE.SpotLight | THREE.PointLight, size: number): void {
    const shadow = light.shadow;
    if (shadow.mapSize.x === size && shadow.mapSize.y === size) return;
    shadow.mapSize.set(size, size);
    if (shadow.map) {
      shadow.map.dispose();
      shadow.map = null;
    }
    shadow.needsUpdate = true;
  }

  /** Susun pipeline post-processing: render HDR -> bloom -> tone mapping -> grading. */
  private ensureComposer(samples: number): void {
    if (this.composer && this.composerSamples === samples) return;
    this.disposeComposer();

    const composer = new EffectComposer(this.renderer);
    composer.renderTarget1.samples = samples;
    composer.renderTarget2.samples = samples;
    composer.addPass(new RenderPass(this.scene, this.camera));
    const viewPass = new RenderPass(this.viewScene, this.viewCamera);
    viewPass.clear = false;
    composer.addPass(viewPass);

    const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.5, 0.85);
    bloomPass.enabled = this.profile.bloom;
    composer.addPass(bloomPass);

    const outputPass = new OutputPass();
    composer.addPass(outputPass);

    const gradePass = new ShaderPass(GradeShader);
    composer.addPass(gradePass);

    this.composer = composer;
    this.bloomPass = bloomPass;
    this.outputPass = outputPass;
    this.gradePass = gradePass;
    this.composerSamples = samples;
  }

  private disposeComposer(): void {
    this.composer?.dispose();
    this.bloomPass?.dispose();
    this.outputPass?.dispose();
    this.gradePass?.dispose();
    this.composer = null;
    this.bloomPass = null;
    this.outputPass = null;
    this.gradePass = null;
    this.composerSamples = -1;
  }

  private resizeRenderer(): void {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    const width = parent.clientWidth;
    const height = Math.max(parent.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.viewCamera.aspect = width / height;
    this.viewCamera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setPixelRatio(this.renderer.getPixelRatio());
      this.composer.setSize(width, height);
    }
  }

  private onResize = (): void => {
    this.resizeRenderer();
  };

  /** Interior mesh tertentu ikut membentuk dan menerima bayangan. */
  private enableShadows(root: THREE.Object3D, cast: boolean, receive: boolean): void {
    root.traverse((object) => {
      if ((object as Partial<THREE.Mesh>).isMesh) {
        object.castShadow = cast;
        object.receiveShadow = receive;
      }
    });
  }

  private createGlowSprite(
    color: number,
    scaleX: number,
    scaleY: number,
    opacity: number,
    hdr = 2.0,
  ): THREE.Sprite {
    const material = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color: hdrColor(color, hdr),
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
    const wallTex = createWallTextures((maze.seed ^ 0x9e3779b9) >>> 0);
    const floorTex = createFloorTextures((maze.seed ^ 0x51ed270b) >>> 0);
    const ceilingTex = createCeilingTextures((maze.seed ^ 0x3c6ef372) >>> 0);

    const wallGeo = new THREE.BoxGeometry(maze.tileSize, maze.wallHeight, maze.tileSize);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex.map,
      bumpMap: wallTex.bumpMap,
      bumpScale: 0.05,
      roughnessMap: wallTex.roughnessMap,
      roughness: 1,
      metalness: 0.02,
    });

    let wallCount = 0;
    for (let i = 0; i < maze.walls.length; i++) {
      if (maze.walls[i] === 1) wallCount++;
    }

    const wallMesh = new THREE.InstancedMesh(wallGeo, wallMat, wallCount);
    wallMesh.frustumCulled = false;
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;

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

    for (const tex of [floorTex.map, floorTex.bumpMap, floorTex.roughnessMap]) {
      tex.repeat.set(maze.width, maze.height);
    }
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(worldSize, worldSize),
      new THREE.MeshStandardMaterial({
        map: floorTex.map,
        bumpMap: floorTex.bumpMap,
        bumpScale: 0.035,
        roughnessMap: floorTex.roughnessMap,
        roughness: 1,
        metalness: 0.04,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    for (const tex of [ceilingTex.map, ceilingTex.bumpMap, ceilingTex.roughnessMap]) {
      tex.repeat.set(maze.width, maze.height);
    }
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(worldSize, worldSize),
      new THREE.MeshStandardMaterial({
        map: ceilingTex.map,
        bumpMap: ceilingTex.bumpMap,
        bumpScale: 0.04,
        roughnessMap: ceilingTex.roughnessMap,
        roughness: 1,
        metalness: 0,
      }),
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = maze.wallHeight;
    ceiling.receiveShadow = true;
    this.scene.add(ceiling);

    this.buildDecals(maze);
    this.buildMist(maze);
  }

  /** Kabut rendah yang bergulir pelan di sebagian sel lorong. */
  private buildMist(maze: Maze): void {
    const rng = createRng((maze.seed ^ 0x6c8e9cf5) >>> 0);
    const mistTexture = createMistTexture((maze.seed ^ 0x3d2f1a77) >>> 0);
    const geo = new THREE.PlaneGeometry(1, 1);
    const jitter = maze.tileSize * 0.12;

    for (let tz = 0; tz < maze.height && this.mists.length < MAX_MIST_PATCHES; tz++) {
      for (let tx = 0; tx < maze.width && this.mists.length < MAX_MIST_PATCHES; tx++) {
        if (maze.walls[tz * maze.width + tx] !== 0) continue;
        if (rng() > 0.26) continue;
        const center = tileToWorld(maze, tx, tz);
        const baseOpacity = 0.065 + rng() * 0.045;
        const material = new THREE.MeshBasicMaterial({
          map: mistTexture,
          color: 0x93a6c8,
          transparent: true,
          opacity: baseOpacity,
          depthWrite: false,
          toneMapped: false,
        });
        const mesh = new THREE.Mesh(geo, material);
        const baseX = center.x + (rng() - 0.5) * 2 * jitter;
        const baseZ = center.z + (rng() - 0.5) * 2 * jitter;
        const baseRot = rng() * Math.PI * 2;
        const y = 0.22 + rng() * 0.24;
        mesh.position.set(baseX, y, baseZ);
        mesh.rotation.set(-Math.PI / 2, 0, baseRot);
        mesh.scale.set(4.2 + rng() * 1.8, 3.6 + rng() * 1.8, 1);
        mesh.renderOrder = 2;
        this.scene.add(mesh);
        this.mists.push({
          mesh,
          material,
          baseX,
          baseZ,
          baseRot,
          baseOpacity,
          phase: rng() * Math.PI * 2,
        });
      }
    }
  }

  /** Decal lantai (genangan, lumut, darah lama) dan rembesan di dinding. */
  private buildDecals(maze: Maze): void {
    const seed = maze.seed >>> 0;
    const rng = createRng((seed ^ 0x68e31da4) >>> 0);
    const half = maze.tileSize / 2;
    const decalGeo = new THREE.PlaneGeometry(1, 1);

    const decalMaterial = (
      kind: 'puddle' | 'moss' | 'blood' | 'grime',
      roughness: number,
      metalness: number,
      opacity: number,
      salt: number,
    ): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({
        map: createDecalTexture(kind, (seed ^ salt) >>> 0),
        transparent: true,
        depthWrite: false,
        roughness,
        metalness,
        opacity,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });

    const puddleMat = decalMaterial('puddle', 0.06, 0.0, 0.92, 0x1b873593);
    const mossMat = decalMaterial('moss', 0.95, 0, 0.9, 0x2c1e4a71);
    const bloodMat = decalMaterial('blood', 0.42, 0, 0.88, 0x4f1bbcdc);
    const grimeMat = decalMaterial('grime', 0.95, 0, 0.85, 0x7a5c3d19);

    const dirs: ReadonlyArray<{ dx: number; dz: number }> = [
      { dx: 0, dz: -1 },
      { dx: 0, dz: 1 },
      { dx: -1, dz: 0 },
      { dx: 1, dz: 0 },
    ];
    const isWall = (tx: number, tz: number): boolean => {
      if (tx < 0 || tz < 0 || tx >= maze.width || tz >= maze.height) return true;
      return maze.walls[tz * maze.width + tx] === 1;
    };

    for (let tz = 0; tz < maze.height; tz++) {
      for (let tx = 0; tx < maze.width; tx++) {
        if (maze.walls[tz * maze.width + tx] !== 0) continue;
        const center = tileToWorld(maze, tx, tz);

        const roll = rng();
        let mat: THREE.MeshStandardMaterial | null = null;
        if (roll < 0.34) mat = puddleMat;
        else if (roll < 0.56) mat = mossMat;
        else if (roll < 0.64) mat = bloodMat;

        if (mat) {
          const decal = new THREE.Mesh(decalGeo, mat);
          const size = mat === puddleMat ? 1.05 + rng() * 0.65 : 0.8 + rng() * 0.7;
          const jitter = maze.tileSize * 0.13;
          decal.position.set(
            center.x + (rng() - 0.5) * 2 * jitter,
            0.012 + rng() * 0.004,
            center.z + (rng() - 0.5) * 2 * jitter,
          );
          decal.rotation.set(-Math.PI / 2, 0, rng() * Math.PI * 2);
          decal.scale.set(size, size * (0.75 + rng() * 0.35), 1);
          this.scene.add(decal);
        }

        for (const dir of dirs) {
          if (!isWall(tx + dir.dx, tz + dir.dz)) continue;
          if (rng() > 0.22) continue;
          const grime = new THREE.Mesh(decalGeo, grimeMat);
          const offset = half - 0.025;
          grime.position.set(
            center.x + dir.dx * offset,
            1.15 + rng() * 0.45,
            center.z + dir.dz * offset,
          );
          grime.rotation.set(0, Math.atan2(-dir.dx, -dir.dz), (rng() - 0.5) * 0.16);
          grime.scale.set(0.75 + rng() * 0.7, 1.1 + rng() * 0.9, 1);
          this.scene.add(grime);
        }
      }
    }
  }

  private buildTorches(state: SimState): void {
    const maze = state.maze;
    const deadEnds = getDeadEndCells(maze);

    const poleGeo = new THREE.CylinderGeometry(0.045, 0.07, 1.55, 6);
    const cupGeo = new THREE.CylinderGeometry(0.17, 0.09, 0.22, 8);
    const outerFlameGeo = new THREE.ConeGeometry(0.16, 0.52, 8);
    const innerFlameGeo = new THREE.ConeGeometry(0.1, 0.36, 8);
    const coreGeo = new THREE.SphereGeometry(0.065, 6, 6);

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x2b2118, roughness: 0.7, metalness: 0.5 });
    const cupMat = new THREE.MeshStandardMaterial({ color: 0x3a2c1d, roughness: 0.55, metalness: 0.6 });
    const outerFlameMat = new THREE.MeshBasicMaterial({
      color: hdrColor(0xff7420, 2.3),
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const innerFlameMat = new THREE.MeshBasicMaterial({
      color: hdrColor(0xffc75a, 2.9),
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const coreMat = new THREE.MeshBasicMaterial({ color: hdrColor(0xfff2c2, 3.4), toneMapped: false });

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
      pole.castShadow = true;
      pole.receiveShadow = true;
      const cup = new THREE.Mesh(cupGeo, cupMat);
      cup.position.y = 1.6;
      cup.castShadow = true;
      cup.receiveShadow = true;
      const flameOuter = new THREE.Mesh(outerFlameGeo, outerFlameMat);
      flameOuter.position.y = 2.0;
      const flameInner = new THREE.Mesh(innerFlameGeo, innerFlameMat);
      flameInner.position.y = 1.95;
      const core = new THREE.Mesh(coreGeo, coreMat);
      core.position.y = 1.82;
      const glow = this.createGlowSprite(0xff9a3c, 1.5, 1.8, 0.55);
      glow.position.y = 1.96;
      group.add(pole, cup, flameOuter, flameInner, core, glow);
      this.scene.add(group);

      const torchIndex = this.torches.length;
      let light: THREE.PointLight | null = null;
      const baseIntensity = 16;
      if (torchIndex < MAX_TORCH_LIGHTS) {
        light = new THREE.PointLight(0xff9d45, baseIntensity, 16, 1.8);
        light.position.set(x, 2.2, z);
        light.shadow.mapSize.set(512, 512);
        light.shadow.camera.near = 0.15;
        light.shadow.camera.far = 15;
        light.shadow.bias = -0.0025;
        light.shadow.normalBias = 0.05;
        light.shadow.autoUpdate = false;
        light.shadow.needsUpdate = true;
        this.scene.add(light);
      }

      this.torches.push({
        light,
        x,
        z,
        baseIntensity,
        phase: torchIndex * 1.7,
        flameOuter,
        flameInner,
        core,
        glow,
      });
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
      emissiveIntensity: 1.25,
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
      this.enableShadows(group, true, true);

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
      emissiveIntensity: 1.5,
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
    this.enableShadows(group, true, true);
    this.scene.add(group);
    return group;
  }

  private buildMapScroll(state: SimState): THREE.Group {
    const parchment = new THREE.MeshStandardMaterial({
      color: 0xf1e0b0,
      roughness: 0.85,
      metalness: 0,
      emissive: 0x5c4a22,
      emissiveIntensity: 0.8,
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
    this.enableShadows(group, true, true);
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
    this.enableShadows(group, true, true);
    this.scene.add(group);

    return { group, visual: { slabMat, glow, light } };
  }

  private buildGun(): {
    group: THREE.Group;
    slide: THREE.Group;
    muzzleFlash: THREE.Sprite;
    muzzleCore: THREE.Sprite;
    muzzleLight: THREE.PointLight;
  } {
    // Material viewmodel: selalu tampil di atas dunia (tidak menembus dinding).
    const viewMat = (color: number, metalness: number, roughness: number): THREE.MeshStandardMaterial => {
      const mat = new THREE.MeshStandardMaterial({ color, metalness, roughness });
      mat.depthTest = false;
      mat.depthWrite = false;
      return mat;
    };
    const bodyMat = viewMat(0x3b4252, 0.5, 0.4);
    const slideMat = viewMat(0x566074, 0.65, 0.32);
    const barrelMat = viewMat(0x242932, 0.75, 0.28);
    const gripMat = viewMat(0x6b4a35, 0.1, 0.8);
    const gripPanelMat = viewMat(0x46301f, 0.05, 0.9);
    const sightMat = viewMat(0x161a21, 0.4, 0.5);

    const addPart = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      parent: THREE.Object3D,
      x: number,
      y: number,
      z: number,
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.renderOrder = 1000;
      parent.add(mesh);
      return mesh;
    };

    const group = new THREE.Group();
    group.position.copy(this.gunBase);

    addPart(new THREE.BoxGeometry(0.12, 0.15, 0.44), bodyMat, group, 0, 0, 0);
    addPart(new THREE.BoxGeometry(0.1, 0.036, 0.3), bodyMat, group, 0, -0.076, -0.14);
    addPart(new THREE.BoxGeometry(0.085, 0.014, 0.13), bodyMat, group, 0, -0.145, 0.03);
    addPart(new THREE.BoxGeometry(0.08, 0.065, 0.012), bodyMat, group, 0, -0.11, 0.09);
    const trigger = addPart(new THREE.BoxGeometry(0.02, 0.06, 0.025), barrelMat, group, 0, -0.105, 0.02);
    trigger.rotation.x = -0.2;

    // Laras, guide rod, dan ring moncong.
    const barrel = addPart(new THREE.CylinderGeometry(0.027, 0.027, 0.24, 12), barrelMat, group, 0, 0.03, -0.32);
    barrel.rotation.x = Math.PI / 2;
    const muzzleRing = addPart(new THREE.CylinderGeometry(0.034, 0.034, 0.03, 12), sightMat, group, 0, 0.03, -0.435);
    muzzleRing.rotation.x = Math.PI / 2;
    const guideRod = addPart(new THREE.CylinderGeometry(0.012, 0.012, 0.17, 8), barrelMat, group, 0, -0.012, -0.3);
    guideRod.rotation.x = Math.PI / 2;

    // Grip berpanel dan magazine baseplate.
    const grip = new THREE.Group();
    grip.position.set(0, -0.16, 0.14);
    grip.rotation.x = -0.25;
    addPart(new THREE.BoxGeometry(0.105, 0.24, 0.13), gripMat, grip, 0, 0, 0);
    addPart(new THREE.BoxGeometry(0.08, 0.17, 0.016), gripPanelMat, grip, 0, -0.005, 0.068);
    addPart(new THREE.BoxGeometry(0.115, 0.024, 0.14), barrelMat, grip, 0, -0.128, 0);
    group.add(grip);

    // Hammer di belakang slide.
    const hammer = addPart(new THREE.BoxGeometry(0.024, 0.05, 0.03), barrelMat, group, 0, 0.078, 0.218);
    hammer.rotation.x = -0.45;

    // Slide sebagai grup agar bisa mundur saat menembak (blowback).
    const slide = new THREE.Group();
    slide.position.set(0, 0.105, 0);
    addPart(new THREE.BoxGeometry(0.095, 0.055, 0.42), slideMat, slide, 0, 0, -0.02);
    addPart(new THREE.BoxGeometry(0.04, 0.008, 0.085), barrelMat, slide, 0.02, 0.029, -0.03);
    addPart(new THREE.BoxGeometry(0.012, 0.024, 0.028), sightMat, slide, 0, 0.04, -0.215);
    addPart(new THREE.BoxGeometry(0.046, 0.02, 0.024), sightMat, slide, 0, 0.038, 0.155);
    const serrationGeo = new THREE.BoxGeometry(0.006, 0.042, 0.011);
    for (let i = 0; i < 5; i++) {
      const z = 0.095 + i * 0.019;
      addPart(serrationGeo, sightMat, slide, -0.049, 0, z);
      addPart(serrationGeo, sightMat, slide, 0.049, 0, z);
    }
    group.add(slide);

    const muzzleFlash = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: hdrColor(0xffc24d, 3.0),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    muzzleFlash.position.set(0, 0.03, -0.5);
    muzzleFlash.scale.set(0.5, 0.5, 1);
    muzzleFlash.renderOrder = 1001;
    muzzleFlash.visible = false;
    group.add(muzzleFlash);

    const muzzleCore = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: hdrColor(0xfff4d6, 4.0),
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    muzzleCore.position.set(0, 0.03, -0.51);
    muzzleCore.scale.set(0.24, 0.24, 1);
    muzzleCore.renderOrder = 1002;
    muzzleCore.visible = false;
    group.add(muzzleCore);

    const muzzleLight = new THREE.PointLight(0xffb347, 0, 14, 2);
    muzzleLight.position.set(0.27, -0.2, -0.85);

    return { group, slide, muzzleFlash, muzzleCore, muzzleLight };
  }

  private buildKnife(): THREE.Group {
    const viewMat = (color: number, metalness: number, roughness: number): THREE.MeshStandardMaterial => {
      const mat = new THREE.MeshStandardMaterial({ color, metalness, roughness });
      mat.depthTest = false;
      mat.depthWrite = false;
      return mat;
    };
    const bladeMat = viewMat(0xd7dde6, 0.92, 0.18);
    const fullerMat = viewMat(0x8f98a6, 0.9, 0.28);
    const handleMat = viewMat(0x2b2118, 0.1, 0.85);
    const wrapMat = viewMat(0x4a3626, 0.15, 0.8);
    const guardMat = viewMat(0x8a7332, 0.8, 0.35);

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.renderOrder = 1002;
      return mesh;
    };

    const group = new THREE.Group();
    const handle = add(new THREE.BoxGeometry(0.055, 0.17, 0.06), handleMat, 0, 0, 0.06);
    const wraps = [
      add(new THREE.BoxGeometry(0.06, 0.012, 0.065), wrapMat, 0, 0, 0.005),
      add(new THREE.BoxGeometry(0.06, 0.012, 0.065), wrapMat, 0, 0, 0.06),
      add(new THREE.BoxGeometry(0.06, 0.012, 0.065), wrapMat, 0, 0, 0.115),
    ];
    const pommel = add(new THREE.BoxGeometry(0.07, 0.09, 0.03), guardMat, 0, 0, 0.16);
    const guard = add(new THREE.BoxGeometry(0.15, 0.03, 0.045), guardMat, 0, 0, -0.035);
    const blade = add(new THREE.BoxGeometry(0.065, 0.018, 0.34), bladeMat, 0, 0, -0.21);
    const fuller = add(new THREE.BoxGeometry(0.014, 0.005, 0.24), fullerMat, 0, 0.011, -0.2);
    const tip = add(new THREE.ConeGeometry(0.046, 0.13, 4), bladeMat, 0, 0, -0.445);
    tip.rotation.x = -Math.PI / 2;
    tip.rotation.y = Math.PI / 4;
    group.add(handle, ...wraps, pommel, guard, blade, fuller, tip);
    group.position.set(-0.32, -0.34, -0.46);
    group.rotation.set(0.25, -0.5, 0.45);
    group.visible = false;
    return group;
  }

  /** Jejak ayunan bilah saat menikam (F). */
  private buildKnifeArc(): THREE.Mesh {
    const geo = new THREE.RingGeometry(0.2, 0.46, 20, 1, Math.PI * 0.15, Math.PI * 0.75);
    const mat = new THREE.MeshBasicMaterial({
      color: hdrColor(0xdbe9ff, 2.2),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(-0.12, -0.2, -0.62);
    mesh.rotation.set(0.1, -0.3, 0.9);
    mesh.renderOrder = 1003;
    mesh.visible = false;
    return mesh;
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
    let head: THREE.Group;
    let jaw: THREE.Mesh;
    let forearmL: THREE.Group | null = null;
    let forearmR: THREE.Group | null = null;

    let armBase = -1.1;
    let lean = 0.05;

    if (type === 'crawler') {
      const skin = makeMat(0x71805a);
      const dark = makeMat(0x343b2b);
      const bone = makeMat(0xcfc7a4, { roughness: 0.6 });
      const eyeMat = new THREE.MeshBasicMaterial({ color: hdrColor(0xffe066, 2.3), toneMapped: false });

      add(new THREE.BoxGeometry(0.46, 0.26, 0.8), skin.mat, rig, 0, 0.36, 0);
      const hump = add(new THREE.SphereGeometry(0.24, 10, 8), dark.mat, rig, 0, 0.46, -0.14);
      hump.scale.set(1, 0.7, 1.1);

      // Tulang rusuk & duri punggung.
      for (let side = -1; side <= 1; side += 2) {
        for (let i = 0; i < 3; i++) {
          const rib = add(new THREE.BoxGeometry(0.035, 0.16, 0.055), bone.mat, rig, side * 0.235, 0.38, -0.2 + i * 0.14);
          rib.rotation.z = side * 0.28;
        }
      }
      for (let i = 0; i < 3; i++) {
        const spike = add(new THREE.ConeGeometry(0.035, 0.12, 5), bone.mat, rig, 0, 0.53, -0.22 + i * 0.16);
        spike.rotation.x = -0.25;
      }

      head = new THREE.Group();
      head.position.set(0, 0.78, 0.36);
      rig.add(head);
      add(new THREE.SphereGeometry(0.2, 12, 10), skin.mat, head, 0, 0, 0);
      add(new THREE.BoxGeometry(0.23, 0.045, 0.08), dark.mat, head, 0, 0.085, 0.14);
      const jawGeo = new THREE.BoxGeometry(0.17, 0.055, 0.14);
      jawGeo.translate(0, -0.025, 0.065);
      jaw = add(jawGeo, dark.mat, head, 0, -0.11, 0.09);
      add(new THREE.ConeGeometry(0.017, 0.06, 5), bone.mat, head, -0.06, -0.115, 0.19);
      add(new THREE.ConeGeometry(0.017, 0.06, 5), bone.mat, head, 0.06, -0.115, 0.19);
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
      const bone = makeMat(0xd6cfae, { roughness: 0.6 });
      const eyeMat = new THREE.MeshBasicMaterial({ color: hdrColor(d.eye, 2.3), toneMapped: false });

      add(new THREE.BoxGeometry(d.torso[0], d.torso[1], d.torso[2]), cloth.mat, rig, 0, d.torsoY, 0);
      add(new THREE.BoxGeometry(d.hip[0], d.hip[1], d.hip[2]), cloth.mat, rig, 0, d.hipY, 0);
      // Sobekan kain & tulang rusuk yang mengintip.
      const patch = add(
        new THREE.BoxGeometry(d.torso[0] * 0.42, d.torso[1] * 0.36, 0.02),
        dark.mat,
        rig,
        d.torso[0] * 0.16,
        d.torsoY + d.torso[1] * 0.12,
        d.torso[2] / 2 + 0.012,
      );
      patch.rotation.z = 0.16;
      for (let i = 0; i < 2; i++) {
        add(
          new THREE.BoxGeometry(d.torso[0] * 0.34, 0.035, 0.025),
          bone.mat,
          rig,
          -d.torso[0] * 0.2,
          d.torsoY - d.torso[1] * 0.08 - i * 0.09,
          d.torso[2] / 2 + 0.02,
        );
      }

      // Bahu & rompi kulit untuk brute, bahu berotot untuk tipe lain.
      const shoulderR = type === 'brute' ? d.armW * 0.62 : d.armW * 0.52;
      add(new THREE.SphereGeometry(shoulderR, 12, 10), skin.mat, rig, -d.shoulderX, d.shoulderY + 0.05, 0);
      add(new THREE.SphereGeometry(shoulderR, 12, 10), skin.mat, rig, d.shoulderX, d.shoulderY + 0.05, 0);
      if (type === 'brute') {
        add(new THREE.BoxGeometry(d.torso[0] * 0.78, d.torso[1] * 0.34, d.torso[2] + 0.06), dark.mat, rig, 0, d.torsoY + 0.2, 0);
      }
      if (type === 'spitter') {
        const glow = makeMat(0x8be05a, { emissive: 0x39ff14, intensity: 2.3, roughness: 0.45, glow: true });
        const sac = add(new THREE.SphereGeometry(0.26, 14, 12), glow.mat, rig, 0, 1.0, 0.25);
        sac.scale.set(1, 1.1, 0.85);
        const sac2 = add(new THREE.SphereGeometry(0.13, 10, 8), glow.mat, rig, 0.14, 1.2, 0.18);
        sac2.scale.set(1, 1, 0.8);
      }

      // Kepala, rahang, gigi, dan alis.
      head = new THREE.Group();
      head.position.set(0, d.headY, 0.03);
      rig.add(head);
      add(new THREE.SphereGeometry(d.headR, 14, 12), skin.mat, head, 0, 0, 0);
      add(new THREE.BoxGeometry(d.headR * 1.05, d.headR * 0.32, d.headR * 0.55), dark.mat, head, 0, -d.headR * 0.62, d.headR * 0.66);
      const brow = add(new THREE.BoxGeometry(d.headR * 1.1, d.headR * 0.16, d.headR * 0.34), skin.mat, head, 0, d.headR * 0.32, d.headR * 0.7);
      brow.rotation.x = 0.25;
      const jawGeo = new THREE.BoxGeometry(d.headR * 0.86, d.headR * 0.22, d.headR * 0.66);
      jawGeo.translate(0, -d.headR * 0.11, d.headR * 0.2);
      jaw = add(jawGeo, skin.mat, head, 0, -d.headR * 0.52, d.headR * 0.26);
      if (type !== 'spitter') {
        for (const side of [-1, 1]) {
          add(new THREE.ConeGeometry(d.headR * 0.075, d.headR * 0.26, 5), bone.mat, head, side * d.headR * 0.24, -d.headR * 0.34, d.headR * 0.88);
          add(new THREE.ConeGeometry(d.headR * 0.07, d.headR * 0.2, 5), bone.mat, jaw, side * d.headR * 0.24, -d.headR * 0.06, d.headR * 0.46);
        }
      }
      const eyeZ = d.headR * 0.86;
      const eyeGeo = new THREE.SphereGeometry(d.headR * 0.13, 8, 6);
      add(eyeGeo, eyeMat, head, -d.headR * 0.36, d.headR * 0.12, eyeZ);
      add(eyeGeo.clone(), eyeMat, head, d.headR * 0.36, d.headR * 0.12, eyeZ);
      if (type === 'spitter') {
        const mouthMat = makeMat(0x8be05a, { emissive: 0x39ff14, intensity: 2.7, roughness: 0.4, glow: true });
        add(new THREE.SphereGeometry(d.headR * 0.42, 10, 8), mouthMat.mat, head, 0, -d.headR * 0.28, d.headR * 0.78);
      }

      // Lengan beruas (lengan atas + lengan bawah) dengan cakar.
      const buildArm = (arm: THREE.Group, side: number): THREE.Group => {
        arm.position.set(side * d.shoulderX, d.shoulderY, 0);
        const upperLen = d.armLen * 0.55;
        const lowerLen = d.armLen * 0.45;
        add(new THREE.BoxGeometry(d.armW, upperLen, d.armW), type === 'brute' ? skin.mat : cloth.mat, arm, 0, -upperLen / 2, 0);
        const forearm = new THREE.Group();
        forearm.position.set(0, -upperLen, 0);
        forearm.rotation.x = -0.42;
        add(new THREE.BoxGeometry(d.armW * 0.88, lowerLen, d.armW * 0.88), skin.mat, forearm, 0, -lowerLen / 2, 0);
        add(new THREE.SphereGeometry(d.armW * 0.56, 10, 8), skin.mat, forearm, 0, -lowerLen - d.armW * 0.16, 0);
        const fingerGeo = new THREE.ConeGeometry(d.armW * 0.2, d.armW * 0.72, 5);
        for (const fingerSide of [-1, 1]) {
          const finger = add(
            fingerGeo,
            bone.mat,
            forearm,
            fingerSide * d.armW * 0.26,
            -lowerLen - d.armW * 0.44,
            0.045,
          );
          finger.rotation.x = Math.PI * 0.62;
          finger.rotation.z = fingerSide * -0.2;
        }
        arm.add(forearm);
        arm.rotation.x = d.armBase;
        rig.add(arm);
        return forearm;
      };
      forearmL = buildArm(armL, -1);
      forearmR = buildArm(armR, 1);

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

    this.enableShadows(group, true, true);

    return {
      group,
      rig,
      head,
      jaw,
      armL,
      armR,
      forearmL,
      forearmR,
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
      new THREE.MeshBasicMaterial({ color: hdrColor(0x9dff4f, 2.8), toneMapped: false }),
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
      emissiveIntensity: 1.25,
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

  private spawnImpactDroplets(impact: Impact): void {
    const count = this.profile.impactDroplets;
    if (count <= 0) return;
    let r = 0xffcf6e;
    let g = 0.82;
    let b = 0.42;
    let strength = 2.2;
    if (impact.kind === 'blood') {
      r = 1.0;
      g = 0.16;
      b = 0.16;
      strength = 2.0;
    } else if (impact.kind === 'acid') {
      r = 0.42;
      g = 1.0;
      b = 0.22;
      strength = 2.4;
    }
    const total = impact.kind === 'acid' ? count + 1 : count;
    for (let i = 0; i < total; i++) {
      const slot = this.impactBurstCursor;
      this.impactBurstCursor = (slot + 1) % MAX_IMPACT_BURST;
      const o = slot * 3;
      this.impactBurstPositions[o] = impact.x;
      this.impactBurstPositions[o + 1] = impact.y;
      this.impactBurstPositions[o + 2] = impact.z;
      const spread = 1.1 + Math.random() * 1.3;
      this.impactBurstVel[o] = impact.nx * 1.4 + (Math.random() - 0.5) * spread;
      this.impactBurstVel[o + 1] = impact.ny * 1.4 + Math.random() * spread * 0.8;
      this.impactBurstVel[o + 2] = impact.nz * 1.4 + (Math.random() - 0.5) * spread;
      this.impactBurstColors[o] = r * strength;
      this.impactBurstColors[o + 1] = g * strength;
      this.impactBurstColors[o + 2] = b * strength;
      const life = 0.28 + Math.random() * 0.24;
      this.impactBurstLife[slot] = life;
      this.impactBurstMaxLife[slot] = life;
    }
  }

  private updateImpactBurst(dt: number): void {
    let anyAlive = false;
    for (let i = 0; i < MAX_IMPACT_BURST; i++) {
      const life = this.impactBurstLife[i];
      if (life <= 0) continue;
      const remaining = life - dt;
      const o = i * 3;
      if (remaining <= 0) {
        this.impactBurstLife[i] = 0;
        this.impactBurstColors[o] = 0;
        this.impactBurstColors[o + 1] = 0;
        this.impactBurstColors[o + 2] = 0;
        continue;
      }
      anyAlive = true;
      this.impactBurstLife[i] = remaining;
      this.impactBurstPositions[o] += this.impactBurstVel[o] * dt;
      this.impactBurstPositions[o + 1] += this.impactBurstVel[o + 1] * dt;
      this.impactBurstPositions[o + 2] += this.impactBurstVel[o + 2] * dt;
      this.impactBurstVel[o + 1] -= 6.5 * dt;
      const fade = remaining / life;
      this.impactBurstColors[o] *= fade;
      this.impactBurstColors[o + 1] *= fade;
      this.impactBurstColors[o + 2] *= fade;
    }
    this.impactBurst.visible = anyAlive;
    if (!anyAlive) return;
    const geo = this.impactBurst.geometry;
    (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  private syncEffects(state: SimState, time: number, dt: number): void {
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
        mat.color.setHex(0xff2f2f).multiplyScalar(1.8);
        scale = 0.26 + progress * 0.45;
      } else if (impact.kind === 'acid') {
        mat.color.setHex(0x6dff3a).multiplyScalar(2.1);
        scale = 0.34 + progress * 0.58;
      } else {
        mat.color.setHex(0xffcf6e).multiplyScalar(2.2);
      }
      sprite.scale.set(scale, scale, 1);
      mat.opacity = Math.max(0, 1 - progress) * 0.95;
      if (!this.seenImpacts.has(impact)) {
        this.seenImpacts.add(impact);
        this.spawnImpactDroplets(impact);
      }
    }
    this.updateImpactBurst(dt);

    // Senjata: recoil dari sisa cooldown + sway jalan + napas saat diam
    const kick = THREE.MathUtils.clamp(state.shotCooldown / FIRE_COOLDOWN, 0, 1);
    const bobSwayX = state.playerMoving ? Math.sin(state.bobPhase * 0.5) * 0.008 : 0;
    const bobSwayY = state.playerMoving ? Math.abs(Math.sin(state.bobPhase)) * 0.008 : 0;
    const breathX = Math.sin(time * 0.9) * 0.0028;
    const breathY = Math.sin(time * 1.5 + 0.6) * 0.0032;
    const swayX = bobSwayX + breathX;
    const swayY = bobSwayY + breathY;
    this.gunGroup.position.set(
      this.gunBase.x + swayX,
      this.gunBase.y + swayY - kick * 0.012,
      this.gunBase.z + kick * 0.07,
    );
    this.gunGroup.rotation.x = kick * 0.24 + breathY * 0.35;
    this.gunGroup.rotation.z = swayX * 0.6;
    this.gunGroup.rotation.y = bobSwayX * 0.8;
    // Slide mundur (blowback) saat menembak.
    this.gunSlide.position.z = kick * 0.06;

    const flashActive =
      state.status === 'playing' && state.shotCooldown > FIRE_COOLDOWN - 0.055;
    this.muzzleFlash.visible = flashActive;
    this.muzzleCore.visible = flashActive;
    if (flashActive) {
      const flashT = THREE.MathUtils.clamp(
        (state.shotCooldown - (FIRE_COOLDOWN - 0.055)) / 0.055,
        0,
        1,
      );
      const flashScale = 0.4 + flashT * 0.24;
      this.muzzleFlash.scale.set(flashScale, flashScale * 0.9, 1);
      const flashMat = this.muzzleFlash.material as THREE.SpriteMaterial;
      flashMat.rotation = (state.shotsFired * 2.399) % (Math.PI * 2);
      flashMat.opacity = 0.95;
      const coreScale = 0.1 + (1 - flashT) * 0.12;
      this.muzzleCore.scale.set(coreScale, coreScale, 1);
      const coreMat = this.muzzleCore.material as THREE.SpriteMaterial;
      coreMat.opacity = 0.75 + (1 - flashT) * 0.25;
    }
    this.muzzleLight.intensity = flashActive ? (this.reduceEffects ? 4 : 18) : 0;

    // Pisau (F): slash dari kiri bawah ke kanan + arc jejak bilah.
    const knifeActive = state.status === 'playing' && state.meleeAnim > 0;
    this.knifeGroup.visible = knifeActive;
    this.knifeArc.visible = false;
    if (knifeActive) {
      const progress = 1 - Math.min(1, Math.max(0, state.meleeAnim / MELEE_ANIM_TIME));
      const swing = Math.sin(progress * Math.PI);
      this.knifeGroup.position.set(
        -0.34 + progress * 0.58,
        -0.36 + swing * 0.26,
        -0.44 - swing * 0.14,
      );
      this.knifeGroup.rotation.set(0.3 + swing * 0.45, -0.9 + progress * 1.35, 0.55 - progress * 1.25);
      const arcAlpha = Math.sin(progress * Math.PI);
      if (arcAlpha > 0.05) {
        this.knifeArc.visible = true;
        const arcMat = this.knifeArc.material as THREE.MeshBasicMaterial;
        arcMat.opacity = arcAlpha * 0.55;
        this.knifeArc.rotation.z = 0.9 - progress * 0.85;
        const arcScale = 0.85 + progress * 0.3;
        this.knifeArc.scale.set(arcScale, arcScale, 1);
      }
    }

    // Kedipan pintu keluar
    const doorAccent = state.hasKey ? 0x22c55e : 0xef4444;
    const pulse = 0.85 + 0.15 * Math.sin(time * 3.2);
    this.doorVisual.slabMat.emissive.setHex(state.hasKey ? 0x15803d : 0x991b1b);
    this.doorVisual.slabMat.emissiveIntensity = (state.hasKey ? 2.6 : 1.65) * pulse;
    this.doorVisual.glow.material.color.setHex(doorAccent).multiplyScalar(2.4);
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
        visual.head.rotation.x = collapse * 0.35;
        visual.jaw.rotation.x = 0.15 + collapse * 0.35;
        if (visual.forearmL) visual.forearmL.rotation.x = -0.42 - collapse * 0.35;
        if (visual.forearmR) visual.forearmR.rotation.x = -0.42 - collapse * 0.35;
        for (const entry of visual.mats) {
          entry.mat.emissive.setHex(entry.emissive);
          entry.mat.emissiveIntensity = entry.emissiveIntensity * 0.5;
        }
        continue;
      }

      const walk = zombie.moving ? Math.sin(zombie.bobPhase * 1.9) : 0;
      const idle = Math.sin(time * 1.7 + visual.phase);
      const bob = zombie.moving
        ? Math.abs(Math.sin(zombie.bobPhase * 1.9)) * 0.055
        : idle * 0.012;
      const attackProgress =
        zombie.attackAnim > 0 ? Math.min(1, Math.max(0, 1 - zombie.attackAnim / 0.38)) : 0;
      const lunge = zombie.attackAnim > 0 ? Math.sin(attackProgress * Math.PI) : 0;
      const hitRecoil = zombie.hitFlash > 0 ? Math.min(1, zombie.hitFlash / 0.12) : 0;

      visual.rig.position.set(0, bob, lunge * 0.24 - hitRecoil * 0.05);
      visual.rig.rotation.set(
        visual.lean + lunge * 0.14 - hitRecoil * 0.08,
        0,
        Math.sin(time * 1.5 + visual.phase) * 0.025 + walk * 0.02,
      );
      visual.legL.rotation.set(walk * 0.55, 0, 0);
      visual.legR.rotation.set(-walk * 0.55, 0, 0);
      visual.armL.rotation.set(visual.armBaseL - walk * 0.22 - lunge * 0.75, 0, -0.07 - walk * 0.05);
      visual.armR.rotation.set(visual.armBaseR + walk * 0.22 - lunge * 0.75, 0, 0.07 - walk * 0.05);
      if (visual.forearmL) {
        visual.forearmL.rotation.x = -0.42 - lunge * 0.85 - walk * 0.2 - hitRecoil * 0.2;
      }
      if (visual.forearmR) {
        visual.forearmR.rotation.x = -0.42 - lunge * 0.85 + walk * 0.2 - hitRecoil * 0.2;
      }
      visual.head.rotation.x = -lunge * 0.22 + idle * 0.03 + hitRecoil * 0.12;
      visual.head.rotation.y = Math.sin(time * 0.9 + visual.phase * 1.7) * (zombie.moving ? 0.04 : 0.08);
      visual.jaw.rotation.x =
        0.08 + lunge * 0.55 + Math.abs(walk) * 0.12 + Math.max(0, Math.sin(time * 2.3 + visual.phase)) * 0.04;

      for (const entry of visual.mats) {
        if (zombie.hitFlash > 0) {
          entry.mat.emissive.setHex(0xff2a2a);
          entry.mat.emissiveIntensity = 2.4;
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

  /** Hanya obor terdekat yang membentuk bayangan; sisanya hemat biaya render. */
  private updateTorchShadows(time: number): void {
    const count = this.profile.shadows ? this.profile.torchShadowCount : 0;
    const lit = this.torches.filter((torch) => torch.light !== null);
    if (count <= 0 || lit.length === 0) {
      for (const torch of lit) {
        if (torch.light?.castShadow) torch.light.castShadow = false;
      }
      return;
    }

    const px = this.camera.position.x;
    const pz = this.camera.position.z;
    const nearest = lit
      .map((torch) => ({ torch, distSq: (torch.x - px) * (torch.x - px) + (torch.z - pz) * (torch.z - pz) }))
      .sort((a, b) => a.distSq - b.distSq)
      .slice(0, Math.min(count, lit.length))
      .map((entry) => entry.torch);
    const selected = new Set<Torch>(nearest);

    let changed = false;
    for (const torch of lit) {
      const shouldCast = selected.has(torch);
      if (torch.light && torch.light.castShadow !== shouldCast) {
        torch.light.castShadow = shouldCast;
        if (shouldCast) torch.light.shadow.needsUpdate = true;
        changed = true;
      }
    }

    if (changed || this.lastTorchShadowTime < 0 || time - this.lastTorchShadowTime >= TORCH_SHADOW_INTERVAL) {
      this.lastTorchShadowTime = time;
      for (const torch of nearest) {
        if (torch.light) torch.light.shadow.needsUpdate = true;
      }
    }
  }

  public syncAndRender(state: SimState): void {
    const time = performance.now() / 1000;
    const dt = this.lastRenderTime > 0 ? Math.min(0.1, Math.max(0, time - this.lastRenderTime)) : 0;
    this.lastRenderTime = time;
    const bob = state.playerMoving ? Math.sin(state.bobPhase) * 0.035 : 0;
    const shake = this.reduceEffects ? 0 : Math.max(0, state.screenShake);
    const shakeX = shake > 0 ? Math.sin(time * 63) * 0.022 * shake : 0;
    const shakeY = shake > 0 ? Math.cos(time * 71) * 0.016 * shake : 0;
    const shakeRoll = shake > 0 ? Math.sin(time * 57) * 0.035 * shake : 0;
    this.camera.position.set(state.playerX, EYE_HEIGHT + bob + shakeY * 0.4, state.playerZ);
    this.camera.rotation.set(state.playerPitch + shakeY, state.playerYaw + shakeX, shakeRoll);
    this.camera.updateMatrixWorld();
    this.camera.getWorldDirection(this.forwardVec);

    for (const torch of this.torches) {
      const flicker =
        0.86 + 0.1 * Math.sin(time * 11 + torch.phase) + 0.04 * Math.sin(time * 23.7 + torch.phase * 1.9);
      if (torch.light) torch.light.intensity = torch.baseIntensity * flicker;
      const swayX = Math.sin(time * 17 + torch.phase);
      const swayZ = Math.cos(time * 13 + torch.phase * 1.3);
      torch.flameOuter.scale.set(1 + 0.08 * swayX, 0.92 + 0.16 * flicker, 1 + 0.08 * swayZ);
      torch.flameOuter.rotation.y = time * 1.2 + torch.phase;
      torch.flameInner.scale.set(0.92 + 0.06 * swayZ, 0.86 + 0.18 * flicker, 0.92 + 0.06 * swayX);
      torch.flameInner.rotation.y = -time * 1.8 + torch.phase;
      torch.core.scale.setScalar(0.85 + 0.2 * flicker);
      const glowMat = torch.glow.material as THREE.SpriteMaterial;
      glowMat.opacity = 0.42 + 0.22 * flicker;
      const glowScale = 1.3 + 0.45 * flicker;
      torch.glow.scale.set(glowScale, glowScale * 1.2, 1);
    }

    for (const mist of this.mists) {
      if (!mist.mesh.visible) continue;
      mist.mesh.position.x = mist.baseX + Math.sin(time * 0.13 + mist.phase) * 0.55;
      mist.mesh.position.z = mist.baseZ + Math.cos(time * 0.11 + mist.phase * 1.3) * 0.55;
      mist.mesh.rotation.z = mist.baseRot + time * 0.025;
      mist.material.opacity = mist.baseOpacity * (0.8 + 0.25 * Math.sin(time * 0.33 + mist.phase));
    }

    this.updateTorchShadows(time);
    this.particles.update(dt, time, this.camera.position, this.forwardVec);

    this.syncZombies(state, time);
    this.syncProjectiles(state, time);
    this.syncDrops(state, time);
    this.syncEffects(state, time, dt);

    if (this.gradePass) {
      const uniforms = this.gradePass.uniforms;
      uniforms.uTime.value = time;
      uniforms.uGrain.value = this.profile.grain * (this.reduceEffects ? 0.3 : 1);
      uniforms.uVignette.value = this.profile.vignette * (this.reduceEffects ? 0.6 : 1);
      const missing = state.playerMaxHp > 0 ? 1 - state.playerHp / state.playerMaxHp : 0;
      const low = THREE.MathUtils.clamp((missing - 0.55) / 0.45, 0, 1);
      const pulse = 0.65 + 0.35 * Math.sin(time * 5.2);
      const playing = state.status === 'playing' ? 1 : 0;
      uniforms.uHurt.value = low * playing * pulse * (this.reduceEffects ? 0.3 : 0.7);
    }

    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.disposeComposer();
    const disposeScene = (root: THREE.Object3D): void => {
      root.traverse((object) => {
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
    };
    disposeScene(this.scene);
    disposeScene(this.viewScene);
    this.glowTexture.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
}
