import type { FloatingText, Particle, ShockwaveRing } from './types';

const MAX_PARTICLES = 55;
const MAX_RINGS = 10;

export class VfxManager {
  particles: Particle[] = [];
  rings: ShockwaveRing[] = [];
  floatingTexts: FloatingText[] = [];

  clear(): void {
    this.particles.length = 0;
    this.rings.length = 0;
    this.floatingTexts.length = 0;
  }

  update(dt: number): void {
    // In-place compaction avoids per-frame array allocations from .filter()
    let pWrite = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life > 0) {
        p.vy -= p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        this.particles[pWrite++] = p;
      }
    }
    this.particles.length = pWrite;

    let rWrite = 0;
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life > 0) {
        const progress = 1 - Math.max(0, r.life / r.maxLife);
        r.radius = 0.25 + (r.maxRadius - 0.25) * progress;
        this.rings[rWrite++] = r;
      }
    }
    this.rings.length = rWrite;

    let tWrite = 0;
    for (let i = 0; i < this.floatingTexts.length; i++) {
      const ft = this.floatingTexts[i];
      ft.life -= dt;
      if (ft.life > 0) {
        ft.y += ft.vy * dt;
        this.floatingTexts[tWrite++] = ft;
      }
    }
    this.floatingTexts.length = tWrite;
  }

  spawnBurst(x: number, y: number, z: number, color: string, count: number): void {
    const budget = Math.max(0, MAX_PARTICLES - this.particles.length);
    const n = Math.min(count, budget);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 7.5;
      this.particles.push({
        x,
        y,
        z,
        vx: Math.cos(a) * spd,
        vy: 1.5 + Math.random() * 5.5,
        vz: Math.sin(a) * spd,
        life: 0.25 + Math.random() * 0.28,
        maxLife: 0.53,
        size: 1.8 + Math.random() * 2.2,
        color,
        gravity: 13,
      });
    }
  }

  spawnRing(x: number, y: number, z: number, maxRadius: number, color: string, lineWidth: number): void {
    if (this.rings.length >= MAX_RINGS) this.rings.shift();
    this.rings.push({ x, y, z, radius: 0.25, maxRadius, life: 0.34, maxLife: 0.34, color, lineWidth });
  }

  spawnFloatingText(
    x: number,
    y: number,
    z: number,
    text: string,
    subText: string | undefined,
    color: string,
    scale: number
  ): void {
    this.floatingTexts.push({ x, y, z, vy: 1.2, text, subText, color, life: 1.15, maxLife: 1.15, scale });
  }
}
