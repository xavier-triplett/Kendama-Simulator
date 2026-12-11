/** The course of a taut string from its hole around the ken's wood, in the ken's own frame. */
import { Vector3 } from 'three';

/** A turned part of the ken: radius against height along its axis, in meters. */
export type RevolvedSolid = {
  origin: Vector3;
  axis: Vector3;
  profile: number[][];
  /** The last station is an open face, such as a cup mouth, that a string lies straight across. */
  openEnd?: boolean;
  /** Local clearance at the drilled exit, measured from the string anchor. */
  holeClearance?: number;
};

// Stretches are examined coarsely, then finely wherever they pass close to
// wood: a stretch grazing a rim cuts into it over less than a millimeter. A
// stretch cannot reach wood between two coarse samples that both stand further
// off than the distance between them.
const SAMPLE_SPACING = 0.002;
const FINE_SAMPLES = 4;
const NEAR_WOOD = 0.0016;
// A straight stretch may cut this far into the string's clearance around the
// wood before it is bent. Bends ride half as deep, so a stretch lying along a
// straight flank between two of them needs no more.
const BEND_DEPTH = 0.0001;
const BEND_SEAT = BEND_DEPTH / 2;
const SURFACE_CLEARANCE = 1e-7;
// A bend stays only while the string's pull presses it at least this far into the wood.
const PRESS_PROBE = 0.00002;
const MERGE_DISTANCE = 0.0005;
// Stretches are not examined this close to the bends that end them.
const BEND_CLEARANCE = 0.001;
// Cosine between a stretch of string and a cup's axis above which it runs along the cup.
const ALONG_AXIS = 0.7;
// A sliding bend is dipped under the surface and pushed back out, so it stays
// on wood that curves away; the dip bounds how far one step may travel.
const MAX_DIP = 0.0003;
const SURFACE_DIP = 0.00002;
const SETTLED = 2e-8;
// A bend this close to a profile station stands on that edge. Stopped there
// once, it is free to go on: around the edge, or over it onto the next slope.
const ON_EDGE = 1e-6;
const MAX_BENDS = 160;
const LOADED_ROUNDS = 8;
const SLACK_ROUNDS = 40;

/**
 * A string cannot pass through the ken. Pulled taut it runs straight from the
 * hole to the first place it touches wood, bends there, and continues to the
 * tama. Each bend is a point on the surface. The string keeps the course it
 * was laid on: a bend holds by friction until the sideways pull exceeds the
 * friction cone, lifts off where the string stops pressing, and new ones are
 * laid where a stretch would cut through wood. So it stays wound the way it
 * was wound, on the side of the wood it is on, until it is laid afresh.
 *
 * Bends slide only across the string, never along it: where the string meets
 * and leaves a curved surface changes by laying bends on and lifting them off.
 */
export class StringPath {
  /** Where the string bends over the wood, ordered from the hole toward the tama. */
  readonly bends: Vector3[] = [];
  /** String taken up between the hole and the last bend. */
  lengthToLastBend = 0;
  /**
   * Friction's work in the last update, as a length of string: what its bends
   * slid, times the share of the string's tension that friction held them with.
   */
  rubbed = 0;
  // Bends laid on or moved in the current round, and in the one before. Only
  // the latter, their neighbours and the stretch to the moving far end need
  // another look; every other bend and stretch is as it was when last examined.
  private disturbed: boolean[] = [];
  private unexamined: boolean[] = [];
  // How far each bend has slid since it last counted as disturbed.
  private readonly drift: number[] = [];
  private readonly spare: Vector3[] = [];
  private readonly center = new Vector3();
  private readonly reach: number;
  private readonly normal = new Vector3();
  private readonly pull = new Vector3();
  private readonly across = new Vector3();
  private readonly outward = new Vector3();
  private readonly course = new Vector3();
  private readonly trial = new Vector3();
  private readonly sample = new Vector3();
  private readonly deepestPoint = new Vector3();
  private readonly deepestWayOut = new Vector3();
  private readonly stretch = new Vector3();
  private surfaceRadius = 0;
  private lifted = false;
  private surfaceSolid: RevolvedSolid | null = null;
  private readonly widest: number[];

  constructor(private readonly solids: readonly RevolvedSolid[], readonly hole: Vector3,
    private readonly cordRadius: number) {
    const low = new Vector3(Infinity, Infinity, Infinity);
    const high = new Vector3(-Infinity, -Infinity, -Infinity);
    const station = new Vector3();
    for (const { origin, axis, profile } of solids) {
      for (const [height] of profile) {
        station.copy(origin).addScaledVector(axis, height);
        low.min(station);
        high.max(station);
      }
    }
    this.center.addVectors(low, high).multiplyScalar(0.5);
    let reach = 0;
    for (const { origin, axis, profile } of solids) {
      for (const [height, radius] of profile) {
        station.copy(origin).addScaledVector(axis, height).sub(this.center);
        const along = station.dot(axis);
        const aside = Math.sqrt(Math.max(0, station.lengthSq() - along * along));
        reach = Math.max(reach, Math.hypot(along, aside + radius));
      }
    }
    this.reach = reach + cordRadius + SAMPLE_SPACING;
    this.widest = solids.map(solid => Math.max(...solid.profile.map(pair => pair[1])));
  }

  /** The last place the string touches the ken: its final bend, or the hole. */
  get anchor(): Vector3 {
    if (this.bends.length === 0) return this.hole;
    return this.bends[this.bends.length - 1];
  }

  /** Forget every bend. */
  release(): void {
    while (this.bends.length > 0) this.spare.push(this.bends.pop()!);
    this.disturbed.length = 0;
    this.unexamined.length = 0;
    this.drift.length = 0;
    this.lengthToLastBend = 0;
  }

  /**
   * How far a point lies inside the string's clearance around the wood, zero
   * when outside; `inset` thins that clearance. Records the way out. A stretch
   * of string running along a cup's axis cannot be lifted off the wood through
   * the mouth it is heading for, so given that stretch the way out is sideways.
   */
  private depthAt(point: Vector3, inset = 0, stretch?: Vector3): number {
    if (point.distanceToSquared(this.center) > this.reach * this.reach) return 0;
    const clearance = this.cordRadius - inset;
    let deepest = 0;
    for (let part = 0; part < this.solids.length; part++) {
      const solid = this.solids[part];
      const { origin, axis, profile } = solid;
      const dx = point.x - origin.x, dy = point.y - origin.y, dz = point.z - origin.z;
      const height = dx * axis.x + dy * axis.y + dz * axis.z;
      const top = profile[profile.length - 1][0];
      const lid = solid.openEnd ? top + clearance : top;
      if (height < profile[0][0] || height > lid) continue;
      const rx = dx - height * axis.x, ry = dy - height * axis.y, rz = dz - height * axis.z;
      const radialSquared = rx * rx + ry * ry + rz * rz;
      const widest = this.widest[part] + clearance;
      if (radialSquared >= widest * widest) continue;
      let acrossMouth = solid.openEnd === true;
      if (acrossMouth && stretch) acrossMouth = Math.abs(stretch.dot(axis)) < ALONG_AXIS;
      const station = Math.min(height, top);
      let index = 1;
      while (index < profile.length - 1 && profile[index][0] < station) index++;
      const below = profile[index - 1], above = profile[index];
      const wood = below[1] + (above[1] - below[1]) * (station - below[0]) / (above[0] - below[0] || 1);
      const radial = Math.sqrt(radialSquared);
      // Sideways is the way out everywhere but over an open mouth. There the
      // clearance is flat across the opening and rounded over its rim, so a
      // bend can travel from the cup's side onto its mouth without a jump.
      let depth = wood + clearance - radial;
      let outAxis = 0, outSide = 1;
      const over = height - top;
      if (acrossMouth && over > 0 && radial > wood) {
        const beyond = radial - wood;
        const distance = Math.sqrt(over * over + beyond * beyond);
        depth = clearance - distance;
        outAxis = over / distance;
        outSide = beyond / distance;
      } else if (acrossMouth && radial <= wood && lid - height < depth) {
        depth = lid - height;
        outAxis = 1;
        outSide = 0;
      }
      // The measured hole sits just inside the turned profile. Allow
      // the cord to emerge there, then bear against the whole crosspiece.
      if (solid.holeClearance) depth = Math.min(depth, this.hole.distanceTo(point) - solid.holeClearance);
      if (depth <= deepest) continue;
      deepest = depth;
      this.surfaceRadius = wood + clearance;
      this.surfaceSolid = solid;
      if (outSide === 0) this.normal.copy(axis);
      else if (radial > 1e-9) {
        this.normal.set(rx, ry, rz).multiplyScalar(outSide / radial).addScaledVector(axis, outAxis);
      } else {
        // On the axis every sideways direction leads out equally.
        this.normal.set(axis.y, axis.z, axis.x).cross(axis).normalize();
      }
    }
    return deepest;
  }

  /** Move a point just outside the wood's clearance. Returns how deep it had been. */
  clear(point: Vector3, inset = 0): number {
    let deepest = 0;
    for (let pass = 0; pass < 4; pass++) {
      const depth = this.depthAt(point, inset);
      if (depth <= 0) break;
      point.addScaledVector(this.normal, depth + SURFACE_CLEARANCE);
      deepest = Math.max(deepest, depth);
    }
    return deepest;
  }

  /** Lay the string afresh, by the shortest way round from its hole to the far end. */
  layAfresh(end: Vector3, tama?: Vector3, tamaRadius = 0): void {
    this.release();
    this.update(end, false, 0, tama, tamaRadius);
  }

  /**
   * Bring the path up to date for the string's far end, keeping the course it
   * has and letting its bends slip only past the friction cone. A loaded
   * string moves little between updates and is followed lightly. A slack one
   * may have gone a long way since it was last looked at, so every stretch is
   * examined until the course settles. The tama's own sphere is not wood: the
   * string lying on it is handled where it leaves the ball.
   */
  update(end: Vector3, loaded: boolean, friction: number, tama?: Vector3, tamaRadius = 0): void {
    let rounds = SLACK_ROUNDS;
    if (loaded) rounds = LOADED_ROUNDS;
    this.rubbed = 0;
    let added = true;
    for (let round = 0; round < rounds; round++) {
      const examined = this.unexamined;
      this.unexamined = this.disturbed;
      this.disturbed = examined.fill(false);
      this.lifted = false;
      const moved = this.settle(end, friction);
      // A loaded string moves little between updates: once its stretches have
      // been found clear, bends that merely go on sliding are followed up next
      // time. A lifted bend may leave its stretch cutting through wood.
      if (!loaded || added || this.lifted) added = this.support(end, tama, tamaRadius);
      if (!moved && !added) break;
    }
    let length = 0;
    let previous = this.hole;
    for (const bend of this.bends) {
      length += previous.distanceTo(bend);
      previous = bend;
    }
    this.lengthToLastBend = length;
  }

  /** Total string from the hole, over every bend, to the given far end. */
  lengthTo(end: Vector3): number {
    return this.lengthToLastBend + this.anchor.distanceTo(end);
  }

  private remove(index: number): void {
    this.lifted = true;
    this.spare.push(this.bends[index]);
    this.bends.splice(index, 1);
    this.disturbed.splice(index, 1);
    this.unexamined.splice(index, 1);
    this.drift.splice(index, 1);
    if (index > 0) this.disturbed[index - 1] = true;
    if (index < this.bends.length) this.disturbed[index] = true;
  }

  /** Whether a bend, or either bend beside it, has changed since it was last examined. */
  private unsettled(index: number): boolean {
    return this.unexamined[index] === true || this.unexamined[index - 1] === true
      || this.unexamined[index + 1] === true || this.disturbed[index - 1] === true;
  }

  /** Lift bends the string no longer presses on, and slide those that friction cannot hold. */
  private settle(end: Vector3, friction: number): boolean {
    let changed = false;
    for (let index = 0; index < this.bends.length; index++) {
      // The last bend answers to the moving far end; the rest only to each other.
      if (index < this.bends.length - 1 && !this.unsettled(index)) continue;
      const bend = this.bends[index];
      let before = this.hole;
      if (index > 0) before = this.bends[index - 1];
      let after = end;
      if (index < this.bends.length - 1) after = this.bends[index + 1];
      const toBefore = bend.distanceTo(before), toAfter = bend.distanceTo(after);
      if (toBefore < MERGE_DISTANCE || toAfter < MERGE_DISTANCE) {
        this.remove(index--);
        changed = true;
        continue;
      }
      // Tension pulls a bend equally toward both neighbours; their sum is the
      // force the string lays on the wood, per unit of tension.
      const pull = this.pull.copy(before).sub(bend).divideScalar(toBefore);
      pull.x += (after.x - bend.x) / toAfter;
      pull.y += (after.y - bend.y) / toAfter;
      pull.z += (after.z - bend.z) / toAfter;
      const strength = pull.length();
      // A bend just laid on is still in line with its neighbours. It carries
      // no load yet and stays until the string turns over it or away from it.
      if (strength < 1e-6) continue;
      this.trial.copy(bend).addScaledVector(pull, PRESS_PROBE / strength);
      if (this.depthAt(this.trial, BEND_SEAT) <= 0) {
        this.remove(index--);
        changed = true;
        continue;
      }
      const radius = Math.max(this.surfaceRadius, 1e-4);
      const solid = this.surfaceSolid;
      const outward = this.outward.copy(this.normal);
      // Only the pull across the string, along the surface, can move a bend;
      // see the class note.
      const side = this.across.copy(after).sub(before).cross(outward);
      const sideLength = side.length();
      if (sideLength < 1e-9) continue;
      side.divideScalar(sideLength);
      const course = this.course.copy(outward).cross(side);
      const sideways = pull.dot(side);
      if (Math.abs(sideways) < 1e-9) continue;
      // Try one Newton-like step along the surface toward the shortest path.
      // The surface's own curvature stiffens the bend, which keeps the step
      // from overshooting; dipping below the surface before clearing keeps
      // the trial point on wood that curves away.
      const inward = Math.max(0, -pull.dot(outward));
      const stiffness = 1 / toBefore + 1 / toAfter + inward / radius;
      const reach = Math.sign(sideways) * Math.min(Math.abs(sideways) / stiffness, Math.sqrt(radius * MAX_DIP));
      const dip = reach * reach / radius + SURFACE_DIP;
      this.trial.copy(bend).addScaledVector(side, reach).addScaledVector(outward, -dip);
      this.clear(this.trial, BEND_SEAT);
      if (solid && this.stopAtEdge(bend, this.trial, solid)) {
        this.trial.addScaledVector(outward, -dip);
        this.clear(this.trial, BEND_SEAT);
      }
      // What the wood actually lets the bend do decides whether it moves: on
      // an edge the string can press within the whole corner without sliding.
      const slide = this.trial.sub(bend);
      slide.addScaledVector(course, -slide.dot(course));
      const distance = slide.length();
      if (distance < SETTLED) continue;
      const drive = pull.dot(slide) / distance;
      const load = Math.sqrt(Math.max(0, strength * strength - drive * drive));
      if (drive <= friction * load) continue;
      let share = 1;
      if (friction > 0) share = 1 - friction * load / drive;
      this.rubbed += friction * load * distance * share;
      bend.addScaledVector(slide, share).addScaledVector(outward, -dip);
      this.clear(bend, BEND_SEAT);
      // A creeping bend leaves the stretches beside it as good as examined.
      this.drift[index] += distance * share;
      if (this.drift[index] > BEND_SEAT) {
        this.drift[index] = 0;
        this.disturbed[index] = true;
      }
      changed = true;
    }
    return changed;
  }

  /**
   * A turned part's surface changes slope at each profile station. A bend
   * sliding across one stops there first: the string may rest on that edge.
   * Shortens `to` to the first station crossed and reports whether it did.
   */
  private stopAtEdge(from: Vector3, to: Vector3, solid: RevolvedSolid): boolean {
    const { origin, axis, profile } = solid;
    const start = (from.x - origin.x) * axis.x + (from.y - origin.y) * axis.y + (from.z - origin.z) * axis.z;
    const finish = (to.x - origin.x) * axis.x + (to.y - origin.y) * axis.y + (to.z - origin.z) * axis.z;
    const travel = finish - start;
    if (Math.abs(travel) < 1e-9) return false;
    let first = 1;
    for (const [station] of profile) {
      if (Math.abs(station - start) < ON_EDGE) continue;
      const share = (station - start) / travel;
      if (share > 1e-6 && share < first) first = share;
    }
    if (first >= 1) return false;
    to.sub(from).multiplyScalar(first).add(from);
    return true;
  }

  /** Bend the string around any wood a straight stretch would cut through. */
  private support(end: Vector3, tama: Vector3 | undefined, tamaRadius: number): boolean {
    let changed = false;
    for (let index = 0; index <= this.bends.length; index++) {
      if (this.bends.length >= MAX_BENDS) break;
      let from = this.hole;
      if (index > 0) from = this.bends[index - 1];
      const last = index === this.bends.length;
      // A stretch between two bends that have not changed is still clear.
      if (!last && this.unexamined[index] !== true && this.unexamined[index - 1] !== true
        && this.disturbed[index] !== true && this.disturbed[index - 1] !== true) continue;
      let to = end;
      if (!last) to = this.bends[index];
      let ball: Vector3 | undefined;
      if (last) ball = tama;
      const depth = this.deepest(from, to, index > 0, !last, ball, tamaRadius);
      if (depth <= BEND_DEPTH) continue;
      const bend = this.spare.pop() ?? new Vector3();
      bend.copy(this.deepestPoint).addScaledVector(this.deepestWayOut, depth - BEND_SEAT);
      this.clear(bend, BEND_SEAT);
      this.bends.splice(index, 0, bend);
      this.disturbed.splice(index, 0, true);
      this.unexamined.splice(index, 0, false);
      this.drift.splice(index, 0, 0);
      // The two new stretches are examined on the next round.
      index++;
      changed = true;
    }
    return changed;
  }

  /** The deepest cut a straight stretch makes into the wood's clearance; records where. */
  private deepest(from: Vector3, to: Vector3, fromBend: boolean, toBend: boolean,
    tama: Vector3 | undefined, tamaRadius: number): number {
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const lengthSquared = dx * dx + dy * dy + dz * dz;
    if (lengthSquared < MERGE_DISTANCE * MERGE_DISTANCE) return 0;
    const length = Math.sqrt(lengthSquared);
    // Only the part inside the ken's enclosing sphere can touch wood.
    const ox = from.x - this.center.x, oy = from.y - this.center.y, oz = from.z - this.center.z;
    const half = (ox * dx + oy * dy + oz * dz) / lengthSquared;
    const offset = (ox * ox + oy * oy + oz * oz - this.reach * this.reach) / lengthSquared;
    const discriminant = half * half - offset;
    if (discriminant <= 0) return 0;
    const root = Math.sqrt(discriminant);
    let start = Math.max(0, -half - root), stop = Math.min(1, -half + root);
    if (fromBend) start = Math.max(start, BEND_CLEARANCE / length);
    if (toBend) stop = Math.min(stop, 1 - BEND_CLEARANCE / length);
    if (stop <= start) return 0;
    const stretch = this.stretch.set(dx / length, dy / length, dz / length);
    const steps = Math.max(1, Math.ceil((stop - start) * length / SAMPLE_SPACING));
    const stride = (stop - start) / steps;
    let deepest = 0;
    let wasNear = false;
    for (let step = 0; step <= steps; step++) {
      const along = start + stride * step;
      this.sample.set(from.x + dx * along, from.y + dy * along, from.z + dz * along);
      const near = this.depthAt(this.sample, -NEAR_WOOD, stretch) > 0;
      let first = FINE_SAMPLES;
      if (step > 0 && (near || wasNear)) first = 1;
      wasNear = near;
      for (let fine = first; fine <= FINE_SAMPLES; fine++) {
        const at = along - stride * (FINE_SAMPLES - fine) / FINE_SAMPLES;
        if (at <= 0 || at >= 1) continue;
        this.sample.set(from.x + dx * at, from.y + dy * at, from.z + dz * at);
        if (tama && this.sample.distanceToSquared(tama) < tamaRadius * tamaRadius) continue;
        const depth = this.depthAt(this.sample, 0, stretch);
        if (depth <= deepest) continue;
        deepest = depth;
        this.deepestPoint.copy(this.sample);
        this.deepestWayOut.copy(this.normal);
      }
    }
    return deepest;
  }
}
