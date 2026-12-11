import RAPIER from '@dimforge/rapier3d-compat';
import { Euler, Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import measuredProfiles from './measured-profiles.json';
import cupProfiles from './cup-profiles.json';
import { createTamaColliders } from './tama-collider';
import { collisionGroupsAllowContact, TamaContactModel } from './tama-contact';
import { MetricBody, createMetricBody, createMetricCollider, PHYSICS_UNITS_PER_METER, toPhysicsVector } from './physics-units';
import { BallWrap } from './ball-wrap';
import { TranslationFrame } from './translation-frame';
import { StringPath, type RevolvedSolid } from './string-path';
import { KNOT_MASS, KNOT_OFFSET, TAMA_MASS, TAMA_LINEAR_DAMPING, TAMA_ANGULAR_DAMPING,
  KEN_TAMA_RESTITUTION, FLOOR_RESTITUTION, SPIKE_FRICTION, STRING_KEN_FRICTION } from './materials';
import { KendamaCord } from './kendama-cord';
import { STEP, ROPE_LENGTH, BALL_RADIUS, FLOOR_Y, KEN_ANCHOR, BALL_ANCHOR } from './cord-geometry';

export { STEP, ROPE_LENGTH, BALL_RADIUS, FLOOR_Y, KEN_ANCHOR, BALL_ANCHOR };

export const MAX_PHYSICS_SUBSTEPS = 16;
const MAX_SURFACE_TRAVEL = 0.002;
// 3 mm between refreshed manifolds is 0.25 mm per solver iteration.
// Use this only with an existing contact and ample insertion to spare.
const SEATED_SURFACE_TRAVEL = 0.003;
const KEN_BOUNDING_RADIUS = 0.105;
export const FLOOR_SIZE = 100;
// Subcritical sphere drag approximation: F = 1/2 rho Cd A speed^2.
// Unlike constant damping, this removes more energy from high-speed launches.
const AIR_DENSITY = 1.225;
const BALL_DRAG_COEFFICIENT = 0.47;
const BALL_DRAG = 0.5 * AIR_DENSITY * BALL_DRAG_COEFFICIENT * Math.PI * BALL_RADIUS ** 2;
// Cord hysteresis and knot friction during a loaded swing, in inverse seconds.
export const TAUT_SWING_DAMPING = 0.02;
export const MAX_SWING_DAMPING = 0.25;
const TAUT_TUMBLE_DAMPING = 4;
const TAUT_DISTANCE_TOLERANCE = 0.0001;
const STRING_RADIUS = 0.001;
// Within this much of its full length the string counts as loaded: it presses
// on the wood it touches and friction holds it there. Further out it is slack.
const STRING_LOADED_MARGIN = 0.0005;
const STRING_RELEASE_MARGIN = 0.001;
// A string slack by less than this is followed as closely as a loaded one.
// Slacker than that it cannot come taut until the ball has used up the slack,
// so it is looked at again only then.
const STRING_LAID_SLACK = 0.01;
// A string hanging this slack has dropped off the wood it lay on. Whatever
// course it had is gone, and it tightens again by the shortest way round.
const STRING_FREE_SLACK = 0.05;
// String given back at a stroke up to this much is a bend sliding or lifting
// in steps. More is a catch on the wood letting go, and the jerk after it is real.
const STRING_SMOOTH_SLIP = 0.002;
// The rope joint needs some length even when a wound string has used nearly all of it up.
const MINIMUM_FREE_STRING = 0.001;
// Ken contacts are detected but left unsolved while a plane-mode ball rolls
// off a rounded ridge; the floor keeps solving normally.
const KEN_SOLVER_GROUPS = ((0x0001 << 16) | 0xffff) >>> 0;
const BALL_SOLVER_GROUPS = 0xffffffff;
const ROLLING_OFF_SOLVER_GROUPS = ((0xffff << 16) | 0xfffe) >>> 0;
const UP = new Vector3(0, 1, 0);
export const CUP_RIM = new Vector3(...DIM.bigCupRim);
const CUP_NORMAL = new Vector3(-1, 0, 0);
const vec = (v: { x: number; y: number; z: number }) => new Vector3(v.x, v.y, v.z);
const quat = (q: { x: number; y: number; z: number; w: number }) => new Quaternion(q.x, q.y, q.z, q.w);
const meters = (profile: number[][]) => profile.map(pair => pair.map(value => value / 1000));

/** A cup is turned about its normal; its measured profile runs from its back to its rim. */
function cupSolid(rim: Vector3, normal: Vector3, sourceProfile: number[][]): RevolvedSolid {
  const profile = meters(sourceProfile);
  const height = profile[profile.length - 1][0];
  return { origin: rim.clone().addScaledVector(normal, -height), axis: normal.clone(), profile, openEnd: true };
}

// The ken's turned parts in its own frame, measured from the source meshes.
const HANDLE: RevolvedSolid = { origin: new Vector3(), axis: new Vector3(0, 1, 0), profile: meters(measuredProfiles.shaft) };
const SARADO: RevolvedSolid = { origin: new Vector3(0, DIM.saradoY, 0), axis: new Vector3(1, 0, 0),
  profile: meters(measuredProfiles.sarado), holeClearance: 0.0015 };
const BIG_CUP = cupSolid(CUP_RIM, CUP_NORMAL, cupProfiles['Big Cup'].outer);
const SMALL_CUP = cupSolid(new Vector3(...DIM.smallCupRim), new Vector3(1, 0, 0), cupProfiles['Small Cup'].outer);
const BOTTOM_CUP = cupSolid(new Vector3(...DIM.bottomCupRim), new Vector3(0, -1, 0), cupProfiles['Bottom Cup'].outer);
const SPIKE: RevolvedSolid = { origin: new Vector3(0, DIM.spikeShoulderY, 0), axis: new Vector3(0, 1, 0),
  profile: meters(cupProfiles.Spike.outer) };
const KEN_SOLIDS: readonly RevolvedSolid[] = [HANDLE, SARADO, BIG_CUP, SMALL_CUP, BOTTOM_CUP, SPIKE];
// The attachment turned straight above the ball's center, as it hangs at rest.
const RESTING_BALL_TURN = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1),
  Math.atan2(BALL_ANCHOR.x, BALL_ANCHOR.y));
const RESTING_BALL_ANCHOR = BALL_ANCHOR.clone().applyQuaternion(RESTING_BALL_TURN);

/**
 * Where a ball hangs at rest: straight below the last wood its string touches.
 * That place depends in turn on where the ball hangs, so a few passes settle
 * both. Leaves `path` laid for the result and returns the ball's center.
 */
function hangBall(path: StringPath, kenPosition: Vector3, kenRotation: Quaternion, spatial: boolean) {
  const kenInverse = kenRotation.clone().invert();
  const leaving = new Vector3(), center = new Vector3(), end = new Vector3(), tama = new Vector3();
  path.release();
  for (let pass = 0; pass < 16; pass++) {
    leaving.copy(path.anchor).applyQuaternion(kenRotation).add(kenPosition);
    const free = ROPE_LENGTH - path.lengthToLastBend;
    if (spatial) center.copy(leaving).add(new Vector3(0, -free, 0)).sub(RESTING_BALL_ANCHOR);
    else {
      const depth = RESTING_BALL_ANCHOR.z - leaving.z;
      center.copy(leaving).add(new Vector3(0, -Math.sqrt(free ** 2 - depth ** 2), depth)).sub(RESTING_BALL_ANCHOR);
      center.z = 0;
    }
    end.copy(center).add(RESTING_BALL_ANCHOR).sub(kenPosition).applyQuaternion(kenInverse);
    tama.copy(center).sub(kenPosition).applyQuaternion(kenInverse);
    path.layAfresh(end, tama, BALL_RADIUS);
  }
  return center;
}

const hangingDepths = new Map<number, number>();
/** Depth of the resting ball from the ken's axis in 3D, negative behind it, for a ken rolled by `roll`. */
export function hangingDepth(roll = 0): number {
  let depth = hangingDepths.get(roll);
  if (depth === undefined) {
    const path = new StringPath(KEN_SOLIDS, KEN_ANCHOR, STRING_RADIUS);
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll);
    depth = hangBall(path, new Vector3(), rotation, true).z;
    hangingDepths.set(roll, depth);
  }
  return depth;
}

/** Public poses use meters; full 3D play and XY practice share the same physics. */
export class KendamaPhysics {
  readonly cord = new KendamaCord();
  readonly world: RAPIER.World;
  readonly ken: MetricBody;
  readonly ball: MetricBody;
  readonly ballCollider: RAPIER.Collider;
  readonly ballColliders: RAPIER.Collider[];
  readonly target = new Vector3(0, 0.45, 0);
  targetAngle = 0;
  targetPitch = 0;
  targetYaw = 0;
  spatial = false;
  lastSubsteps = 1;
  /** Includes impacts that begin and end between two public simulation ticks. */
  lastStepHadKenContact = false;
  private contactsCurrent = false;
  private readonly contactEvents = new RAPIER.EventQueue(true);
  private readonly tamaContact: TamaContactModel;
  private readonly translationFrame: TranslationFrame;
  private previousBall = new Vector3();
  private previousKen = new Vector3();
  private previousBallRotation = new Quaternion();
  private previousKenRotation = new Quaternion();
  private readonly stepRotation = new Quaternion();
  private readonly stepEuler = new Euler(0, 0, 0, 'YXZ');
  private readonly rotationAxis = new Vector3(0, 0, 1);
  private readonly interpolatedKenRotation = new Quaternion();
  private readonly bodyRotation = new Quaternion();
  private readonly velocity = new Vector3();
  private readonly spin = new Vector3();
  private readonly ballDisplacement = new Vector3();
  private readonly kenDisplacement = new Vector3();
  private readonly relativePosition = new Vector3();
  private readonly relativeSweep = new Vector3();
  private readonly ballArm = new Vector3();
  private readonly kenAnchor = new Vector3();
  private readonly nextKenAnchor = new Vector3();
  private readonly direction = new Vector3();
  private readonly scratch = new Vector3();
  private readonly tumble = new Vector3();
  private readonly wrap = new BallWrap();
  private readonly sampledWrap = new BallWrap();
  // Keep the turns and impacts inside a tick. Interpolating just the two
  // ends cuts corners and can even show a fast spin going backwards.
  private readonly intervals = Array.from({ length: MAX_PHYSICS_SUBSTEPS }, () => ({
    position: new Vector3(), rotation: new Quaternion(), bends: [] as Vector3[],
    count: 0, lead: 0, loaded: false,
  }));
  private readonly kenInverse = new Quaternion();
  private readonly ballRotation = new Quaternion();
  private readonly kenSolids = KEN_SOLIDS;
  private readonly rope: RAPIER.ImpulseJoint;
  /** The string's course over the ken's wood, in the ken's frame. */
  readonly stringPath: StringPath;
  // Where the cord leaves the ken and the tama, and how much hangs free between; see wrapRope.
  private readonly ropeKen = KEN_ANCHOR.clone();
  private readonly ropeAnchor = BALL_ANCHOR.clone();
  private ropeFree = ROPE_LENGTH;
  private stringLoaded = false;
  private stringLaid = false;
  private slackBudget = 0;
  private stringTakeUp = 0;
  private stringLetOut = 0;
  private readonly solvedEnd = new Vector3();
  private readonly stringEnd = new Vector3();
  private readonly stringTama = new Vector3();
  private readonly wrapToKen = new Vector3();
  private solvedCord = ROPE_LENGTH;
  private readonly cordTurn = new Vector3();
  private readonly ballInverse = new Quaternion();
  private readonly perchCenter = new Vector3();
  private readonly perchPoint = new Vector3();
  private readonly perchLocal = new Vector3();
  // The spike tip and cup rim edges that seat inside the tama's hole.
  private readonly holeFeatures: Vector3[] = [];
  private perchTime = 0;
  /** A plane-mode tama leaving a rounded ridge passes the ken until clear. */
  rollingOff = false;

  constructor(readonly resetHeight = 0.45, readonly swingDamping = TAUT_SWING_DAMPING) {
    if (!(swingDamping >= 0 && swingDamping <= MAX_SWING_DAMPING)) throw new RangeError('Invalid swing damping');
    this.world = new RAPIER.World(toPhysicsVector({ x: 0, y: -9.81, z: 0 }));
    this.world.lengthUnit = PHYSICS_UNITS_PER_METER;
    this.world.timestep = STEP;
    this.world.numSolverIterations = 12;
    // Compound ball/cup contacts need several velocity-solver passes to agree
    // on friction impulses; a single pass produces resting angular jolts.
    this.world.numInternalPgsIterations = 4;
    this.world.maxCcdSubsteps = 4;
    this.world.integrationParameters.normalizedAllowedLinearError = 0.0001;
    // Speculative contacts must not bridge the bore's real air gap and
    // friction-lock the spike. Prediction is twice the 0.1 mm contact slop.
    this.world.integrationParameters.normalizedPredictionDistance = 0.0002;
    // CCD must not clamp the player's prescribed grip behind its target. That
    // accumulated error otherwise becomes an artificial catch-up velocity.
    // Continuous collision detection remains enabled on the dynamic ball.
    this.ken = createMetricBody(this.world, RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(0, resetHeight, 0).setCcdEnabled(false).setCanSleep(false)
      .enabledTranslations(true, true, false)
      .enabledRotations(false, false, true));
    // Convex rings follow the turned handle instead of filling the flared shape
    // with one oversized primitive. The bottom opening remains a separate cup.
    const handleProfile = HANDLE.profile;
    for (let i = 0; i < handleProfile.length - 1; i++) {
      const vertices: number[] = [];
      for (const [y, r] of [handleProfile[i], handleProfile[i + 1]]) {
        for (let j = 0; j < 20; j++) vertices.push(r * Math.cos(j * Math.PI / 10), y, r * Math.sin(j * Math.PI / 10));
      }
      createMetricCollider(this.world, RAPIER.ColliderDesc.convexHull(new Float32Array(vertices))!
        .setMass(0.024 / (handleProfile.length - 1)).setFriction(0.6).setRestitution(KEN_TAMA_RESTITUTION)
        .setSolverGroups(KEN_SOLVER_GROUPS), this.ken);
    }
    const crossProfile = SARADO.profile;
    for (let i = 0; i < crossProfile.length - 1; i++) {
      const vertices: number[] = [];
      for (const [x, r] of [crossProfile[i], crossProfile[i + 1]]) {
        for (let j = 0; j < 20; j++) vertices.push(x, DIM.saradoY + r * Math.cos(j * Math.PI / 10), r * Math.sin(j * Math.PI / 10));
      }
      createMetricCollider(this.world, RAPIER.ColliderDesc.convexHull(new Float32Array(vertices))!
        .setMass(0.010 / (crossProfile.length - 1)).setFriction(0.6).setRestitution(KEN_TAMA_RESTITUTION)
        .setSolverGroups(KEN_SOLVER_GROUPS), this.ken);
    }
    this.makeCup(BIG_CUP, CUP_RIM, DIM.bigCupRadius, DIM.bigCupDepth);
    this.makeCup(SMALL_CUP, new Vector3(...DIM.smallCupRim), DIM.smallCupRadius, DIM.smallCupDepth);
    this.makeCup(BOTTOM_CUP, new Vector3(...DIM.bottomCupRim), DIM.bottomCupRadius, DIM.bottomCupDepth);
    const bigRim = cupProfiles['Big Cup'].outer.at(-1)![1] / 1000;
    const smallRim = cupProfiles['Small Cup'].outer.at(-1)![1] / 1000;
    const baseRim = cupProfiles['Bottom Cup'].outer.at(-1)![1] / 1000;
    this.holeFeatures.push(new Vector3(0, DIM.spikeTipY, 0),
      new Vector3(DIM.bigCupRim[0], DIM.saradoY + bigRim, 0), new Vector3(DIM.bigCupRim[0], DIM.saradoY - bigRim, 0),
      new Vector3(DIM.smallCupRim[0], DIM.saradoY + smallRim, 0), new Vector3(DIM.smallCupRim[0], DIM.saradoY - smallRim, 0),
      new Vector3(baseRim, DIM.bottomCupRim[1], 0), new Vector3(-baseRim, DIM.bottomCupRim[1], 0));
    this.stringPath = new StringPath(KEN_SOLIDS, KEN_ANCHOR, STRING_RADIUS);
    const spikeVertices: number[] = [];
    for (const [heightMm, radiusMm] of cupProfiles.Spike.outer) {
      for (let i = 0; i < 24; i++) {
        spikeVertices.push(radiusMm / 1000 * Math.cos(i * Math.PI / 12),
          DIM.spikeShoulderY + heightMm / 1000, radiusMm / 1000 * Math.sin(i * Math.PI / 12));
      }
    }
    const spikeCollider = createMetricCollider(this.world, RAPIER.ColliderDesc.convexHull(new Float32Array(spikeVertices))!
      .setMass(0.003).setFriction(SPIKE_FRICTION).setRestitution(KEN_TAMA_RESTITUTION)
        .setSolverGroups(KEN_SOLVER_GROUPS), this.ken);
    // Analytic support inside the measured rounded spike tip improves narrow
    // contact robustness without changing the spike's exterior envelope.
    const tipCollider = createMetricCollider(this.world, RAPIER.ColliderDesc.ball(0.00075)
      .setTranslation(0, DIM.spikeTipY - 0.00075, 0)
      .setMass(0).setFriction(SPIKE_FRICTION).setRestitution(KEN_TAMA_RESTITUTION)
        .setSolverGroups(KEN_SOLVER_GROUPS), this.ken);
    // Preserve the assembled weight while moving the tied cord's share
    // from the uniform sphere to the shoulder inside the bore.
    const axis = BALL_ANCHOR.clone().normalize();
    const wood = TAMA_MASS - KNOT_MASS;
    const axial = 0.4 * wood * BALL_RADIUS ** 2;
    const transverse = axial + wood * KNOT_MASS / TAMA_MASS * KNOT_OFFSET ** 2;
    this.ball = createMetricBody(this.world, RAPIER.RigidBodyDesc.dynamic()
      .enabledTranslations(true, true, false).enabledRotations(false, false, true)
      .setCcdEnabled(true).setCanSleep(false).setLinearDamping(TAMA_LINEAR_DAMPING).setAngularDamping(TAMA_ANGULAR_DAMPING)
      // Collider decomposition must not multiply mass or change it with hull tessellation.
      .setAdditionalMassProperties(TAMA_MASS, axis.clone().multiplyScalar(KNOT_MASS * KNOT_OFFSET / TAMA_MASS),
        new Vector3(transverse, axial, transverse), new Quaternion().setFromUnitVectors(UP, axis)));
    this.ballColliders = createTamaColliders(this.world, this.ball);
    this.ball.recomputeMassPropertiesFromColliders();
    this.rope = this.world.createImpulseJoint(RAPIER.JointData.rope(ROPE_LENGTH * PHYSICS_UNITS_PER_METER,
      toPhysicsVector(KEN_ANCHOR), toPhysicsVector(BALL_ANCHOR)), this.ken.raw, this.ball.raw, true);
    createMetricCollider(this.world, RAPIER.ColliderDesc.cuboid(FLOOR_SIZE / 2, 0.05, FLOOR_SIZE / 2)
      .setTranslation(0, FLOOR_Y - 0.05, 0).setFriction(0.7).setRestitution(FLOOR_RESTITUTION));
    this.tamaContact = new TamaContactModel(this.world, this.ball, this.ballColliders, [spikeCollider, tipCollider]);
    this.translationFrame = new TranslationFrame(this.world, this.ken, this.ball,
      { kenRadius: KEN_BOUNDING_RADIUS, ballRadius: BALL_RADIUS, floorY: FLOOR_Y });
    this.ballCollider = this.tamaContact.sphere;
    this.ballColliders.push(this.tamaContact.sphere);
    for (const collider of this.ballColliders) {
      collider.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
      collider.setContactForceEventThreshold(0);
    }
    this.reset();
  }

  private makeCup(cup: RevolvedSolid, rim: Vector3, radius: number, depth: number) {
    const rotation = new Quaternion().setFromUnitVectors(UP, cup.axis);
    const profile = cup.profile;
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
        let angles: number[];
        if (solid) angles = Array.from({ length: 24 }, (_, n) => n * Math.PI / 12);
        else angles = [sector * Math.PI / 6, (sector + 1) * Math.PI / 6];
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
      createMetricCollider(this.world, shape.setMass(0.00936 / pieces.length)
        .setFriction(0.7).setRestitution(KEN_TAMA_RESTITUTION)
        .setSolverGroups(KEN_SOLVER_GROUPS), this.ken);
    }
  }

  /** Active physical contacts, including the analytic exterior and hollow bore. */
  touchingKen(): boolean {
    if (!this.contactsCurrent) return false;
    for (const collider of this.ballColliders) {
      let touching = false;
      this.world.contactPairsWith(collider, other => {
        if (other.parent()?.handle !== this.ken.handle || !collisionGroupsAllowContact(collider, other)) return;
        this.world.contactPair(collider, other, manifold => {
          for (let point = 0; point < manifold.numContacts(); point++) {
            if (manifold.contactDist(point) <= 0.0002 * PHYSICS_UNITS_PER_METER) touching = true;
          }
        });
      });
      if (touching) return true;
    }
    return false;
  }

  /** Switch between full 3D play and the accessible fixed-plane practice mode. */
  setSpatialMode(spatial: boolean) {
    this.spatial = spatial;
    for (const body of [this.ken, this.ball]) {
      body.raw.setEnabledTranslations(true, true, spatial, true);
      body.raw.setEnabledRotations(spatial, spatial, true, true);
    }
    this.reset();
  }

  reset(angle = 0, pitch = 0, yaw = 0) {
    this.target.set(0, this.resetHeight, 0);
    this.targetAngle = angle;
    this.targetPitch = pitch;
    this.targetYaw = yaw;
    const kenPosition = this.target.clone();
    const kenRotation = this.targetRotation();
    this.ken.setTranslation(kenPosition, true);
    this.ken.setNextKinematicTranslation(kenPosition);
    this.ken.setNextKinematicRotation(kenRotation);
    this.ken.setRotation(kenRotation, true);
    this.ken.setLinvel(new Vector3(), true);
    this.ken.setAngvel(new Vector3(), true);
    this.ken.resetForces(true);
    this.ken.resetTorques(true);
    this.resetBall();
    this.savePrevious();
  }

  private targetRotation() {
    if (this.spatial) return this.stepRotation.setFromEuler(
      this.stepEuler.set(this.targetPitch, this.targetYaw, this.targetAngle, 'YXZ'));
    return this.stepRotation.setFromAxisAngle(this.rotationAxis, this.targetAngle);
  }

  /** Stop the tama below the current grip without moving or rotating the ken. */
  resetBall() {
    this.cord.reset();
    this.lastStepHadKenContact = false;
    // Rapier retains the old contact manifolds until its next integration step.
    this.contactsCurrent = false;
    this.contactEvents.clear();
    this.perchTime = 0;
    this.rollingOff = false;
    for (const collider of this.ballColliders) collider.setSolverGroups(BALL_SOLVER_GROUPS);
    // Align the string attachment above the ball's center so gravity creates no
    // pendulum swing or initial torque. Keep the string at its maximum length.
    const ballRotation = RESTING_BALL_TURN.clone();
    const path = this.stringPath;
    const initial = hangBall(path, vec(this.ken.translation()), quat(this.ken.rotation()), this.spatial);
    this.setRope(path.anchor, BALL_ANCHOR, ROPE_LENGTH - path.lengthToLastBend);
    this.stringLoaded = true;
    this.stringLaid = true;
    this.slackBudget = 0;
    this.stringTakeUp = 0;
    this.stringLetOut = 0;
    this.solvedEnd.setScalar(Infinity);
    // A low grip rests the hole's flat lip on the floor. Its missing lower
    // spherical cap cannot support the ball at the old sphere-radius height.
    if (initial.y < FLOOR_Y - DIM.ballHoleLipY) {
      initial.y = FLOOR_Y - DIM.ballHoleLipY;
      ballRotation.identity();
      this.stringLoaded = false;
      this.stringLaid = false;
    }
    this.ball.setTranslation(initial, true);
    this.ball.setRotation(ballRotation, true);
    this.ball.setLinvel(new Vector3(), true);
    this.ball.setAngvel(new Vector3(), true);
    this.ball.resetForces(true);
    this.ball.resetTorques(true);
    this.previousBall.copy(initial);
    this.previousBallRotation.copy(ballRotation);
    this.lastSubsteps = 1;
    this.saveInterval(0);
  }

  private saveInterval(index: number) {
    const state = this.intervals[index];
    state.position.copy(this.ball.translation());
    state.rotation.copy(this.ball.rotation());
    state.loaded = this.stringLoaded;
    const path = this.stringPath;
    state.lead = path.lengthToLastBend;
    state.count = path.bends.length;
    for (let i = 0; i < state.count; i++) (state.bends[i] ??= new Vector3()).copy(path.bends[i]);
  }

  private savePrevious() {
    this.previousKen.copy(this.ken.translation());
    this.previousBall.copy(this.ball.translation());
    this.previousKenRotation.copy(this.ken.rotation());
    this.previousBallRotation.copy(this.ball.rotation());
  }

  private requiredSubsteps(rotation: Quaternion) {
    const velocity = this.velocity.copy(this.ball.linvel());
    const spin = this.spin.copy(this.ball.angvel());
    const ballDisplacement = this.ballDisplacement.copy(velocity).multiplyScalar(STEP);
    const kenDisplacement = this.kenDisplacement.copy(this.target).sub(this.previousKen);
    const kenTurn = this.previousKenRotation.angleTo(rotation);
    const gravity = Math.hypot(this.world.gravity.x, this.world.gravity.y, this.world.gravity.z)
      / PHYSICS_UNITS_PER_METER;
    const gravityTravel = 0.5 * gravity * STEP ** 2;

    // Refine contact motion when the swept centers can reach the ken's enclosing
    // sphere or the floor. Empty space does not require 2 mm surface intervals.
    const relativePosition = this.relativePosition.copy(this.previousBall).sub(this.previousKen);
    const relativeSweep = this.relativeSweep.copy(ballDisplacement).sub(kenDisplacement);
    const sweepLengthSquared = relativeSweep.lengthSq();
    let nearestTime = 0;
    if (sweepLengthSquared !== 0) {
      nearestTime = Math.max(0, Math.min(1, -relativePosition.dot(relativeSweep) / sweepLengthSquared));
    }
    const nearbyKen = relativePosition.addScaledVector(relativeSweep, nearestTime).length()
      <= KEN_BOUNDING_RADIUS + BALL_RADIUS + gravityTravel + 0.003;
    const nearbyFloor = this.previousBall.y - BALL_RADIUS + Math.min(0, ballDisplacement.y) - gravityTravel
      <= FLOOR_Y + 0.003;
    // When the complete tick can use the translating frame, shared linear
    // motion does not sweep the bore against the spike. Keep the same 2 mm
    // bound for relative translation and both bodies' angular surface motion.
    const translated = nearbyKen && this.translationFrame.canTranslate(STEP, this.target, rotation);
    let contactTravel = 0;
    if (nearbyKen || nearbyFloor) {
      if (translated) contactTravel = this.scratch.copy(ballDisplacement).sub(kenDisplacement).length();
      else contactTravel = ballDisplacement.length() + kenDisplacement.length();
      contactTravel = contactTravel + BALL_RADIUS * spin.length() * STEP + KEN_BOUNDING_RADIUS * kenTurn + gravityTravel;
    }

    let seated = false;
    // Measure travel in the grip frame only while the tip is deep inside the
    // bore. Common rotation cancels at the center and across the shell.
    if (nearbyKen && !nearbyFloor && kenTurn > 0.001 && this.lastStepHadKenContact) {
      const relative = this.relativePosition.subVectors(this.previousBall, this.previousKen);
      const tip = this.scratch.set(0, DIM.spikeTipY, 0).applyQuaternion(this.previousKenRotation).sub(relative)
        .applyQuaternion(this.ballInverse.copy(this.previousBallRotation).invert());
      if (tip.y > 0 && tip.y < 0.024 && Math.hypot(tip.x, tip.z) < 0.006) {
        const insertion = tip.y - DIM.ballHoleLipY;
        const turn = this.bodyRotation.copy(rotation).multiply(this.kenInverse.copy(this.previousKenRotation).invert()).normalize();
        const axis = this.direction.set(turn.x, turn.y, turn.z).setLength(kenTurn * Math.sign(turn.w));
        const sweep = this.relativeSweep.subVectors(ballDisplacement, kenDisplacement);
        // Bound the change in the center velocity as the lever arm turns.
        const curve = kenTurn * (sweep.length() + relative.length() * kenTurn);
        const linear = sweep.sub(this.scratch.crossVectors(axis, relative)).length();
        const angular = this.scratch.copy(spin).multiplyScalar(STEP).sub(axis).length();
        const relativeTravel = linear + curve + BALL_RADIUS * angular + gravityTravel;
        contactTravel = Math.min(contactTravel, relativeTravel);
        seated = relativeTravel < insertion / 2;
      }
    }
    const ballArm = this.ballArm.copy(this.ropeAnchor).applyQuaternion(this.previousBallRotation);
    const kenAnchor = this.kenAnchor.copy(this.ropeKen).applyQuaternion(this.previousKenRotation).add(this.previousKen);
    const nextKenAnchor = this.nextKenAnchor.copy(this.ropeKen).applyQuaternion(rotation).add(this.target);
    const attachmentSpeed = this.scratch.copy(spin).cross(ballArm).length();
    // A rotating hole can take up a whole arc, not just the chord between
    // its start and end. The tangent is not a material point on the ball.
    const hole = this.scratch.copy(BALL_ANCHOR).applyQuaternion(this.previousBallRotation);
    const holeTravel = hole.cross(spin).length() * STEP;
    const attachmentArc = Math.max(attachmentSpeed * STEP, holeTravel);
    const anchorDistance = this.scratch.copy(ballArm).add(this.previousBall).distanceTo(kenAnchor);
    const possibleStretch = ballDisplacement.length() + attachmentArc
      + kenDisplacement.length() + this.ropeKen.length() * kenTurn + gravityTravel;
    // Refine relative attachment motion when tension is possible. Shared
    // translation and spin around the attachment itself do not stretch a string.
    // Guaranteed slack flight has no joint response requiring extra intervals.
    let ropeTravel = 0;
    if (anchorDistance + possibleStretch >= this.ropeFree) {
      ropeTravel = ballDisplacement.sub(nextKenAnchor.sub(kenAnchor)).length() + attachmentArc + gravityTravel;
    }
    // The seated contact already has a manifold. Keep a continuous sweep
    // per interval and all 12 solver iterations, without recursively splitting
    // that sweep again. Restore full impact handling on approach or release.
    const contactLimit = seated ? SEATED_SURFACE_TRAVEL : MAX_SURFACE_TRAVEL;
    const intervals = Math.min(MAX_PHYSICS_SUBSTEPS, Math.max(1, Math.ceil(spin.length() * STEP / Math.PI),
      Math.ceil(contactTravel / contactLimit), Math.ceil(ropeTravel / MAX_SURFACE_TRAVEL)));
    return { intervals, seated };
  }

  step() {
    this.savePrevious();
    // The player's grip prescribes the ken's pose. Rapier derives its contact
    // velocity from that motion, while impacts and string tension affect only
    // the dynamic ball. An untouched target cannot drift under the ball's load.
    const rotation = this.targetRotation();
    // Bodies may have been placed by hand since the last tick; the intervals
    // chosen below depend on where the string leaves the ken.
    this.wrapRope();
    const { intervals, seated } = this.requiredSubsteps(rotation);
    this.lastSubsteps = intervals;
    this.lastStepHadKenContact = false;
    const dt = STEP / this.lastSubsteps;
    const ccdSteps = this.world.maxCcdSubsteps;
    if (seated && ccdSteps > 1) this.world.maxCcdSubsteps = 1;
    this.world.timestep = dt;
    for (let step = 1; step <= this.lastSubsteps; step++) {
      const alpha = step / this.lastSubsteps;
      this.ken.setNextKinematicTranslation(this.scratch.copy(this.previousKen).lerp(this.target, alpha));
      this.ken.setNextKinematicRotation(this.interpolatedKenRotation.copy(this.previousKenRotation).slerp(rotation, alpha));
      this.tamaContact.update();
      this.wrapRope();
      this.saveInterval(step - 1);
      if (this.rollingOff) for (const collider of this.ballColliders) collider.setSolverGroups(ROLLING_OFF_SOLVER_GROUPS);
      this.applyAirDrag(dt);
      this.translationFrame.step(this.contactEvents);
      this.contactsCurrent = true;
      this.contactEvents.drainContactForceEvents(event => {
        if (event.totalForceMagnitude() <= 0) return;
        const a = this.world.getCollider(event.collider1()).parent()?.handle;
        const b = this.world.getCollider(event.collider2()).parent()?.handle;
        if ((a === this.ken.handle && b === this.ball.handle)
          || (b === this.ken.handle && a === this.ball.handle)) this.lastStepHadKenContact = true;
      });
      this.limitRope();
      this.dampTautSwing(dt);
    }
    this.world.timestep = STEP;
    if (seated) this.world.maxCcdSubsteps = ccdSteps;
    // Leave the string's course matching the poses this tick ends on.
    this.wrapRope();
    this.rollOffRidges();
    this.cord.advance(this, this.previousBall);
    if (this.cord.angularImpulse.lengthSq()) this.ball.applyTorqueImpulse(this.cord.angularImpulse, true);
    if (this.cord.impulse.lengthSq()) this.ball.applyImpulse(this.cord.impulse, true);
  }

  private rollOffRidges() {
    // Plane practice forbids sideways motion, so a tama perched on the rounded
    // handle, sarado, spike or outside of a cup would balance forever. In 3D it
    // rolls off sideways; after that time, let it fall past the ridge instead.
    if (this.spatial) return;
    if (this.rollingOff) {
      if (this.touchingKen()) return;
      this.rollingOff = false;
      for (const collider of this.ballColliders) collider.setSolverGroups(BALL_SOLVER_GROUPS);
      return;
    }
    const center = this.perchCenter.copy(this.ball.translation());
    const kenPosition = this.nextKenAnchor.copy(this.ken.translation());
    this.kenInverse.copy(this.ken.rotation()).invert();
    this.ballInverse.copy(this.ball.rotation()).invert();
    const kenRotation = this.bodyRotation.copy(this.ken.rotation());
    for (const feature of this.holeFeatures) {
      const local = this.perchLocal.copy(feature).applyQuaternion(kenRotation).add(kenPosition).sub(center)
        .applyQuaternion(this.ballInverse);
      if (local.y > DIM.ballHoleLipY - 0.001 && local.y < DIM.ballRadius - 0.002
        && Math.hypot(local.x, local.z) < DIM.ballHoleRadius + 0.001) {
        this.perchTime = 0;
        return;
      }
    }
    let touching = false, stable = false, ridge = Infinity;
    for (const collider of this.ballColliders) {
      this.world.contactPairsWith(collider, other => {
        if (stable || other.parent()?.handle !== this.ken.handle || !collisionGroupsAllowContact(collider, other)) return;
        this.world.contactPair(collider, other, manifold => {
          for (let index = 0; index < manifold.numSolverContacts() && !stable; index++) {
            if (manifold.solverContactDist(index) > 0.0002 * PHYSICS_UNITS_PER_METER) continue;
            touching = true;
            const point = this.perchPoint.copy(manifold.solverContactPoint(index)).divideScalar(PHYSICS_UNITS_PER_METER);
            // A ken edge inside the tama's hole cannot roll out sideways; a hole
            // merely resting on a wide rounded surface still can.
            const local = this.perchLocal.copy(point).sub(center).applyQuaternion(this.ballInverse);
            if (Math.hypot(local.x, local.z) < DIM.ballHoleRadius + 0.0012
              && local.y > DIM.ballHoleLipY + 0.001 && local.y < DIM.ballRadius - 0.003) {
              stable = true;
              continue;
            }
            point.sub(kenPosition).applyQuaternion(this.kenInverse);
            const ballLocal = this.perchLocal.copy(center).sub(kenPosition).applyQuaternion(this.kenInverse);
            let gap = Infinity, pointRadial = 0, centerRadial = 0;
            for (const { origin, axis, profile } of this.kenSolids) {
              const height = (point.x - origin.x) * axis.x + (point.y - origin.y) * axis.y + (point.z - origin.z) * axis.z;
              if (height < profile[0][0] || height > profile[profile.length - 1][0]) continue;
              let next = 1;
              while (profile[next][0] < height) next++;
              const low = profile[next - 1], high = profile[next];
              const radius = low[1] + (high[1] - low[1]) * (height - low[0]) / (high[0] - low[0] || 1);
              const radial = Math.sqrt(Math.max(0, point.distanceToSquared(origin) - height * height));
              if (Math.abs(radial - radius) >= gap) continue;
              gap = Math.abs(radial - radius);
              pointRadial = radial;
              const centerHeight = (ballLocal.x - origin.x) * axis.x + (ballLocal.y - origin.y) * axis.y
                + (ballLocal.z - origin.z) * axis.z;
              centerRadial = Math.sqrt(Math.max(0, ballLocal.distanceToSquared(origin) - centerHeight * centerHeight));
            }
            // Inside a cup the surface curves up around the tama in every direction.
            if (gap < Infinity && centerRadial < pointRadial) stable = true;
            else ridge = Math.min(ridge, gap < Infinity ? pointRadial : 0);
          }
        });
      });
      if (stable) break;
    }
    if (!touching || stable) {
      this.perchTime = 0;
      return;
    }
    this.perchTime += STEP;
    // Rolling off a ridge of radius r grows at sqrt(5g / 7(R + r)); a 0.001 rad
    // disturbance reaches 0.6 rad after ln(600) of those growth times.
    const gravity = Math.abs(this.world.gravity.y) / PHYSICS_UNITS_PER_METER;
    if (this.perchTime < Math.log(600) / Math.sqrt(5 * gravity / (7 * (BALL_RADIUS + ridge)))) return;
    this.rollingOff = true;
    this.perchTime = 0;
  }

  private applyAirDrag(dt: number) {
    const velocity = this.velocity.copy(this.ball.linvel());
    const speed = velocity.length();
    if (speed === 0) return;
    // Integrate quadratic drag analytically for this substep. The impulse always
    // opposes velocity and cannot reverse it or add energy, even after a flick.
    const drag = BALL_DRAG * speed * dt;
    const impulse = velocity.multiplyScalar(-drag / (1 + drag / this.ball.mass()));
    this.ball.applyImpulse(impulse, true);
  }

  private wrapRope() {
    // A cord cannot pass through the tama or the ken. Where it meets either it
    // lies on the surface, and only the stretch between the last wood it
    // touches and the ball swings free. The rope joint spans that stretch.
    const kenRotation = this.bodyRotation.copy(this.ken.rotation());
    const kenPosition = this.nextKenAnchor.copy(this.ken.translation());
    const ballPosition = this.perchCenter.copy(this.ball.translation());
    const ballRotation = this.ballRotation.copy(this.ball.rotation());
    // Tama side: when the attachment turns away from the ken the cord wraps the
    // ball and pulls from where it leaves the surface. The free length shortens
    // by the wrapped arc and tension gains a full radius of leverage, rolling
    // the ball back as a real string does.
    const toKen = this.wrapToKen.copy(this.stringPath.anchor).applyQuaternion(kenRotation).add(kenPosition)
      .sub(ballPosition).applyQuaternion(this.ballInverse.copy(ballRotation).invert());
    this.wrap.solve(toKen, BALL_ANCHOR, BALL_ANCHOR.length());
    const cord = ROPE_LENGTH - this.wrap.arc;
    // Ken side: bend the string around any wood between its hole and the ball.
    this.kenInverse.copy(kenRotation).invert();
    const end = this.stringEnd.copy(this.wrap.exit).applyQuaternion(ballRotation).add(ballPosition)
      .sub(kenPosition).applyQuaternion(this.kenInverse);
    const tama = this.stringTama.copy(ballPosition).sub(kenPosition).applyQuaternion(this.kenInverse);
    this.layString(end, tama, cord);
    const path = this.stringPath;
    const free = Math.max(MINIMUM_FREE_STRING, cord - path.lengthToLastBend);
    if (free === this.ropeFree && this.wrap.exit.distanceToSquared(this.ropeAnchor) < 1e-14
      && path.anchor.distanceToSquared(this.ropeKen) < 1e-14) return;
    this.setRope(path.anchor, this.wrap.exit, free);
    // Draw the ball in for string taken up at a stroke before the joint sees
    // an overlong rope and corrects it with a velocity of its own.
    if (this.stringTakeUp > 0 || path.anchor.distanceTo(end) > free + 1e-7) this.limitRope();
    if (this.stringLetOut > 0) this.letOutRope();
  }

  /** Bring the string's course over the ken up to date for a far end `cord` away at most. */
  private layString(end: Vector3, tama: Vector3, cord: number) {
    const path = this.stringPath;
    if (this.stringLaid) {
      // Nothing about the string's course changes while its far end holds still against the ken.
      if (end.distanceToSquared(this.solvedEnd) < 1e-18 && cord === this.solvedCord) return;
      const before = path.lengthTo(end);
      const followed = end.distanceToSquared(this.solvedEnd) < STRING_LAID_SLACK ** 2;
      // A barely slack string still lies on the wood the way it was laid, so
      // it is followed just as a loaded one is.
      path.update(end, true, STRING_KEN_FRICTION, tama, BALL_RADIUS);
      this.solvedEnd.copy(end);
      this.solvedCord = cord;
      const length = path.lengthTo(end);
      // Wood is found under the string only once a stretch has cut a little
      // way in, so bending the string around it takes up length at a stroke.
      if (this.stringLoaded) this.stringTakeUp += Math.max(0, length - before);
      // Bends slide and lift a step at a time, so they give string back at a
      // stroke too. Where the string was holding a ball it has followed all
      // along, that string but for friction's share would have gone out to the
      // ball smoothly, with nothing lost.
      const wasHolding = this.stringLoaded && followed;
      const slipped = Math.max(0, before - length - path.rubbed);
      if (wasHolding) this.stringLetOut += Math.min(STRING_SMOOTH_SLIP, slipped);
      // The ball is about to be let out to the end of that string, so it is
      // not slack the string is left with.
      const slack = cord - length - this.stringLetOut;
      let margin = STRING_LOADED_MARGIN;
      if (this.stringLoaded) margin = STRING_RELEASE_MARGIN;
      this.stringLoaded = slack < margin;
      if (slack <= STRING_LAID_SLACK) return;
      this.stringLaid = false;
      this.slackBudget = 0;
    }
    // Slack cord carries no tension. Its shortest route can lengthen no
    // faster than the ball moves against the ken, so the last solution stays a
    // safe bound until that movement has used up the slack it found.
    const takenUp = Math.max(0, this.solvedCord - cord);
    if (end.distanceTo(this.solvedEnd) + takenUp < this.slackBudget) return;
    path.update(end, false, STRING_KEN_FRICTION, tama, BALL_RADIUS);
    let slack = cord - path.lengthTo(end);
    if (slack > STRING_FREE_SLACK) {
      path.layAfresh(end, tama, BALL_RADIUS);
      slack = cord - path.lengthTo(end);
    }
    this.solvedEnd.copy(end);
    this.solvedCord = cord;
    this.slackBudget = slack - STRING_LAID_SLACK;
    this.stringLaid = slack < STRING_LAID_SLACK;
    this.stringLoaded = slack < STRING_LOADED_MARGIN;
  }

  private setRope(kenAnchor: Vector3, anchor: Vector3, free: number) {
    this.ropeKen.copy(kenAnchor);
    this.ropeAnchor.copy(anchor);
    this.ropeFree = free;
    this.rope.setAnchor1(toPhysicsVector(kenAnchor));
    this.rope.setAnchor2(toPhysicsVector(anchor));
    // Rapier's rope is a distance limit on its linear X axis (raw axis 0); the
    // typed wrapper exposes no setter, so change it through its joint set.
    const linearX = 0;
    this.world.impulseJoints.raw.jointSetLimits(this.rope.handle, linearX, 0, free * PHYSICS_UNITS_PER_METER);
  }

  private limitRope() {
    // Rapier's unilateral rope joint supplies the physical tension and angular
    // response. Remove its submillimeter solver drift without pulling a slack
    // string taut. Only the ball moves: the player holds the ken in place.
    const a = this.kenAnchor.copy(this.ropeKen).applyQuaternion(this.bodyRotation.copy(this.ken.rotation()))
      .add(this.scratch.copy(this.ken.translation()));
    const b = this.ballArm.copy(this.ropeAnchor).applyQuaternion(this.bodyRotation.copy(this.ball.rotation()))
      .add(this.scratch.copy(this.ball.translation()));
    const delta = b.sub(a);
    // A wound string can leave less free length than the depth between its last
    // bend and the practice plane; the ball is then held right at that bend.
    const allowed = this.spatial ? this.ropeFree : Math.sqrt(Math.max(0, this.ropeFree ** 2 - delta.z ** 2));
    if (!this.spatial) delta.z = 0;
    const distance = delta.length();
    const taken = this.stringTakeUp;
    this.stringTakeUp = 0;
    if (distance <= allowed) return;
    const direction = delta.divideScalar(distance);
    const excess = distance - allowed;
    this.ball.setTranslation(this.scratch.copy(this.ball.translation()).addScaledVector(direction, -excess), true);
    // Drawing the ball in for string taken up at a stroke raises it without the
    // slowing a gradual climb would have caused. Take that height out of its
    // motion against the wood, so a late-found bend cannot add energy.
    const height = -direction.y * Math.min(excess, taken);
    if (height <= 0) return;
    const anchorVelocity = this.scratch.copy(this.ken.raw.velocityAtPoint(
      this.nextKenAnchor.copy(a).multiplyScalar(PHYSICS_UNITS_PER_METER))).divideScalar(PHYSICS_UNITS_PER_METER);
    const relative = this.velocity.copy(this.ball.linvel()).sub(anchorVelocity);
    const speedSquared = relative.lengthSq();
    if (speedSquared === 0) return;
    const gravity = Math.abs(this.world.gravity.y) / PHYSICS_UNITS_PER_METER;
    const kept = Math.sqrt(Math.max(0, 1 - 2 * gravity * height / speedSquared));
    this.ball.setLinvel(relative.multiplyScalar(kept).add(anchorVelocity), true);
  }

  /**
   * Let the ball out to the end of string its bends gave back at a stroke.
   * Left slack, that string would be taken up with a jerk and the energy of
   * the jerk lost, though a string sliding smoothly over wood loses only what
   * friction takes. The height the ball gives up goes into its motion instead.
   */
  private letOutRope() {
    const a = this.kenAnchor.copy(this.ropeKen).applyQuaternion(this.bodyRotation.copy(this.ken.rotation()))
      .add(this.scratch.copy(this.ken.translation()));
    const b = this.ballArm.copy(this.ropeAnchor).applyQuaternion(this.bodyRotation.copy(this.ball.rotation()))
      .add(this.scratch.copy(this.ball.translation()));
    const delta = b.sub(a);
    const allowed = this.spatial ? this.ropeFree : Math.sqrt(Math.max(0, this.ropeFree ** 2 - delta.z ** 2));
    if (!this.spatial) delta.z = 0;
    const distance = delta.length();
    const given = this.stringLetOut;
    this.stringLetOut = 0;
    if (distance >= allowed || distance === 0) return;
    const direction = delta.divideScalar(distance);
    const out = Math.min(allowed - distance, given);
    this.ball.setTranslation(this.scratch.copy(this.ball.translation()).addScaledVector(direction, out), true);
    const anchorVelocity = this.scratch.copy(this.ken.raw.velocityAtPoint(
      this.nextKenAnchor.copy(a).multiplyScalar(PHYSICS_UNITS_PER_METER))).divideScalar(PHYSICS_UNITS_PER_METER);
    const relative = this.velocity.copy(this.ball.linvel()).sub(anchorVelocity);
    const speedSquared = relative.lengthSq();
    if (speedSquared === 0) return;
    const gravity = Math.abs(this.world.gravity.y) / PHYSICS_UNITS_PER_METER;
    const drop = -direction.y * out;
    const gained = Math.sqrt(Math.max(0, 1 + 2 * gravity * drop / speedSquared));
    this.ball.setLinvel(relative.multiplyScalar(gained).add(anchorVelocity), true);
  }

  private dampTautSwing(dt: number) {
    const anchor = this.kenAnchor.copy(this.ropeKen).applyQuaternion(this.bodyRotation.copy(this.ken.rotation()))
      .add(this.scratch.copy(this.ken.translation()));
    const ballAnchor = this.ballArm.copy(this.ropeAnchor).applyQuaternion(this.bodyRotation.copy(this.ball.rotation()))
      .add(this.scratch.copy(this.ball.translation()));
    const direction = this.direction.copy(ballAnchor).sub(anchor);
    if (direction.length() < this.ropeFree - TAUT_DISTANCE_TOLERANCE) return;
    if (!this.spatial) direction.z = 0;
    direction.normalize();
    const anchorVelocity = this.scratch.copy(this.ken.raw.velocityAtPoint(
      this.nextKenAnchor.copy(anchor).multiplyScalar(PHYSICS_UNITS_PER_METER)))
      .divideScalar(PHYSICS_UNITS_PER_METER);
    const relativeVelocity = this.velocity.copy(this.ball.linvel()).sub(anchorVelocity);
    // Dissipate the swing at the center of mass without imposing ball rotation.
    // Rapier already removes outward attachment velocity through its rope impulse.
    const tangent = relativeVelocity.addScaledVector(direction, -relativeVelocity.dot(direction));
    const cordTurn = this.cordTurn.copy(direction).cross(tangent)
      .divideScalar(this.scratch.copy(this.ball.translation()).distanceTo(anchor));
    const loss = -Math.expm1(-this.swingDamping * dt);
    this.ball.applyImpulse(tangent.multiplyScalar(-this.ball.mass() * loss), true);
    // Knot and string-hole friction resist the ball turning relative to the
    // cord. Spin about the attachment axis, and the turn that accompanies a
    // rigid swing, stay free about the attachment axis.
    const attachmentAxis = this.ballArm.copy(BALL_ANCHOR).applyQuaternion(this.bodyRotation.copy(this.ball.rotation())).normalize();
    const spin = this.spin.copy(this.ball.angvel());
    const tumble = this.tumble.copy(spin).sub(cordTurn);
    tumble.addScaledVector(attachmentAxis, -tumble.dot(attachmentAxis));
    spin.addScaledVector(tumble, Math.expm1(-TAUT_TUMBLE_DAMPING * dt));
    if (!this.spatial) { spin.x = 0; spin.y = 0; }
    this.ball.setAngvel(spin, true);
  }

  sample(alpha: number) {
    const time = alpha * this.lastSubsteps;
    const index = Math.min(Math.floor(time), this.lastSubsteps - 1);
    const t = time - index;
    const start = this.intervals[index];
    const end = index + 1 < this.lastSubsteps ? this.intervals[index + 1] : undefined;
    const kenPosition = this.previousKen.clone().lerp(vec(this.ken.translation()), alpha);
    const kenRotation = this.previousKenRotation.clone().slerp(quat(this.ken.rotation()), alpha);
    const ballPosition = start.position.clone().lerp(end?.position ?? vec(this.ball.translation()), t);
    const ballRotation = start.rotation.clone().slerp(end?.rotation ?? quat(this.ball.rotation()), t);
    // A bend can disappear or split during a tick. Use the nearest solved
    // course rather than blending unrelated contacts through the wood.
    const state = t < 0.5 ? start : end;
    const bends = state ? state.bends.slice(0, state.count) : this.stringPath.bends;
    const lead = state?.lead ?? this.stringPath.lengthToLastBend;
    const stringBends = bends.map(bend => bend.clone().applyQuaternion(kenRotation).add(kenPosition));
    const a = stringBends.at(-1) ?? KEN_ANCHOR.clone().applyQuaternion(kenRotation).add(kenPosition);
    const toKen = this.wrapToKen.subVectors(a, ballPosition).applyQuaternion(this.ballInverse.copy(ballRotation).invert());
    const wrap = this.sampledWrap;
    wrap.solve(toKen, BALL_ANCHOR, BALL_ANCHOR.length());
    const delta = wrap.exit.clone().applyQuaternion(ballRotation).add(ballPosition).sub(a);
    const reach = Math.max(0, ROPE_LENGTH - lead - wrap.arc);
    const slack = reach - delta.length();
    const allowed = this.spatial ? reach : Math.sqrt(Math.max(0, reach ** 2 - delta.z ** 2));
    if (!this.spatial) delta.z = 0;
    const distance = delta.length();
    if (distance > allowed) ballPosition.addScaledVector(delta, allowed / distance - 1);
    const stringLoaded = slack <= STRING_RELEASE_MARGIN && (state?.loaded ?? this.stringLoaded);
    return { kenPosition, kenRotation, ballPosition, ballRotation, stringBends, stringLoaded };
  }

  /** Where the free stretch of string leaves the ken: the last wood it touches, or its hole. */
  stringLeavesKen() {
    return this.ropeKen.clone().applyQuaternion(quat(this.ken.rotation())).add(vec(this.ken.translation()));
  }

  /** String in use from the hole, over the ken and around the tama, to its attachment. */
  stringLength() {
    const a = this.ropeKen.clone().applyQuaternion(quat(this.ken.rotation())).add(vec(this.ken.translation()));
    const b = this.ropeAnchor.clone().applyQuaternion(quat(this.ball.rotation())).add(vec(this.ball.translation()));
    return ROPE_LENGTH - this.ropeFree + a.distanceTo(b);
  }

  ropeDistance() {
    const a = KEN_ANCHOR.clone().applyQuaternion(quat(this.ken.rotation())).add(vec(this.ken.translation()));
    const b = BALL_ANCHOR.clone().applyQuaternion(quat(this.ball.rotation())).add(vec(this.ball.translation()));
    return a.distanceTo(b);
  }

  dispose() { this.contactEvents.free(); this.world.free(); }
}

export async function createPhysics(resetHeight = 0.45, swingDamping?: number) {
  await RAPIER.init();
  return new KendamaPhysics(resetHeight, swingDamping);
}
