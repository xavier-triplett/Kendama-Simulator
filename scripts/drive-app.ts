/**
 * Play the app by hand and check its physics along the way. Every movement
 * of the ken comes from mouse and key events, and every check is made on
 * what the running app reports, against what a real ball on a real string
 * has to do. The hand works in real time, so no two runs are alike: the
 * checks are ones that hold however the hand happens to move.
 *
 *   npx tsx scripts/drive-app.ts [hang] [sway] [toss] [catch] [whirl] [--url=http://...] [--shots=folder]
 *
 * With no move named, all run. Without --url the app is served for the run.
 * Each line printed is one JSON record: a move's measurements, or one check.
 */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Quaternion, Vector3 } from 'three';
import { createServer } from 'vite';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { BALL_ANCHOR, ROPE_LENGTH, STEP } from '../src/physics';
import { AppHand, sleep, type Snapshot } from './app-hand';

type Point = { x: number; y: number; z: number };

const GRAVITY = 9.81;
// A string within half a millimeter of its full length is carrying the ball.
const TAUT_LENGTH = ROPE_LENGTH - 0.0005;
// A string this near its full length has no slack to speak of: a ball it has
// stopped holding falls further off than this within a frame.
const CARRYING_LENGTH = ROPE_LENGTH - 0.00005;
const MOVES = ['hang', 'sway', 'toss', 'catch', 'whirl'];
const POSES = [['spike-up', 'KeyW'], ['big-cup-up', 'KeyA'], ['base-cup-up', 'KeyS'], ['small-cup-up', 'KeyD']] as const;
const option = (name: string) => process.argv.find(argument => argument.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const shots = resolve(option('shots') ?? join(tmpdir(), 'kendama-drive'));
const report = (result: Record<string, unknown>) => { console.log(JSON.stringify(result)); };
const round = (value: number, digits = 3) => Number(value.toFixed(digits));
const vector = (point: Point) => new Vector3(point.x, point.y, point.z);
const modeName = (spatial: boolean) => spatial ? '3D' : 'plane';
const secondsBetween = (earlier: Snapshot, later: Snapshot) => (later.ticks - earlier.ticks) * STEP;

// What the whole session adds up to, across every move.
const session = { checks: 0, failed: 0, longestString: 0, simulatedSeconds: 0, clockSeconds: 0 };

/** One thing physics requires, held against what the app just did. */
function verify(claim: string, measured: number, lowest: number, highest: number, unit: string): void {
  const holds = measured >= lowest && measured <= highest;
  session.checks++;
  if (!holds) session.failed++;
  let expected = `${lowest} to ${highest} ${unit}`;
  if (lowest === -Infinity) expected = `at most ${highest} ${unit}`;
  if (highest === Infinity) expected = `at least ${lowest} ${unit}`;
  report({ check: claim, measured: round(measured, 4), expected, holds });
}

/** Every distinct physics state shown during a stretch of play, oldest first. */
class Recording {
  readonly states: Snapshot[] = [];
  private began = 0;
  private ended = 0;

  readonly see = (_time: number, seen: Snapshot): void => {
    const latest = this.states[this.states.length - 1];
    if (latest !== undefined && latest.ticks === seen.ticks) return;
    if (this.states.length === 0) this.began = performance.now();
    this.ended = performance.now();
    this.states.push(seen);
    session.longestString = Math.max(session.longestString, seen.stringLength);
  };

  /** Add this stretch to the session's tally of simulated time against the clock. */
  close(): void {
    if (this.states.length < 2) return;
    session.simulatedSeconds += secondsBetween(this.states[0], this.states[this.states.length - 1]);
    session.clockSeconds += (this.ended - this.began) / 1000;
  }

  /** How far past its length the string got, and how few and how many places it bent over the wood. */
  string(): { stringOverLengthMillimeters: number; bends: [number, number] } {
    const lengths = this.states.map(state => state.stringLength);
    const bends = this.states.map(state => state.stringBends);
    return { stringOverLengthMillimeters: round((Math.max(...lengths) - ROPE_LENGTH) * 1000, 4),
      bends: [Math.min(...bends), Math.max(...bends)] };
  }
}

/** The ball's energy per kilogram: its height, its travel, and its spin as a solid sphere. */
function energyOf(state: Snapshot): number {
  const travel = vector(state.ballVelocity).lengthSq() / 2;
  const spin = 0.2 * DIM.ballRadius ** 2 * vector(state.ballSpin).lengthSq();
  return GRAVITY * state.ball.y + travel + spin;
}

/** Where the string is tied to the ball, and how fast that point is moving. */
function stringEnd(state: Snapshot): { place: Vector3; velocity: Vector3 } {
  const turn = new Quaternion(state.ballRotation.x, state.ballRotation.y, state.ballRotation.z, state.ballRotation.w);
  const arm = BALL_ANCHOR.clone().applyQuaternion(turn);
  const velocity = vector(state.ballSpin).cross(arm).add(vector(state.ballVelocity));
  return { place: arm.add(vector(state.ball)), velocity };
}

const slackOf = (state: Snapshot) => ROPE_LENGTH - state.stringLength;

/** How fast the string's end on the ball is drawing away from where the string leaves a ken at rest. */
function drawingAway(state: Snapshot): number {
  const tied = stringEnd(state);
  const reach = tied.place.clone().sub(new Vector3(...state.stringLeavesKen)).normalize();
  return tied.velocity.dot(reach);
}

/** Degrees between the way the ball's hole faces and the way its string runs off toward the ken. */
function askewOf(state: Snapshot): number {
  const tied = stringEnd(state).place;
  const faces = tied.clone().sub(vector(state.ball));
  const runs = new Vector3(...state.stringLeavesKen).sub(tied);
  return faces.angleTo(runs) * 180 / Math.PI;
}

/** Degrees between the ball's string hole and straight up: 0 as it hangs, 180 upside down. */
function tiltOf(seen: Snapshot): number {
  const { x, z } = seen.ballRotation;
  return Math.acos(Math.max(-1, Math.min(1, 1 - 2 * (x * x + z * z)))) * 180 / Math.PI;
}

/** Wait until the ball has all but stopped, as a player waits before a trick. */
async function waitForStill(hand: AppHand, seconds = 6): Promise<void> {
  let quietSince = -1;
  let done = false;
  await hand.watch(seconds, (time, seen) => {
    if (done) return;
    const speed = vector(seen.ballVelocity).length();
    if (speed > 0.02) quietSince = -1;
    else if (quietSince < 0) quietSince = time;
    done = quietSince >= 0 && time - quietSince > 0.4;
  });
}

async function setFreePlay(hand: AppHand, spatial: boolean): Promise<void> {
  await hand.chooseDrill('free');
  const { mode } = await hand.hud();
  if ((mode === 'FREE 3D') !== spatial) await hand.tap('KeyV');
  await sleep(200);
}

/** Turn one face of the ken up and hang the ball at rest under it. */
async function present(hand: AppHand, key: string, spatial: boolean): Promise<void> {
  await setFreePlay(hand, spatial);
  await hand.tap('KeyR');
  await hand.tap(key);
  await sleep(900);
  // B hangs the ball at rest under the turned ken.
  await hand.tap('KeyB');
  await sleep(400);
}

/** How far the ball's center hangs from the point the string leaves the ken, as its swing sees it. */
function hangingLength(state: Snapshot): number {
  const arm = vector(state.ball).sub(new Vector3(...state.stringLeavesKen));
  // In the practice plane the ball swings about the point straight across from where the string leaves.
  if (!state.spatial) arm.z = 0;
  return arm.length();
}

/** Hang the ball under each face of the ken and see that it stays exactly as hung. */
async function hang(hand: AppHand, pose: string, key: string, spatial: boolean): Promise<void> {
  await present(hand, key, spatial);
  const play = new Recording();
  await hand.watch(1.5, play.see);
  play.close();
  await hand.screenshot(join(shots, `hang-${pose}-${modeName(spatial)}.png`));
  const first = play.states[0];
  const last = play.states[play.states.length - 1];
  let drift = 0, fastest = 0;
  for (const state of play.states) {
    drift = Math.max(drift, vector(state.ball).distanceTo(vector(first.ball)));
    fastest = Math.max(fastest, vector(state.ballVelocity).length());
  }
  const aside = vector(last.ball).sub(new Vector3(...last.stringLeavesKen));
  if (!spatial) aside.z = 0;
  const name = `hang ${pose} ${modeName(spatial)}`;
  report({ move: 'hang', pose, mode: modeName(spatial), bendsOverWood: last.stringBends,
    hangsBelowKenMeters: round(last.ken.y - last.ball.y), fastestMillimetersPerSecond: round(fastest * 1000, 2) });
  verify(`${name}: the ball stays where it was hung`, drift * 1000, 0, 1, 'mm of drift');
  verify(`${name}: the string is at its full length`, last.stringLength * 1000, 399.5, 400.05, 'mm');
  verify(`${name}: the ball hangs straight under where the string leaves the ken`,
    Math.hypot(aside.x, aside.z) * 1000, 0, 1, 'mm to the side');
}

/** Sway the hand to set the hanging ball swinging, hold still, and time the swing as it dies away. */
async function sway(hand: AppHand, pose: string, key: string, spatial: boolean): Promise<void> {
  await present(hand, key, spatial);
  const rest = await hand.snapshot();
  const length = hangingLength(rest);
  const push = new Recording();
  await hand.grab();
  await hand.follow(4, time => [0.04 * Math.sin(2 * Math.PI * 0.8 * time), 0], push.see);
  await hand.follow(0.5, () => [0, 0], push.see);
  push.close();
  await hand.letGo();
  await hand.screenshot(join(shots, `sway-${pose}-${modeName(spatial)}.png`));
  const swing = new Recording();
  await hand.watch(6, swing.see);
  swing.close();
  const states = swing.states;
  const aside = (state: Snapshot) => state.ball.x - state.ken.x - (rest.ball.x - rest.ken.x);
  // Passes through the middle, timed and weighed in the simulation's own time.
  // Energy is compared pass to pass: a swing in 3D trades sideways travel for
  // depth, so its width alone says little.
  const passes: number[] = [];
  const energies: number[] = [];
  const peaks: number[] = [];
  let handMoved = 0, widestDepth = 0;
  for (let index = 1; index < states.length; index++) {
    const before = states[index - 1], now = states[index];
    handMoved = Math.max(handMoved, vector(now.ken).distanceTo(vector(states[0].ken)));
    widestDepth = Math.max(widestDepth, Math.abs(now.ball.z - rest.ball.z));
    const was = aside(before), is = aside(now);
    if (was > 0 && is <= 0) {
      const share = was / (was - is);
      passes.push(before.ticks * STEP + share * secondsBetween(before, now));
      energies.push(energyOf(before) + share * (energyOf(now) - energyOf(before)) - GRAVITY * rest.ball.y);
    }
    const next = states[index + 1];
    if (passes.length > 0 && next !== undefined && is > was && aside(next) <= is && is > 0.005) peaks.push(is);
  }
  const name = `sway ${pose} ${modeName(spatial)}`;
  if (passes.length < 3 || peaks.length < 2) {
    verify(`${name}: the ball swings long enough to time`, passes.length, 3, Infinity, 'passes');
    return;
  }
  const period = (passes[passes.length - 1] - passes[0]) / (passes.length - 1);
  const typicalPeak = peaks.reduce((sum, peak) => sum + peak, 0) / peaks.length;
  // A pendulum of a given length, slowed a little by its width of swing and by
  // the ball turning with the string rather than being a point.
  const pendulumOf = (hung: number): number => {
    const amplitude = Math.asin(Math.min(1, typicalPeak / hung));
    return 2 * Math.PI * Math.sqrt(hung / GRAVITY) * (1 + amplitude ** 2 / 16) * Math.sqrt(1 + 0.4 * (DIM.ballRadius / hung) ** 2);
  };
  // A wide swing can lift the string off the wood it rests on, so the ball
  // swings from somewhere between the last wood it touches and its hole.
  const quickest = pendulumOf(length);
  const slowest = pendulumOf(ROPE_LENGTH + BALL_ANCHOR.length());
  let largestGain = -Infinity;
  for (let pass = 1; pass < energies.length; pass++) {
    largestGain = Math.max(largestGain, (energies[pass] / energies[pass - 1] - 1) * 100);
  }
  const lostPerSwing = 1 - Math.pow(energies[energies.length - 1] / energies[0], 1 / (energies.length - 1));
  report({ move: 'sway', pose, mode: modeName(spatial), bendsAtRest: rest.stringBends, hangingLengthMeters: round(length),
    swingsMeters: peaks.map(peak => round(peak)), depthSwingMeters: round(widestDepth), periodSeconds: round(period, 4),
    pendulumFromLastWoodSeconds: round(quickest, 4), pendulumFromHoleSeconds: round(slowest, 4),
    energyLostPerSwingPercent: round(lostPerSwing * 100, 1), ...swing.string() });
  verify(`${name}: the hand is still while the swing is timed`, handMoved * 1000, 0, 0.01, 'mm');
  verify(`${name}: it swings no quicker than a pendulum hung where the string leaves the wood`, (period / quickest - 1) * 100,
    -3, Infinity, '% slower than it');
  verify(`${name}: and no slower than a pendulum hung from the string's hole`, (period / slowest - 1) * 100,
    -Infinity, 3, '% slower than it');
  verify(`${name}: the swing never gains energy from a still hand`, largestGain, -Infinity, 0.5, '% per swing');
}

/**
 * Throw the ball up off the string, step the ken aside, and let the ball fall
 * until the string catches it. In between it is a free body; at the end the
 * string has to stop it dead along its length and leave the rest alone.
 */
async function toss(hand: AppHand, spatial: boolean): Promise<boolean> {
  await setFreePlay(hand, spatial);
  await hand.tap('KeyR');
  await waitForStill(hand);
  await hand.grab(640, 620);
  const play = new Recording();
  const planned = (time: number): [number, number] => {
    if (time < 0.25) return [0, 0];
    if (time < 0.45) return [0, 0.4 * (time - 0.25) / 0.2];
    const progress = Math.min(1, (time - 0.45) / 0.2);
    const eased = progress * progress * (3 - 2 * progress);
    return [0.15 * eased, 0.4 - 0.35 * eased];
  };
  let picture: Promise<void> | undefined;
  await hand.follow(3, planned, (time, seen) => {
    play.see(time, seen);
    // Photograph the ball early in its flight, without pausing the hand. Taking
    // the picture holds the screen up for a moment, so it is over well before
    // the string comes taut, and this stretch is left out of the session's timekeeping.
    if (picture === undefined && time > 0.56) picture = hand.screenshot(join(shots, `toss-${modeName(spatial)}-in-the-air.png`));
  });
  await picture;
  await hand.screenshot(join(shots, `toss-${modeName(spatial)}-after.png`));
  await hand.letGo();
  const states = play.states;
  const name = `toss ${modeName(spatial)}`;
  // The string's catch: the hand at rest, the ball falling away from it on a
  // loose string, and the string taut at the next look or come taut on the way
  // there. It has to end a real flight, not a flick of slack during the lift.
  let caughtAt = -1, slackest = 0;
  for (let index = 1; index < states.length && caughtAt < 0; index++) {
    const now = states[index - 1], next = states[index];
    if (now.touchingKen || now.stringLength >= CARRYING_LENGTH) {
      slackest = 0;
      continue;
    }
    slackest = Math.max(slackest, slackOf(now));
    const handAtRest = vector(next.ken).distanceTo(vector(now.ken)) < 0.0005;
    const closing = drawingAway(now);
    // A forecast can precede the impulse when a bend slides or lifts.
    // Require an observed full-length sample, as in the whirl check.
    const cameTaut = next.stringLength >= CARRYING_LENGTH;
    if (handAtRest && slackest > 0.1 && closing > 0.5 && cameTaut && !next.touchingKen) caughtAt = index;
  }
  if (caughtAt < 0) {
    report({ move: 'toss', mode: modeName(spatial), notMeasured: 'the string was not seen catching the falling ball with the hand at rest' });
    return false;
  }
  const last = caughtAt - 1;
  const before = states[last], after = states[caughtAt];
  // The ball goes on tumbling on the taut string, so a look even one frame late shows something else.
  if (secondsBetween(before, after) > 2 * STEP) {
    report({ move: 'toss', mode: modeName(spatial), notMeasured: 'the screen skipped the moment the string caught the ball' });
    return false;
  }
  // The flight is what led up to the catch with the string plainly loose: too
  // loose for a moving hand to have snapped it taut and let it go again unseen.
  const plainlyLoose = 0.03;
  let loose = last;
  while (loose > 0 && slackOf(states[loose]) < plainlyLoose) loose--;
  let launched = loose;
  while (launched > 0 && slackOf(states[launched - 1]) >= plainlyLoose && !states[launched - 1].touchingKen) launched--;
  const flight = states.slice(launched, loose + 1);
  if (flight.length < 8) {
    report({ move: 'toss', mode: modeName(spatial), notMeasured: 'the ball was not seen in the air for long enough' });
    return false;
  }
  // Least-squares slope of upward speed against simulated time: the ball's acceleration.
  const takeoff = flight[0];
  let sumTime = 0, sumSpeed = 0, sumTimeSpeed = 0, sumTimeSquared = 0, sideways = 0;
  for (const state of flight) {
    const time = secondsBetween(takeoff, state);
    sumTime += time;
    sumSpeed += state.ballVelocity.y;
    sumTimeSpeed += time * state.ballVelocity.y;
    sumTimeSquared += time * time;
    sideways = Math.max(sideways, Math.hypot(state.ballVelocity.x - takeoff.ballVelocity.x,
      state.ballVelocity.z - takeoff.ballVelocity.z));
  }
  const count = flight.length;
  const acceleration = (count * sumTimeSpeed - sumTime * sumSpeed) / (count * sumTimeSquared - sumTime ** 2);
  const landing = flight[count - 1];
  const fastestTravel = Math.max(...flight.map(state => vector(state.ballVelocity).lengthSq() / 2));
  const energyChange = (energyOf(landing) - energyOf(takeoff)) / fastestTravel * 100;
  const thrown = states.slice(0, last + 1);
  report({ move: 'toss', mode: modeName(spatial), launchMetersPerSecond: round(Math.max(...thrown.map(state => state.ballVelocity.y)), 2),
    roseMeters: round(Math.max(...thrown.map(state => state.ball.y)) - states[0].ball.y), measuredAirSeconds: round(secondsBetween(takeoff, landing), 3),
    slackestStringMillimeters: round((ROPE_LENGTH - Math.min(...thrown.map(state => state.stringLength))) * 1000, 0),
    spinInTheAirRadiansPerSecond: round(Math.max(...flight.map(state => vector(state.ballSpin).length())), 2),
    accelerationMetersPerSecondSquared: round(acceleration, 3), ...play.string() });
  verify(`${name}: with the string slack the ball falls at g`, acceleration, -9.95, -9.67, 'm/s2');
  verify(`${name}: a slack string does not pull the ball sideways`, sideways, 0, 0.03, 'm/s');
  verify(`${name}: the ball keeps its energy in the air, less a little to drag`, energyChange, -4, 0.3, '% of its energy of motion');

  // Measure everything against the ken, which the hand should be holding still by now.
  const elapsed = secondsBetween(before, after);
  const kenVelocity = vector(after.ken).sub(vector(before.ken)).divideScalar(elapsed);
  const leaves = new Vector3(...after.stringLeavesKen);
  const falling = stringEnd(before);
  const closing = falling.velocity.clone().sub(kenVelocity);
  // The string comes taut partway through this moment. Carry the ball on to
  // that point to find the line the string then lies along.
  const reaching = falling.place.clone().sub(leaves).normalize();
  const untilTaut = Math.min(elapsed, (ROPE_LENGTH - before.stringLength) / Math.max(closing.dot(reaching), 1e-6));
  const tautAt = falling.place.clone().addScaledVector(closing, untilTaut);
  tautAt.y -= GRAVITY * untilTaut ** 2 / 2;
  // The rope can leave the wood several centimeters behind the practice
  // plane. The plane constraint reacts to the depth component of tension.
  // Predict the measurable impulse and torque in the free axes only.
  const alongString = tautAt.sub(leaves);
  if (!spatial) {
    alongString.z = 0;
    verify(`${name}: the plane absorbs the depth component of tension`,
      Math.abs(after.ballVelocity.z - before.ballVelocity.z), 0, 1e-6, 'm/s');
  }
  alongString.normalize();
  const outwardBefore = closing.dot(alongString);
  const outwardAfter = stringEnd(after).velocity.sub(kenVelocity).dot(alongString);
  // The string can only pull along itself, so whatever else changed in the
  // ball's travel over this moment has to be gravity's doing.
  const jerk = vector(after.ballVelocity).sub(vector(before.ballVelocity));
  jerk.y += GRAVITY * elapsed;
  const acrossString = jerk.clone().addScaledVector(alongString, -jerk.dot(alongString)).length();
  const speedBefore = vector(before.ballVelocity).length(), speedAfter = vector(after.ballVelocity).length();
  const travelBefore = speedBefore ** 2 / 2;
  // The string pulls at the ball's hole, off the line through its center, so
  // the jerk must also set the ball spinning: by as much as a solid ball of
  // this size gives way to a pull at that lever.
  const lever = falling.place.clone().sub(vector(before.ball)).cross(alongString);
  const turningInertia = 0.4 * DIM.ballRadius ** 2;
  const spinExpected = lever.length() * outwardBefore / (turningInertia + lever.lengthSq());
  const spinAfter = vector(after.ballSpin).length();
  report({ move: 'toss', mode: modeName(spatial), stringCaughtBallAt: 'end of fall', speedBeforeMetersPerSecond: round(speedBefore, 2),
    speedAfterMetersPerSecond: round(speedAfter, 2), outwardBeforeMetersPerSecond: round(outwardBefore, 2),
    outwardAfterMetersPerSecond: round(outwardAfter, 3), spinAfterRadiansPerSecond: round(spinAfter, 1),
    spinExpectedRadiansPerSecond: round(spinExpected, 1),
    energyLostPercent: round((1 - (energyOf(after) - GRAVITY * after.ball.y) / travelBefore) * 100, 0),
    kenMetersPerSecond: round(kenVelocity.length(), 3) });
  verify(`${name}: the string stops the ball's outward travel with no rebound`, outwardAfter / outwardBefore * 100, -15, 15,
    '% of the outward speed left');
  verify(`${name}: the string's jerk acts along the string only`, acrossString / outwardBefore * 100, 0, 5,
    '% of the jerk goes across it');
  verify(`${name}: the jerk at the hole sets the ball spinning as a solid ball must`, spinAfter / spinExpected * 100, 70, 130,
    '% of the spin expected');
  verify(`${name}: the jerk adds no energy`, (energyOf(after) - energyOf(before)) / travelBefore * 100, -Infinity, 0.5,
    '% of the energy before');
  return true;
}

// Where the ball's center rests in the upturned big cup, from the ken's origin.
const BIG_CUP_SEAT = { x: DIM.saradoY, y: -DIM.bigCupRim[0] + Math.sqrt(DIM.ballRadius ** 2 - DIM.bigCupRadius ** 2) };
// How far ahead the hand aims, to cover the app's input smoothing and one screen frame.
const HAND_LEAD = 0.055;
const CATCH_LIFT = 0.44;

/**
 * The beginner's first trick, by mouse: lift the hanging ball, step the ken
 * aside and under it, then follow it down into the big cup and soften the landing.
 */
async function catchInBigCup(hand: AppHand, attempt: number, framesPerSecond: number): Promise<boolean> {
  await hand.tap('KeyR');
  await waitForStill(hand);
  const start = await hand.snapshot();
  await hand.grab(640, 620);
  const play = new Recording();
  let gap: number | undefined;
  let braking: { x: number; y: number; vx: number; vy: number; since: number } | undefined;
  let lastTime = 0, lastFrame = start.frames;
  let kenBefore = start.ken, handVx = 0, handVy = 0, fastestHand = 0, ballTop = start.ball.y, firstTouch = -1;
  let spinAfterLift = -1, tiltAtTouch = -1, launchSpeed = 0, longestPause = 0;
  // The lift is a little stronger than the app's own demo gives: a mouse hand
  // trails the screen by a frame, and the extra height buys back that time.
  const planned = (time: number): [number, number] => {
    if (time < 0.25) return [0, 0];
    if (time < 0.45) return [0, CATCH_LIFT * (time - 0.25) / 0.2];
    const progress = Math.min(1, (time - 0.45) / 0.2);
    return [0.2 * Math.sin(Math.PI * progress) + 0.02 * progress, CATCH_LIFT - (CATCH_LIFT + 0.05) * progress];
  };
  await hand.follow(2.2, (time, seen) => {
    const elapsed = time - lastTime;
    lastTime = time;
    // A hand that stalls mid-lift throws the ball short; say so in the report.
    longestPause = Math.max(longestPause, elapsed);
    launchSpeed = Math.max(launchSpeed, seen.ballVelocity.y);
    play.see(time, seen);
    ballTop = Math.max(ballTop, seen.ball.y);
    if (spinAfterLift < 0 && time > 0.55) spinAfterLift = vector(seen.ballSpin).length();
    if (seen.frames !== lastFrame) {
      // The hand's own speed, as far as the screen has shown it. Frames are
      // counted, not timed: mouse reports see a new frame a little early or late.
      const shown = (seen.frames - lastFrame) / framesPerSecond;
      handVx = (seen.ken.x - kenBefore.x) / shown;
      handVy = (seen.ken.y - kenBefore.y) / shown;
      fastestHand = Math.max(fastestHand, Math.hypot(handVx, handVy));
      kenBefore = seen.ken;
      lastFrame = seen.frames;
    }
    const ball = seen.ball, velocity = seen.ballVelocity;
    const above = ball.y - seen.ken.y - BIG_CUP_SEAT.y;
    if (gap === undefined && time > 0.58 && velocity.y < 0.15 && above > -0.01 && above < 0.16) gap = Math.max(0, above);
    if (gap === undefined) return planned(time);
    if (!braking && seen.touchingKen) {
      braking = { x: seen.ken.x, y: seen.ken.y, vx: handVx, vy: handVy, since: time };
      firstTouch = time;
      tiltAtTouch = tiltOf(seen);
    }
    let targetX: number, targetY: number;
    if (braking) {
      // Bring the hand to rest under the landed ball, giving a little with it.
      const speed = Math.hypot(braking.vx, braking.vy);
      const slower = Math.max(0, speed - 20 * elapsed);
      if (speed > 0) {
        braking.x += braking.vx * elapsed * (speed + slower) / (2 * speed);
        braking.y += braking.vy * elapsed * (speed + slower) / (2 * speed);
        braking.vx *= slower / speed;
        braking.vy *= slower / speed;
      }
      let driftX = ball.x - BIG_CUP_SEAT.x - braking.x, driftY = ball.y - BIG_CUP_SEAT.y - braking.y;
      if (time - braking.since > 0.05) { driftX *= 0.1; driftY *= 0.1; }
      const drift = Math.hypot(driftX, driftY), most = 0.3 * elapsed;
      if (drift > most) { driftX *= most / drift; driftY *= most / drift; }
      braking.x += driftX;
      braking.y += driftY;
      targetX = braking.x + braking.vx * HAND_LEAD;
      targetY = braking.y + braking.vy * HAND_LEAD;
    } else {
      // Keep the cup under the falling ball and close the gap gently.
      const closing = Math.min(0.8, 0.2 + 8 * Math.max(0, gap - 0.012));
      gap = Math.max(-0.001, gap - closing * elapsed);
      targetX = ball.x - BIG_CUP_SEAT.x + velocity.x * HAND_LEAD;
      targetY = ball.y - BIG_CUP_SEAT.y + velocity.y * HAND_LEAD - gap - 9.81 * HAND_LEAD ** 2 / 4;
    }
    return [targetX - start.target[0], targetY - start.target[1]];
  });
  play.close();
  // Hold still and let the app decide whether that was a catch.
  let caught = false;
  for (let wait = 0; wait < 25 && !caught; wait++) {
    await sleep(100);
    const { status } = await hand.hud();
    caught = status.includes('caught');
  }
  await hand.screenshot(join(shots, `catch-attempt-${attempt}.png`));
  const { status } = await hand.hud();
  const landed = await hand.snapshot();
  await hand.letGo();
  report({ move: 'catch', attempt, caught, status, liftedBallMeters: round(ballTop - start.ball.y),
    launchMetersPerSecond: round(launchSpeed, 2), longestHandPauseMilliseconds: round(longestPause * 1000, 0),
    fastestHandMetersPerSecond: round(fastestHand, 2), firstTouchSeconds: round(firstTouch, 2),
    spinAfterLiftRadiansPerSecond: round(spinAfterLift, 2), tiltAtTouchDegrees: round(tiltAtTouch, 0),
    tiltAtRestDegrees: round(tiltOf(landed), 0), ...play.string() });
  if (caught) {
    const offSeat = Math.hypot(landed.ball.x - landed.ken.x - BIG_CUP_SEAT.x, landed.ball.y - landed.ken.y - BIG_CUP_SEAT.y);
    const name = `catch ${attempt}`;
    verify(`${name}: the caught ball sits on the cup's rim, where a ball that size must`, offSeat * 1000, 0, 1.5, 'mm off');
    verify(`${name}: the caught ball has come to rest`, vector(landed.ballVelocity).length(), 0, 0.05, 'm/s');
    verify(`${name}: the string lies slack with the ball in the cup`, landed.stringLength * 1000, 0, 399.5, 'mm in use');
  }
  return caught;
}

/** Whirl the ball around the ken with a circling hand, stop, and watch it wind down. */
async function whirl(hand: AppHand, spatial: boolean): Promise<void> {
  await setFreePlay(hand, spatial);
  await hand.tap('KeyR');
  await sleep(500);
  const whirling = new Recording();
  await hand.grab(640, 400);
  await hand.follow(4, time => [0.15 * (Math.cos(5 * Math.PI * time) - 1), 0.15 * Math.sin(5 * Math.PI * time)], whirling.see);
  whirling.close();
  await hand.screenshot(join(shots, `whirl-${modeName(spatial)}.png`));
  const winding = new Recording();
  await hand.watch(6, winding.see);
  winding.close();
  await hand.letGo();
  let loops = 0, above = false, fastest = 0;
  const countLoop = (state: Snapshot): void => {
    fastest = Math.max(fastest, vector(state.ballVelocity).length());
    const overTop = state.ball.y - state.ken.y > 0.2;
    if (overTop && !above) loops++;
    above = overTop;
  };
  whirling.states.forEach(countLoop);
  const whirled = loops;
  // With the hand at rest, a string that goes on carrying the ball must be
  // pulling: it cannot push the ball round the top of a loop too slow to carry
  // itself. There it has to let go, and only there, as the pull the ball needs
  // runs out. And with nothing feeding it, the ball's energy can only run down.
  const states = winding.states;
  // What the ball's circling asks of the string, per kilogram: positive is a pull toward the ken.
  const pullNeeded = (state: Snapshot): number => {
    const arm = vector(state.ball).sub(new Vector3(...state.stringLeavesKen));
    const radius = arm.length();
    const outward = arm.divideScalar(radius);
    const velocity = vector(state.ballVelocity);
    const around = velocity.lengthSq() - velocity.dot(outward) ** 2;
    return around / radius - GRAVITY * outward.y;
  };
  // The ball riding steadily on its string: string at full length, nothing
  // touching, hole facing along the string. A tumbling ball is thrown about by
  // its own spin at each jerk and asks nothing steady of the string.
  const carrying = (state: Snapshot) => state.stringLength >= CARRYING_LENGTH && !state.touchingKen && askewOf(state) < 20;
  let stoppedLooping = 0, weakestPull = Infinity, pulling = 0, largestGain = 0, timesLetGo = 0, strongestPullLetGo = -Infinity;
  let timesSlippedOnWood = 0, largestLetGo = 0;
  let stopped: Snapshot | undefined, leastEnergy = Infinity;
  const lowest = Math.min(...states.map(state => state.ball.y));
  for (let index = 1; index < states.length; index++) {
    const state = states[index], before = states[index - 1], next = states[index + 1];
    countLoop(state);
    if (above) stoppedLooping = secondsBetween(states[0], state);
    const handMoved = vector(state.ken).distanceTo(vector(before.ken));
    if (handMoved > 1e-6) continue;
    stopped ??= state;
    const energy = energyOf(state) - GRAVITY * lowest;
    largestGain = Math.max(largestGain, energy - leastEnergy);
    leastEnergy = Math.min(leastEnergy, energy);
    // String a holding string lets go at a stroke: slack appearing faster
    // than the ball was coming in. That is a catch on the wood slipping off.
    const elapsed = secondsBetween(before, state);
    const wasHolding = slackOf(before) < 0.001 && !before.touchingKen && !state.touchingKen && elapsed <= 2 * STEP;
    if (wasHolding) largestLetGo = Math.max(largestLetGo, slackOf(state) - slackOf(before) + drawingAway(before) * elapsed);
    if (next === undefined || secondsBetween(before, next) > 6 * STEP) continue;
    if (!carrying(before) || !carrying(state)) continue;
    if (carrying(next)) {
      weakestPull = Math.min(weakestPull, pullNeeded(state));
      pulling++;
      continue;
    }
    // The string is letting go here. See that it then falls properly slack
    // with nothing else touching the ball.
    const fall = states.slice(index + 1, index + 5);
    const slackAt = fall.findIndex(later => later.stringLength < TAUT_LENGTH - 0.001);
    if (slackAt < 0) continue;
    const falling = fall.slice(0, slackAt + 1);
    if (falling.some(later => later.touchingKen)) continue;
    // String lying over the wood can also come free by slipping on it or off
    // it, whatever the ball is doing. Those are counted, not judged.
    const onWood = state.stringBends > 0 || falling.some(later => later.stringBends > 0);
    if (onWood) {
      timesSlippedOnWood++;
      continue;
    }
    strongestPullLetGo = Math.max(strongestPullLetGo, pullNeeded(state));
    timesLetGo++;
  }
  const name = `whirl ${modeName(spatial)}`;
  const end = winding.states[winding.states.length - 1];
  report({ move: 'whirl', mode: modeName(spatial), loopsWhileWhirling: whirled, loopsAfterStopping: loops - whirled,
    fastestBallMetersPerSecond: round(fastest, 1), stoppedLoopingAfterSeconds: round(stoppedLooping, 2),
    endSpeedMetersPerSecond: round(vector(end.ballVelocity).length(), 2), statesWithStringPulling: pulling,
    timesStringLetGoClearOfWood: timesLetGo, timesStringSlippedOnWood: timesSlippedOnWood,
    mostStringLetGoAtAStrokeMillimeters: round(largestLetGo * 1000, 0),
    whirling: whirling.string(), windingDown: winding.string() });
  if (stopped === undefined || pulling === 0) {
    verify(`${name}: the hand came to rest with the string still carrying the ball`, pulling, 1, Infinity, 'states');
    return;
  }
  verify(`${name}: a string that goes on carrying the ball is pulling, never pushing`, weakestPull, -1, Infinity, 'm/s2 of pull');
  if (timesLetGo > 0) {
    verify(`${name}: clear of the wood, the string lets go only as the pull the ball needs runs out`, strongestPullLetGo, -Infinity, 3,
      'm/s2 of pull still needed');
  }
  verify(`${name}: the ball never gains energy once the hand is still`,
    largestGain / (energyOf(stopped) - GRAVITY * lowest) * 100, 0, 2, '% of its energy');
}

const named = process.argv.slice(2).filter(argument => MOVES.includes(argument));
const moves = named.length > 0 ? named : MOVES;
mkdirSync(shots, { recursive: true });
let url = option('url');
let server: Awaited<ReturnType<typeof createServer>> | undefined;
let hand: AppHand | undefined;
try {
  if (!url) {
    server = await createServer({ root: resolve(import.meta.dirname, '..'), logLevel: 'silent', server: { host: '127.0.0.1' } });
    await server.listen();
    url = server.resolvedUrls?.local[0];
  }
  if (!url) throw new Error('The app could not be served.');
  hand = await AppHand.open(url);
  const first = await hand.snapshot();
  await sleep(1000);
  const second = await hand.snapshot();
  const framesPerSecond = second.frames - first.frames;
  report({ app: url, framesPerSecond, screenshots: shots });
  for (const spatial of [true, false]) {
    for (const [pose, key] of POSES) {
      if (moves.includes('hang')) await hang(hand, pose, key, spatial);
    }
  }
  if (moves.includes('sway')) {
    for (const [pose, key] of POSES) await sway(hand, pose, key, true);
    await sway(hand, 'big-cup-up', 'KeyA', false);
    await sway(hand, 'base-cup-up', 'KeyS', false);
  }
  if (moves.includes('toss')) {
    for (const spatial of [false, true]) {
      // The string comes taut within a single frame. A hand that blinked throws again.
      let measured = false;
      for (let attempt = 0; attempt < 4 && !measured; attempt++) measured = await toss(hand, spatial);
      if (!measured) verify(`toss ${modeName(spatial)}: a throw was seen from the air to the string's catch`, 0, 1, 1, 'throw');
    }
  }
  if (moves.includes('catch')) {
    await hand.chooseDrill('big');
    await sleep(300);
    let caught = 0;
    for (let attempt = 1; attempt <= 5; attempt++) {
      const landed = await catchInBigCup(hand, attempt, framesPerSecond);
      if (landed) caught++;
    }
    report({ move: 'catch', caught, attempts: 5 });
  }
  if (moves.includes('whirl')) {
    await whirl(hand, false);
    await whirl(hand, true);
  }
  verify('all session: the string is never longer than it is', session.longestString * 1000, 0, 400.5, 'mm');
  if (session.clockSeconds > 0) {
    verify('all session: the simulation keeps time with the clock', session.simulatedSeconds / session.clockSeconds, 0.98, 1.02,
      'simulated seconds per second');
  }
  report({ checks: session.checks, failed: session.failed });
  if (session.failed > 0) process.exitCode = 1;
} finally {
  try { await hand?.close(); }
  finally { await server?.close(); }
}
