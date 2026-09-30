import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { createPhysics } from '../src/physics';
import { SPIKE_DEMO, SPATIAL_SPIKE_DEMO } from '../src/spike-demo';

for (const spatial of [false, true]) {
  test(`raw spike demo ends seated and still in ${spatial ? '3D' : 'plane'} mode`, async () => {
    for (const resetHeight of [0.45, 0.45 + 0.9144]) {
      const physics = await createPhysics(resetHeight);
      try {
        physics.setSpatialMode(spatial);
        const path = spatial ? SPATIAL_SPIKE_DEMO : SPIKE_DEMO;
        for (const entry of path) {
          physics.target.set(entry[0], entry[1] + (physics.resetHeight - 0.45), spatial ? entry[2] : 0);
          physics.targetAngle = spatial ? entry[3]! : entry[2];
          physics.step();
        }
        assert.ok(physics.touchingKen(), 'The final pose must have physical ken contact.');
        assert.ok(new Vector3().copy(physics.ball.linvel()).length() < 0.08);
        const tip = new Vector3(0, DIM.spikeTipY, 0).applyQuaternion(physics.ken.rotation())
          .add(physics.ken.translation()).sub(physics.ball.translation())
          .applyQuaternion(new Quaternion().copy(physics.ball.rotation()).invert());
        assert.ok(tip.y > DIM.ballHoleLipY + 0.004 && tip.y < DIM.ballRadius - 0.002,
          `The spike tip must be inside the bore: ${tip.toArray()}.`);
        assert.ok(Math.hypot(tip.x, tip.z) < 0.008);
      } finally { physics.dispose(); }
    }
  });
}
