import assert from 'node:assert/strict';
import test from 'node:test';
import { BirdDemo } from '../src/bird-demo';
import { createPhysics } from '../src/physics';
import { stallSupported } from '../src/stall-contact';

for (const spatial of [false, true]) {
  for (const [kind, angle, label] of [
    ['big', -0.3, 'Big bird'],
    ['small', 0.3, 'Small bird'],
  ] as const) {
    test(`${label} demo starts presented and catches only the ${kind} rim in ${spatial ? '3D' : 'plane'} mode`, async () => {
      const physics = await createPhysics();
      try {
        physics.setSpatialMode(spatial);
        physics.reset(angle);
        const demo = new BirdDemo(physics, kind);
        assert.equal(physics.targetAngle, angle);
        assert.equal(demo.label, label);
        for (let tick = 0; tick < 400 && !demo.finished && !demo.failed; tick++) {
          demo.advance();
          physics.step();
        }
        assert.equal(demo.failed, false);
        assert.equal(demo.finished, true);
        assert.equal(stallSupported(physics, kind), true);
        assert.equal(stallSupported(physics, kind === 'big' ? 'small' : 'big'), false);
      } finally { physics.dispose(); }
    });
  }
}
