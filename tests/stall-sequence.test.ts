import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { StallSequence, STALL_SEQUENCE_LABELS } from '../src/stall-sequence';
import { stallRim, type StallKind } from '../src/stall-contact';
import { createPhysics, STEP, ROPE_LENGTH, type KendamaPhysics } from '../src/physics';
import { MAX_GRIP_SPEED, MAX_GRIP_ACCELERATION, MAX_GRIP_ANGULAR_SPEED } from '../src/grip-motion';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { hasKenContact } from './contact-helpers';

const vector = (value: { x: number; y: number; z: number }) => new Vector3().copy(value);
const ballState = (p: KendamaPhysics) => [p.ball.translation(), p.ball.rotation(), p.ball.linvel(),
  p.ball.angvel(), p.ball.raw.userForce(), p.ball.raw.userTorque()];

function assertBalance(p: KendamaPhysics, index: number) {
  assert.ok(hasKenContact(p), `${STALL_SEQUENCE_LABELS[index]} needs real physical contact.`);
  assert.ok(vector(p.ball.linvel()).length() < 0.05);
  assert.ok(p.ropeDistance() < ROPE_LENGTH - 0.1, 'The rope must be slack during each balance.');
  const feature = index === 3 ? new Vector3(0, DIM.spikeTipY, 0)
    : stallRim((['big', 'small', 'handle'] as StallKind[])[index]);
  const point = feature.applyQuaternion(p.ken.rotation()).add(p.ken.translation())
    .sub(p.ball.translation()).applyQuaternion(new Quaternion().copy(p.ball.rotation()).invert());
  if (index < 3) {
    assert.ok(point.y > DIM.ballHoleLipY - 0.001 && point.y < DIM.ballHoleLipY + 0.014,
      'The named rim must enter the hole at the ball bevel.');
    assert.ok(Math.hypot(point.x, point.z) < DIM.ballHoleRadius);
    const local = vector(p.ball.translation()).sub(p.ken.translation())
      .applyQuaternion(new Quaternion().copy(p.ken.rotation()).invert());
    if (index < 2) {
      assert.ok((index === 0 ? -local.x : local.x) > 0.03);
      assert.ok(local.y > 0.05 && local.y < 0.075);
      const up = new Vector3(0, 1, 0).applyQuaternion(p.ken.rotation());
      assert.ok(up.y > 0.9, 'Birds use a nearly upright ken.');
    } else {
      assert.ok(local.y < -0.075 && local.y > -0.10);
      const baseNormal = new Vector3(0, -1, 0).applyQuaternion(p.ken.rotation());
      assert.ok(Math.abs(baseNormal.y) < 0.05, 'The handle stall uses a horizontal ken.');
    }
  } else {
    assert.ok(point.y > DIM.ballHoleLipY + 0.004 && point.y < DIM.ballRadius - 0.002);
    assert.ok(Math.hypot(point.x, point.z) < 0.008);
  }
}

for (const spatial of [true, false]) {
  test(`stall drill demos make three real stalls and a spike in ${spatial ? '3D' : 'plane'} mode`, async () => {
    const p = await createPhysics();
    try {
      p.setSpatialMode(spatial);
      for (let run = 0; run < 2; run++) {
        p.reset();
        const demo = new StallSequence(p);
        let previous = p.target.clone(), previousAngle = p.targetAngle;
        let previousVelocity = new Vector3();
        const airborne = [0, 0, 0, 0];
        let caught = 0;
        for (let tick = 0; tick < 1240 && !demo.finished && !demo.failed; tick++) {
          const before = ballState(p);
          demo.advance();
          assert.deepEqual(ballState(p), before, 'The demo may command the hand only.');
          if (demo.completedStages.length > caught) assertBalance(p, caught++);
          const velocity = p.target.clone().sub(previous).divideScalar(STEP);
          assert.ok(velocity.length() <= MAX_GRIP_SPEED + 1e-7);
          assert.ok(velocity.distanceTo(previousVelocity) / STEP <= MAX_GRIP_ACCELERATION + 1e-5);
          assert.ok(Math.abs(p.targetAngle - previousAngle) / STEP <= MAX_GRIP_ANGULAR_SPEED + 1e-7);
          previous.copy(p.target); previousAngle = p.targetAngle; previousVelocity.copy(velocity);
          p.step();
          if (!hasKenContact(p) && caught < 4) airborne[caught]++;
          assert.ok(p.ropeDistance() <= ROPE_LENGTH + 1e-6);
          assert.equal(p.world.impulseJoints.len(), 1);
          assert.equal(p.ball.isDynamic(), true);
          if (!spatial) assert.equal(p.ball.translation().z, 0);
        }
        assert.equal(demo.failed, false, `Failed at ${demo.label}`);
        assert.equal(demo.finished, true);
        assert.deepEqual(demo.completedStages, [...STALL_SEQUENCE_LABELS]);
        assert.ok(airborne.every(ticks => ticks > 20), `Every transfer must include free flight: ${airborne}`);
        for (let tick = 0; tick < 120; tick++) { p.step(); assertBalance(p, 3); }
        const handHeight = p.target.y, ballHeight = p.ball.translation().y;
        let separated = false;
        for (let tick = 1; tick <= 36; tick++) {
          p.target.y = handHeight - 0.15 * Math.min(tick / 12, 1);
          p.step();
          separated ||= !hasKenContact(p);
        }
        assert.ok(separated);
        assert.ok(p.ball.translation().y < ballHeight - 0.05);
      }
    } finally { p.dispose(); }
  });
}

test('individual stall demos stop after the selected balance', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(false);
    for (const finalStage of [0, 1, 2]) {
      physics.reset();
      const demo = new StallSequence(physics, finalStage);
      for (let tick = 0; tick < 1000 && !demo.finished && !demo.failed; tick++) {
        demo.advance();
        physics.step();
      }
      assert.equal(demo.failed, false, `Failed at ${demo.label}`);
      assert.equal(demo.finished, true);
      assert.deepEqual(demo.completedStages, STALL_SEQUENCE_LABELS.slice(0, finalStage + 1));
    }
  } finally { physics.dispose(); }
});

test('handle stall demo performs only handle stall from the hanging reset', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(false);
    physics.reset(Math.PI / 2);
    const demo = new StallSequence(physics, 2, 2);
    assert.equal(demo.label, 'Handle stall');
    for (let tick = 0; tick < 400 && !demo.finished && !demo.failed; tick++) {
      demo.advance();
      physics.step();
    }
    assert.equal(demo.failed, false, `Failed at ${demo.label}`);
    assert.equal(demo.finished, true);
    assert.deepEqual(demo.completedStages, ['Handle stall']);
  } finally { physics.dispose(); }
});
