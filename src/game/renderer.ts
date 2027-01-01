import * as THREE from 'three';
import { buildCave } from './cave';
import { buildGraffiti, disposeGraffiti } from './graffiti';
import { ArsenalFx } from './arsenalfx';
import { BlastFx } from './blast';
import { GhostFx } from './ghostfx';
import { addBruteBelly, decorateZombie } from './horror';
import { buildProps } from './props';
import { addKnifeArm, animateViewModel, buildShotgun, enableDepth } from './viewmodel';
import { createNormalMap, createRoughnessMap } from './surface-maps';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { createRng, getDeadEndCells, tileToWorld, type Maze } from './maze';
import { DEATH_ANIM_TIME, EYE_HEIGHT, FIRE_COOLDOWN, RELOAD_TIME } from './simulation';
import { AtmosphereParticles, type TorchEmitter } from './particles';
import {
  createDecalTexture,
  createMistTexture,
} from './textures';
import type { Impact, SimState, ZombieType } from './types';
import type { GraphicsQuality } from '../settings';

const MAX_TORCH_LIGHTS = 6;
const MAX_TRACERS = 48;
const MAX_IMPACTS = 16;
const MAX_IMPACT_BURST = 72;
const MAX_MIST_PATCHES = 12;
const MELEE_ANIM_TIME = 0.26;
const FOG_COLOR = 0x05080d;
const TORCH_SHADOW_INTERVAL = 0.1;

interface QualityProfile {
  pixelRatio: number;
  msaa: number;
  shadows: boolean;
  flashlightShadowSize: number;
  torchShadowCount: number;
  torchShadowSize: number;
  /** Kehalusan geometri & tekstur: 1 Rendah, 2 Sedang, 4 Tinggi. */
  detail: number;
  roughness: boolean;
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
    pixelRatio: 1.5,
    msaa: 2,
    shadows: true,
    flashlightShadowSize: 1024,
    torchShadowCount: 1,
    torchShadowSize: 512,
    detail: 4,
    roughness: true,
    embers: 44,
    emberRate: 2,
    smoke: 24,
    smokeRate: 1,
    dust: 110,
    impactDroplets: 4,
    mist: true,
    bloom: true,
    bloomStrength: 0.55,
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
    detail: 2,
    roughness: false,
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
    detail: 1,
    roughness: false,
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

/** Preset khusus HP: tanpa MSAA, bayangan hanya dari senter. */
const MOBILE_PROFILES: Record<GraphicsQuality, QualityProfile> = {
  high: {
    pixelRatio: 1.5,
    msaa: 0,
    shadows: true,
    flashlightShadowSize: 512,
    torchShadowCount: 0,
    torchShadowSize: 256,
    detail: 2,
    roughness: false,
    embers: 32,
    emberRate: 1.8,
    smoke: 18,
    smokeRate: 0.9,
    dust: 40,
    impactDroplets: 2,
    mist: true,
    bloom: true,
    bloomStrength: 0.38,
    bloomRadius: 0.4,
    bloomThreshold: 0.9,
    grain: 0.03,
    vignette: 0.5,
  },
  medium: {
    pixelRatio: 1.25,
    msaa: 0,
    shadows: true,
    flashlightShadowSize: 512,
    torchShadowCount: 0,
    torchShadowSize: 256,
    detail: 2,
    roughness: false,
    embers: 24,
    emberRate: 1.4,
    smoke: 10,
    smokeRate: 0.5,
    dust: 0,
    impactDroplets: 1,
    mist: false,
    bloom: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1,
    grain: 0,
    vignette: 0.45,
  },
  low: { ...QUALITY_PROFILES.low },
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
  x: number;
  z: number;
  baseIntensity: number;
  phase: number;
  flicker: number;
  flameOuter: THREE.Mesh;
  flameInner: THREE.Mesh;
  core: THREE.Mesh;
  glow: THREE.Sprite;
}

interface TorchLightSlot {
  light: THREE.PointLight;
  torch: Torch | null;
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
  lowerTorso: THREE.Group;
  upperTorso: THREE.Group;
  head: THREE.Group;
  jaw: THREE.Group;
  leftUpperArm: THREE.Group;
  leftLowerArm: THREE.Group;
  leftHand: THREE.Group;
  rightUpperArm: THREE.Group;
  rightLowerArm: THREE.Group;
  rightHand: THREE.Group;
  leftUpperLeg: THREE.Group;
  leftLowerLeg: THREE.Group;
  leftFoot: THREE.Group;
  rightUpperLeg: THREE.Group;
  rightLowerLeg: THREE.Group;
  rightFoot: THREE.Group;
  armBaseL: number;
  armBaseR: number;
  armSpread: number;
  crouch: number;
  headTilt: number;
  crawler: boolean;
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

export class GameRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  /** Scene terpisah untuk viewmodel senjata agar tidak mengotori bloom dunia & tetap terbaca. */
  private readonly viewScene: THREE.Scene;
  private readonly viewCamera: THREE.PerspectiveCamera;
  private readonly flashlight: THREE.SpotLight;
  private readonly torches: Torch[] = [];
  private readonly torchLights: TorchLightSlot[] = [];
  private readonly mists: MistPatch[] = [];
  private readonly particles: AtmosphereParticles;
  private readonly forwardVec = new THREE.Vector3();
  private profile: QualityProfile = QUALITY_PROFILES.low;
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
  private readonly gunBase = new THREE.Vector3(0.2, -0.19, -0.52);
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

  private reduceEffectsValue = false;

  public get reduceEffects(): boolean {
    return this.reduceEffectsValue;
  }

  public set reduceEffects(value: boolean) {
    if (this.reduceEffectsValue === value) return;
    this.reduceEffectsValue = value;
    this.applyEffectToggles();
  }

  private readonly mobile: boolean;

  constructor(container: HTMLElement, state: SimState, quality: GraphicsQuality = 'low', mobile = false) {
    this.mobile = mobile;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    const initialProfile = (mobile ? MOBILE_PROFILES : QUALITY_PROFILES)[quality];
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), initialProfile.pixelRatio);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(container.clientWidth, Math.max(container.clientHeight, 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(FOG_COLOR);
    this.scene.fog = new THREE.Fog(FOG_COLOR, 5, 28);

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
    this.scene.add(new THREE.HemisphereLight(0x6f84b0, 0x120f16, 0.34));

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

    this.buildDungeon(state.maze, state.exitDoor);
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
    addKnifeArm(this.knifeGroup);
    enableDepth(this.knifeGroup);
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
    // Bangun ulang zombie agar kehalusan geometri ikut kualitas baru.
    for (const visual of this.zombieVisuals?.values() ?? []) this.destroyObject(visual.group);
    this.zombieVisuals?.clear();
    const profile = (this.mobile ? MOBILE_PROFILES : QUALITY_PROFILES)[quality];
    this.profile = profile;

    const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), profile.pixelRatio);
    if (Math.abs(this.renderer.getPixelRatio() - dpr) > 0.001) {
      this.renderer.setPixelRatio(dpr);
    }

    this.renderer.shadowMap.enabled = profile.shadows;
    this.ensureComposer(profile.msaa);
    this.applyDetail();
    if (this.bloomPass) {
      this.bloomPass.enabled = profile.bloom && !this.reduceEffects;
      this.bloomPass.strength = profile.bloomStrength;
      this.bloomPass.radius = profile.bloomRadius;
      this.bloomPass.threshold = profile.bloomThreshold;
    }
    this.resizeRenderer();

    this.flashlight.castShadow = profile.shadows;
    if (profile.shadows) {
      this.applyShadowMapSize(this.flashlight, profile.flashlightShadowSize);
    }
    for (const { light } of this.torchLights) {
      light.castShadow = false;
      if (profile.shadows) {
        this.applyShadowMapSize(light, profile.torchShadowSize);
      }
    }
    this.lastTorchShadowTime = -1;

    this.applyEffectToggles();
    for (const mist of this.mists) mist.mesh.visible = profile.mist;
  }

  /** Terapkan budget partikel & bloom mengikuti preset dan reduceEffects. */
  private applyEffectToggles(): void {
    const profile = this.profile;
    if (this.bloomPass) {
      this.bloomPass.enabled = profile.bloom && !this.reduceEffects;
    }
    this.particles.setBudget({
      embers: profile.embers,
      emberRate: profile.emberRate,
      smoke: profile.smoke,
      smokeRate: profile.smokeRate,
      dust: this.reduceEffects ? 0 : profile.dust,
    });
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
    viewPass.clearDepth = true;
    composer.addPass(viewPass);

    const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.5, 0.85);
    bloomPass.enabled = this.profile.bloom && !this.reduceEffects;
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

  private surfaces: { mat: THREE.MeshStandardMaterial; normal: THREE.Texture; rough: THREE.Texture; base: number }[] = [];

  /** Rendah: warna saja. Sedang: + normal map. Tinggi: + roughness map. */
  private applyDetail(): void {
    const { detail, roughness } = this.profile;
    for (const s of this.surfaces) {
      s.mat.normalMap = detail >= 2 ? s.normal : null;
      s.mat.roughnessMap = roughness ? s.rough : null;
      // roughnessMap dikalikan dengan roughness, jadi basisnya dinaikkan.
      s.mat.roughness = roughness ? 1 : s.base;
      s.mat.needsUpdate = true;
    }
  }

  private graffitiNames: string[] = [];
  private graffitiGroup: THREE.Group | null = null;
  private graffitiMaze: Maze | null = null;
  private graffitiDoor: { x: number; z: number } | null = null;

  /** Ganti nama-nama yang ditulis sebagai graffiti di dinding gua. */
  public setGraffitiNames(names: readonly string[], force = false): void {
    const next = [...names];
    if (!force && next.length === this.graffitiNames.length && next.every((name, i) => name === this.graffitiNames[i])) {
      return;
    }
    this.graffitiNames = next;
    if (!this.graffitiMaze || !this.graffitiDoor) return;
    if (this.graffitiGroup) {
      disposeGraffiti(this.graffitiGroup);
      this.graffitiGroup = null;
    }
    if (this.graffitiNames.length === 0) return;
    this.graffitiGroup = buildGraffiti(this.graffitiMaze, this.graffitiDoor, this.graffitiNames);
    this.scene.add(this.graffitiGroup);
  }

  private buildDungeon(maze: Maze, door: { x: number; z: number }): void {
    this.graffitiMaze = maze;
    this.graffitiDoor = door;
    const caveMeshes = buildCave(this.scene, maze, door);
    buildProps(this.scene, maze);

    for (const mesh of caveMeshes) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const map = mat.map as THREE.CanvasTexture;
      this.surfaces.push({ mat, normal: createNormalMap(map, 2), rough: createRoughnessMap(map, mat.roughness), base: mat.roughness });
    }
    this.applyDetail();

    this.buildDecals(maze);
    this.buildMist(maze);
    if (this.graffitiNames.length > 0) {
      this.graffitiGroup = buildGraffiti(maze, door, this.graffitiNames);
      this.scene.add(this.graffitiGroup);
    }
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

      this.torches.push({
        x,
        z,
        baseIntensity: 16,
        phase: this.torches.length * 1.7,
        flicker: 1,
        flameOuter,
        flameInner,
        core,
        glow,
      });
    }

    // Pool lampu: hanya obor terdekat yang memakai PointLight aktif agar shader tetap ringan.
    for (let i = 0; i < Math.min(MAX_TORCH_LIGHTS, this.torches.length); i++) {
      const light = new THREE.PointLight(0xff9d45, 0, 16, 1.8);
      light.position.set(0, 2.2, 0);
      light.shadow.mapSize.set(512, 512);
      light.shadow.camera.near = 0.15;
      light.shadow.camera.far = 15;
      light.shadow.bias = -0.0025;
      light.shadow.normalBias = 0.05;
      light.shadow.autoUpdate = false;
      light.shadow.needsUpdate = true;
      light.visible = false;
      this.scene.add(light);
      this.torchLights.push({ light, torch: null });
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
    const group = new THREE.Group();
    group.position.copy(this.gunBase);
    const slide = buildShotgun(group);
    enableDepth(group);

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
    muzzleFlash.position.set(0, 0.035, -0.58);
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
    muzzleCore.position.set(0, 0.035, -0.59);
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
      const mat = new THREE.MeshStandardMaterial({ color, metalness, roughness, flatShading: true });
      mat.depthTest = false;
      mat.depthWrite = false;
      return mat;
    };
    const bladeMat = viewMat(0xd7dde6, 0.92, 0.18);
    const edgeMat = viewMat(0xb7c0cc, 0.88, 0.24);
    const fullerMat = viewMat(0x7c8492, 0.9, 0.3);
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
    const handle = add(new THREE.BoxGeometry(0.055, 0.075, 0.19), handleMat, 0, 0, 0.07);
    const wraps = [
      add(new THREE.BoxGeometry(0.062, 0.08, 0.026), wrapMat, 0, 0, 0.015),
      add(new THREE.BoxGeometry(0.062, 0.08, 0.026), wrapMat, 0, 0, 0.07),
      add(new THREE.BoxGeometry(0.062, 0.08, 0.026), wrapMat, 0, 0, 0.125),
    ];
    const pommel = add(new THREE.BoxGeometry(0.075, 0.085, 0.035), guardMat, 0, 0, 0.185);
    const guard = add(new THREE.BoxGeometry(0.17, 0.04, 0.045), guardMat, 0, 0, -0.025);
    const blade = add(new THREE.BoxGeometry(0.07, 0.022, 0.32), bladeMat, 0, 0, -0.21);
    const spine = add(new THREE.BoxGeometry(0.022, 0.03, 0.32), edgeMat, -0.024, 0, -0.21);
    const edge = add(new THREE.BoxGeometry(0.018, 0.012, 0.31), edgeMat, 0.028, -0.008, -0.21);
    const fuller = add(new THREE.BoxGeometry(0.014, 0.006, 0.22), fullerMat, 0, 0.013, -0.19);
    const tip = add(new THREE.ConeGeometry(0.05, 0.13, 4), bladeMat, 0, 0, -0.435);
    tip.rotation.x = -Math.PI / 2;
    tip.rotation.y = Math.PI / 4;
    group.add(handle, ...wraps, pommel, guard, blade, spine, edge, fuller, tip);
    group.position.set(-0.31, -0.33, -0.45);
    group.rotation.set(0.25, -0.5, 0.45);
    group.visible = false;
    return group;
  }

  /** Jejak ayunan bilah saat menikam (F); ring kecil agar tidak menutupi lorong. */
  private buildKnifeArc(): THREE.Mesh {
    const geo = new THREE.RingGeometry(0.16, 0.34, 16, 1, Math.PI * 0.15, Math.PI * 0.75);
    const mat = new THREE.MeshBasicMaterial({
      color: hdrColor(0xdbe9ff, 1.8),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(-0.1, -0.22, -0.56);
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

    const addBox = (
      parent: THREE.Object3D,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
    ): THREE.Mesh => {
      // Kehalusan mengikuti kualitas grafis: Rendah 1, Sedang 2, Tinggi 4.
      const seg = this.profile.detail;
      const min = Math.min(w, h, d);
      let geometry: THREE.BufferGeometry;
      if (h > Math.max(w, d) * 1.3) {
        // Bagian memanjang (lengan/kaki) jadi kapsul.
        const r = w / 2;
        geometry = new THREE.CapsuleGeometry(r, Math.max(0.01, h - w), seg + 1, 6 + seg * 3);
        geometry.scale(1, 1, d / w);
      } else {
        geometry = new RoundedBoxGeometry(w, h, d, seg, min * 0.32);
      }
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.position.set(x, y, z);
      parent.add(mesh);
      return mesh;
    };

    interface RigSpec {
      skin: number;
      cloth: number;
      pants: number;
      accent: number;
      bone: number;
      eye: number;
      torsoW: number;
      torsoD: number;
      hipY: number;
      lowerH: number;
      upperH: number;
      shoulderX: number;
      armW: number;
      upperArmLen: number;
      lowerArmLen: number;
      handLen: number;
      hipX: number;
      legW: number;
      upperLegLen: number;
      lowerLegLen: number;
      footH: number;
      footD: number;
      headW: number;
      headH: number;
      headD: number;
      headY: number;
      crouch: number;
      armBaseL: number;
      armBaseR: number;
      armSpread: number;
      lean: number;
      headTilt: number;
      leftSleeve: boolean;
      rightSleeve: boolean;
    }

    // Proporsi tiap tipe menjaga pusat kepala & badan tetap di sekitar headY/bodyY ZOMBIE_CONFIGS.
    const table: Record<ZombieType, RigSpec> = {
      walker: {
        skin: 0x8a9a72,
        cloth: 0x4a4a3c,
        pants: 0x2f3038,
        accent: 0x7a2222,
        bone: 0xd9d1b0,
        eye: 0xffe9a8,
        torsoW: 0.54,
        torsoD: 0.32,
        hipY: 0.64,
        lowerH: 0.24,
        upperH: 0.42,
        shoulderX: 0.345,
        armW: 0.15,
        upperArmLen: 0.28,
        lowerArmLen: 0.26,
        handLen: 0.12,
        hipX: 0.145,
        legW: 0.19,
        upperLegLen: 0.3,
        lowerLegLen: 0.26,
        footH: 0.08,
        footD: 0.26,
        headW: 0.42,
        headH: 0.4,
        headD: 0.42,
        headY: 1.58,
        crouch: 0,
        armBaseL: -1.05,
        armBaseR: -1.05,
        armSpread: 0.07,
        lean: 0.06,
        headTilt: 0.08,
        leftSleeve: true,
        rightSleeve: false,
      },
      runner: {
        skin: 0xa4b09a,
        cloth: 0x5c2b22,
        pants: 0x26282e,
        accent: 0x8f3a26,
        bone: 0xd9d1b0,
        eye: 0xff6b5b,
        torsoW: 0.38,
        torsoD: 0.24,
        hipY: 0.56,
        lowerH: 0.2,
        upperH: 0.38,
        shoulderX: 0.245,
        armW: 0.11,
        upperArmLen: 0.26,
        lowerArmLen: 0.23,
        handLen: 0.1,
        hipX: 0.1,
        legW: 0.14,
        upperLegLen: 0.26,
        lowerLegLen: 0.23,
        footH: 0.07,
        footD: 0.2,
        headW: 0.36,
        headH: 0.34,
        headD: 0.36,
        headY: 1.4,
        crouch: 0.14,
        armBaseL: -1.4,
        armBaseR: -0.78,
        armSpread: 0.08,
        lean: 0.15,
        headTilt: 0.04,
        leftSleeve: true,
        rightSleeve: true,
      },
      brute: {
        skin: 0x7a6654,
        cloth: 0x2a2622,
        pants: 0x1f1d1a,
        accent: 0x4a3626,
        bone: 0xd6cfae,
        eye: 0xff3b30,
        torsoW: 0.86,
        torsoD: 0.44,
        hipY: 0.72,
        lowerH: 0.34,
        upperH: 0.56,
        shoulderX: 0.56,
        armW: 0.26,
        upperArmLen: 0.36,
        lowerArmLen: 0.34,
        handLen: 0.18,
        hipX: 0.22,
        legW: 0.28,
        upperLegLen: 0.34,
        lowerLegLen: 0.3,
        footH: 0.08,
        footD: 0.34,
        headW: 0.54,
        headH: 0.5,
        headD: 0.54,
        headY: 2.02,
        crouch: 0.08,
        armBaseL: -0.55,
        armBaseR: -0.55,
        armSpread: 0.22,
        lean: 0.06,
        headTilt: 0.06,
        leftSleeve: false,
        rightSleeve: false,
      },
      spitter: {
        skin: 0x7fa262,
        cloth: 0x32402c,
        pants: 0x242c22,
        accent: 0x56b83a,
        bone: 0xd6d3b4,
        eye: 0xb6ff5c,
        torsoW: 0.46,
        torsoD: 0.34,
        hipY: 0.6,
        lowerH: 0.24,
        upperH: 0.42,
        shoulderX: 0.3,
        armW: 0.14,
        upperArmLen: 0.28,
        lowerArmLen: 0.25,
        handLen: 0.13,
        hipX: 0.125,
        legW: 0.17,
        upperLegLen: 0.28,
        lowerLegLen: 0.24,
        footH: 0.08,
        footD: 0.22,
        headW: 0.4,
        headH: 0.38,
        headD: 0.42,
        headY: 1.55,
        crouch: 0.12,
        armBaseL: -0.85,
        armBaseR: -0.85,
        armSpread: 0.1,
        lean: 0.07,
        headTilt: 0.02,
        leftSleeve: true,
        rightSleeve: true,
      },
      crawler: {
        skin: 0x74855e,
        cloth: 0x3d4530,
        pants: 0x2b3024,
        accent: 0x6b2222,
        bone: 0xd9d1b0,
        eye: 0xffe066,
        torsoW: 0.36,
        torsoD: 0.3,
        hipY: 0.42,
        lowerH: 0.22,
        upperH: 0.14,
        shoulderX: 0.24,
        armW: 0.12,
        upperArmLen: 0.26,
        lowerArmLen: 0.24,
        handLen: 0.12,
        hipX: 0.1,
        legW: 0.14,
        upperLegLen: 0.18,
        lowerLegLen: 0.16,
        footH: 0.07,
        footD: 0.2,
        headW: 0.36,
        headH: 0.32,
        headD: 0.38,
        headY: 0.8,
        crouch: 0.5,
        armBaseL: -1.3,
        armBaseR: -1.3,
        armSpread: 0.3,
        lean: 0,
        headTilt: -0.35,
        leftSleeve: false,
        rightSleeve: false,
      },
    };
    const spec = table[type];

    const skin = makeMat(spec.skin);
    const cloth = makeMat(spec.cloth);
    const pants = makeMat(spec.pants);
    const accent = makeMat(spec.accent);
    const bone = makeMat(spec.bone, { roughness: 0.6 });
    const eyeMat = new THREE.MeshBasicMaterial({ color: hdrColor(spec.eye, 2.3), toneMapped: false });

    const group = new THREE.Group();
    const rig = new THREE.Group();
    group.add(rig);

    // Hierarki R15: LowerTorso -> UpperTorso -> Head + lengan; kaki di pivot pinggul.
    const lowerTorso = new THREE.Group();
    lowerTorso.position.y = spec.hipY;
    rig.add(lowerTorso);
    addBox(lowerTorso, spec.torsoW * 0.92, spec.lowerH, spec.torsoD * 0.92, pants.mat, 0, spec.lowerH / 2, 0);

    const upperTorso = new THREE.Group();
    upperTorso.position.y = spec.lowerH;
    lowerTorso.add(upperTorso);
    addBox(upperTorso, spec.torsoW, spec.upperH, spec.torsoD, cloth.mat, 0, spec.upperH / 2, 0);

    // Detail pakaian: sobekan/noda, rompi brute, kantung lendir spitter.
    if (type === 'brute') {
      addBox(upperTorso, spec.torsoW * 0.72, spec.upperH * 0.55, 0.03, accent.mat, 0, spec.upperH * 0.48, spec.torsoD / 2 + 0.015);
      addBox(lowerTorso, spec.torsoW * 0.7, 0.06, spec.torsoD * 0.94, accent.mat, 0, spec.lowerH * 0.86, 0);
    } else if (type === 'crawler') {
      addBox(upperTorso, spec.torsoW * 0.5, 0.025, 0.02, accent.mat, spec.torsoW * 0.14, spec.upperH * 0.5, spec.torsoD / 2 + 0.01);
    } else {
      addBox(
        upperTorso,
        spec.torsoW * 0.38,
        spec.upperH * 0.34,
        0.018,
        accent.mat,
        -spec.torsoW * 0.16,
        spec.upperH * 0.28,
        spec.torsoD / 2 + 0.009,
      );
      if (type === 'walker') {
        // Dasi kerja kotor khas L4D2.
        addBox(upperTorso, 0.055, spec.upperH * 0.42, 0.022, accent.mat, 0.02, spec.upperH * 0.62, spec.torsoD / 2 + 0.016);
        addBox(upperTorso, 0.075, 0.055, 0.024, accent.mat, 0.02, spec.upperH * 0.84, spec.torsoD / 2 + 0.018);
      }
      if (type === 'runner') {
        // Hoodie: kantong depan & tali.
        addBox(upperTorso, spec.torsoW * 0.46, 0.06, 0.02, accent.mat, 0, spec.upperH * 0.18, spec.torsoD / 2 + 0.012);
        addBox(upperTorso, 0.02, spec.upperH * 0.3, 0.02, bone.mat, -0.05, spec.upperH * 0.65, spec.torsoD / 2 + 0.012);
        addBox(upperTorso, 0.02, spec.upperH * 0.3, 0.02, bone.mat, 0.05, spec.upperH * 0.65, spec.torsoD / 2 + 0.012);
      }
    }

    if (type === 'crawler') {
      // Tulang rusuk & duri punggung.
      for (let side = -1; side <= 1; side += 2) {
        for (let i = 0; i < 3; i++) {
          const rib = addBox(
            upperTorso,
            0.025,
            0.1,
            spec.torsoD * 0.72,
            bone.mat,
            side * (spec.torsoW / 2 + 0.01),
            spec.upperH * 0.45,
            -0.02 + i * 0.08,
          );
          rib.rotation.z = side * 0.18;
        }
      }
      for (let i = 0; i < 3; i++) {
        const spike = addBox(
          upperTorso,
          0.06,
          0.1,
          0.035,
          bone.mat,
          0,
          spec.upperH * 0.85,
          -spec.torsoD * 0.3 - i * 0.07,
        );
        spike.rotation.x = -0.35;
      }
    }
    if (type === 'brute') {
      addBox(upperTorso, 0.3, 0.22, spec.torsoD * 0.95, skin.mat, -spec.shoulderX, spec.upperH - 0.02, 0);
      addBox(upperTorso, 0.3, 0.22, spec.torsoD * 0.95, skin.mat, spec.shoulderX, spec.upperH - 0.02, 0);
    }
    if (type === 'spitter') {
      const glow = makeMat(0x8be05a, { emissive: 0x39ff14, intensity: 2.4, roughness: 0.45, glow: true });
      const sac = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), glow.mat);
      sac.position.set(0, spec.upperH * 0.46, spec.torsoD / 2 + 0.06);
      sac.scale.set(1, 1.05, 0.65);
      upperTorso.add(sac);
      addBox(lowerTorso, 0.13, 0.13, 0.08, glow.mat, 0, spec.lowerH * 0.5, spec.torsoD * 0.46 + 0.04);
      addBox(upperTorso, 0.02, spec.upperH * 0.22, 0.03, glow.mat, 0.14, spec.upperH * 0.7, spec.torsoD / 2 + 0.012);
    }

    // Kepala di ujung atas upper torso; pusat kotak kepala = headY saat tegak.
    const chestTop = spec.hipY + spec.lowerH + spec.upperH;
    const headOffset = spec.headY - chestTop;
    const head = new THREE.Group();
    head.position.set(0, spec.upperH, 0.02);
    upperTorso.add(head);
    addBox(head, spec.headW, spec.headH, spec.headD, skin.mat, 0, headOffset, 0);
    if (type !== 'brute' && type !== 'crawler') {
      addBox(
        head,
        spec.headW * 0.94,
        spec.headH * 0.22,
        spec.headD * 0.9,
        type === 'runner' ? cloth.mat : accent.mat,
        0,
        headOffset + spec.headH * 0.4,
        -0.01,
      );
    }
    // Alis tebal & mata HDR.
    addBox(
      head,
      spec.headW * 0.86,
      spec.headH * 0.12,
      0.035,
      type === 'brute' ? skin.mat : cloth.mat,
      0,
      headOffset + spec.headH * 0.18,
      spec.headD / 2 + 0.004,
    );
    const eyeW = Math.max(0.045, spec.headW * 0.16);
    const eyeH = Math.max(0.03, spec.headH * 0.13);
    addBox(head, eyeW, eyeH, 0.025, eyeMat, -spec.headW * 0.24, headOffset + spec.headH * 0.06, spec.headD / 2 + 0.012);
    addBox(head, eyeW, eyeH, 0.025, eyeMat, spec.headW * 0.24, headOffset + spec.headH * 0.06, spec.headD / 2 + 0.012);

    // Rahang berengsel + gigi blocky.
    const jaw = new THREE.Group();
    jaw.position.set(0, headOffset - spec.headH * 0.46, spec.headD * 0.16);
    head.add(jaw);
    addBox(jaw, spec.headW * 0.82, spec.headH * 0.2, spec.headD * 0.66, skin.mat, 0, -spec.headH * 0.05, spec.headD * 0.18);
    if (type === 'spitter') {
      const glowMouth = makeMat(0x8be05a, { emissive: 0x39ff14, intensity: 2.8, roughness: 0.4, glow: true });
      addBox(head, spec.headW * 0.5, spec.headH * 0.14, 0.04, glowMouth.mat, 0, headOffset - spec.headH * 0.34, spec.headD / 2 + 0.01);
      addBox(jaw, spec.headW * 0.42, spec.headH * 0.08, 0.04, glowMouth.mat, 0, 0.02, spec.headD * 0.5);
    } else {
      const toothW = Math.max(0.03, spec.headW * 0.11);
      addBox(head, spec.headW * 0.68, spec.headH * 0.09, 0.03, bone.mat, 0, headOffset - spec.headH * 0.48, spec.headD / 2 + 0.008);
      addBox(jaw, spec.headW * 0.6, spec.headH * 0.07, 0.03, bone.mat, 0, 0.02, spec.headD * 0.48);
      if (type === 'crawler') {
        addBox(head, toothW, spec.headH * 0.2, 0.03, bone.mat, -spec.headW * 0.18, headOffset - spec.headH * 0.5, spec.headD / 2 + 0.02);
        addBox(head, toothW, spec.headH * 0.2, 0.03, bone.mat, spec.headW * 0.18, headOffset - spec.headH * 0.5, spec.headD / 2 + 0.02);
      }
    }

    // Leher jika ada celah antara dada dan kepala.
    const neckGap = headOffset - spec.headH / 2;
    if (neckGap > 0.02) {
      addBox(upperTorso, spec.headW * 0.34, neckGap + 0.08, spec.headD * 0.34, skin.mat, 0, spec.upperH - 0.02, 0.01);
    }

    // Lengan R15: upper -> lower -> hand, pivot sendi bahu.
    const shoulderLocalY = spec.upperH - spec.armW * 0.4;
    const buildArm = (
      upper: THREE.Group,
      lower: THREE.Group,
      hand: THREE.Group,
      side: number,
      hasSleeve: boolean,
    ): void => {
      upper.position.set(side * spec.shoulderX, shoulderLocalY, 0);
      addBox(upper, spec.armW, spec.upperArmLen, spec.armW * 1.04, hasSleeve ? cloth.mat : skin.mat, 0, -spec.upperArmLen / 2, 0);
      lower.position.set(0, -spec.upperArmLen, 0);
      addBox(lower, spec.armW * 0.9, spec.lowerArmLen, spec.armW * 0.96, skin.mat, 0, -spec.lowerArmLen / 2, 0);
      if (type === 'spitter') {
        const boilMat = mats.find((entry) => entry.glow)?.mat ?? skin.mat;
        addBox(
          lower,
          spec.armW * 0.5,
          spec.armW * 0.5,
          spec.armW * 0.5,
          boilMat,
          side * -spec.armW * 0.3,
          -spec.lowerArmLen * 0.45,
          spec.armW * 0.35,
        );
      }
      hand.position.set(0, -spec.lowerArmLen, 0);
      addBox(hand, spec.armW * 1.04, spec.handLen, spec.armW * 1.04, skin.mat, 0, -spec.handLen / 2, 0);
      if (type !== 'brute') {
        // Cakar blocky.
        addBox(hand, spec.armW * 0.2, spec.handLen * 0.85, spec.armW * 0.28, bone.mat, -spec.armW * 0.26, -spec.handLen * 1.3, 0.02);
        addBox(hand, spec.armW * 0.2, spec.handLen * 0.85, spec.armW * 0.28, bone.mat, spec.armW * 0.26, -spec.handLen * 1.3, 0.02);
      }
      upper.add(lower);
      lower.add(hand);
      upper.rotation.x = side < 0 ? spec.armBaseL : spec.armBaseR;
      upper.rotation.z = side * spec.armSpread;
      upperTorso.add(upper);
    };
    const leftUpperArm = new THREE.Group();
    const leftLowerArm = new THREE.Group();
    const leftHand = new THREE.Group();
    const rightUpperArm = new THREE.Group();
    const rightLowerArm = new THREE.Group();
    const rightHand = new THREE.Group();
    buildArm(leftUpperArm, leftLowerArm, leftHand, -1, spec.leftSleeve);
    buildArm(rightUpperArm, rightLowerArm, rightHand, 1, spec.rightSleeve);

    // Kaki R15: upper -> lower -> foot, pivot pinggul di rig agar tetap tegak saat torso membungkuk.
    const buildLeg = (upper: THREE.Group, lower: THREE.Group, foot: THREE.Group, side: number): void => {
      upper.position.set(side * spec.hipX, spec.hipY, 0);
      addBox(upper, spec.legW, spec.upperLegLen, spec.legW * 1.04, pants.mat, 0, -spec.upperLegLen / 2, 0);
      lower.position.set(0, -spec.upperLegLen, 0);
      addBox(lower, spec.legW * 0.88, spec.lowerLegLen * 0.3, spec.legW * 0.95, pants.mat, 0, -spec.lowerLegLen * 0.15, 0);
      addBox(lower, spec.legW * 0.86, spec.lowerLegLen * 0.74, spec.legW * 0.9, skin.mat, 0, -spec.lowerLegLen * 0.66, 0);
      foot.position.set(0, -spec.lowerLegLen, 0);
      addBox(foot, spec.legW * 1.12, spec.footH, spec.footD, accent.mat, 0, -spec.footH / 2, spec.footD * 0.22);
      upper.add(lower);
      lower.add(foot);
      rig.add(upper);
    };
    const leftUpperLeg = new THREE.Group();
    const leftLowerLeg = new THREE.Group();
    const leftFoot = new THREE.Group();
    const rightUpperLeg = new THREE.Group();
    const rightLowerLeg = new THREE.Group();
    const rightFoot = new THREE.Group();
    buildLeg(leftUpperLeg, leftLowerLeg, leftFoot, -1);
    buildLeg(rightUpperLeg, rightLowerLeg, rightFoot, 1);

    this.enableShadows(group, true, true);

    return {
      group,
      rig,
      lowerTorso,
      upperTorso,
      head,
      jaw,
      leftUpperArm,
      leftLowerArm,
      leftHand,
      rightUpperArm,
      rightLowerArm,
      rightHand,
      leftUpperLeg,
      leftLowerLeg,
      leftFoot,
      rightUpperLeg,
      rightLowerLeg,
      rightFoot,
      armBaseL: spec.armBaseL,
      armBaseR: spec.armBaseR,
      armSpread: spec.armSpread,
      crouch: spec.crouch,
      headTilt: spec.headTilt,
      crawler: type === 'crawler',
      mats,
      lean: spec.lean,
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
    const progress01 = state.reloadTimer > 0 ? 1 - state.reloadTimer / RELOAD_TIME : 0;
    animateViewModel(this.gunGroup, this.gunSlide, progress01, state.playerYaw, time, state.playerMoving, state.playerHp / 100, this.reduceEffects ? 0 : Math.max(0, state.shotCooldown - 0.35) / 0.2);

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
    const holding = state.weapon === 'knife';
    this.knifeGroup.visible = knifeActive || holding;
    this.gunGroup.visible = state.weapon === 'shotgun';
    this.gunGroup.position.y -= state.switchTimer;
    if (holding && !knifeActive) {
      this.knifeGroup.position.set(0.22 + swayX, -0.24 + swayY - state.switchTimer, -0.45);
      this.knifeGroup.rotation.set(0.35, -0.3, -0.25);
    }
    // Tebasan cepat (F) memakai tangan kiri: lepas dari pelindung laras, tetap dua tangan.
    const offhand = knifeActive && !holding;
    this.knifeGroup.scale.x = offhand ? -1.2 : 1.2;
    (this.gunGroup.userData.rig as { left: THREE.Object3D }).left.visible = !offhand;
    if (offhand) this.gunGroup.position.y -= 0.05;
    this.arsenalFx ??= new ArsenalFx(this.scene, this.viewCamera);
    this.arsenalFx.update(state, time, this.gunBase);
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

  private acidMeshes: THREE.Mesh[] = [];
  private blastFx: BlastFx | null = null;
  private ghostFx: GhostFx | null = null;
  private arsenalFx: ArsenalFx | null = null;
  private readonly acidGeometry = new THREE.CircleGeometry(1.3, 24).rotateX(-Math.PI / 2);
  private readonly acidMaterial = new THREE.MeshBasicMaterial({ color: 0x5cff1a, transparent: true, opacity: 0.55, depthWrite: false });

  private syncAcid(state: SimState): void {
    while (this.acidMeshes.length < state.acidPools.length) {
      const mesh = new THREE.Mesh(this.acidGeometry, this.acidMaterial);
      this.scene.add(mesh);
      this.acidMeshes.push(mesh);
    }
    this.acidMeshes.forEach((mesh, i) => {
      const pool = state.acidPools[i];
      mesh.visible = !!pool;
      if (pool) {
        mesh.position.set(pool.x, 0.06, pool.z);
        mesh.scale.setScalar(Math.min(1, pool.ttl));
      }
    });
  }

  private syncZombies(state: SimState, time: number): void {
    const active = new Set<number>();

    for (const zombie of state.zombies) {
      active.add(zombie.id);
      let visual = this.zombieVisuals.get(zombie.id);
      if (!visual) {
        visual = this.buildZombieVisual(zombie.type, zombie.id * 1.37);
        const detail = this.profile.detail;
        decorateZombie(visual.group, visual.head, zombie.id, detail >= 4 ? 3 : detail >= 2 ? 2 : 1, zombie.type === 'spitter');
        if (zombie.type === 'brute') addBruteBelly(visual.group, visual.upperTorso, visual.head, [visual.leftUpperArm, visual.rightUpperArm]);
        this.zombieVisuals.set(zombie.id, visual);
        this.scene.add(visual.group);
      }

      const group = visual.group;
      group.visible = true;
      group.position.set(zombie.x, 0, zombie.z);
      const anim = group.userData as { t?: number; move?: number; yaw?: number; look?: number };
      const dt = Math.min(0.1, time - (anim.t ?? time));
      anim.t = time;
      anim.move = THREE.MathUtils.damp(anim.move ?? 0, zombie.moving ? 1 : 0, 7, dt);
      const prevYaw = anim.yaw ?? zombie.yaw;
      const turn = Math.atan2(Math.sin(zombie.yaw - prevYaw), Math.cos(zombie.yaw - prevYaw));
      anim.yaw = prevYaw + turn * (1 - Math.exp(-10 * dt));
      group.rotation.y = anim.yaw;

      // Spitter menunduk, lalu menegak saat akan meludah.
      const hunch = zombie.type === 'spitter' && !(zombie.windup && zombie.windup > 0) && zombie.attackAnim <= 0 ? 0.4 : 0;
      const basePitch = visual.crouch + visual.lean + hunch;
      // Brute membengkak; crawler terbalik saat menempel di atap.
      const swell = zombie.swell ?? 0;
      const pulse = swell ? Math.sin(time * 25) * 0.04 * swell : 0;
      const belly = group.userData.belly as THREE.Object3D | undefined;
      belly?.scale.set(1 + swell * 1.5 + pulse * 3, 1 + swell + pulse * 3, 1 + swell * 1.3 + pulse * 3);
      visual.upperTorso.scale.set(1 + swell * 0.25, 1, 1 + swell * 0.25);
      const climb = zombie.climb ?? 0;
      const clinging = climb > 0.3 && !(zombie.leap && zombie.leap > 0.4);
      const wx = zombie.wallX ?? 0;
      const wz = zombie.wallZ ?? 0;
      const onWall = clinging && (wx !== 0 || wz !== 0);
      const onRoof = clinging && !onWall;
      const side = Math.sign(wx * Math.cos(anim.yaw) - wz * Math.sin(anim.yaw)) || 1;
      const data = group.userData as { roll?: number };
      data.roll = THREE.MathUtils.damp(data.roll ?? 0, onWall ? (side * Math.PI) / 2 : onRoof ? Math.PI : 0, 9, dt);
      group.rotation.z = data.roll;
      group.position.y = climb + (onRoof ? 0.8 : 0);
      if (onWall) group.position.set(zombie.x + wx * 0.28, climb, zombie.z + wz * 0.28);
      visual.leftUpperArm.visible = !zombie.lostArmL;
      visual.rightUpperArm.visible = !zombie.lostArmR;
      visual.leftLowerLeg.visible = !zombie.lostLegL;
      visual.rightLowerLeg.visible = !zombie.lostLegR;
      if (zombie.lostLegL && zombie.lostLegR) group.position.y = -0.45;
      else if (zombie.lostLegL || zombie.lostLegR) group.rotation.z = (zombie.lostLegL ? -0.12 : 0.12) + Math.sin(zombie.bobPhase * 1.9) * 0.08;

      if (!zombie.alive) {
        const collapse = Math.min(1, Math.max(0, 1 - zombie.deathTimer / DEATH_ANIM_TIME));
        visual.lowerTorso.rotation.x = basePitch * (1 - collapse);
        visual.rig.position.set(0, collapse * 0.1, 0);
        visual.rig.rotation.set(collapse * 1.42, 0, collapse * 0.15);
        visual.leftUpperArm.rotation.set(
          visual.armBaseL - collapse * 0.7,
          0,
          -visual.armSpread - collapse * 0.5,
        );
        visual.rightUpperArm.rotation.set(
          visual.armBaseR - collapse * 0.7,
          0,
          visual.armSpread + collapse * 0.5,
        );
        visual.leftLowerArm.rotation.x = -0.42 - collapse * 0.35;
        visual.rightLowerArm.rotation.x = -0.42 - collapse * 0.35;
        visual.leftUpperLeg.rotation.set(collapse * 0.25, 0, 0);
        visual.rightUpperLeg.rotation.set(-collapse * 0.2, 0, 0);
        visual.leftLowerLeg.rotation.x = 0;
        visual.rightLowerLeg.rotation.x = 0;
        visual.head.rotation.set(visual.headTilt + collapse * 0.35, 0, 0);
        visual.jaw.rotation.x = 0.15 + collapse * 0.35;
        for (const entry of visual.mats) {
          entry.mat.emissive.setHex(entry.emissive);
          entry.mat.emissiveIntensity = entry.emissiveIntensity * 0.5;
        }
        continue;
      }

      const walk = Math.sin(zombie.bobPhase * 1.9) * anim.move;
      // Pincang: tiap zombie menyeret satu kaki dengan kadar berbeda.
      const limp = 1 - (zombie.id % 3) * 0.22;
      const idle = Math.sin(time * 1.7 + visual.phase);
      const bob = zombie.moving
        ? Math.abs(Math.sin(zombie.bobPhase * 1.9)) * (visual.crawler ? 0.035 : 0.055)
        : idle * 0.012;
      const attackProgress =
        zombie.attackAnim > 0 ? Math.min(1, Math.max(0, 1 - zombie.attackAnim / 0.38)) : 0;
      const lunge = zombie.attackAnim > 0 ? Math.sin(attackProgress * Math.PI) : 0;
      const hitRecoil = zombie.hitFlash > 0 ? Math.min(1, zombie.hitFlash / 0.12) : 0;
      const stride = visual.crawler ? 0.34 : 0.55;

      visual.rig.position.set(0, bob, lunge * 0.24 - hitRecoil * 0.05);
      visual.rig.rotation.set(
        0,
        0,
        Math.sin(time * 1.5 + visual.phase) * 0.025 + walk * 0.02,
      );
      visual.lowerTorso.rotation.x =
        basePitch + lunge * 0.14 - hitRecoil * 0.08 + idle * 0.018;
      visual.leftUpperLeg.rotation.set(walk * stride, 0, 0);
      visual.rightUpperLeg.rotation.set(-walk * stride * limp, 0, 0);
      visual.leftLowerLeg.rotation.x = Math.max(0, -walk) * stride * 1.1;
      visual.rightLowerLeg.rotation.x = Math.max(0, walk) * stride * 1.1;
      visual.leftUpperArm.rotation.set(
        visual.armBaseL - walk * 0.22 - lunge * 0.75,
        0,
        -visual.armSpread - walk * 0.05,
      );
      visual.rightUpperArm.rotation.set(
        visual.armBaseR + walk * 0.22 - lunge * 0.75,
        0,
        visual.armSpread - walk * 0.05,
      );
      visual.leftLowerArm.rotation.x = -0.42 - lunge * 0.85 - walk * 0.2 - hitRecoil * 0.2;
      visual.rightLowerArm.rotation.x = -0.42 - lunge * 0.85 + walk * 0.2 - hitRecoil * 0.2;
      visual.head.rotation.x = visual.headTilt - lunge * 0.22 + idle * 0.03 + hitRecoil * 0.12;
      // Pinggul berputar saat melangkah; kepala menoleh ke pemain saat sadar.
      visual.lowerTorso.rotation.y = walk * 0.14;
      const toPlayer = Math.atan2(state.playerX - zombie.x, state.playerZ - zombie.z) - anim.yaw;
      const target = zombie.alert
        ? THREE.MathUtils.clamp(Math.atan2(Math.sin(toPlayer), Math.cos(toPlayer)), -0.7, 0.7)
        : Math.sin(time * 0.6 + visual.phase) * 0.35;
      anim.look = THREE.MathUtils.damp(anim.look ?? 0, target, 5, dt);
      visual.head.rotation.y = anim.look - walk * 0.14;
      visual.head.rotation.z = Math.sin(time * 1.1 + visual.phase * 2) * 0.09;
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

  /** Tempatkan pool lampu pada obor terdekat pemain; slot 0 = paling dekat. */
  private updateTorchLights(): void {
    const px = this.camera.position.x;
    const pz = this.camera.position.z;
    const chosen: Torch[] = [];
    for (const slot of this.torchLights) {
      let best: Torch | null = null;
      let bestDist = Infinity;
      for (const torch of this.torches) {
        if (chosen.includes(torch)) continue;
        const dx = torch.x - px;
        const dz = torch.z - pz;
        const dist = dx * dx + dz * dz;
        if (dist < bestDist) {
          bestDist = dist;
          best = torch;
        }
      }
      slot.torch = best;
      if (best) {
        chosen.push(best);
        slot.light.position.set(best.x, 2.2, best.z);
        slot.light.intensity = best.baseIntensity * best.flicker;
        slot.light.visible = true;
      } else {
        slot.light.visible = false;
      }
    }
  }

  /** Hanya obor terdekat yang membentuk bayangan; sisanya hemat biaya render. */
  private updateTorchShadows(time: number): void {
    const count = this.profile.shadows ? this.profile.torchShadowCount : 0;
    let changed = false;
    for (let i = 0; i < this.torchLights.length; i++) {
      const { light, torch } = this.torchLights[i];
      const shouldCast = i < count && torch !== null;
      if (light.castShadow !== shouldCast) {
        light.castShadow = shouldCast;
        if (shouldCast) light.shadow.needsUpdate = true;
        changed = true;
      }
    }

    if (changed || this.lastTorchShadowTime < 0 || time - this.lastTorchShadowTime >= TORCH_SHADOW_INTERVAL) {
      this.lastTorchShadowTime = time;
      const shadowCount = Math.min(count, this.torchLights.length);
      for (let i = 0; i < shadowCount; i++) {
        const { light, torch } = this.torchLights[i];
        if (torch && light.castShadow) light.shadow.needsUpdate = true;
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
        0.88 + 0.09 * Math.sin(time * 9 + torch.phase) + 0.03 * Math.sin(time * 19.3 + torch.phase * 1.9);
      torch.flicker = flicker;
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
    this.updateTorchLights();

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
    this.syncAcid(state);
    this.ghostFx ??= new GhostFx(this.scene);
    this.ghostFx.update(state, this.reduceEffects);
    this.blastFx ??= new BlastFx(this.scene);
    this.blastFx.update(state, time, this.profile.detail, this.reduceEffects);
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
    this.blastFx?.dispose();
    this.ghostFx?.dispose();
    this.arsenalFx?.dispose();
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
