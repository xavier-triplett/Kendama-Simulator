import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { GripInput } from '../src/input';
import type { KendamaPhysics } from '../src/physics';

function withInput(run: (fixture: ReturnType<typeof makeInput>) => void) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const windowEvents = new EventTarget();
  Object.defineProperty(globalThis, 'window', { value: windowEvents, configurable: true });
  try { run(makeInput(windowEvents)); }
  finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

function makeInput(windowEvents: EventTarget) {
  const element = new EventTarget();
  const capture = new Set<number>();
  Object.assign(element, {
    classList: { add() {}, remove() {} },
    setPointerCapture: (id: number) => capture.add(id),
    hasPointerCapture: (id: number) => capture.has(id),
    releasePointerCapture: (id: number) => capture.delete(id),
  });
  const physics = {
    target: new Vector3(0, 0.45, 0), targetAngle: 0,
    reset() { this.target.set(0, 0.45, 0); this.targetAngle = 0; },
  };
  const input = new GripInput(element as HTMLElement, physics as KendamaPhysics,
    (x, y) => new Vector3(x / 1000, y / 1000, 0), () => {});
  const dispatch = (target: EventTarget, type: string, values: object) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, values);
    target.dispatchEvent(event);
  };
  const pointer = (type: string, x: number, y: number, shiftKey = false) =>
    dispatch(element, type, { pointerId: 1, button: 0, clientX: x, clientY: y, shiftKey });
  const key = (code: string) => dispatch(windowEvents, 'keydown', { code, repeat: false });
  const wheel = (deltaY: number) => dispatch(element, 'wheel', { deltaY });
  const step = (count = 1) => { for (let tick = 0; tick < count; tick++) input.step(1 / 120); };
  return { input, physics, pointer, key, wheel, step, capture };
}

test('one-pixel vertical pointer input is spread over physics ticks without overshoot', () => withInput(({ physics, pointer, step }) => {
  pointer('pointerdown', 0, 0);
  pointer('pointermove', 0, 1);
  assert.equal(physics.target.y, 0.45, 'A pointer event must not teleport the kinematic target.');
  step();
  assert.ok(physics.target.y > 0.45 && physics.target.y < 0.451);
  let previous = physics.target.y;
  for (let tick = 0; tick < 90; tick++) {
    step();
    assert.ok(physics.target.y >= previous && physics.target.y <= 0.451);
    previous = physics.target.y;
  }
  assert.equal(physics.target.y, 0.451);
  pointer('pointermove', 0, 0);
  step();
  assert.ok(physics.target.y > 0.45 && physics.target.y < 0.451);
  step(90);
  assert.equal(physics.target.y, 0.45);
}));

test('R discards queued movement and terminates the old drag', () => withInput(({ physics, pointer, key, step, capture }) => {
  pointer('pointerdown', 0, 0);
  pointer('pointermove', 100, 100);
  step(2);
  key('KeyR');
  assert.equal(capture.size, 0);
  pointer('pointermove', 200, 200);
  step(90);
  assert.deepEqual(physics.target.toArray(), [0, 0.45, 0]);
  assert.equal(physics.targetAngle, 0);
}));

test('ball-reset synchronization stops queued motion while rebasing a held drag', () => withInput(({ input, physics, pointer, step }) => {
  pointer('pointerdown', 0, 0);
  pointer('pointermove', 0, 100);
  step(2);
  // Main calls sync immediately before resetting the ball on B.
  input.sync();
  const held = physics.target.clone();
  step(90);
  assert.deepEqual(physics.target.toArray(), held.toArray());
  pointer('pointermove', 0, 101);
  step(90);
  assert.ok(Math.abs(physics.target.y - held.y - 0.001) < 1e-10,
    'Continuing a held drag after B must use the current grip as its new origin.');
}));

test('wheel and tilt take over the final demo pose without replaying stale movement', () => withInput(({ input, physics, pointer, key, wheel, step }) => {
  pointer('pointerdown', 0, 0);
  pointer('pointermove', 100, 100);
  step(2);
  key('KeyD');
  physics.target.set(0.1, 0.6, 0);
  physics.targetAngle = -Math.PI / 2;
  input.sync();
  wheel(10);
  step(90);
  assert.deepEqual(physics.target.toArray(), [0.1, 0.6, 0]);
  assert.ok(Math.abs(physics.targetAngle - (-Math.PI / 2 - 0.03)) < 1e-10);
  pointer('pointerdown', 0, 0, true);
  pointer('pointermove', 10, 0, true);
  step(90);
  assert.deepEqual(physics.target.toArray(), [0.1, 0.6, 0]);
  assert.ok(Math.abs(physics.targetAngle - (-Math.PI / 2 - 0.11)) < 1e-10);
}));
