import assert from 'node:assert/strict';
import test from 'node:test';
import { measureSwing, fitSwing } from '../scripts/swing';
import { BALL_ANCHOR, ROPE_LENGTH } from '../src/physics';

test('swing calibration recovers a known loss rate and preserves the small-angle period', async () => {
  const simulated = await measureSwing(8, 2, 0.06);
  const period = 2 * Math.PI * Math.sqrt((ROPE_LENGTH + BALL_ANCHOR.length()) / 9.81);
  assert.ok(Math.abs(simulated.seconds / 2 - period) < 0.01);
  const fitted = await fitSwing(8, 2, simulated.degrees);
  assert.ok(Math.abs(fitted.damping - 0.06) < 0.001);
  await assert.rejects(fitSwing(8, 2, 7.9999), /outside the model range/);
  await assert.rejects(measureSwing(8, 1.5), /whole cycles/);
  await assert.rejects(measureSwing(8, 1, -1), /damping/);
});
