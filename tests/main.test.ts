import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { Vector3, Quaternion } from 'three';
import { createPhysics, MAX_SWING_DAMPING } from '../src/physics';
import { PracticeSession, PRACTICE_DRILLS } from '../src/practice';

const source = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const executable = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  transformers: { before: [context => root => context.factory.updateSourceFile(root,
    root.statements.filter(statement => !ts.isImportDeclaration(statement)))] },
}).outputText.replace(/export \{\};?\s*$/, '');

class Element extends EventTarget {
  tagName = 'MAIN';
  textContent = '';
  disabled = false;
  value = '';
  classList = { toggle() {} };
  focus() {}
}

async function fixture(options: { search?: string; onStep?: () => void; physicsError?: boolean; sceneError?: boolean;
  sequenceFails?: boolean; physicsGate?: Promise<void> } = {}) {
  const elements = new Map(['app', 'status', 'mode', 'pace', 'sound', 'drill', 'demo', 'attempts']
    .map(id => [id, new Element()]));
  const document = Object.assign(new EventTarget(), {
    hidden: false, body: new Element(), querySelector: (selector: string) => elements.get(selector.slice(1)),
  });
  const window = new EventTarget();
  const frames: ((now: number) => void)[] = [];
  let now = 0, tickCost = 0, steps = 0, resets = 0, renders = 0, resizedInput = 0;
  let support = false, supportChecks = 0, demoRuns = 0;
  const start = new Vector3(0, 0.45 + 0.9144, 0);
  const physics = {
    swingDamping: undefined as number | undefined,
    spatial: true, target: start.clone(), targetAngle: 0, targetPitch: 0, targetYaw: 0,
    resetHeight: start.y, lastSubsteps: 1, lastStepHadKenContact: false,
    setSpatialMode(value: boolean) { this.spatial = value; },
    reset(angle = 0) { resets++; this.target.copy(start); this.targetAngle = angle; },
    step() { steps++; options.onStep?.(); now += tickCost; }, dispose() {}, ropeDistance: () => 0.4,
    touchingKen: () => false, stringPath: { clear() {} },
    ken: { translation: () => start },
    ball: { translation: () => new Vector3(0, start.y - 0.4, 0), linvel: () => new Vector3() },
    sample: () => ({ kenPosition: start, kenRotation: new Quaternion(), ballPosition: start, ballRotation: new Quaternion(),
      stringBends: [], stringLoaded: true }),
  };
  const canvas = new Element();
  const scene = { contextLost: false, renderer: { domElement: canvas }, onResize: () => {},
    zoomSteps: [] as number[], adjustZoom(step: number) { this.zoomSteps.push(step); },
    resize() { this.onResize(); }, resetCamera() {}, pointerToWorld: () => new Vector3(),
    render(_physics: unknown, alpha: number) {
      assert.ok(alpha >= 0 && alpha <= 1, 'The renderer can only sample the current tick.');
      renders++;
    }, setBallColor() {}, dispose() {},
  };
  const input = { enabled: true, sync() {}, stop() {},
    setEnabled(value: boolean) { this.enabled = value; }, step() {}, orientTo() {}, resize() { resizedInput++; },
  };
  class Sequence {
    label = 'Big cup'; finished = false; failed = false;
    constructor() { demoRuns++; }
    advance() { this.failed = options.sequenceFails ?? false; }
  }
  runInNewContext(executable, {
    document, window, HTMLElement: Element, Error, console: { error() {} }, performance: { now: () => now },
    requestAnimationFrame: (callback: (now: number) => void) => frames.push(callback),
    location: { search: options.search ?? '' }, URLSearchParams, MAX_SWING_DAMPING, STEP: 1 / 120,
    createPhysics: async (_height: number, damping?: number) => {
      await options.physicsGate;
      if (options.physicsError) throw new Error('WASM init failed');
      physics.swingDamping = damping;
      return physics;
    },
    KendamaScene: { create: async (_app: Element, progress: (percent: number) => void) => {
      progress(50); if (options.sceneError) throw new Error('Could not download the model file tama.stl.'); return scene;
    } },
    GripInput: class { constructor() { return input; } },
    ImpactAudio: class { unlock() {} observe() {} setMuted() {} },
    NO_ASSIST: new Vector3(), PRACTICE_DRILLS, PracticeSession,
    loadPracticeBests: () => ({}), savePracticeBests: () => {},
    CupSequence: Sequence, StallSequence: Sequence, BirdDemo: Sequence, CupDemo: Sequence,
    SPIKE_DEMO: [[0, 0.45, 0]], SPATIAL_SPIKE_DEMO: [[0, 0.45, 0, 0]],
    spikeSupported: () => { supportChecks++; return support; },
  });
  for (let tick = 0; tick < 10; tick++) await Promise.resolve();
  const status = () => elements.get('status')!.textContent;
  const select = (id: string) => {
    const drill = elements.get('drill')!; drill.value = id; drill.dispatchEvent(new Event('change'));
  };
  const frame = (elapsed = 100) => { now += elapsed; const callback = frames.shift(); assert.ok(callback); callback(now); };
  const key = (code: string) => {
    const event = new Event('keydown', { cancelable: true }); Object.assign(event, { code }); window.dispatchEvent(event); return event;
  };
  return { elements, document, window, input, physics, scene, canvas, status, select, frame, key,
    ready: () => frames.length > 0,
    demo: () => elements.get('demo')!.dispatchEvent(new Event('click')),
    stats: () => ({ steps, resets, renders, resizedInput, supportChecks, demoRuns }),
    setTickCost: (cost: number) => { tickCost = cost; }, setSupport: (value: boolean) => { support = value; },
  };
}

test('calibration links accept fitted damping and ignore malformed or out-of-range values', async () => {
  for (const value of ['0', '0.041', '', 'abc', '-0.01', '1']) {
    const f = await fixture({ search: '?swingDamping=' + value });
    assert.ok(f.ready());
    assert.equal(f.physics.swingDamping, value === '0' || value === '0.041' ? Number(value) : undefined);
  }
});

test('zoom shortcuts work without resetting the throw', async () => {
  const f = await fixture();
  const resets = f.stats().resets;
  for (const key of ['Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'Numpad0']) {
    assert.ok(f.key(key));
  }
  assert.deepEqual(f.scene.zoomSteps, [1, -1, 0, 1, -1, 0]);
  assert.equal(f.stats().resets, resets);
});

test('a first animation timestamp just before setup still draws a valid pose', async () => {
  const f = await fixture();
  f.frame(-2);
  assert.equal(f.stats().renders, 1);
  assert.equal(f.stats().steps, 0);
});

test('an expensive contact can defer one tick without losing simulation time', async () => {
  const f = await fixture();
  f.setTickCost(14);
  f.frame(17);
  assert.equal(f.stats().steps, 1);
  f.setTickCost(1);
  // The fixture clock has already advanced 14 ms during the collision.
  f.frame(3);
  assert.equal(f.stats().steps, 4, '34 ms of real time must advance four 120 Hz ticks.');
  assert.equal(f.stats().renders, 2);
});

test('a 30 Hz display can process four ordinary contact ticks before drawing', async () => {
  const f = await fixture();
  f.setTickCost(4);
  f.frame(34);
  assert.equal(f.stats().steps, 4);
});

test('main loop discards overloaded backlog after a complete physics tick', async t => {
  const simulation = await createPhysics();
  t.after(() => simulation.dispose());
  const cord = t.mock.method(simulation.cord, 'advance');
  const f = await fixture({ onStep: () => simulation.step() });
  f.setTickCost(40);
  f.frame();
  assert.equal(f.stats().steps, 1);
  assert.equal(f.stats().renders, 1);
  assert.equal(cord.mock.callCount(), 1, 'Discarded time must not advance the loose string.');
  f.setTickCost(0);
  f.frame(0);
  assert.ok(f.stats().steps <= 6, 'The next frame must not inherit the unprocessed 100 ms backlog.');
});

test('Escape stops a demonstration, restores its hanging start and enables input', async () => {
  const f = await fixture(); f.select('big'); f.demo();
  assert.equal(f.input.enabled, false);
  const resets = f.stats().resets;
  assert.equal(f.key('Escape').defaultPrevented, true);
  assert.equal(f.input.enabled, true);
  assert.equal(f.elements.get('drill')!.disabled, false);
  assert.equal(f.stats().resets, resets + 1);
  assert.deepEqual(f.physics.target.toArray(), [0, 0.45 + 0.9144, 0]);
});

test('two consecutive sequence failures stop automatic retries', async () => {
  const f = await fixture({ sequenceFails: true }); f.select('big'); f.demo(); f.frame();
  assert.equal(f.stats().demoRuns, 2);
  assert.equal(f.input.enabled, true);
  assert.match(f.status(), /demo missed twice/);
  f.frame(); assert.equal(f.stats().demoRuns, 2);
  f.demo(); assert.equal(f.stats().demoRuns, 3, 'An explicit retry starts a new failure allowance.');
});

test('spike demos verify physical support and stop after two misses', async () => {
  const f = await fixture(); f.select('spike'); f.demo(); f.frame();
  assert.equal(f.stats().supportChecks, 2);
  assert.equal(f.input.enabled, true);
  assert.match(f.status(), /demo missed twice/);
  f.setSupport(true); f.demo(); f.frame();
  assert.equal(f.stats().supportChecks, 3);
  assert.equal(f.input.enabled, true);
  assert.doesNotMatch(f.status(), /demo missed/);
});

test('context loss pauses simulation and rendering until restoration', async () => {
  const f = await fixture(); f.frame();
  f.scene.contextLost = true;
  f.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  assert.match(f.status(), /Graphics connection lost/);
  const before = f.stats(); f.frame();
  assert.equal(f.stats().steps, before.steps); assert.equal(f.stats().renders, before.renders);
  f.scene.contextLost = false; f.canvas.dispatchEvent(new Event('webglcontextrestored'));
  f.frame(); assert.ok(f.stats().renders > before.renders);
  assert.doesNotMatch(f.status(), /Graphics connection lost/);
  f.window.dispatchEvent(new Event('resize'));
  assert.ok(f.stats().resizedInput > 0);
});

test('startup shows separate model and WebAssembly failure messages', async () => {
  const wasm = await fixture({ physicsError: true }); assert.match(wasm.status(), /physics engine \(WebAssembly\)/);
  const model = await fixture({ sceneError: true }); assert.match(model.status(), /download the model file tama.stl/);
});

test('model loading starts while physics initialization is pending', async () => {
  let release: () => void = () => {};
  const physicsGate = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture({ physicsGate });
  assert.equal(f.ready(), false);
  assert.equal(f.status(), 'Loading model: 50%');
  release();
  for (let tick = 0; tick < 10; tick++) await Promise.resolve();
  assert.equal(f.ready(), true);
});
