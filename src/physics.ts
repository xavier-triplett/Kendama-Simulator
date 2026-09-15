import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';

export const STEP = 1 / 120;
export const ROPE_LENGTH = 0.4;
export const BALL_RADIUS = 0.03;
export const KEN_ANCHOR = new Vector3(0.010, 0.025, 0.008);
export const BALL_ANCHOR = new Vector3(0, BALL_RADIUS, 0);
const UP = new Vector3(0, 1, 0);
const CUP_RIM = new Vector3(-0.044, 0.025, 0);
const CUP_NORMAL = new Vector3(-1, 0, 0);
const CUP_SEAT = new Vector3(-0.065, 0.025, 0);
const SPIKE_SEAT = new Vector3(0, 0.100, 0);
const vec = (v: { x: number; y: number; z: number }) => new Vector3(v.x, v.y, v.z);
const quat = (q: { x: number; y: number; z: number; w: number }) => new Quaternion(q.x, q.y, q.z, q.w);
export type CatchKind = 'cup' | 'spike';

/** All lengths are meters. The pointer drives only the ken; the ball gets no assistance. */
export class KendamaPhysics {
  readonly world: RAPIER.World;
  readonly ken: RAPIER.RigidBody;
  readonly ball: RAPIER.RigidBody;
  readonly ballCollider: RAPIER.Collider;
  readonly target = new Vector3(0, 0.45, 0);
  targetAngle = 0;
  caught: CatchKind | null = null;
  onCatch: ((kind: CatchKind) => void) | undefined;
  private cupColliders: RAPIER.Collider[] = [];
  private spikeCollider: RAPIER.Collider;
  private latch: RAPIER.ImpulseJoint | null = null;
  private catchCooldown = 0;
  private cupAttemptRejected = false;
  private spikeAttemptRejected = false;
  private previousBall = new Vector3();
  private previousKen = new Vector3();
  private previousBallRotation = new Quaternion();
  private previousKenRotation = new Quaternion();

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = STEP;
    this.world.numSolverIterations = 12;
    this.world.maxCcdSubsteps = 4;
    this.world.integrationParameters.normalizedAllowedLinearError = 0.0001;
    this.ken = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 0.45, 0).setCcdEnabled(true).setCanSleep(false)
      .enabledRotations(false, false, true));
    // Convex rings follow the turned handle instead of filling the flared shape
    // with one oversized primitive. The bottom opening remains a separate cup.
    const handleProfile = [[-0.065, 0.016], [-0.050, 0.0125], [-0.025, 0.009],
      [-0.008, 0.0105], [0.005, 0.0135], [0.016, 0.011], [0.038, 0.0085]];
    for (let i = 0; i < handleProfile.length - 1; i++) {
      const vertices: number[] = [];
      for (const [y, r] of [handleProfile[i], handleProfile[i + 1]]) {
        for (let j = 0; j < 20; j++) vertices.push(r * Math.cos(j * Math.PI / 10), y, r * Math.sin(j * Math.PI / 10));
      }
      this.world.createCollider(RAPIER.ColliderDesc.convexHull(new Float32Array(vertices))!
        .setMass(0.004).setFriction(0.6).setRestitution(0.1), this.ken);
    }
    const crossProfile = [[-0.031, 0.020], [-0.020, 0.0148], [0, 0.010], [0.0195, 0.0144], [0.028, 0.0182]];
    for (let i = 0; i < crossProfile.length - 1; i++) {
      const vertices: number[] = [];
      for (const [x, r] of [crossProfile[i], crossProfile[i + 1]]) {
        for (let j = 0; j < 20; j++) vertices.push(x, 0.025 + r * Math.cos(j * Math.PI / 10), r * Math.sin(j * Math.PI / 10));
      }
      this.world.createCollider(RAPIER.ColliderDesc.convexHull(new Float32Array(vertices))!
        .setMass(0.0025).setFriction(0.6).setRestitution(0.1), this.ken);
    }
    this.makeCup(CUP_RIM, CUP_NORMAL, 0.022, true);
    this.makeCup(new Vector3(0.041, 0.025, 0), new Vector3(1, 0, 0), 0.019, false);
    this.makeCup(new Vector3(0, -0.080, 0), new Vector3(0, -1, 0), 0.016, false);
    this.spikeCollider = this.world.createCollider(RAPIER.ColliderDesc.cone(0.021, 0.0085)
      .setTranslation(0, 0.059, 0).setMass(0.003).setRestitution(0.08), this.ken);
    this.ball = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setCcdEnabled(true).setCanSleep(false).setLinearDamping(0.045).setAngularDamping(0.12));
    this.ballCollider = this.world.createCollider(RAPIER.ColliderDesc.ball(BALL_RADIUS)
      .setMass(0.065).setFriction(0.65).setRestitution(0.16), this.ball);
    this.world.createImpulseJoint(RAPIER.JointData.rope(ROPE_LENGTH, KEN_ANCHOR, BALL_ANCHOR), this.ken, this.ball, true);
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(5, 0.05, 5)
      .setTranslation(0, -0.37, 0).setFriction(0.7).setRestitution(0.18));
    this.reset();
  }

  private makeCup(rim: Vector3, normal: Vector3, radius: number, catchable: boolean) {
    const rotation = new Quaternion().setFromUnitVectors(UP, normal);
    const basePosition = rim.clone().addScaledVector(normal, -0.011);
    const base = this.world.createCollider(RAPIER.ColliderDesc.cylinder(0.003, 0.009)
      .setTranslation(basePosition.x, basePosition.y, basePosition.z).setRotation(rotation)
      .setMass(0.002).setFriction(0.7), this.ken);
    if (catchable) this.cupColliders.push(base);
    // Each wedge is convex, but their assembly leaves a genuinely hollow bowl.
    for (let i = 0; i < 16; i++) {
      const vertices: number[] = [];
      for (const a of [i * Math.PI / 8, (i + 1) * Math.PI / 8]) {
        for (const [r, y] of [[0.008, -0.008], [0.012, -0.014], [radius + 0.002, 0], [radius, 0]]) {
          const point = new Vector3(r * Math.cos(a), y, r * Math.sin(a)).applyQuaternion(rotation).add(rim);
          vertices.push(point.x, point.y, point.z);
        }
      }
      const descriptor = RAPIER.ColliderDesc.convexHull(new Float32Array(vertices));
      if (!descriptor) throw new Error('Could not construct cup collider');
      const collider = this.world.createCollider(descriptor.setMass(0.00046)
        .setFriction(0.7).setRestitution(0.08), this.ken);
      if (catchable) this.cupColliders.push(collider);
    }
  }

  reset() {
    this.release();
    this.target.set(0, 0.45, 0);
    this.targetAngle = 0;
    this.ken.setTranslation(this.target, true);
    this.ken.setRotation(new Quaternion(), true);
    this.ken.setLinvel(new Vector3(), true);
    this.ken.setAngvel(new Vector3(), true);
    this.ken.resetForces(true);
    this.ken.resetTorques(true);
    const initial = this.target.clone().add(KEN_ANCHOR)
      .add(new Vector3(0.16, -Math.sqrt(ROPE_LENGTH ** 2 - 0.16 ** 2) - BALL_RADIUS, 0));
    this.ball.setTranslation(initial, true);
    this.ball.setRotation(new Quaternion(), true);
    this.ball.setLinvel(new Vector3(), true);
    this.ball.setAngvel(new Vector3(), true);
    this.ball.resetForces(true);
    this.ball.resetTorques(true);
    this.catchCooldown = 0;
    this.cupAttemptRejected = false;
    this.spikeAttemptRejected = false;
    this.savePrevious();
  }

  release() {
    if (this.latch) {
      this.world.removeImpulseJoint(this.latch, true);
      this.latch = null;
    }
    this.caught = null;
    this.catchCooldown = 0.3;
  }

  private savePrevious() {
    this.previousKen.copy(this.ken.translation());
    this.previousBall.copy(this.ball.translation());
    this.previousKenRotation.copy(this.ken.rotation());
    this.previousBallRotation.copy(this.ball.rotation());
  }

  step() {
    this.savePrevious();
    this.catchCooldown = Math.max(0, this.catchCooldown - STEP);
    const position = vec(this.ken.translation());
    const velocity = vec(this.ken.linvel());
    // Critically damped grip; cap acceleration so large pointer jumps remain physical.
    const acceleration = this.target.clone().sub(position).multiplyScalar(1600)
      .addScaledVector(velocity, -80).clampLength(0, 100);
    acceleration.y += 9.81;
    this.ken.resetForces(true);
    this.ken.addForce(acceleration.multiplyScalar(this.ken.mass()), true);
    const rotation = quat(this.ken.rotation());
    const angle = 2 * Math.atan2(rotation.z, rotation.w);
    const error = Math.atan2(Math.sin(this.targetAngle - angle), Math.cos(this.targetAngle - angle));
    this.ken.resetTorques(true);
    this.ken.addTorque({ x: 0, y: 0, z: Math.max(-0.06, Math.min(0.06,
      0.14 * error - 0.008 * this.ken.angvel().z)) }, true);
    const approach = this.relativeVelocity();
    const localBefore = this.localBall();
    this.world.step();
    if (!this.caught && this.catchCooldown === 0) this.detectCatch(approach, localBefore);
  }

  private relativeVelocity() {
    const offset = vec(this.ball.translation()).sub(vec(this.ken.translation()));
    const pointVelocity = vec(this.ken.angvel()).cross(offset).add(vec(this.ken.linvel()));
    return vec(this.ball.linvel()).sub(pointVelocity)
      .applyQuaternion(quat(this.ken.rotation()).invert());
  }

  private localBall() {
    return vec(this.ball.translation()).sub(vec(this.ken.translation()))
      .applyQuaternion(quat(this.ken.rotation()).invert());
  }

  private touching(collider: RAPIER.Collider) {
    let touching = false;
    this.world.contactPair(this.ballCollider, collider, manifold => {
      for (let i = 0; i < manifold.numContacts(); i++) {
        if (manifold.contactDist(i) <= 0.0008) touching = true;
      }
    });
    return touching;
  }

  private detectCatch(approach: Vector3, before: Vector3) {
    const local = this.localBall();
    const normal = CUP_NORMAL.clone().applyQuaternion(quat(this.ken.rotation()));
    const speed = approach.length();
    // Use incoming (pre-solver) speed: a violent collision cannot become a catch
    // just because the contact solver slowed the ball during this tick.
    const cupHeight = -local.x + CUP_RIM.x;
    const descending = -approach.x <= 0.06 && -approach.x >= -0.85;
    const controlled = speed < 0.9 && Math.hypot(approach.y, approach.z) < 0.38;
    const fromAbove = -before.x + CUP_RIM.x > 0.016 && normal.y > 0.5;
    const cupOffset = Math.hypot(local.y - CUP_RIM.y, local.z);
    const cupContact = this.cupColliders.some(c => this.touching(c));
    if (cupHeight > 0.08 || cupHeight < -0.02 || cupOffset > 0.065) this.cupAttemptRejected = false;
    if (cupContact && (!descending || !controlled || !fromAbove)) this.cupAttemptRejected = true;
    // A rejected impact stays rejected while settling in the bowl. Rearm only
    // after leaving its vicinity, otherwise solver damping awards hard impacts.
    if (!this.cupAttemptRejected && descending && controlled && fromAbove && cupOffset < 0.017
      && cupHeight > 0.016 && cupHeight < 0.048 && cupContact) {
      this.catchBall('cup', CUP_SEAT);
      return;
    }
    const holeDirection = new Vector3(0, -1, 0).applyQuaternion(quat(this.ball.rotation()));
    const spikeNormal = UP.clone().applyQuaternion(quat(this.ken.rotation()));
    const spikeDescending = approach.y <= 0.06 && approach.y >= -0.65;
    const holeAligned = holeDirection.dot(spikeNormal.clone().negate()) > Math.cos(22 * Math.PI / 180);
    const holePosition = vec(this.ball.translation()).addScaledVector(holeDirection, BALL_RADIUS);
    const tip = new Vector3(0, 0.080, 0).applyQuaternion(quat(this.ken.rotation())).add(vec(this.ken.translation()));
    const spikeContact = this.touching(this.spikeCollider);
    if (local.y > 0.155 || local.y < 0.055 || Math.hypot(local.x, local.z) > 0.05) this.spikeAttemptRejected = false;
    if (spikeContact && (!spikeDescending || speed >= 0.65 || !holeAligned)) this.spikeAttemptRejected = true;
    if (!this.spikeAttemptRejected && spikeDescending && speed < 0.65 && Math.hypot(approach.x, approach.z) < 0.2
      && before.y > 0.099 && local.y > 0.095 && local.y < 0.118
      && Math.hypot(local.x, local.z) < 0.009 && holeAligned && holePosition.distanceTo(tip) < 0.012
      && spikeContact) this.catchBall('spike', SPIKE_SEAT);
  }

  private catchBall(kind: CatchKind, seat: Vector3) {
    const kenRotation = quat(this.ken.rotation());
    const relativeRotation = kenRotation.clone().invert().multiply(quat(this.ball.rotation()));
    this.ball.setTranslation(seat.clone().applyQuaternion(kenRotation).add(vec(this.ken.translation())), true);
    const offset = seat.clone().applyQuaternion(kenRotation);
    this.ball.setLinvel(vec(this.ken.linvel()).add(vec(this.ken.angvel()).cross(offset)), true);
    this.ball.setAngvel(this.ken.angvel(), true);
    this.latch = this.world.createImpulseJoint(
      RAPIER.JointData.fixed(seat, relativeRotation, new Vector3(), new Quaternion()), this.ken, this.ball, true);
    // The conceptual hole is represented by this seat, so disable pair collision while latched.
    this.latch.setContactsEnabled(false);
    this.caught = kind;
    this.onCatch?.(kind);
  }

  sample(alpha: number) {
    return {
      kenPosition: this.previousKen.clone().lerp(vec(this.ken.translation()), alpha),
      kenRotation: this.previousKenRotation.clone().slerp(quat(this.ken.rotation()), alpha),
      ballPosition: this.previousBall.clone().lerp(vec(this.ball.translation()), alpha),
      ballRotation: this.previousBallRotation.clone().slerp(quat(this.ball.rotation()), alpha),
    };
  }

  ropeDistance() {
    const a = KEN_ANCHOR.clone().applyQuaternion(quat(this.ken.rotation())).add(vec(this.ken.translation()));
    const b = BALL_ANCHOR.clone().applyQuaternion(quat(this.ball.rotation())).add(vec(this.ball.translation()));
    return a.distanceTo(b);
  }

  dispose() { this.world.free(); }
}

export async function createPhysics() {
  await RAPIER.init();
  return new KendamaPhysics();
}
