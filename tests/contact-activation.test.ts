import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { createPhysics } from '../src/physics';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { TAMA_MASS } from '../src/materials';

const vector = (value: { x: number; y: number; z: number }) => new Vector3().copy(value);

test('nearby collision geometry restores before impact while separated shapes leave the native simulation', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    physics.world.gravity = { x: 0, y: 0, z: 0 };
    const mass = physics.ken.mass();
    const center = vector(physics.ken.raw.localCom());
    const inertia = vector(physics.ken.raw.principalInertia());
    const ballInertia = vector(physics.ball.principalInertia());
    let restoredBore = false;
    const nativeStep = physics.world.step.bind(physics.world);
    // Bouncing shapes can be pooled again before the public tick ends.
    physics.world.step = (events, hooks) => {
      restoredBore ||= physics.ball.numColliders() > 1;
      nativeStep(events, hooks);
    };
    for (let cycle = 0; cycle < 4; cycle++) {
      physics.reset();
      physics.targetPitch = cycle * 0.13;
      physics.targetYaw = cycle * 0.31;
      physics.targetAngle = cycle * -0.15;
      physics.step();
      physics.resetBall();
      physics.step();
      assert.ok(physics.world.colliders.len() <= 4,
        'A separated hanging ball should not update hundreds of absent contact shapes.');
      assert.equal(physics.ball.numColliders(), 1);

      const kenRotation = new Quaternion().copy(physics.ken.rotation());
      const ballRotation = kenRotation.clone().multiply(
        new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI));
      const start = new Vector3(0, DIM.spikeTipY + DIM.ballRadius + 0.006, 0)
        .applyQuaternion(kenRotation).add(physics.ken.translation());
      physics.ball.setRotation(ballRotation, true);
      physics.ball.setTranslation(start, true);
      physics.ball.setLinvel(new Vector3(0, -[1, 2, 5, 8][cycle], 0).applyQuaternion(kenRotation), true);
      physics.ball.setAngvel(new Vector3(), true);
      let hit = false;
      restoredBore = false;
      for (let tick = 0; tick < 24; tick++) {
        physics.step();
        hit ||= physics.lastStepHadKenContact;
        if (cycle >= 2 && tick === 0) {
          assert.ok(physics.lastStepHadKenContact, 'A fast approach must activate real contact during its first tick.');
          const incomingAxis = new Vector3(0, -1, 0).applyQuaternion(kenRotation);
          assert.ok(vector(physics.ball.linvel()).dot(incomingAxis) < 0.25,
            'The restored surface must stop the incoming trajectory immediately.');
        }
        const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(physics.ken.rotation())
          .add(physics.ken.translation()).sub(physics.ball.translation())
          .applyQuaternion(new Quaternion().copy(physics.ball.rotation()).invert());
        if (cycle < 2) assert.ok(tip.length() > DIM.ballRadius - 0.0015,
          "Reactivated spike geometry must block the solid side of the ball: cycle " + cycle + ", tick " + tick + ", tip " + tip.toArray().join(','));
        assert.ok(Math.abs(physics.ken.mass() - mass) < 1e-8);
        assert.ok(vector(physics.ken.raw.localCom()).distanceTo(center) < 1e-7);
        assert.ok(vector(physics.ken.raw.principalInertia()).distanceTo(inertia) < 5e-7, `Ken inertia drift was ${vector(physics.ken.raw.principalInertia()).distanceTo(inertia)}.`);
        assert.ok(Math.abs(physics.ball.mass() - TAMA_MASS) < 1e-8, `Active tama mass was ${physics.ball.mass()} kg.`);
        assert.ok(vector(physics.ball.principalInertia()).distanceTo(ballInertia) < 1e-10);
        assert.ok(vector(physics.ken.translation()).distanceTo(physics.target) < 1e-6,
          'Activating colliders must not displace the prescribed grip.');
      }
      assert.ok(hit, 'A newly approached solid spike must produce a real contact impulse.');
      assert.ok(restoredBore, 'The bore geometry must exist when the spike is nearby.');
    }
  } finally { physics.dispose(); }
});
