import { Quaternion, Vector3 } from 'three';
import { BALL_ANCHOR, BALL_RADIUS, KEN_ANCHOR, ROPE_LENGTH, STEP } from './cord-geometry';
import { PHYSICS_UNITS_PER_METER } from './physics-units';
import type { KendamaPhysics } from './physics';
import { CORD_STEP, RopeVisual } from './rope-visual';

type Pose = ReturnType<KendamaPhysics['sample']>;
const INTERVALS = STEP / CORD_STEP;

/** Integrate the loose cord on simulation time. A frame may contain zero
 * or many physics ticks. Drawing must never advance or rewind its inertia. */
export class KendamaCord {
  readonly impulse = new Vector3();
  readonly angularImpulse = new Vector3();
  private readonly previousRotation = new Quaternion();
  private readonly rotationDelta = new Quaternion();
  private readonly turn = new Vector3();
  private readonly rope = new RopeVisual(ROPE_LENGTH);
  private readonly shapes = Array.from({ length: INTERVALS + 1 }, () => this.rope.points.map(() => new Vector3()));
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly inverse = new Quaternion();
  private readonly gravity = new Vector3();
  private readonly lastCenter = new Vector3();
  private ready = false;

  reset() {
    this.ready = false;
    this.impulse.setScalar(0);
    this.angularImpulse.setScalar(0);
    this.rope.reset();
  }

  private contact(physics: KendamaPhysics, pose: Pose) {
    this.a.copy(KEN_ANCHOR).applyQuaternion(pose.kenRotation).add(pose.kenPosition);
    this.b.copy(BALL_ANCHOR).applyQuaternion(pose.ballRotation).add(pose.ballPosition);
    this.inverse.copy(pose.kenRotation).invert();
    return {
      bends: pose.stringBends,
      loaded: pose.stringLoaded,
      clear: (point: Vector3) => {
        point.sub(pose.kenPosition).applyQuaternion(this.inverse);
        physics.stringPath.clear(point);
        point.applyQuaternion(pose.kenRotation).add(pose.kenPosition);
      },
    };
  }

  private initialize(physics: KendamaPhysics) {
    const pose = physics.sample(0);
    const contact = this.contact(physics, pose);
    const initial = this.rope.update(this.a, this.b, 0, pose.ballPosition, BALL_RADIUS, contact);
    for (const shape of this.shapes) shape.forEach((point, i) => point.copy(initial[i]));
    this.lastCenter.copy(pose.ballPosition);
    this.previousRotation.copy(pose.ballRotation);
    this.ready = true;
  }

  advance(physics: KendamaPhysics, start = physics.sample(0).ballPosition) {
    // A placement between ticks has no velocity. Never sweep through the
    // distance from the previous throw to a newly placed ball.
    if (this.ready && this.lastCenter.distanceToSquared(start) > 1e-12) this.reset();
    this.impulse.setScalar(0);
    this.angularImpulse.setScalar(0);
    if (!this.ready) this.initialize(physics);
    this.lastCenter.copy(physics.ball.translation());
    this.gravity.copy(physics.world.gravity).divideScalar(PHYSICS_UNITS_PER_METER);
    this.shapes[0].forEach((point, i) => point.copy(this.shapes[INTERVALS][i]));
    for (let step = 1; step <= INTERVALS; step++) {
      const pose = physics.sample(step / INTERVALS);
      const contact = this.contact(physics, pose);
      const q = this.rotationDelta.copy(pose.ballRotation).multiply(this.previousRotation.invert()).normalize();
      this.previousRotation.copy(pose.ballRotation);
      this.turn.set(q.x, q.y, q.z);
      this.turn.setLength(2 * Math.atan2(this.turn.length(), Math.abs(q.w)) * (q.w < 0 ? -1 : 1));
      const nodes = this.rope.advance(this.a, this.b, pose.ballPosition, BALL_RADIUS, contact, this.gravity, this.turn);
      this.impulse.add(this.rope.impulse);
      this.angularImpulse.add(this.rope.angularImpulse);
      this.shapes[step].forEach((point, i) => point.copy(nodes[i]));
    }
  }

  sample(physics: KendamaPhysics, pose: Pose, alpha: number, course: Vector3[]) {
    if (!this.ready) this.initialize(physics);
    const contact = this.contact(physics, pose);
    const time = alpha * INTERVALS;
    const i = Math.min(INTERVALS - 1, Math.floor(time));
    this.rope.sample(this.shapes[i], this.shapes[i + 1], time - i, this.a, this.b, pose.ballPosition, BALL_RADIUS, contact);
    this.rope.trace(course);
  }
}
