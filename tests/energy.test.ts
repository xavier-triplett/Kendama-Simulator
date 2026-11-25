import assert from 'node:assert/strict';
import test from 'node:test';
import cupPath from './cup-catch-path.json';
import { hasKenContact } from './contact-helpers';
import { Quaternion, Vector3 } from 'three';
import { GripMotion } from '../src/grip-motion';
import { BALL_ANCHOR, KEN_ANCHOR, ROPE_LENGTH, STEP, createPhysics, type KendamaPhysics } from '../src/physics';

function mechanicalEnergy(physics: KendamaPhysics) {
  const mass = physics.ball.mass();
  const velocity = physics.ball.linvel();
  // The centered sphere approximation has isotropic inertia.
  const inertia = physics.ball.principalInertia().z;
  return mass * 9.81 * physics.ball.translation().y
    + 0.5 * mass * new Vector3().copy(velocity).lengthSq()
    + 0.5 * inertia * new Vector3().copy(physics.ball.angvel()).lengthSq();
}

for (const spatial of [false, true]) {
  test(`a light hand shake leaves a slowly decaying loaded swing in ${spatial ? '3D' : 'plane'} mode`, async () => {
    const physics = await createPhysics(1.3644);
    try {
      physics.setSpatialMode(spatial);
      // Base cup up: the string hangs clear of the wood, so only cord and air losses act.
      physics.reset(Math.PI);
      const grip = new GripMotion();
      grip.reset(physics.target, physics.targetAngle);
      const origin = physics.target.clone();
      for (let tick = 0; tick < 360; tick++) {
        const shake = tick < 240 ? 0.02 * Math.sin(2 * Math.PI * 2 * tick * STEP) : 0;
        grip.target.copy(origin);
        grip.target.x += shake;
        if (spatial) grip.target.z += shake * 0.5;
        grip.advance(STEP);
        physics.target.copy(grip.position);
        physics.step();
      }
      assert.equal(grip.position.distanceTo(grip.target), 0);
      const anchor = KEN_ANCHOR.clone().applyQuaternion(physics.ken.rotation()).add(physics.ken.translation());
      let previousEnergy = mechanicalEnergy(physics);
      let previousAngle = 0, previousSlope = 0;
      const peaks: number[] = [];
      for (let tick = 0; tick < 1600; tick++) {
        physics.step();
        const energy = mechanicalEnergy(physics);
        assert.ok(energy <= previousEnergy + 1e-6, 'An untouched grip must never add mechanical energy.');
        previousEnergy = energy;
        const offset = new Vector3().copy(physics.ball.translation()).sub(anchor);
        const angle = Math.atan2(offset.x, -offset.y);
        const slope = angle - previousAngle;
        if (tick > 1 && previousSlope > 0 && slope <= 0 && previousAngle > 0) peaks.push(previousAngle);
        previousAngle = angle; previousSlope = slope;
        assert.equal(physics.lastStepHadKenContact, false);
        assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
      }
      assert.ok(peaks.length >= 8, 'The ball must keep swinging for many cycles.');
      for (let index = 1; index < peaks.length; index++) {
        const decay = 1 - peaks[index] / peaks[index - 1];
        assert.ok(decay >= 0.015 && decay <= 0.04, `Loaded swing lost ${decay * 100}% per cycle.`);
      }
    } finally { physics.dispose(); }
  });
}

test('erratic grip movement followed by a stationary grip cannot create ball energy', async () => {
  const physics = await createPhysics();
  const grip = new GripMotion();
  grip.reset(physics.target, physics.targetAngle);
  try {
    // Discrete irregular pointer events exercise the same reconstruction used by play.
    for (let tick = 0; tick < 720; tick++) {
      if (tick < 600) {
        const event = Math.floor(tick / 11);
        grip.target.set(0.23 * Math.sin(event * 2.41), 0.45 + 0.23 * Math.cos(event * 1.17), 0);
        grip.targetAngle = 0.6 * Math.sin(event * 0.83);
      } else {
        grip.target.set(0, 0.45, 0);
        grip.targetAngle = 0;
      }
      grip.advance(STEP);
      physics.target.copy(grip.position);
      physics.targetAngle = grip.angle;
      physics.step();
    }
    assert.equal(grip.position.distanceTo(grip.target), 0, 'The input command must settle before measuring free motion.');
    const initialEnergy = mechanicalEnergy(physics);
    let previousEnergy = initialEnergy;
    for (let tick = 0; tick < 3600; tick++) {
      physics.step();
      const energy = mechanicalEnergy(physics);
      assert.ok(Number.isFinite(energy));
      assert.ok(energy <= previousEnergy + 1e-6,
        `Stationary grip added ${energy - previousEnergy} J on tick ${tick}.`);
      assert.equal(Math.hypot(...Object.values(physics.ken.linvel())), 0);
      assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
      previousEnergy = energy;
    }
    assert.ok(previousEnergy < initialEnergy, 'Air resistance and impacts must dissipate motion.');
    assert.equal(physics.world.impulseJoints.len(), 1, 'Dissipation must not attach the ball to the ken.');
  } finally { physics.dispose(); }
});

test('free flight air resistance increases faster than speed without reversing momentum', async () => {
  const deceleration: number[] = [];
  for (const speed of [1.5, 6]) {
    const physics = await createPhysics();
    try {
      // Stay clear of the ken, floor, and rope limit so only drag changes X momentum.
      physics.ball.setTranslation({ x: 0.12, y: 0.4, z: 0 }, true);
      physics.ball.setLinvel({ x: speed, y: 0, z: 0 }, true);
      physics.step();
      const after = physics.ball.linvel().x;
      assert.ok(after > 0 && after < speed);
      assert.ok(physics.ropeDistance() < 0.3);
      deceleration.push((speed - after) / STEP);
    } finally { physics.dispose(); }
  }
  assert.ok(deceleration[1] > deceleration[0] * 6,
    'A fourfold speed increase must produce more than linear aerodynamic deceleration.');
});

test('a small swing keeps the gravity-driven pendulum period and is not frozen when the grip stops', async () => {
  const physics = await createPhysics();
  try {
    // Base cup up: the string hangs clear of the wood and swings about its hole.
    physics.reset(Math.PI);
    const angle = 0.12;
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1),
      angle + Math.atan2(BALL_ANCHOR.x, BALL_ANCHOR.y));
    const ballAnchor = BALL_ANCHOR.clone().applyQuaternion(rotation);
    const kenAnchor = KEN_ANCHOR.clone().applyQuaternion(physics.ken.rotation()).add(physics.target);
    const depth = ballAnchor.z - kenAnchor.z;
    const lengthInPlane = Math.sqrt(ROPE_LENGTH ** 2 - depth ** 2);
    physics.ball.setRotation(rotation, true);
    physics.ball.setTranslation(kenAnchor.clone()
      .add(new Vector3(lengthInPlane * Math.sin(angle), -lengthInPlane * Math.cos(angle), depth))
      .sub(ballAnchor), true);
    const centerDistance = lengthInPlane + Math.hypot(BALL_ANCHOR.x, BALL_ANCHOR.y);
    const expectedPeriod = 2 * Math.PI * Math.sqrt(centerDistance / 9.81);
    let previousX = physics.ball.translation().x - kenAnchor.x;
    const crossings: number[] = [];
    for (let tick = 0; tick < 960; tick++) {
      physics.step();
      const x = physics.ball.translation().x - kenAnchor.x;
      if (x < 0 && previousX >= 0) crossings.push(tick * STEP);
      previousX = x;
    }
    assert.ok(crossings.length >= 5, 'An untouched grip must allow a free swing to continue.');
    for (let index = 1; index < crossings.length; index++) {
      assert.ok(Math.abs(crossings[index] - crossings[index - 1] - expectedPeriod) < 0.04,
        'Low-speed motion must retain the pendulum period set by gravity and tether length.');
    }
  } finally { physics.dispose(); }
});


test('a stationary cup does not create angular jolts while supporting the ball', async () => {
  const physics = await createPhysics();
  try {
    for (const [x, y, angle] of cupPath) {
      physics.target.set(x, y, 0);
      physics.targetAngle = angle;
      physics.step();
    }
    for (let tick = 0; tick < 120; tick++) physics.step();
    let maximumSpin = 0;
    let maximumEnergyGain = 0;
    let previousEnergy = mechanicalEnergy(physics);
    for (let tick = 0; tick < 2400; tick++) {
      physics.step();
      assert.ok(hasKenContact(physics), 'The untouched cup must maintain support.');
      const energy = mechanicalEnergy(physics);
      maximumEnergyGain = Math.max(maximumEnergyGain, energy - previousEnergy);
      maximumSpin = Math.max(maximumSpin, Math.abs(physics.ball.angvel().z));
      previousEnergy = energy;
    }
    assert.ok(maximumSpin < 0.3, `Stationary contacts created angular jolts: ${maximumSpin} rad/s.`);
    assert.ok(maximumEnergyGain < 0.000003,
      `Stationary contacts added ${maximumEnergyGain} J in one step.`);
  } finally { physics.dispose(); }
});
