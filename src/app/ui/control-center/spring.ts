// A box on four springs. Each step is the exact solution of the damped spring, so the motion is the same at 30, 60 and
// 144 frames a second, and one step is enough for a frame of any length.
import type { Box } from './grid.ts';

/** `k`: stiffness, 1/s². `damping`: 1 is critical; above it is not solved here. */
export interface Law {
  k: number;
  damping: number;
}

class Axis {
  v = 0;
  to: number;
  constructor(public now: number) {
    this.to = now;
  }
  step(dt: number, { k, damping }: Law): boolean {
    const w = Math.sqrt(k),
      d = this.now - this.to,
      { v } = this;
    if (d === 0 && v === 0) return false;
    if (damping >= 1) {
      const e = Math.exp(-w * dt),
        c = v + w * d;
      this.now = this.to + (d + c * dt) * e;
      this.v = (v - w * c * dt) * e;
    } else {
      const a = damping * w,
        b = w * Math.sqrt(1 - damping * damping),
        e = Math.exp(-a * dt),
        cos = Math.cos(b * dt),
        sin = Math.sin(b * dt),
        s = (v + a * d) / b;
      this.now = this.to + e * (d * cos + s * sin);
      this.v = e * (v * cos - (a * s + b * d) * sin);
    }
    if (Math.abs(this.v) >= 1 || Math.abs(this.to - this.now) >= 0.05) return true;
    this.rest();
    return false;
  }
  rest() {
    this.now = this.to;
    this.v = 0;
  }
}

export class Spring {
  readonly x: Axis;
  readonly y: Axis;
  readonly w: Axis;
  readonly h: Axis;
  constructor(at: Box) {
    this.x = new Axis(at.x);
    this.y = new Axis(at.y);
    this.w = new Axis(at.w);
    this.h = new Axis(at.h);
  }
  aim(at: Box) {
    this.x.to = at.x;
    this.y.to = at.y;
    this.w.to = at.w;
    this.h.to = at.h;
  }
  /** Goes on by `dt` seconds. Whether it still moves. */
  step(dt: number, law: Law): boolean {
    const x = this.x.step(dt, law),
      y = this.y.step(dt, law),
      w = this.w.step(dt, law),
      h = this.h.step(dt, law);
    return x || y || w || h;
  }
  /** Is there at once: for whoever asked for less motion. */
  rest() {
    this.x.rest();
    this.y.rest();
    this.w.rest();
    this.h.rest();
  }
  /** How far it is from its place. */
  get away() {
    return Math.hypot(this.x.now - this.x.to, this.y.now - this.y.to);
  }
}
