import assert from 'node:assert/strict';
import test from 'node:test';
import { CupDemo } from '../src/cup-demo';
import { cupSupported, type CupKind } from '../src/cup-contact';
import { createPhysics } from '../src/physics';

for (const spatial of [false, true]) {
  for (const [kind, angle, label] of [
    ['big', -Math.PI / 2, 'Big cup'],
    ['small', Math.PI / 2, 'Small cup'],
    ['base', Math.PI, 'Base cup'],
  ] as const satisfies readonly (readonly [CupKind, number, string])[]) {
    test(`${label} demo starts presented and catches the selected cup in ${spatial ? '3D' : 'plane'} mode`, async () => {
      const physics = await createPhysics(0.45 + 0.9144);
      try {
        physics.setSpatialMode(spatial);
        physics.reset(angle);
        const demo = new CupDemo(physics, kind);
        assert.equal(physics.targetAngle, angle);
        assert.equal(demo.label, label);
        for (let tick = 0; tick < 400 && !demo.finished && !demo.failed; tick++) {
          demo.advance();
          physics.step();
        }
        assert.equal(demo.failed, false);
        assert.equal(demo.finished, true);
        assert.equal(cupSupported(physics, kind, 0.08), true);
      } finally { physics.dispose(); }
    });
  }
}
