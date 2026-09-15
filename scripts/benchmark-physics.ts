import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Vector3 } from 'three';
import { createPhysics, STEP, type KendamaPhysics } from '../src/physics';
import { GripMotion } from '../src/grip-motion';
import { SPATIAL_SPIKE_DEMO } from '../src/spike-demo';

// Wall-clock measurements are deliberately a benchmark, not a flaky test gate.
const factories: [string, () => Promise<KendamaPhysics>][] = [['current', createPhysics]];
if (process.argv[2]) {
  const module = await import(pathToFileURL(resolve(process.argv[2])).href);
  factories.unshift(['before', module.createPhysics]);
}

for (const [version, create] of factories) {
  for (const scenario of ['idle', 'demo', 'slow-lift', 'shake', 'settle', 'spike-hold']) {
    const physics = await create();
    physics.setSpatialMode(true);
    const grip = new GripMotion();
    grip.reset(physics.target, 0);
    // Warm up WASM and the JIT before timing.
    for (let tick = 0; tick < 120; tick++) physics.step();
    physics.reset();
    const durations: number[] = [];
    let intervals = 0;
    const drive = (tick: number) => {
      const event = Math.floor(tick / 11);
      grip.target.set(0.23 * Math.sin(event * 2.41), 0.45 + 0.23 * Math.cos(event * 1.17),
        0.08 * Math.sin(event * 0.9));
      grip.targetAngle = 0.6 * Math.sin(event * 0.83);
      grip.advance(STEP);
      physics.target.copy(grip.position);
      physics.targetAngle = grip.angle;
    };
    if (scenario === 'settle') {
      for (let tick = 0; tick < 240; tick++) { drive(tick); physics.step(); }
    }
    if (scenario === 'spike-hold') {
      for (const [x, y, z, angle] of SPATIAL_SPIKE_DEMO) {
        physics.target.set(x, y, z);
        physics.targetAngle = angle;
        physics.step();
      }
    }
    const start = performance.now();
    for (let tick = 0; tick < 360; tick++) {
      if (scenario === 'demo') {
        const [x, y, z, angle] = SPATIAL_SPIKE_DEMO[tick];
        physics.target.set(x, y, z);
        physics.targetAngle = angle;
      }
      if (scenario === 'slow-lift') physics.target.y = 0.45 + tick * STEP * 0.002;
      if (scenario === 'shake') drive(tick);
      const stepStart = performance.now();
      physics.step();
      durations.push(performance.now() - stepStart);
      intervals += physics.lastSubsteps;
    }
    const elapsed = performance.now() - start;
    durations.sort((a, b) => a - b);
    console.log(JSON.stringify({ version, scenario, simulatedSeconds: 360 * STEP,
      cpuMs: Math.round(elapsed), meanTickMs: +(elapsed / 360).toFixed(3),
      p95TickMs: +durations[Math.floor(durations.length * 0.95)].toFixed(3),
      intervals, ballSpeed: +new Vector3().copy(physics.ball.linvel()).length().toFixed(3) }));
    physics.dispose();
  }
}
