import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { CatchAssist } from '../src/catch-assist';
import { cupFeature } from '../src/cup-contact';
import { createPhysics, STEP } from '../src/physics';

test('catch assist returns a bounded hand correction without changing the ball', async () => {
  const physics = await createPhysics();
  try {
    const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2);
    physics.ken.setRotation(rotation, true);
    const { rim } = cupFeature(physics, 'big');
    const ballPosition = rim.clone().add(new Vector3(0.015, 0.05, 0));
    physics.ball.setTranslation(ballPosition, true);
    physics.ball.setLinvel(new Vector3(0, -1.2, 0), true);
    const beforePosition = new Vector3().copy(physics.ball.translation());
    const beforeVelocity = new Vector3().copy(physics.ball.linvel());
    const assist = new CatchAssist();
    assist.setLevel('low');
    assist.setReceiver('big');
    let correction = new Vector3();
    for (let tick = 0; tick < 60; tick++) correction = assist.step(physics, STEP).clone();
    assert.ok(correction.x > 0 && correction.x <= 0.02);
    assert.ok(correction.y < 0 && correction.y >= -0.012);
    assert.equal(correction.z, 0);
    assert.deepEqual(new Vector3().copy(physics.ball.translation()).toArray(), beforePosition.toArray());
    assert.deepEqual(new Vector3().copy(physics.ball.linvel()).toArray(), beforeVelocity.toArray());
  } finally { physics.dispose(); }
});

test('disabled catch assist fades to zero', async () => {
  const physics = await createPhysics();
  try {
    const assist = new CatchAssist();
    assist.setReceiver('big');
    assist.setLevel('off');
    assert.deepEqual(assist.step(physics, STEP).toArray(), [0, 0, 0]);
  } finally { physics.dispose(); }
});
