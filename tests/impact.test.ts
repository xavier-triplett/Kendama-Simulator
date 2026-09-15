import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { createPhysics, STEP } from '../src/physics';
import { GripMotion } from '../src/grip-motion';
import { hasKenContact } from './contact-helpers';

for (const direction of [-1, 1]) {
  test(`a rapid grip impact preserves the commanded ken motion without an explosive launch (${direction})`, async () => {
    const physics = await createPhysics();
    const grip = new GripMotion();
    grip.reset(physics.target, 0);
    try {
      // A resting ball clear of the ken with slack string; only ordinary grip
      // input subsequently moves the ken into it. Neither body is corrected by the test.
      physics.ball.setTranslation({ x: direction * 0.1, y: 0.46, z: 0 }, true);
      physics.ball.setLinvel(new Vector3(), true);
      physics.ball.setAngvel(new Vector3(), true);
      grip.target.set(direction * 0.35, 0.45, 0);
      let maximumCommandSpeed = 0;
      let maximumKineticEnergy = 0;
      let contact = false;
      for (let tick = 0; tick < 30; tick++) {
        const previousCommand = grip.position.clone();
        const previousKen = new Vector3().copy(physics.ken.translation());
        grip.advance(STEP);
        const commandVelocity = grip.position.clone().sub(previousCommand).divideScalar(STEP);
        maximumCommandSpeed = Math.max(maximumCommandSpeed, commandVelocity.length());
        physics.target.copy(grip.position);
        physics.targetAngle = grip.angle;
        physics.step();
        const actualVelocity = new Vector3().copy(physics.ken.translation()).sub(previousKen).divideScalar(STEP);
        assert.ok(new Vector3().copy(physics.ken.translation()).distanceTo(grip.position) < 1e-6,
          `Impact clamped the held ken behind its command at tick ${tick}.`);
        assert.ok(actualVelocity.distanceTo(commandVelocity) < 0.0001,
          `Impact changed the prescribed grip velocity at tick ${tick}.`);
        contact ||= physics.lastStepHadKenContact || hasKenContact(physics);
        const speed = new Vector3().copy(physics.ball.linvel()).length();
        const spin = physics.ball.angvel().z;
        maximumKineticEnergy = Math.max(maximumKineticEnergy,
          0.5 * physics.ball.mass() * speed ** 2
          + 0.5 * physics.ball.principalInertia().z * spin ** 2);
      }
      assert.ok(contact, 'The test must exercise a real ken/ball impact.');
      // Even a perfectly elastic translating wall can only impart twice its
      // speed to a stationary particle. Add the full observation interval's
      // gravitational speed as a conservative allowance, and include ball spin.
      const speedBudget = 2 * maximumCommandSpeed + 9.81 * 30 * STEP;
      const energyBudget = 0.5 * physics.ball.mass() * speedBudget ** 2;
      assert.ok(maximumKineticEnergy < energyBudget,
        `Impact generated ${maximumKineticEnergy} J; conservative moving-wall budget is ${energyBudget} J.`);
      assert.equal(physics.world.impulseJoints.len(), 1, 'Only the string may connect the bodies.');
    } finally { physics.dispose(); }
  });
}
