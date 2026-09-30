import assert from 'node:assert/strict';
import test from 'node:test';
import { StallSequence, STALL_SEQUENCE_LABELS } from '../src/stall-sequence';
import { createPhysics } from '../src/physics';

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
