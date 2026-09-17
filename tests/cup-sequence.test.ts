import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { CupSequence, CUP_SEQUENCE_LABELS } from '../src/cup-sequence';
import { createPhysics, STEP, ROPE_LENGTH, type KendamaPhysics } from '../src/physics';
import { MAX_GRIP_SPEED, MAX_GRIP_ACCELERATION, MAX_GRIP_ANGULAR_SPEED } from '../src/grip-motion';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { hasKenContact } from './contact-helpers';

const vector = (value: { x: number; y: number; z: number }) => new Vector3().copy(value);
const ballState = (p: KendamaPhysics) => [p.ball.translation(), p.ball.rotation(), p.ball.linvel(),
  p.ball.angvel(), p.ball.raw.userForce(), p.ball.raw.userTorque()];

function assertCatch(p: KendamaPhysics, index: number) {
  assert.ok(hasKenContact(p), `${CUP_SEQUENCE_LABELS[index]} must support the ball through real contact.`);
  assert.ok(vector(p.ball.linvel()).length() < 0.05);
  assert.ok(p.ropeDistance() < ROPE_LENGTH - 0.1, 'The string must be slack during a catch.');
  if (index < 3) {
    const rims = [DIM.bigCupRim, DIM.smallCupRim, DIM.bottomCupRim];
    const normals = [new Vector3(-1, 0, 0), new Vector3(1, 0, 0), new Vector3(0, -1, 0)];
    const rim = new Vector3(...rims[index]).applyQuaternion(p.ken.rotation()).add(p.ken.translation());
    const normal = normals[index].applyQuaternion(p.ken.rotation());
    const offset = vector(p.ball.translation()).sub(rim);
    assert.ok(normal.y > 0.99, 'The named receiving cup must face upward.');
    assert.ok(Math.hypot(offset.x, offset.z) < 0.004, 'The ball must be centered in the named cup.');
    assert.ok(offset.y > 0.015 && offset.y < DIM.ballRadius, 'The ball must sit below the rim contact height.');
  } else {
    const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(p.ken.rotation())
      .add(p.ken.translation()).sub(p.ball.translation())
      .applyQuaternion(new Quaternion().copy(p.ball.rotation()).invert());
    assert.ok(tip.y > DIM.ballHoleLipY + 0.004 && tip.y < DIM.ballRadius - 0.002);
    assert.ok(Math.hypot(tip.x, tip.z) < 0.008, 'The spike must enter the actual ball opening.');
  }
}

for (const spatial of [true, false]) {
  test(`Around the world makes four physical catches and replays after takeover in ${spatial ? '3D' : 'plane'} mode`, async () => {
    const p = await createPhysics();
    try {
      p.setSpatialMode(spatial);
      for (let run = 0; run < 2; run++) {
        p.reset();
        const demo = new CupSequence(p);
        let previous = p.target.clone(), previousAngle = p.targetAngle;
        let previousVelocity = new Vector3();
        const airborne = [0, 0, 0, 0];
        let caught = 0;
        for (let tick = 0; tick < 1000 && !demo.finished && !demo.failed; tick++) {
          const before = ballState(p);
          demo.advance();
          assert.deepEqual(ballState(p), before, 'Demo commands must not move, launch, or steer the ball directly.');
          if (demo.completedStages.length > caught) assertCatch(p, caught++);
          const velocity = p.target.clone().sub(previous).divideScalar(STEP);
          assert.ok(velocity.length() <= MAX_GRIP_SPEED + 1e-7);
          assert.ok(velocity.distanceTo(previousVelocity) / STEP <= MAX_GRIP_ACCELERATION + 1e-5);
          assert.ok(Math.abs(p.targetAngle - previousAngle) / STEP <= MAX_GRIP_ANGULAR_SPEED + 1e-7);
          previous.copy(p.target); previousAngle = p.targetAngle; previousVelocity.copy(velocity);
          p.step();
          if (!hasKenContact(p) && caught < 4) airborne[caught]++;
          assert.ok(p.ropeDistance() <= ROPE_LENGTH + 1e-6);
          assert.equal(p.world.impulseJoints.len(), 1, 'The rope must remain the only attachment.');
          assert.equal(p.ball.isDynamic(), true);
          if (!spatial) assert.equal(p.ball.translation().z, 0);
        }
        assert.equal(demo.failed, false);
        assert.equal(demo.finished, true);
        assert.deepEqual(demo.completedStages, [...CUP_SEQUENCE_LABELS]);
        assert.ok(airborne.every(ticks => ticks > 20), `Every catch must follow a real flight: ${airborne}`);
        for (let tick = 0; tick < 120; tick++) { p.step(); assertCatch(p, 3); }
        // Handing control back leaves ordinary physics. Pulling the spike away
        // must release the ball without any separate release command.
        const origin = p.target.y, ballHeight = p.ball.translation().y;
        let separated = false;
        for (let tick = 1; tick <= 36; tick++) {
          p.target.y = origin - 0.15 * Math.min(tick / 12, 1);
          p.step();
          separated ||= !hasKenContact(p);
        }
        assert.ok(separated);
        assert.ok(p.ball.translation().y < ballHeight - 0.05);
      }
    } finally { p.dispose(); }
  });
}

test('individual cup demos stop after the selected catch', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(false);
    for (const finalStage of [0, 1, 2]) {
      physics.reset();
      const demo = new CupSequence(physics, finalStage);
      for (let tick = 0; tick < 800 && !demo.finished && !demo.failed; tick++) {
        demo.advance();
        physics.step();
      }
      assert.equal(demo.failed, false);
      assert.equal(demo.finished, true);
      assert.deepEqual(demo.completedStages, CUP_SEQUENCE_LABELS.slice(0, finalStage + 1));
    }
  } finally { physics.dispose(); }
});
