import { CatmullRomCurve3, Vector3 } from 'three';
import { StrandContact } from './strand-contact';
import { BallWrap } from './ball-wrap';
import { FLOOR_Y } from './cord-geometry';
import { CORD_BALL_FRICTION, CORD_DENSITY, TAMA_MASS } from './materials';

// Fine substeps keep a fast hand from moving the end further than a fraction
// of a link between constraint solves; otherwise links kink into a sawtooth.
export const CORD_STEP = 1 / 480;
export const CORD_RADIUS = 0.00075;
const ITERATIONS = 12;
const FLOOR = FLOOR_Y + CORD_RADIUS;
const SEGMENTS = 24;
// At 2 mm per ring a curved link can hug the ball right up to its hole.
export const ROPE_RINGS = SEGMENTS * 8 + 1;
// A 1.5 mm braided polyester cord, 0.75 g/m (reference in README).
const CROSS_FLOW_DRAG = 0.5 * 1.225 * 1.2 * (2 * CORD_RADIUS) / CORD_DENSITY;
const INTERNAL_LOSS = 0.8;
const GRAVITY = new Vector3(0, -9.81, 0);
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

/** The material nodes advance on simulation time. Drawing uses separate points. */
export class RopeVisual {
  readonly impulse = new Vector3();
  readonly angularImpulse = new Vector3();
  readonly points = Array.from({ length: SEGMENTS + 1 }, () => new Vector3());
  /** The points lie along the one course a string at full stretch has, with its sharp turns over wood. */
  atFullStretch = false;
  private readonly strands = new StrandContact(CORD_RADIUS * 2);
  private readonly nodes = this.points.map(() => new Vector3());
  private readonly old = this.points.map(() => new Vector3());
  private readonly previous = this.points.map(() => new Vector3());
  private readonly inputA = new Vector3();
  private readonly inputB = new Vector3();
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly ballCenter = new Vector3();
  private readonly previousCenter = new Vector3();
  private readonly normal = new Vector3();
  private readonly travel = new Vector3();
  private readonly transverse = new Vector3();
  private readonly tangent = new Vector3();
  private readonly hitMass: number;
  private readonly nodeMass: number;
  private readonly surface = new Vector3();
  private readonly slip = new Vector3();
  private readonly candidate = new Vector3();
  private readonly offset = new Vector3();
  private readonly toKen = new Vector3();
  private readonly toAnchor = new Vector3();
  private readonly ballWrap = new BallWrap();
  private readonly baseline = this.points.map(() => new Vector3());
  private readonly curve = new CatmullRomCurve3(this.points, false, 'centripetal');
  private readonly tangentPoint = new Vector3();
  private ken: KenContact | undefined;
  private ballRadius = 0;
  private accumulator = 0;
  private ready = false;

  constructor(readonly length = 0.4) {
    this.nodeMass = CORD_DENSITY * length / SEGMENTS;
    this.hitMass = 1 / (1 / this.nodeMass + 1 / TAMA_MASS);
  }

  reset(): void { this.ready = false; this.accumulator = 0; this.impulse.setScalar(0); this.angularImpulse.setScalar(0); }

  private prepare(a: Vector3, b: Vector3, ballCenter?: Vector3, ballRadius = 0,
    ken?: KenContact) {
    this.ken = ken;
    this.ballRadius = ballCenter ? ballRadius : 0;
    if (ballCenter) this.ballCenter.copy(ballCenter);
    if (!this.ready) {
      this.previousCenter.copy(this.ballCenter);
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
  }

  /** Advance exactly one cord interval using the simultaneous body poses. */
  advance(a: Vector3, b: Vector3, ballCenter?: Vector3, ballRadius = 0, ken?: KenContact, gravity = GRAVITY, ballTurn?: Vector3) {
    this.prepare(a, b, ballCenter, ballRadius, ken);
    this.impulse.setScalar(0);
    this.angularImpulse.setScalar(0);
    const retain = Math.exp(-INTERNAL_LOSS * CORD_STEP);
    this.previous[0].copy(this.nodes[0]);
    this.previous[SEGMENTS].copy(this.nodes[SEGMENTS]);
    const free = this.ballRadius > 0 && !this.taut(a, b);
    for (let i = 1; i < SEGMENTS; i++) {
      const point = this.nodes[i];
      this.previous[i].copy(point);
      // Cross-flow drag depends on the speed perpendicular to the strand.
      const axis = this.tangent.subVectors(this.nodes[i + 1], this.previous[i - 1]).normalize();
      point.sub(this.old[i]).multiplyScalar(retain);
      const across = this.transverse.copy(point).addScaledVector(axis, -point.dot(axis));
      const drag = CROSS_FLOW_DRAG * across.length();
      point.addScaledVector(across, -drag / (1 + drag)).add(this.previous[i]);
      point.addScaledVector(gravity, CORD_STEP ** 2);
      point.y = Math.max(FLOOR, point.y);
      this.old[i].copy(this.previous[i]);
      if (free) this.sweepBall(point, this.old[i], ballTurn);
    }
    this.previousCenter.copy(this.ballCenter);
    this.solve(this.nodes, a, b);
    return this.nodes;
  }

  /** Sweep a free mass against the moving sphere before projection. Only
   * incident momentum counts: length corrections and a knot already on the
   * surface must never give the ball an artificial kick. */
  private sweepBall(point: Vector3, old: Vector3, ballTurn?: Vector3) {
    const normal = this.normal.subVectors(old, this.previousCenter);
    const travel = this.travel.subVectors(point, this.ballCenter).sub(normal);
    const radius = this.ballRadius + CORD_RADIUS;
    // Include sustained contact. Reject embedded starts (e.g. a node
    // leaving a wrapped path) until the constraint has cleared the surface.
    const gap = normal.lengthSq() - radius * radius;
    const approach = -normal.dot(travel);
    if (approach <= 0 || gap < -1e-10 || gap > 2 * approach) return;
    const discriminant = approach ** 2 - travel.lengthSq() * gap;
    if (discriminant < 0) return;
    const time = Math.max(0, gap) / (approach + Math.sqrt(discriminant));
    if (time > 1) return;
    normal.addScaledVector(travel, time).normalize();
    const closing = -normal.dot(travel);
    // Perfectly inelastic normal collision. Update both Verlet positions so
    // the post-impact speed is independent of when during the step it hit.
    const change = closing * (1 - this.hitMass / TAMA_MASS);
    point.addScaledVector(normal, change * (1 - time));
    old.addScaledVector(normal, -change * time);
    const normalImpulse = closing * this.hitMass / CORD_STEP;
    this.impulse.addScaledVector(normal, -normalImpulse);

    // Relative tangential displacement includes the surface motion from
    // spin. Limit by Coulomb friction AND the impulse that stops slip.
    const slip = this.slip.copy(travel).addScaledVector(normal, closing);
    if (ballTurn) slip.addScaledVector(this.surface.crossVectors(ballTurn, normal), -this.ballRadius);
    const distance = slip.length();
    if (distance < 1e-12) return;
    // Effective mass at the surface of a sphere: r²/I = 2.5/m.
    const inverseMass = 1 / this.hitMass + 2.5 / TAMA_MASS;
    const friction = Math.min(CORD_BALL_FRICTION * normalImpulse, distance / (CORD_STEP * inverseMass));
    slip.multiplyScalar(friction / distance);
    this.impulse.add(slip);
    this.angularImpulse.addScaledVector(this.surface.crossVectors(normal, slip), this.ballRadius);
    point.addScaledVector(slip, -(1 - time) * CORD_STEP / this.nodeMass);
    old.addScaledVector(slip, time * CORD_STEP / this.nodeMass);
  }

  /** Display an interpolated shape without changing the next integration. */
  sample(start: readonly Vector3[], end: readonly Vector3[], t: number, a: Vector3, b: Vector3,
    ballCenter?: Vector3, ballRadius = 0, ken?: KenContact) {
    this.prepare(a, b, ballCenter, ballRadius, ken);
    this.points.forEach((point, i) => point.lerpVectors(start[i], end[i], t));
    this.finish(this.points, a, b);
    return this.points;
  }

  update(a: Vector3, b: Vector3, elapsed: number, ballCenter?: Vector3, ballRadius = 0,
    ken?: KenContact): readonly Vector3[] {
    this.prepare(a, b, ballCenter, ballRadius, ken);
    const dt = Math.max(0, Math.min(elapsed, 0.1));
    this.accumulator += dt;
    while (this.accumulator + 1e-12 >= CORD_STEP) {
      const t = dt > 0 ? Math.max(0, Math.min(1, 1 - (this.accumulator - CORD_STEP) / dt)) : 1;
      this.a.lerpVectors(this.inputA, a, t);
      this.b.lerpVectors(this.inputB, b, t);
      this.advance(this.a, this.b, ballCenter, ballRadius, ken);
      this.accumulator = Math.max(0, this.accumulator - CORD_STEP);
    }
    this.inputA.copy(a); this.inputB.copy(b);
    return this.sample(this.previous, this.nodes, this.accumulator / CORD_STEP, a, b, ballCenter, ballRadius, ken);
  }

  /** Resolve the actual tube centerline, including the intervals between
   * simulation nodes. A chord through two surface nodes cuts into the ball. */
  trace(course: Vector3[]) {
    if (this.atFullStretch) this.wrap(this.points[0], this.points[SEGMENTS], course);
    else for (let i = 0; i < course.length; i++) this.curve.getPoint(i / (course.length - 1), course[i]);
    this.constrain(course, CORD_RADIUS);
    if (this.ballRadius <= 0 || this.atFullStretch) return;
    // Projecting a fast-moving loop can bunch samples on opposite sides
    // of the ball. Redistribute the long chords along the surface arc.
    const surface = (this.ballRadius + CORD_RADIUS + 1e-7) ** 2;
    const maxChordSq = 4 * this.ballRadius * CORD_RADIUS;
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      for (let i = 1; i < course.length - 1; i++) {
        const point = course[i], before = course[i - 1], after = course[i + 1];
        if (point.distanceToSquared(this.ballCenter) > surface
          || before.distanceToSquared(this.ballCenter) > surface || after.distanceToSquared(this.ballCenter) > surface
          || Math.max(point.distanceToSquared(before), point.distanceToSquared(after)) <= maxChordSq) continue;
        point.lerpVectors(before, after, 0.5);
        this.clear(point, CORD_RADIUS);
        changed = true;
      }
      if (!changed) break;
    }
  }

  private clear(point: Vector3, clearance: number) {
    this.ken?.clear(point);
    this.excludeBall(point, clearance);
    point.y = Math.max(FLOOR, point.y);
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
      // Check inside the links too. A thin spike can fit between two nodes,
      // and a chord can cut through the ball with both ends outside.
      if (pass % 4 === 3) this.clearLinks(points);
      if (this.ready && pass === ITERATIONS - 1) this.strands.solve(points, this.previous, this.old);
      // Tethers bound each node by the string length to either end, so a fast
      // hand drags the whole cord at once instead of stretching the first links.
      for (let i = 1; i < SEGMENTS; i++) {
        this.tether(points[i], a, i * spacing);
        this.tether(points[i], b, (SEGMENTS - i) * spacing);
        this.excludeBall(points[i], CORD_RADIUS);
        this.ken?.clear(points[i]);
        points[i].y = Math.max(FLOOR, points[i].y);
      }
    }
  }

  private clearLinks(points: Vector3[]) {
    for (let i = 0; i < SEGMENTS; i++) {
      const left = points[i], right = points[i + 1];
      if (this.ken) {
        const middle = this.candidate.lerpVectors(left, right, 0.5);
        this.offset.copy(middle);
        this.ken.clear(middle);
        this.offset.subVectors(middle, this.offset);
        if (i > 0) left.addScaledVector(this.offset, i + 1 === SEGMENTS ? 2 : 1);
        if (i + 1 < SEGMENTS) right.addScaledVector(this.offset, i === 0 ? 2 : 1);
      }
      // The last link enters the recessed hole. Leave its end pinned.
      if (!this.ballRadius || i + 1 === SEGMENTS) continue;
      const edge = this.tangent.subVectors(right, left);
      const dot = this.normal.subVectors(this.ballCenter, left).dot(edge);
      if (dot <= 0 || dot >= edge.lengthSq()) continue;
      const t = dot / edge.lengthSq();
      const normal = this.normal.negate().addScaledVector(edge, t);
      const radius = this.ballRadius + CORD_RADIUS;
      if (normal.lengthSq() >= radius * radius) continue;
      // Distribute the shortest correction using the contact's barycentric
      // weights. A fixed endpoint has zero inverse mass.
      const w = i === 0 ? 0 : 1 - t;
      const correction = Math.min(this.length / SEGMENTS, (radius - normal.length()) / (w * w + t * t));
      normal.normalize();
      left.addScaledVector(normal, w * correction);
      right.addScaledVector(normal, t * correction);
    }
  }

  /** Move a pair to the given separation; a minimum constraint only pushes apart. */
  private separate(points: Vector3[], i: number, k: number, target: number, minimumOnly: boolean): void {
    const left = points[i], right = points[k];
    const distance = left.distanceTo(right);
    if (distance < 1e-10 || (minimumOnly && distance >= target)) return;
    const leftShare = i === 0 ? 0 : k === SEGMENTS ? 1 : 0.5;
    const rightShare = k === SEGMENTS ? 0 : i === 0 ? 1 : 0.5;
    // Over-relax link lengths to propagate compression along the cord
    // promptly when a lift releases tension. Fold limits stay unilateral.
    const relaxation = minimumOnly ? 1 : 1.5;
    this.offset.subVectors(right, left).multiplyScalar(relaxation * (distance - target) / distance);
    left.addScaledVector(this.offset, leftShare);
    right.addScaledVector(this.offset, -rightShare);
  }

  private tether(point: Vector3, anchor: Vector3, reach: number): void {
    const distance = point.distanceTo(anchor);
    if (distance > reach) point.sub(anchor).multiplyScalar(reach / distance).add(anchor);
  }

  /** Pin both holes and remove excess length without discarding slack motion. */
  private finish(points: Vector3[], a: Vector3, b: Vector3): void {
    points[0].copy(a); points[SEGMENTS].copy(b);
    this.atFullStretch = this.taut(a, b);
    if (this.atFullStretch) {
      this.wrap(a, b, points);
      return;
    }
    this.constrain(points, 0);
  }

  private constrain(points: Vector3[], clearance: number) {
    const last = points.length - 1;
    const a = points[0], b = points[last];
    for (let i = 1; i < last; i++) this.clear(points[i], clearance);
    if (this.atFullStretch) return;
    // Contract solver error toward a feasible route around the ball. A
    // straight baseline can cross the center and flip a whole loop when
    // projected out, making a slack string suddenly snap straight.
    let length = 0;
    for (let i = 1; i <= last; i++) length += points[i - 1].distanceTo(points[i]);
    if (length <= this.length) return;
    while (this.baseline.length < points.length) this.baseline.push(new Vector3());
    this.wrap(a, b, this.baseline, last);
    const pathLength = (scale: number, commit = false) => {
      let total = 0, x = a.x, y = a.y, z = a.z;
      for (let i = 1; i <= last; i++) {
        const p = this.candidate.lerpVectors(this.baseline[i], points[i], scale);
        if (i < last) this.clear(p, clearance);
        total += Math.hypot(p.x - x, p.y - y, p.z - z);
        x = p.x; y = p.y; z = p.z;
        if (commit) points[i].copy(p);
      }
      return total;
    };
    const shortest = pathLength(0);
    if (shortest > this.length) {
      if (shortest < length) pathLength(0, true);
      return;
    }
    let low = 0, high = 1;
    // Sub-pixel precision is sufficient for the high-resolution tube.
    const iterations = clearance > 0 ? 12 : 18;
    for (let i = 0; i < iterations; i++) {
      const mid = (low + high) / 2;
      if (pathLength(mid) > this.length) high = mid; else low = mid;
    }
    pathLength(low, true);
  }

  /** The cord's course at full stretch: from the hole over each bend on the ken, straight
   * to the tama, then around its surface when the attachment faces away, as a real string
   * wraps a turned ball. Returns its length, and lays the nodes along it when points are given. */
  private wrap(a: Vector3, b: Vector3, points?: Vector3[], segments = (points?.length ?? 1) - 1): number {
    // For a loose string the bends guide length correction only. Its
    // moving nodes are free to lift away from the wood.
    const bends = this.ken && (this.ken.loaded || points === this.baseline) ? this.ken.bends : [];
    const from = bends.length > 0 ? bends[bends.length - 1] : a;
    let lead = 0;
    for (let i = 0; i < bends.length; i++) lead += bends[i].distanceTo(i > 0 ? bends[i - 1] : a);
    const wrap = this.ballWrap;
    wrap.solve(this.toKen.subVectors(from, this.ballCenter), this.toAnchor.subVectors(b, this.ballCenter), this.ballRadius);
    const meets = wrap.arc > 0 ? this.tangentPoint.copy(wrap.exit).add(this.ballCenter) : b;
    const straight = from.distanceTo(meets);
    const total = lead + straight + wrap.arc;
    if (!points) return total;

    // Walk the bends once even when the cord winds around the ken many times.
    let start = a, end = bends[0] ?? meets;
    let index = 0, passed = 0, span = start.distanceTo(end);
    for (let i = 1; i < segments; i++) {
      const along = total * i / segments;
      if (along > lead + straight) {
        wrap.surface(along - lead - straight, points[i]).add(this.ballCenter);
        continue;
      }
      while (index < bends.length && along > passed + span) {
        passed += span;
        start = end;
        end = bends[++index] ?? meets;
        span = start.distanceTo(end);
      }
      points[i].lerpVectors(start, end, Math.min(1, (along - passed) / Math.max(span, 1e-12)));
    }
    points[0].copy(a); points[segments].copy(b);
    // Material nodes must stay evenly spaced. Snapping one onto a moving
    // rim injects its change of index as velocity when tension releases.
    if (points === this.nodes || points === this.baseline) return total;
    passed = 0;
    let previous = a;
    for (const bend of bends) {
      passed += previous.distanceTo(bend);
      previous = bend;
      const nearest = Math.max(1, Math.min(segments - 1, Math.round(passed / total * segments)));
      points[nearest].copy(bend);
    }
    return total;
  }

  private excludeBall(point: Vector3, clearance = 0): void {
    if (this.ballRadius <= 0) return;
    const distance = point.distanceTo(this.ballCenter);
    const radius = this.ballRadius + clearance;
    if (distance >= radius) return;
    if (distance < 1e-12) point.set(this.ballCenter.x + radius, this.ballCenter.y, this.ballCenter.z);
    else point.sub(this.ballCenter).multiplyScalar(radius / distance).add(this.ballCenter);
  }
}
