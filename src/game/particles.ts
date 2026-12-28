import * as THREE from 'three';
import { createRng } from './maze';

export interface TorchEmitter {
  x: number;
  y: number;
  z: number;
}

export interface AtmosphereBudget {
  /** Jumlah maksimum bara api yang hidup. */
  embers: number;
  /** Peluang pancaran bara per obor per detik. */
  emberRate: number;
  smoke: number;
  smokeRate: number;
  dust: number;
}

const MAX_EMBERS = 72;
const MAX_SMOKE = 40;
const MAX_DUST = 180;
const DUST_RADIUS = 7;
const TAU = Math.PI * 2;

/** Kumpulan titik additive dengan atribut posisi + warna (fade lewat kecerahan). */
class PointCloud {
  readonly points: THREE.Points;
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  readonly capacity: number;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;

  constructor(glowTexture: THREE.Texture, capacity: number, size: number) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    const geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.posAttr);
    geometry.setAttribute('color', this.colAttr);
    const material = new THREE.PointsMaterial({
      map: glowTexture,
      size,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
  }

  commit(): void {
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
  }
}

/** Partikel atmosfer: bara & asap obor serta debu yang melayang di kerucut senter. */
export class AtmosphereParticles {
  private readonly embers: PointCloud;
  private readonly smoke: PointCloud;
  private readonly dust: PointCloud;
  private readonly emitters: TorchEmitter[];
  private readonly ceilingY: number;
  private readonly rng: () => number;
  private budget: AtmosphereBudget = { embers: 0, emberRate: 0, smoke: 0, smokeRate: 0, dust: 0 };
  private emberAccumulator = 0;
  private smokeAccumulator = 0;

  private readonly emberActive = new Uint8Array(MAX_EMBERS);
  private readonly emberAge = new Float32Array(MAX_EMBERS);
  private readonly emberLife = new Float32Array(MAX_EMBERS);
  private readonly emberVx = new Float32Array(MAX_EMBERS);
  private readonly emberVy = new Float32Array(MAX_EMBERS);
  private readonly emberVz = new Float32Array(MAX_EMBERS);
  private readonly emberPhase = new Float32Array(MAX_EMBERS);
  private readonly emberWobble = new Float32Array(MAX_EMBERS);
  private readonly emberStrength = new Float32Array(MAX_EMBERS);

  private readonly smokeActive = new Uint8Array(MAX_SMOKE);
  private readonly smokeAge = new Float32Array(MAX_SMOKE);
  private readonly smokeLife = new Float32Array(MAX_SMOKE);
  private readonly smokeVx = new Float32Array(MAX_SMOKE);
  private readonly smokeVy = new Float32Array(MAX_SMOKE);
  private readonly smokeVz = new Float32Array(MAX_SMOKE);
  private readonly smokePhase = new Float32Array(MAX_SMOKE);
  private readonly smokeStrength = new Float32Array(MAX_SMOKE);

  private readonly dustVx = new Float32Array(MAX_DUST);
  private readonly dustVy = new Float32Array(MAX_DUST);
  private readonly dustVz = new Float32Array(MAX_DUST);
  private readonly dustSeed = new Float32Array(MAX_DUST);
  private readonly dustStrength = new Float32Array(MAX_DUST);

  constructor(
    glowTexture: THREE.Texture,
    emitters: TorchEmitter[],
    ceilingY: number,
    seed: number,
    startX: number,
    startZ: number,
  ) {
    this.emitters = emitters;
    this.ceilingY = ceilingY;
    this.rng = createRng(seed >>> 0);
    this.embers = new PointCloud(glowTexture, MAX_EMBERS, 0.045);
    this.smoke = new PointCloud(glowTexture, MAX_SMOKE, 0.2);
    this.dust = new PointCloud(glowTexture, MAX_DUST, 0.022);

    for (let i = 0; i < MAX_DUST; i++) {
      const o = i * 3;
      this.dust.positions[o] = startX + (this.rng() - 0.5) * 2 * DUST_RADIUS;
      this.dust.positions[o + 1] = 0.25 + this.rng() * Math.max(0.2, ceilingY - 0.5);
      this.dust.positions[o + 2] = startZ + (this.rng() - 0.5) * 2 * DUST_RADIUS;
      this.dustVx[i] = (this.rng() - 0.5) * 0.07;
      this.dustVy[i] = (this.rng() - 0.5) * 0.03;
      this.dustVz[i] = (this.rng() - 0.5) * 0.07;
      this.dustSeed[i] = this.rng() * TAU;
      this.dustStrength[i] = 0.55 + this.rng() * 0.45;
    }
    this.dust.commit();
    this.setBudget(this.budget);
  }

  addTo(scene: THREE.Scene): void {
    scene.add(this.embers.points, this.smoke.points, this.dust.points);
  }

  setBudget(budget: AtmosphereBudget): void {
    this.budget = budget;
    const hasEmitters = this.emitters.length > 0;
    this.embers.points.visible = hasEmitters && budget.embers > 0 && budget.emberRate > 0;
    this.smoke.points.visible = hasEmitters && budget.smoke > 0 && budget.smokeRate > 0;
    this.dust.points.visible = budget.dust > 0;
    if (!this.embers.points.visible) this.emberAccumulator = 0;
    if (!this.smoke.points.visible) this.smokeAccumulator = 0;
  }

  update(dt: number, time: number, cameraPos: THREE.Vector3, forward: THREE.Vector3): void {
    const step = Math.min(Math.max(dt, 0), 0.1);
    this.updateEmbers(step);
    this.updateSmoke(step);
    this.updateDust(step, time, cameraPos, forward);
  }

  private updateEmbers(dt: number): void {
    if (!this.embers.points.visible) return;
    this.emberAccumulator += dt * this.budget.emberRate * this.emitters.length;
    let spawns = 0;
    while (this.emberAccumulator >= 1 && spawns < 6) {
      this.spawnEmber();
      this.emberAccumulator -= 1;
      spawns++;
    }
    if (this.emberAccumulator > 4) this.emberAccumulator = 4;

    const limit = Math.min(this.budget.embers, MAX_EMBERS);
    for (let i = 0; i < MAX_EMBERS; i++) {
      const o = i * 3;
      if (i >= limit || !this.emberActive[i]) {
        this.emberActive[i] = 0;
        this.embers.colors[o] = 0;
        this.embers.colors[o + 1] = 0;
        this.embers.colors[o + 2] = 0;
        continue;
      }
      this.emberAge[i] += dt;
      if (this.emberAge[i] >= this.emberLife[i]) {
        this.emberActive[i] = 0;
        this.embers.colors[o] = 0;
        this.embers.colors[o + 1] = 0;
        this.embers.colors[o + 2] = 0;
        continue;
      }
      const age = this.emberAge[i];
      const phase = this.emberPhase[i];
      const wobble = Math.sin(age * 7 + phase) * this.emberWobble[i];
      this.embers.positions[o] += (this.emberVx[i] + wobble) * dt;
      this.embers.positions[o + 1] += this.emberVy[i] * dt;
      this.embers.positions[o + 2] += (this.emberVz[i] + Math.cos(age * 6.3 + phase) * this.emberWobble[i]) * dt;

      const t = age / this.emberLife[i];
      const fade = Math.min(1, age * 12) * (1 - t) * (1 - 0.35 * t);
      const b = this.emberStrength[i] * fade * 2.1;
      this.embers.colors[o] = b;
      this.embers.colors[o + 1] = 0.56 * b;
      this.embers.colors[o + 2] = 0.18 * b;
    }
    this.embers.commit();
  }

  private spawnEmber(): void {
    const limit = Math.min(this.budget.embers, MAX_EMBERS);
    for (let i = 0; i < limit; i++) {
      if (this.emberActive[i]) continue;
      const emitter = this.emitters[Math.floor(this.rng() * this.emitters.length)];
      const o = i * 3;
      this.embers.positions[o] = emitter.x + (this.rng() - 0.5) * 0.14;
      this.embers.positions[o + 1] = emitter.y + this.rng() * 0.12;
      this.embers.positions[o + 2] = emitter.z + (this.rng() - 0.5) * 0.14;
      this.emberActive[i] = 1;
      this.emberAge[i] = 0;
      this.emberLife[i] = 0.65 + this.rng() * 0.9;
      this.emberVx[i] = (this.rng() - 0.5) * 0.24;
      this.emberVy[i] = 0.32 + this.rng() * 0.5;
      this.emberVz[i] = (this.rng() - 0.5) * 0.24;
      this.emberPhase[i] = this.rng() * TAU;
      this.emberWobble[i] = 0.04 + this.rng() * 0.09;
      this.emberStrength[i] = 0.6 + this.rng() * 0.4;
      return;
    }
  }

  private updateSmoke(dt: number): void {
    if (!this.smoke.points.visible) return;
    this.smokeAccumulator += dt * this.budget.smokeRate * this.emitters.length;
    let spawns = 0;
    while (this.smokeAccumulator >= 1 && spawns < 4) {
      this.spawnSmoke();
      this.smokeAccumulator -= 1;
      spawns++;
    }
    if (this.smokeAccumulator > 4) this.smokeAccumulator = 4;

    const limit = Math.min(this.budget.smoke, MAX_SMOKE);
    for (let i = 0; i < MAX_SMOKE; i++) {
      const o = i * 3;
      if (i >= limit || !this.smokeActive[i]) {
        this.smokeActive[i] = 0;
        this.smoke.colors[o] = 0;
        this.smoke.colors[o + 1] = 0;
        this.smoke.colors[o + 2] = 0;
        continue;
      }
      this.smokeAge[i] += dt;
      if (this.smokeAge[i] >= this.smokeLife[i]) {
        this.smokeActive[i] = 0;
        this.smoke.colors[o] = 0;
        this.smoke.colors[o + 1] = 0;
        this.smoke.colors[o + 2] = 0;
        continue;
      }
      const age = this.smokeAge[i];
      const phase = this.smokePhase[i];
      this.smoke.positions[o] += (this.smokeVx[i] + Math.sin(age * 1.9 + phase) * 0.05) * dt;
      this.smoke.positions[o + 1] += this.smokeVy[i] * dt;
      this.smoke.positions[o + 2] += (this.smokeVz[i] + Math.cos(age * 1.6 + phase) * 0.05) * dt;

      const t = age / this.smokeLife[i];
      const fade = Math.min(1, age * 3) * Math.pow(1 - t, 1.4);
      const b = this.smokeStrength[i] * fade * 0.5;
      this.smoke.colors[o] = 0.28 * b;
      this.smoke.colors[o + 1] = 0.2 * b;
      this.smoke.colors[o + 2] = 0.13 * b;
    }
    this.smoke.commit();
  }

  private spawnSmoke(): void {
    const limit = Math.min(this.budget.smoke, MAX_SMOKE);
    for (let i = 0; i < limit; i++) {
      if (this.smokeActive[i]) continue;
      const emitter = this.emitters[Math.floor(this.rng() * this.emitters.length)];
      const o = i * 3;
      this.smoke.positions[o] = emitter.x + (this.rng() - 0.5) * 0.1;
      this.smoke.positions[o + 1] = emitter.y + 0.24 + this.rng() * 0.16;
      this.smoke.positions[o + 2] = emitter.z + (this.rng() - 0.5) * 0.1;
      this.smokeActive[i] = 1;
      this.smokeAge[i] = 0;
      this.smokeLife[i] = 1.2 + this.rng() * 1.1;
      this.smokeVx[i] = (this.rng() - 0.5) * 0.12;
      this.smokeVy[i] = 0.24 + this.rng() * 0.22;
      this.smokeVz[i] = (this.rng() - 0.5) * 0.12;
      this.smokePhase[i] = this.rng() * TAU;
      this.smokeStrength[i] = 0.5 + this.rng() * 0.5;
      return;
    }
  }

  private updateDust(dt: number, time: number, cameraPos: THREE.Vector3, forward: THREE.Vector3): void {
    if (!this.dust.points.visible) return;
    const limit = Math.min(this.budget.dust, MAX_DUST);
    const positions = this.dust.positions;
    const colors = this.dust.colors;
    const ceilingMax = Math.max(0.6, this.ceilingY - 0.15);

    for (let i = 0; i < MAX_DUST; i++) {
      const o = i * 3;
      if (i >= limit) {
        colors[o] = 0;
        colors[o + 1] = 0;
        colors[o + 2] = 0;
        continue;
      }
      const seed = this.dustSeed[i];
      let x = positions[o] + (this.dustVx[i] + Math.sin(time * 0.35 + seed) * 0.02) * dt;
      let y = positions[o + 1] + (this.dustVy[i] + Math.sin(time * 0.55 + seed * 1.7) * 0.012) * dt;
      let z = positions[o + 2] + (this.dustVz[i] + Math.cos(time * 0.31 + seed * 1.3) * 0.02) * dt;

      if (x - cameraPos.x > DUST_RADIUS) x -= DUST_RADIUS * 2;
      else if (x - cameraPos.x < -DUST_RADIUS) x += DUST_RADIUS * 2;
      if (z - cameraPos.z > DUST_RADIUS) z -= DUST_RADIUS * 2;
      else if (z - cameraPos.z < -DUST_RADIUS) z += DUST_RADIUS * 2;
      const minY = 0.18;
      const spanY = ceilingMax - minY;
      if (y < minY) y += spanY;
      else if (y > ceilingMax) y -= spanY;

      positions[o] = x;
      positions[o + 1] = y;
      positions[o + 2] = z;

      const dx = x - cameraPos.x;
      const dy = y - cameraPos.y;
      const dz = z - cameraPos.z;
      const distSq = dx * dx + dy * dy + dz * dz;
      let b = 0;
      if (distSq > 0.16) {
        const dist = Math.sqrt(distSq);
        const cosA = (dx * forward.x + dy * forward.y + dz * forward.z) / dist;
        if (cosA > 0.8) {
          const beam = THREE.MathUtils.smoothstep(cosA, 0.84, 0.955);
          const near = THREE.MathUtils.smoothstep(dist, 0.35, 1.1);
          const far = 1 - THREE.MathUtils.smoothstep(dist, 8.5, 11.5);
          const twinkle = 0.55 + 0.45 * Math.sin(time * (0.9 + seed * 0.15) + seed * 2.7);
          b = beam * near * far * twinkle * this.dustStrength[i] * 0.85;
        }
      }
      const bd = b * 1.2;
      colors[o] = bd;
      colors[o + 1] = bd * 0.88;
      colors[o + 2] = bd * 0.68;
    }
    this.dust.commit();
  }
}
