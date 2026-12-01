import { Vector3 } from 'three';

// Fine substeps keep a fast hand from moving the end further than a fraction
// of a link between constraint solves; otherwise links kink into a sawtooth.
const STEP = 1 / 480;
const ITERATIONS = 12;
const FLOOR = -0.31925;
const SEGMENTS = 24;
// Air drag on a thin cord, per second.
const DAMPING = 3;
// A cord cannot fold back on itself at a point: every other node stays at
// least this many links apart, limiting any single bend to about 105 degrees.
const MIN_FOLD = 1.2;

/** The ken as the drawn string meets it. */
export type KenContact = {
  /** Where the physical string bends over the ken's wood, from its hole toward the tama. */
  bends: readonly Vector3[];
  /** The physical string is at full stretch along that course. */
  loaded: boolean;
  /** Moves a point out of the ken's wood. */
  clear(point: Vector3): void;
};

/** A light, inertial string for drawing only; it never applies forces to the bodies. */
export class RopeVisual {
  readonly points = Array.from({ length: SEGMENTS + 1 }, () => new Vector3());
  /** The points lie along the one course a string at full stretch has, with its sharp turns over wood. */
  atFullStretch = false;
  private readonly nodes = this.points.map(() => new Vector3());
  private readonly old = this.points.map(() => new Vector3());
  private readonly previous = this.points.map(() => new Vector3());
  private readonly inputA = new Vector3();
  private readonly inputB = new Vector3();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly ballCenter = new Vector3();
  private readonly candidate = new Vector3();
  private readonly offset = new Vector3();
  private readonly toKen = new Vector3();
  private readonly toAnchor = new Vector3();
  private readonly across = new Vector3();
  private readonly tangentPoint = new Vector3();
  private ken: KenContact | undefined;
  private ballRadius = 0;
  private accumulator = 0;
  private ready = false;

  constructor(readonly length = 0.4) {}

  reset(): void { this.ready = false; this.accumulator = 0; }

  update(a: Vector3, b: Vector3, elapsed: number, ballCenter?: Vector3, ballRadius = 0,
    ken?: KenContact): readonly Vector3[] {
    this.ken = ken;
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
      this.solve(this.nodes, a, b);
      this.finish(this.nodes, a, b);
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
      const retain = Math.exp(-DAMPING * STEP);
      for (let i = 1; i < SEGMENTS; i++) {
        const point = this.nodes[i];
        const x = point.x, y = point.y, z = point.z;
        point.sub(this.old[i]).multiplyScalar(retain).add(this.previous[i]);
        point.y = Math.max(FLOOR, point.y - 9.81 * STEP * STEP);
        this.old[i].set(x, y, z);
      }
      this.solve(this.nodes, this.a, this.b);
      this.accumulator = Math.max(0, this.accumulator - STEP);
    }
    this.inputA.copy(a); this.inputB.copy(b);
    this.points.forEach((point, i) => point.lerpVectors(this.previous[i], this.nodes[i], this.accumulator / STEP));
    // Exact displayed endpoints and a final length bound also cover between-step rendering.
    this.finish(this.points, a, b);
    return this.points;
  }

  /** A string at full stretch has one course: the physical one, or the shortest past the ball. */
  private taut(a: Vector3, b: Vector3): boolean {
    if (this.ken?.loaded) return true;
    return this.wrap(a, b) >= this.length - 1e-7;
  }

  /** Inextensible links, tethers to both ends, a minimum fold, the ball, the ken and the floor. */
  private solve(points: Vector3[], a: Vector3, b: Vector3): void {
    points[0].copy(a); points[SEGMENTS].copy(b);
    if (this.taut(a, b)) {
      this.wrap(a, b, points);
      return;
    }
    const spacing = this.length / SEGMENTS;
    for (let pass = 0; pass < ITERATIONS; pass++) {
      for (let j = 0; j < SEGMENTS; j++) {
        const i = pass % 2 ? SEGMENTS - 1 - j : j;
        this.separate(points, i, i + 1, spacing, false);
      }
      for (let i = 1; i < SEGMENTS - 1; i++) this.separate(points, i - 1, i + 1, MIN_FOLD * spacing, true);
      // Tethers bound each node by the string length to either end, so a fast
      // hand drags the whole cord at once instead of stretching the first links.
      for (let i = 1; i < SEGMENTS; i++) {
        this.tether(points[i], a, i * spacing);
        this.tether(points[i], b, (SEGMENTS - i) * spacing);
        this.excludeBall(points[i]);
        this.ken?.clear(points[i]);
        points[i].y = Math.max(FLOOR, points[i].y);
      }
    }
  }

  /** Move a pair to the given separation; a minimum constraint only pushes apart. */
  private separate(points: Vector3[], i: number, k: number, target: number, minimumOnly: boolean): void {
    const left = points[i], right = points[k];
    const distance = left.distanceTo(right);
    if (distance < 1e-10 || (minimumOnly && distance >= target)) return;
    const leftShare = i === 0 ? 0 : k === SEGMENTS ? 1 : 0.5;
    const rightShare = k === SEGMENTS ? 0 : i === 0 ? 1 : 0.5;
    this.offset.subVectors(right, left).multiplyScalar((distance - target) / distance);
    left.addScaledVector(this.offset, leftShare);
    right.addScaledVector(this.offset, -rightShare);
  }

  private tether(point: Vector3, anchor: Vector3, reach: number): void {
    const distance = point.distanceTo(anchor);
    if (distance > reach) point.sub(anchor).multiplyScalar(reach / distance).add(anchor);
  }

  /** Exact endpoints, taut straightening, ball and ken exclusion and a hard length bound for display. */
  private finish(points: Vector3[], a: Vector3, b: Vector3): void {
    points[0].copy(a); points[SEGMENTS].copy(b);
    this.atFullStretch = this.taut(a, b);
    if (this.atFullStretch) {
      this.wrap(a, b, points);
      return;
    }
    for (let i = 1; i < SEGMENTS; i++) {
      this.excludeBall(points[i]);
      this.ken?.clear(points[i]);
    }
    // Finite constraint iterations can leave tiny excess length, especially near tautness.
    // Contract deviations from the endpoint line instead of allowing visible stretching.
    const pathLength = (scale: number): number => {
      let total = 0, x = a.x, y = a.y, z = a.z;
      for (let i = 1; i <= SEGMENTS; i++) {
        const t = i / SEGMENTS, p = points[i];
        const px = a.x + (b.x - a.x) * t, py = a.y + (b.y - a.y) * t, pz = a.z + (b.z - a.z) * t;
        this.candidate.set(px + (p.x - px) * scale, py + (p.y - py) * scale, pz + (p.z - pz) * scale);
        if (i < SEGMENTS) {
          this.excludeBall(this.candidate);
          this.ken?.clear(this.candidate);
        }
        const { x: nx, y: ny, z: nz } = this.candidate;
        total += Math.hypot(nx - x, ny - y, nz - z); x = nx; y = ny; z = nz;
      }
      return total;
    };
    if (pathLength(1) <= this.length) return;
    // Even the shortest path around the ball is longer than the cord: it is taut and wrapped.
    if (pathLength(0) > this.length) {
      this.wrap(a, b, points);
      return;
    }
    let low = 0, high = 1;
    for (let i = 0; i < 18; i++) {
      const mid = (low + high) / 2;
      if (pathLength(mid) > this.length) high = mid; else low = mid;
    }
    points.forEach((point, i) => {
      const t = i / SEGMENTS;
      point.set(a.x + (b.x - a.x) * t + (point.x - a.x - (b.x - a.x) * t) * low,
        a.y + (b.y - a.y) * t + (point.y - a.y - (b.y - a.y) * t) * low,
        a.z + (b.z - a.z) * t + (point.z - a.z - (b.z - a.z) * t) * low);
      if (i > 0 && i < SEGMENTS) {
        this.excludeBall(point);
        this.ken?.clear(point);
      }
    });
  }

  /** The cord's course at full stretch: from the hole over each bend on the ken, straight
   * to the tama, then around its surface when the attachment faces away, as a real string
   * wraps a turned ball. Returns its length, and lays the nodes along it when points are given. */
  private wrap(a: Vector3, b: Vector3, points?: Vector3[]): number {
    // Only a loaded string is known to lie on the ken's wood.
    const bends = this.ken?.loaded ? this.ken.bends : [];
    const from = bends.length > 0 ? bends[bends.length - 1] : a;
    let lead = 0;
    for (let i = 0; i < bends.length; i++) lead += bends[i].distanceTo(i > 0 ? bends[i - 1] : a);
    // Where the string meets the ball: its attachment, or the point it first touches.
    let meets = b;
    let arc = 0;
    let tangentAngle = 0;
    const radius = this.ballRadius;
    const toKen = this.toKen.subVectors(from, this.ballCenter);
    const kenDistance = toKen.length();
    const toAnchor = this.toAnchor.subVectors(b, this.ballCenter);
    const across = this.across;
    const surface = (angle: number, target: Vector3) => target.copy(toKen).multiplyScalar(Math.cos(angle))
      .addScaledVector(across, Math.sin(angle)).multiplyScalar(radius).add(this.ballCenter);
    if (radius > 0 && kenDistance > radius && toAnchor.lengthSq() >= 1e-12) {
      toKen.divideScalar(kenDistance);
      toAnchor.normalize();
      tangentAngle = Math.acos(radius / kenDistance);
      const anchorAngle = toKen.angleTo(toAnchor);
      if (anchorAngle > tangentAngle) {
        across.copy(toAnchor).addScaledVector(toKen, -toAnchor.dot(toKen));
        if (across.lengthSq() < 1e-12) {
          if (Math.abs(toKen.z) < 0.9) across.set(-toKen.y, toKen.x, 0);
          else across.set(0, -toKen.z, toKen.y);
        }
        across.normalize();
        meets = surface(tangentAngle, this.tangentPoint);
        arc = radius * (anchorAngle - tangentAngle);
      }
    }
    const straight = from.distanceTo(meets);
    const total = lead + straight + arc;
    if (!points) return total;
    for (let i = 1; i < SEGMENTS; i++) {
      let along = total * i / SEGMENTS;
      if (along > lead + straight) {
        surface(tangentAngle + (along - lead - straight) / radius, points[i]);
        continue;
      }
      // Walk the stretches from the hole until the one this node falls on.
      let start = a;
      let end = meets;
      for (const bend of bends) {
        const stretch = start.distanceTo(bend);
        if (along <= stretch) {
          end = bend;
          break;
        }
        along -= stretch;
        start = bend;
      }
      points[i].lerpVectors(start, end, Math.min(1, along / Math.max(start.distanceTo(end), 1e-12)));
    }
    // Move the nearest node onto each bend, so the drawn string turns where the real one does.
    let passed = 0;
    let previous = a;
    for (const bend of bends) {
      passed += previous.distanceTo(bend);
      previous = bend;
      const nearest = Math.max(1, Math.min(SEGMENTS - 1, Math.round(passed / total * SEGMENTS)));
      points[nearest].copy(bend);
    }
    points[0].copy(a); points[SEGMENTS].copy(b);
    return total;
  }

  private excludeBall(point: Vector3): void {
    if (this.ballRadius <= 0) return;
    const distance = point.distanceTo(this.ballCenter);
    if (distance >= this.ballRadius) return;
    if (distance < 1e-12) point.set(this.ballCenter.x + this.ballRadius, this.ballCenter.y, this.ballCenter.z);
    else point.sub(this.ballCenter).multiplyScalar(this.ballRadius / distance).add(this.ballCenter);
  }
}
