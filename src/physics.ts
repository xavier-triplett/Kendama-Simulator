import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import measuredProfiles from './measured-profiles.json';
import cupProfiles from './cup-profiles.json';

export const STEP = 1 / 120;
export const ROPE_LENGTH = 0.4;
export const BALL_RADIUS = DIM.ballRadius;
export const KEN_ANCHOR = new Vector3(0, 0.0177681732, -0.00834);
export const BALL_ANCHOR = new Vector3(0.00010475, 0.02959385, 0.00000020);
const UP = new Vector3(0, 1, 0);
export const CUP_RIM = new Vector3(...DIM.bigCupRim);
const CUP_NORMAL = new Vector3(-1, 0, 0);
export const CUP_SEAT = CUP_RIM.clone().addScaledVector(CUP_NORMAL,
  Math.sqrt(BALL_RADIUS ** 2 - DIM.bigCupRadius ** 2) + 0.0005);
export const SPIKE_SEAT = new Vector3(0, DIM.spikeTipY - DIM.ballHoleLipY - 0.008, 0);
const vec = (v: { x: number; y: number; z: number }) => new Vector3(v.x, v.y, v.z);
const quat = (q: { x: number; y: number; z: number; w: number }) => new Quaternion(q.x, q.y, q.z, q.w);
export type CatchKind = 'cup' | 'spike';

/** All lengths are meters. Pointer control and rigid bodies share the XY play plane. */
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
      .enabledTranslations(true, true, false)
      .enabledRotations(false, false, true));
    // Convex rings follow the turned handle instead of filling the flared shape
    // with one oversized primitive. The bottom opening remains a separate cup.
    const handleProfile = measuredProfiles.shaft.map(pair => pair.map(value => value / 1000));
    for (let i = 0; i < handleProfile.length - 1; i++) {
      const vertices: number[] = [];
      for (const [y, r] of [handleProfile[i], handleProfile[i + 1]]) {
        for (let j = 0; j < 20; j++) vertices.push(r * Math.cos(j * Math.PI / 10), y, r * Math.sin(j * Math.PI / 10));
      }
      this.world.createCollider(RAPIER.ColliderDesc.convexHull(new Float32Array(vertices))!
        .setMass(0.024 / (handleProfile.length - 1)).setFriction(0.6).setRestitution(0.1), this.ken);
    }
    const crossProfile = measuredProfiles.sarado.map(pair => pair.map(value => value / 1000));
    for (let i = 0; i < crossProfile.length - 1; i++) {
      const vertices: number[] = [];
      for (const [x, r] of [crossProfile[i], crossProfile[i + 1]]) {
        for (let j = 0; j < 20; j++) vertices.push(x, DIM.saradoY + r * Math.cos(j * Math.PI / 10), r * Math.sin(j * Math.PI / 10));
      }
      this.world.createCollider(RAPIER.ColliderDesc.convexHull(new Float32Array(vertices))!
        .setMass(0.010 / (crossProfile.length - 1)).setFriction(0.6).setRestitution(0.1), this.ken);
    }
    this.makeCup(CUP_RIM, CUP_NORMAL, DIM.bigCupRadius, DIM.bigCupDepth, cupProfiles['Big Cup'].outer, true);
    this.makeCup(new Vector3(...DIM.smallCupRim), new Vector3(1, 0, 0), DIM.smallCupRadius, DIM.smallCupDepth, cupProfiles['Small Cup'].outer, false);
    this.makeCup(new Vector3(...DIM.bottomCupRim), new Vector3(0, -1, 0), DIM.bottomCupRadius, DIM.bottomCupDepth, cupProfiles['Bottom Cup'].outer, false);
    const spikeVertices: number[] = [];
    for (const [heightMm, radiusMm] of cupProfiles.Spike.outer) {
      for (let i = 0; i < 24; i++) {
        spikeVertices.push(radiusMm / 1000 * Math.cos(i * Math.PI / 12),
          DIM.spikeShoulderY + heightMm / 1000, radiusMm / 1000 * Math.sin(i * Math.PI / 12));
      }
    }
    this.spikeCollider = this.world.createCollider(RAPIER.ColliderDesc.convexHull(new Float32Array(spikeVertices))!
      .setMass(0.003).setRestitution(0.08), this.ken);
    this.ball = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .enabledTranslations(true, true, false).enabledRotations(false, false, true)
      .setCcdEnabled(true).setCanSleep(false).setLinearDamping(0.045).setAngularDamping(0.12));
    this.ballCollider = this.world.createCollider(RAPIER.ColliderDesc.ball(BALL_RADIUS)
      .setMass(0.065).setFriction(0.65).setRestitution(0.16), this.ball);
    this.world.createImpulseJoint(RAPIER.JointData.rope(ROPE_LENGTH, KEN_ANCHOR, BALL_ANCHOR), this.ken, this.ball, true);
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(5, 0.05, 5)
      .setTranslation(0, -0.37, 0).setFriction(0.7).setRestitution(0.18));
    this.reset();
  }

  private makeCup(rim: Vector3, normal: Vector3, radius: number, depth: number,
    sourceProfile: number[][], catchable: boolean) {
    const rotation = new Quaternion().setFromUnitVectors(UP, normal);
    const profile = sourceProfile.map(pair => pair.map(value => value / 1000));
    const height = profile[profile.length - 1][0];
    const floor = height - depth;
    const sphereRadius = (radius * radius + depth * depth) / (2 * depth);
    const sphereCenter = height + sphereRadius - depth;
    const stations = [...new Set([...profile.map(p => p[0]).filter(z => z < floor), floor, height,
      floor + depth * 0.25, floor + depth * 0.5, floor + depth * 0.75])].sort((a, b) => a - b);
    const outer = (z: number) => {
      let index = profile.findIndex(p => p[0] >= z);
      if (index <= 0) return profile[Math.max(0, index)][1];
      const a = profile[index - 1], b = profile[index];
      return a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]);
    };
    const inner = (z: number) => z <= floor ? 0 : Math.sqrt(Math.max(0, sphereRadius ** 2 - (sphereCenter - z) ** 2));
    const pieces: Float32Array[] = [];
    for (let i = 0; i < stations.length - 1; i++) {
      const low = stations[i], high = stations[i + 1];
      const solid = high <= floor + 1e-9;
      const sectors = solid ? 1 : 12;
      for (let sector = 0; sector < sectors; sector++) {
        const vertices: number[] = [];
        const angles = solid ? Array.from({ length: 24 }, (_, n) => n * Math.PI / 12)
          : [sector * Math.PI / 6, (sector + 1) * Math.PI / 6];
        for (const z of [low, high]) {
          for (const a of angles) {
            for (const r of solid ? [outer(z)] : [inner(z), outer(z)]) {
              const point = new Vector3(r * Math.cos(a), z - height, r * Math.sin(a))
                .applyQuaternion(rotation).add(rim);
              vertices.push(point.x, point.y, point.z);
            }
          }
        }
        pieces.push(new Float32Array(vertices));
      }
    }
    // Axial slices keep the measured spherical bowl hollow; a single hull would
    // cover the cup mouth. Internal print connectors are safely inside the ken.
    for (const vertices of pieces) {
      const shape = RAPIER.ColliderDesc.convexHull(vertices);
      if (!shape) throw new Error('Could not build a measured cup collider');
      const collider = this.world.createCollider(shape.setMass(0.00936 / pieces.length)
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
    const anchorDepth = BALL_ANCHOR.z - KEN_ANCHOR.z;
    const initial = this.target.clone().add(KEN_ANCHOR)
      .add(new Vector3(0.16, -Math.sqrt(ROPE_LENGTH ** 2 - 0.16 ** 2 - anchorDepth ** 2), anchorDepth))
      .sub(BALL_ANCHOR);
    initial.z = 0;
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
    this.limitRope();
    if (!this.caught && this.catchCooldown === 0) this.detectCatch(approach, localBefore);
  }

  private limitRope() {
    // Rapier's unilateral rope joint supplies the physical tension and angular
    // response. Remove its submillimeter solver drift without pulling a slack
    // string taut. Share correction by inverse mass, retaining the XY plane.
    const a = KEN_ANCHOR.clone().applyQuaternion(quat(this.ken.rotation())).add(vec(this.ken.translation()));
    const b = BALL_ANCHOR.clone().applyQuaternion(quat(this.ball.rotation())).add(vec(this.ball.translation()));
    const delta = b.sub(a);
    const allowed = Math.sqrt(ROPE_LENGTH ** 2 - delta.z ** 2);
    delta.z = 0;
    const distance = delta.length();
    if (distance <= allowed) return;
    const direction = delta.divideScalar(distance);
    const excess = distance - allowed;
    const kenShare = this.ball.mass() / (this.ken.mass() + this.ball.mass());
    this.ken.setTranslation(vec(this.ken.translation()).addScaledVector(direction, excess * kenShare), true);
    this.ball.setTranslation(vec(this.ball.translation()).addScaledVector(direction, -excess * (1 - kenShare)), true);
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
    const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(quat(this.ken.rotation())).add(vec(this.ken.translation()));
    const spikeContact = this.touching(this.spikeCollider);
    if (local.y > DIM.spikeTipY + 0.075 || local.y < DIM.spikeTipY - 0.025 || Math.hypot(local.x, local.z) > 0.05) this.spikeAttemptRejected = false;
    if (spikeContact && (!spikeDescending || speed >= 0.65 || !holeAligned)) this.spikeAttemptRejected = true;
    if (!this.spikeAttemptRejected && spikeDescending && speed < 0.65 && Math.hypot(approach.x, approach.z) < 0.2
      && before.y > DIM.spikeTipY + 0.019 && local.y > DIM.spikeTipY + 0.015 && local.y < DIM.spikeTipY + 0.038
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
    const pose = {
      kenPosition: this.previousKen.clone().lerp(vec(this.ken.translation()), alpha),
      kenRotation: this.previousKenRotation.clone().slerp(quat(this.ken.rotation()), alpha),
      ballPosition: this.previousBall.clone().lerp(vec(this.ball.translation()), alpha),
      ballRotation: this.previousBallRotation.clone().slerp(quat(this.ball.rotation()), alpha),
    };
    // Rotating off-center anchors trace arcs, so interpolating two valid ticks
    // can still overextend their separation. Keep the displayed string bounded.
    const a = KEN_ANCHOR.clone().applyQuaternion(pose.kenRotation).add(pose.kenPosition);
    const b = BALL_ANCHOR.clone().applyQuaternion(pose.ballRotation).add(pose.ballPosition);
    const delta = b.sub(a);
    const allowed = Math.sqrt(ROPE_LENGTH ** 2 - delta.z ** 2);
    delta.z = 0;
    const distance = delta.length();
    if (distance > allowed) {
      delta.divideScalar(distance);
      const excess = distance - allowed;
      const kenShare = this.ball.mass() / (this.ken.mass() + this.ball.mass());
      pose.kenPosition.addScaledVector(delta, excess * kenShare);
      pose.ballPosition.addScaledVector(delta, -excess * (1 - kenShare));
    }
    return pose;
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
