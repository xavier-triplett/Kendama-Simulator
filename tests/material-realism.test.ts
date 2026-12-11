/** Plane-mode measurements of body losses and effective material response. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { BALL_RADIUS, FLOOR_Y, KEN_ANCHOR, ROPE_LENGTH, STEP, createPhysics } from '../src/physics';
import { GripMotion } from '../src/grip-motion';
import { cupFeature, cupSupported } from '../src/cup-contact';
import { TAMA_MASS, KEN_TAMA_RESTITUTION, FLOOR_RESTITUTION } from '../src/materials';

for (const degrees of [20, 45]) {
  test(`a plane pendulum released at ${degrees} degrees retains realistic per-cycle amplitude`, async () => {
    const physics = await createPhysics(1.3644);
    try {
      physics.setSpatialMode(false);
      // Base cup up: the string hangs clear of the wood, so only cord and air losses act.
      physics.reset(Math.PI);
      const anchor = KEN_ANCHOR.clone().applyQuaternion(physics.ken.rotation()).add(physics.ken.translation());
      const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), degrees * Math.PI / 180);
      const arm = new Vector3().copy(physics.ball.translation()).sub(anchor);
      physics.ball.setTranslation(arm.applyQuaternion(rotation).add(anchor), true);
      physics.ball.setRotation(rotation.multiply(new Quaternion().copy(physics.ball.rotation())), true);
      let previousAngle = 0, previousSlope = 0;
      const peaks: number[] = [];
      for (let tick = 0; tick < 1800; tick++) {
        physics.step();
        const offset = new Vector3().copy(physics.ball.translation()).sub(anchor);
        const angle = Math.atan2(offset.x, -offset.y);
        const slope = angle - previousAngle;
        if (tick > 1 && previousSlope > 0 && slope <= 0 && previousAngle > 0) peaks.push(previousAngle);
        previousAngle = angle; previousSlope = slope;
        assert.equal(physics.lastStepHadKenContact, false);
        assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
      }
      assert.ok(peaks.length >= 10);
      for (let index = 1; index < peaks.length; index++) {
        const decay = 1 - peaks[index] / peaks[index - 1];
        assert.ok(decay >= 0.02 && decay <= (degrees === 20 ? 0.035 : 0.05),
          `${degrees} degree swing lost ${decay * 100}% amplitude per cycle.`);
      }
    } finally { physics.dispose(); }
  });
}

test('a still big cup nearly stops a centred 10 cm drop, like a hand-held ken', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(false);
    physics.reset(-Math.PI / 2);
    const { rim } = cupFeature(physics, 'big');
    physics.ball.setTranslation(new Vector3(rim.x, rim.y + 0.022 + 0.10, 0), true);
    physics.ball.setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI), true);
    let impact: number | undefined, rebound = 0, contactHeight = 0, rise = 0;
    for (let tick = 0; tick < 600; tick++) {
      const incoming = physics.ball.linvel().y;
      physics.step();
      if (impact === undefined && physics.lastStepHadKenContact) {
        impact = -incoming;
        contactHeight = physics.ball.translation().y;
      }
      if (impact === undefined) continue;
      rebound = Math.max(rebound, physics.ball.linvel().y);
      rise = Math.max(rise, physics.ball.translation().y - contactHeight);
    }
    assert.ok(impact !== undefined && impact > 1.3, `Impact speed was ${impact}.`);
    assert.ok(rebound <= 0.1 * impact, `Rebound was ${rebound} m/s after a ${impact} m/s impact.`);
    assert.ok(rise < 0.003, `The ball rose ${rise} m after first contact.`);
    assert.ok(cupSupported(physics, 'big'));
    assert.equal(physics.world.impulseJoints.len(), 1);
  } finally { physics.dispose(); }
});

test('a plane floor drop has the effective practice-floor restitution', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(false);
    physics.target.set(0.10, -0.15, 0);
    physics.ken.setTranslation(physics.target, true);
    physics.ken.setNextKinematicTranslation(physics.target);
    physics.step();
    physics.ball.setTranslation(new Vector3(0.30, FLOOR_Y + BALL_RADIUS + 0.30, 0), true);
    physics.ball.setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI), true);
    physics.ball.setLinvel(new Vector3(), true);
    let cor: number | undefined;
    for (let tick = 0; tick < 100; tick++) {
      const incoming = physics.ball.linvel().y;
      physics.step();
      const outgoing = physics.ball.linvel().y;
      if (incoming < -0.5 && outgoing > 0) { cor = outgoing / -incoming; break; }
    }
    assert.ok(cor !== undefined && cor >= 0.17 && cor <= 0.23, `Floor COR was ${cor}.`);
    assert.ok(Math.abs((KEN_TAMA_RESTITUTION + FLOOR_RESTITUTION) / 2 - 0.20) < 1e-12);
  } finally { physics.dispose(); }
});

test('a vertical 3 m/s slack-string toss agrees with the quadratic-drag analytic apex', async () => {
  const physics = await createPhysics(1.3644);
  try {
    physics.setSpatialMode(false);
    const start = new Vector3(0.16, physics.target.y - 0.23, 0);
    physics.ball.setTranslation(start, true);
    physics.ball.setLinvel(new Vector3(0, 3, 0), true);
    const dragPerMass = 0.5 * 1.225 * 0.47 * Math.PI * BALL_RADIUS ** 2 / TAMA_MASS;
    const analyticApex = Math.log(1 + dragPerMass * 3 ** 2 / 9.81) / (2 * dragPerMass);
    let peak = start.y;
    for (let tick = 0; tick < 50; tick++) {
      physics.step();
      assert.ok(physics.ropeDistance() < ROPE_LENGTH - 0.01, 'The rope must remain slack through the apex.');
      assert.equal(physics.lastStepHadKenContact, false);
      peak = Math.max(peak, physics.ball.translation().y);
      if (physics.ball.linvel().y <= 0) break;
    }
    assert.ok(Math.abs((peak - start.y) / analyticApex - 1) < 0.01,
      `Apex was ${peak - start.y} m, quadratic-drag reference ${analyticApex} m.`);
  } finally { physics.dispose(); }
});

test('free plane spin loses no more than 2.5 percent per second', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(false);
    physics.world.gravity = { x: 0, y: 0, z: 0 };
    physics.ball.setTranslation(new Vector3(0.20, 0.55, 0), true);
    physics.ball.setAngvel(new Vector3(0, 0, 30), true);
    for (let tick = 0; tick < 120; tick++) {
      physics.step();
      assert.ok(physics.ropeDistance() < ROPE_LENGTH - 0.01);
      assert.equal(physics.lastStepHadKenContact, false);
    }
    const decay = 1 - physics.ball.angvel().z / 30;
    assert.ok(decay > 0 && decay <= 0.025, `Spin lost ${decay * 100}% in one second.`);
  } finally { physics.dispose(); }
});

test('a ball whirled around the ken runs down once the hand stops', async () => {
  const physics = await createPhysics(0.45 + 0.9144);
  try {
    physics.setSpatialMode(false);
    const grip = new GripMotion();
    grip.reset(physics.target.clone(), 0);
    const centre = physics.target.clone();
    // The string bends round the ken each turn, so the ball's speed surges and sags.
    let fastest = 0, loops = 0, above = false;
    for (let tick = 0; tick < 480; tick++) {
      const angle = 5 * Math.PI * tick * STEP;
      grip.target.set(centre.x + 0.15 * Math.cos(angle), centre.y + 0.15 * Math.sin(angle), 0);
      grip.advance(STEP);
      physics.target.copy(grip.position);
      physics.step();
      fastest = Math.max(fastest, new Vector3().copy(physics.ball.linvel()).length());
      const overTop = physics.ball.translation().y - physics.stringLeavesKen().y > 0.2;
      if (overTop && !above) loops++;
      above = overTop;
    }
    assert.ok(fastest > 8 && loops >= 5, 'The hand must first whirl the ball fast.');
    grip.target.copy(grip.position);
    let lastOverTop = 0;
    for (let tick = 0; tick < 2400; tick++) {
      grip.advance(STEP);
      physics.target.copy(grip.position);
      physics.step();
      const anchor = KEN_ANCHOR.clone().applyQuaternion(physics.ken.rotation()).add(physics.ken.translation());
      if (physics.ball.translation().y - anchor.y > 0.2) lastOverTop = tick * STEP;
    }
    // Nothing feeds the ball now. The air and the string's own give take a
    // little from every loop until it can no longer carry itself over the top.
    assert.ok(lastOverTop < 16, `The ball still looped over the top ${lastOverTop} s after the hand stopped.`);
  } finally { physics.dispose(); }
});
