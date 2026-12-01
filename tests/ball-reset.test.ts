import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  BALL_ANCHOR, FLOOR_Y, ROPE_LENGTH,
  createPhysics, type KendamaPhysics,
} from '../src/physics';

const vector = (value: { x: number; y: number; z: number }) => new Vector3().copy(value);

test('full and ball-only resets discard old ken contacts until physics refreshes them', async () => {
  const physics = await createPhysics();
  try {
    for (const reset of [() => physics.reset(), () => physics.resetBall()]) {
      physics.ball.setTranslation({ x: 0, y: 0.55, z: 0 }, true);
      physics.ball.setRotation(new Quaternion(), true);
      physics.ball.setLinvel({ x: 0, y: -0.1, z: 0 }, true);
      physics.ball.setAngvel(new Vector3(), true);
      for (let tick = 0; tick < 120; tick++) {
        physics.step();
        if (physics.touchingKen()) break;
      }
      assert.equal(physics.touchingKen(), true);
      const contactPosition = physics.ball.translation();
      const contactRotation = physics.ball.rotation();
      reset();
      assert.equal(physics.touchingKen(), false, 'A paused reset must not expose the previous contact.');
      assert.equal(physics.lastStepHadKenContact, false);
      physics.step();
      assert.equal(physics.touchingKen(), false);
      physics.ball.setTranslation(contactPosition, true);
      physics.ball.setRotation(contactRotation, true);
      physics.ball.setLinvel(new Vector3(), true);
      physics.ball.setAngvel(new Vector3(), true);
      physics.step();
      assert.equal(physics.touchingKen(), true, 'Integration must refresh contact queries.');
    }
  } finally { physics.dispose(); }
});

function assertFreeBall(physics: KendamaPhysics) {
  assert.equal(physics.ball.isDynamic(), true);
  assert.equal(physics.world.impulseJoints.len(), 1, 'A reset must retain only the existing string joint.');
  physics.world.impulseJoints.forEach(joint => {
    assert.notEqual(joint.type(), RAPIER.JointType.Fixed);
    assert.equal(joint.contactsEnabled(), true);
  });
}

test('oriented reset starts motionless with the requested receiver presented', async () => {
  const physics = await createPhysics();
  try {
    const angle = -Math.PI / 2;
    physics.reset(angle);
    const expected = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle);
    assert.equal(physics.targetAngle, angle);
    assert.ok(new Quaternion().copy(physics.ken.rotation()).angleTo(expected) < 1e-10);
    assert.ok(new Quaternion().copy(physics.ken.nextRotation()).angleTo(expected) < 1e-10);
    const start = vector(physics.ball.translation());
    assert.equal(vector(physics.ball.linvel()).length(), 0);
    assert.equal(vector(physics.ball.angvel()).length(), 0);
    assert.ok(Math.abs(physics.stringLength() - ROPE_LENGTH) < 1e-6);
    for (let tick = 0; tick < 240; tick++) physics.step();
    assert.ok(vector(physics.ball.translation()).distanceTo(start) < 0.0001);
  } finally { physics.dispose(); }
});

test('ball-only reset preserves a moved and rotated ken and stops the swing immediately', async () => {
  const physics = await createPhysics();
  try {
    for (const [x, y, angle] of [[-0.25, 0.65, -Math.PI / 2], [0.32, 0.52, 0.8], [0.1, 0.75, Math.PI]]) {
      for (let tick = 1; tick <= 60; tick++) {
        physics.target.set(x * tick / 60, y, 0);
        physics.targetAngle = angle * tick / 60;
        physics.step();
      }
      physics.step();
      physics.ball.addForce({ x: 1, y: 2, z: 0 }, true);
      physics.ball.addTorque({ x: 0, y: 0, z: 0.01 }, true);
      const kenPosition = physics.ken.translation();
      const kenRotation = physics.ken.rotation();
      const target = physics.target.clone();
      const targetAngle = physics.targetAngle;
      const nextPosition = physics.ken.nextTranslation();
      const nextRotation = physics.ken.nextRotation();
      const renderedKen = physics.sample(0.5);

      physics.resetBall();

      assert.deepEqual(physics.ken.translation(), kenPosition);
      assert.deepEqual(physics.ken.rotation(), kenRotation);
      assert.deepEqual(physics.ken.nextTranslation(), nextPosition);
      assert.deepEqual(physics.ken.nextRotation(), nextRotation);
      assert.deepEqual(physics.target, target);
      assert.equal(physics.targetAngle, targetAngle);
      assert.deepEqual(physics.sample(0.5).kenPosition, renderedKen.kenPosition);
      assert.deepEqual(physics.sample(0.5).kenRotation, renderedKen.kenRotation);
      assert.equal(vector(physics.ball.linvel()).length(), 0);
      assert.equal(vector(physics.ball.angvel()).length(), 0);
      const start = vector(physics.ball.translation());
      const anchor = physics.stringLeavesKen();
      const ballAnchor = BALL_ANCHOR.clone().applyQuaternion(new Quaternion().copy(physics.ball.rotation())).add(start);
      assert.ok(Math.abs(start.x - anchor.x) < 1e-7, 'The ball must hang below where its string leaves the rotated ken.');
      assert.ok(Math.abs(ballAnchor.x - start.x) < 1e-7, 'The ball attachment must sit vertically over its center.');
      assert.ok(start.y < anchor.y);
      assert.ok(Math.abs(physics.stringLength() - ROPE_LENGTH) < 1e-6);
      for (const alpha of [0, 0.5, 1]) {
        assert.ok(physics.sample(alpha).ballPosition.distanceTo(start) < 1e-7,
          'The reset must discard the previous rendered ball swing.');
      }
      for (let tick = 0; tick < 600; tick++) {
        physics.step();
        assert.ok(vector(physics.ball.translation()).distanceTo(start) < 0.0001,
          'The reset ball must remain within 0.1 mm for five seconds with the grip still.');
        assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
      }
      assertFreeBall(physics);
      physics.target.x += 0.15;
      for (let tick = 0; tick < 60; tick++) physics.step();
      assert.ok(vector(physics.ball.translation()).distanceTo(start) > 0.01,
        'A reset must not freeze the ball when the player moves the ken again.');
    }
  } finally { physics.dispose(); }
});

test('ball-only reset at a low grip rests above the floor with a slack string', async () => {
  const physics = await createPhysics();
  try {
    physics.target.set(0.25, 0.12, 0);
    physics.targetAngle = Math.PI / 2;
    for (let tick = 0; tick < 10; tick++) physics.step();
    physics.resetBall();
    const start = vector(physics.ball.translation());
    assert.ok(Math.abs(start.y - (FLOOR_Y - DIM.ballHoleLipY)) < 1e-7,
      'A low grip must place the ball on the floor instead of inside it.');
    assert.ok(physics.ropeDistance() < ROPE_LENGTH - 0.005);
    assert.equal(vector(physics.ball.linvel()).length(), 0);
    assert.equal(vector(physics.ball.angvel()).length(), 0);
    for (let tick = 0; tick < 600; tick++) {
      physics.step();
      // Permit the solver's ordinary floor contact margin without adding a
      // special freeze or support force for a reset ball.
      assert.ok(vector(physics.ball.translation()).distanceTo(start) < 0.001,
        `Floor contact must support the ball after the reset; tick ${tick}, displacement ${vector(physics.ball.translation()).distanceTo(start)} m.`);
      assert.ok(Math.abs(physics.ball.translation().x - start.x) < 0.0001,
        'Floor contacts must keep a low reset within 0.1 mm horizontally.');
      assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
    }
    assert.ok(vector(physics.ball.linvel()).length() < 0.0002);
    assertFreeBall(physics);
    physics.target.y = 0.6;
    for (let tick = 0; tick < 60; tick++) physics.step();
    assert.ok(physics.ball.translation().y > start.y + 0.1,
      'Lifting the ken must lift the reset ball off the floor through the string.');
  } finally { physics.dispose(); }
});
