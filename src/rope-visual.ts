import { Vector3 } from 'three';

const STEP = 1 / 120;
const FLOOR = -0.31925;
const SEGMENTS = 24;

/** A light, inertial string for drawing only; it never applies forces to the bodies. */
export class RopeVisual {
  readonly points = Array.from({ length: SEGMENTS + 1 }, () => new Vector3());
  private readonly nodes = this.points.map(() => new Vector3());
  private readonly old = this.points.map(() => new Vector3());
  private readonly previous = this.points.map(() => new Vector3());
  private readonly inputA = new Vector3();
  private readonly inputB = new Vector3();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly ballCenter = new Vector3();
  private readonly candidate = new Vector3();
  private ballRadius = 0;
  private accumulator = 0;
  private ready = false;

  constructor(readonly length = 0.4) {}

  reset(): void { this.ready = false; this.accumulator = 0; }

  update(a: Vector3, b: Vector3, elapsed: number, ballCenter?: Vector3, ballRadius = 0): readonly Vector3[] {
    this.ballRadius = ballCenter ? ballRadius : 0;
    if (ballCenter) this.ballCenter.copy(ballCenter);
    if (!this.ready) {
      // Only reset has a prescribed shape. Every later shape retains its own motion.
      for (let i = 0; i <= SEGMENTS; i++) {
        const t = i / SEGMENTS;
        this.nodes[i].lerpVectors(a, b, t);
        this.nodes[i].y -= this.length * 4 * t * (1 - t);
        this.nodes[i].x += 0.008 * Math.sin(Math.PI * t);
        this.nodes[i].y = Math.max(FLOOR, this.nodes[i].y);
      }
      this.constrain(this.nodes, a, b);
      this.nodes.forEach((point, i) => { this.old[i].copy(point); this.previous[i].copy(point); });
      this.inputA.copy(a); this.inputB.copy(b);
      this.ready = true;
    }
    const dt = Math.max(0, Math.min(elapsed, 0.1));
    this.accumulator += dt;
    while (this.accumulator + 1e-12 >= STEP) {
      const t = dt > 0 ? Math.max(0, Math.min(1, 1 - (this.accumulator - STEP) / dt)) : 1;
      this.a.lerpVectors(this.inputA, a, t); this.b.lerpVectors(this.inputB, b, t);
      this.nodes.forEach((point, i) => this.previous[i].copy(point));
      for (let i = 1; i < SEGMENTS; i++) {
        const point = this.nodes[i];
        const x = point.x, y = point.y, z = point.z;
        // Thin cord loses motion quickly to air drag. Damping is timestep independent.
        point.sub(this.old[i]).multiplyScalar(Math.exp(-3 * STEP)).add(this.previous[i]);
        point.y -= 9.81 * STEP * STEP;
        point.y = Math.max(FLOOR, point.y);
        this.old[i].set(x, y, z);
      }
      this.constrain(this.nodes, this.a, this.b);
      this.accumulator = Math.max(0, this.accumulator - STEP);
    }
    this.inputA.copy(a); this.inputB.copy(b);
    this.points.forEach((point, i) => point.lerpVectors(this.previous[i], this.nodes[i], this.accumulator / STEP));
    // Exact displayed endpoints and a final length bound also cover between-step rendering.
    this.constrain(this.points, a, b);
    return this.points;
  }

  private constrain(points: Vector3[], a: Vector3, b: Vector3): void {
    points[0].copy(a); points[SEGMENTS].copy(b);
    if (a.distanceTo(b) >= this.length - 1e-7) {
      points.forEach((point, i) => point.lerpVectors(a, b, i / SEGMENTS));
      for (let i = 1; i < SEGMENTS; i++) this.excludeBall(points[i]);
      if (this.ballRadius <= 0) return;
    }
    const spacing = this.length / SEGMENTS;
    for (let pass = 0; pass < 32; pass++) {
      for (let j = 0; j < SEGMENTS; j++) {
        const i = pass % 2 ? SEGMENTS - 1 - j : j;
        const left = points[i], right = points[i + 1];
        const dx = right.x - left.x, dy = right.y - left.y, dz = right.z - left.z;
        const distance = Math.hypot(dx, dy, dz);
        if (distance < 1e-10) continue;
        const correction = (distance - spacing) / distance;
        const leftShare = i === 0 ? 0 : i === SEGMENTS - 1 ? 1 : 0.5;
        const rightShare = i === SEGMENTS - 1 ? 0 : i === 0 ? 1 : 0.5;
        left.x += dx * correction * leftShare; left.y += dy * correction * leftShare; left.z += dz * correction * leftShare;
        right.x -= dx * correction * rightShare; right.y -= dy * correction * rightShare; right.z -= dz * correction * rightShare;
        if (i > 0) left.y = Math.max(FLOOR, left.y);
        if (i + 1 < SEGMENTS) right.y = Math.max(FLOOR, right.y);
      }
      for (let i = 1; i < SEGMENTS; i++) this.excludeBall(points[i]);
    }
    // Finite constraint iterations can leave tiny excess length, especially near tautness.
    // Contract deviations from the endpoint line instead of allowing visible stretching.
    let contractToKen = false;
    const pathLength = (scale: number): number => {
      let total = 0, x = a.x, y = a.y, z = a.z;
      for (let i = 1; i <= SEGMENTS; i++) {
        const t = contractToKen && i < SEGMENTS ? 0 : i / SEGMENTS, p = points[i];
        const px = a.x + (b.x - a.x) * t, py = a.y + (b.y - a.y) * t, pz = a.z + (b.z - a.z) * t;
        this.candidate.set(px + (p.x - px) * scale, py + (p.y - py) * scale, pz + (p.z - pz) * scale);
        if (i < SEGMENTS) this.excludeBall(this.candidate);
        const { x: nx, y: ny, z: nz } = this.candidate;
        total += Math.hypot(nx - x, ny - y, nz - z); x = nx; y = ny; z = nz;
      }
      return total;
    };
    if (pathLength(1) > this.length) {
      // A straight path through the sphere can itself exceed the available cord after projection.
      if (pathLength(0) > this.length) contractToKen = true;
      let low = 0, high = 1;
      for (let i = 0; i < 18; i++) {
        const mid = (low + high) / 2;
        if (pathLength(mid) > this.length) high = mid; else low = mid;
      }
      points.forEach((point, i) => {
        const t = contractToKen && i < SEGMENTS ? 0 : i / SEGMENTS;
        point.set(a.x + (b.x - a.x) * t + (point.x - a.x - (b.x - a.x) * t) * low,
          a.y + (b.y - a.y) * t + (point.y - a.y - (b.y - a.y) * t) * low,
          a.z + (b.z - a.z) * t + (point.z - a.z - (b.z - a.z) * t) * low);
        if (i > 0 && i < SEGMENTS) this.excludeBall(point);
      });
    }
  }

  private excludeBall(point: Vector3): void {
    if (this.ballRadius <= 0) return;
    const distance = point.distanceTo(this.ballCenter);
    if (distance >= this.ballRadius) return;
    if (distance < 1e-12) point.copy(this.ballCenter).add(new Vector3(this.ballRadius, 0, 0));
    else point.sub(this.ballCenter).multiplyScalar(this.ballRadius / distance).add(this.ballCenter);
  }
}
