import assert from 'node:assert/strict';
import test from 'node:test';
import { CupSequence } from '../src/cup-sequence';
import { createPhysics } from '../src/physics';

test('Around the world completes after the varied engine history of the real app', async () => {
  // The app spends time in Free 3D before a drill switches to plane practice.
  // That history perturbs internal solver state, which a fragile chain amplifies.
  const physics = await createPhysics(0.45 + 0.9144);
  try {
    for (let history = 0; history < 6; history++) {
      physics.setSpatialMode(true);
      for (let tick = 0; tick < history * 11; tick++) physics.step();
      physics.setSpatialMode(false);
      physics.reset();
      const demo = new CupSequence(physics);
      for (let tick = 0; tick < 4000 && !demo.finished && !demo.failed; tick++) {
        demo.advance();
        physics.step();
      }
      assert.equal(demo.finished, true, `History ${history} failed at ${demo.label}.`);
    }
  } finally { physics.dispose(); }
});
