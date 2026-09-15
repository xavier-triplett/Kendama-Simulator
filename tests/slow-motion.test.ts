import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { GripMotion } from '../src/grip-motion';
import { createPhysics, CUP_RIM, STEP, type KendamaPhysics } from '../src/physics';

const demo: number[][] = JSON.parse(readFileSync(new URL('./cup-catch-path.json', import.meta.url), 'utf8'));

function supported(physics: KendamaPhysics) {
  let contact = false;
  for (let i = 0; i < physics.ken.numColliders(); i++) {
    physics.world.contactPair(physics.ballCollider, physics.ken.collider(i), manifold => {
      for (let j = 0; j < manifold.numContacts(); j++) {
        if (manifold.contactDist(j) <= 0.0008) contact = true;
      }
    });
  }
  return contact;
}

// Pixel-sized events are intentionally much less frequent than solver ticks.
// Smooth per-tick targets alone would miss the reported slow-drag regression.
for (const seated of [false, true]) {
  for (const eventHz of [15, 30, 60]) {
    for (const pixelSize of [0.001333, 0.002667]) {
      test(`${seated ? 'cup supports' : 'string supports'} the ball during slow vertical ${eventHz} Hz input (${(pixelSize * 1000).toFixed(3)} mm pixels)`, async () => {
        const physics = await createPhysics();
        try {
          if (seated) {
            for (const [x, y, angle] of demo) {
              physics.target.set(x, y, 0);
              physics.targetAngle = angle;
              physics.step();
            }
          }
          for (let tick = 0; tick < 120; tick++) physics.step();
          const motion = new GripMotion();
          motion.reset(physics.target, physics.targetAngle);
          const origin = physics.target.clone();
          const relativeHeight = physics.ball.translation().y - physics.ken.translation().y;
          let maximumHeightError = 0;
          let maximumBallSpeed = 0;
          let maximumSpin = 0;
          const advance = () => {
            motion.advance(STEP);
            physics.target.copy(motion.position);
            physics.targetAngle = motion.angle;
            physics.step();
            const ball = physics.ball.translation();
            const ken = physics.ken.translation();
            const velocity = physics.ball.linvel();
            maximumHeightError = Math.max(maximumHeightError, Math.abs(ball.y - ken.y - relativeHeight));
            maximumBallSpeed = Math.max(maximumBallSpeed, Math.hypot(velocity.x, velocity.y, velocity.z));
            maximumSpin = Math.max(maximumSpin, Math.abs(physics.ball.angvel().z));
            if (seated) {
              assert.ok(supported(physics), 'Gentle vertical input must not bounce the ball out of contact.');
              assert.ok(Math.abs(ball.x - ken.x - CUP_RIM.y) < 0.003, 'The ball must stay inside the upward-facing big cup.');
            }
          };
          // Travel up, then down past the starting height, then back. Five mm/s
          // is deliberately slow enough that individual mouse pixels dominate.
          for (const endpoint of [0.02, -0.02, 0]) {
            const start = motion.target.y - origin.y;
            const durationTicks = Math.round(Math.abs(endpoint - start) / 0.005 / STEP);
            for (let tick = 1; tick <= durationTicks; tick++) {
              if (tick % (120 / eventHz) === 0) {
                const ideal = start + (endpoint - start) * tick / durationTicks;
                motion.target.y = origin.y + Math.round(ideal / pixelSize) * pixelSize;
              }
              advance();
            }
            motion.target.y = origin.y + endpoint;
            for (let tick = 0; tick < 120; tick++) advance();
            assert.equal(motion.position.y, motion.target.y, 'Stopped input must reach the exact requested position.');
            const stopped = physics.ken.translation();
            for (let tick = 0; tick < 60; tick++) advance();
            assert.deepEqual(physics.ken.translation(), stopped, 'The held ken must not creep after input stops.');
          }
          assert.ok(maximumHeightError < (seated ? 0.0003 : 0.00001), `Unexpected relative vertical bounce: ${maximumHeightError} m`);
          assert.ok(maximumBallSpeed < 0.07, `Slow movement injected excess ball speed: ${maximumBallSpeed} m/s`);
          assert.ok(maximumSpin < 0.3, `Slow vertical movement injected excess spin: ${maximumSpin} rad/s`);
          assert.equal(physics.world.impulseJoints.len(), 1, 'Stability must come from contact and string tension without attachment.');
        } finally { physics.dispose(); }
      });
    }
  }
}
