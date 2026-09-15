import assert from 'node:assert/strict';
import test from 'node:test';
import { PadButtons, readPad } from '../src/controller';

function pad(axes: number[] = [0, 0, 0, 0], values: Record<number, number> = {},
  options: { id?: string; index?: number; mapping?: GamepadMappingType } = {}): Gamepad {
  return {
    axes, mapping: options.mapping ?? 'standard', id: options.id ?? 'Test controller', index: options.index ?? 0,
    buttons: Array.from({ length: 17 }, (_, index) => ({
      value: values[index] ?? 0, pressed: (values[index] ?? 0) > 0.5, touched: (values[index] ?? 0) > 0,
    })),
  } as Gamepad;
}

function assertIdle(axes: ReturnType<typeof readPad>) {
  assert.ok(Object.values(axes).every(value => value === 0), 'Idle controls must produce zero movement on every axis.');
}

function near(actual: number, expected: number) { assert.ok(Math.abs(actual - expected) < 1e-10); }

test('radial stick dead zones suppress idle drift while preserving tiny intentional input', () => {
  assertIdle(readPad(pad([0.09, -0.09, 0.09, 0.09]), true));
  assertIdle(readPad(pad([0.14, 0, 0, -0.14]), true));
  const tiny = readPad(pad([0.15, 0, 0, 0]), true);
  const larger = readPad(pad([0.20, 0, 0, 0]), true);
  assert.ok(tiny.x > 0 && tiny.x < 0.02, 'An intentional small deflection must move gently, without a binary jump.');
  assert.ok(larger.x > tiny.x);
  const diagonal = readPad(pad([0.3, 0.4, 0, 0]), true);
  const horizontal = readPad(pad([0.5, 0, 0, 0]), true);
  near(Math.hypot(diagonal.x, diagonal.z), horizontal.x);
  near(diagonal.x / diagonal.z, 0.3 / 0.4);
});

test('full diagonal sticks remain within the same speed budget as cardinal input', () => {
  const axes = readPad(pad([1, -1, -1, 1]), true);
  near(Math.hypot(axes.x, axes.z), 1);
  near(Math.hypot(axes.roll, axes.pitch), 1);
  assert.ok(axes.x > 0 && axes.z < 0 && axes.roll > 0 && axes.pitch > 0);
});

test('triggers, shoulders, and sticks map consistently between spatial and planar controls', () => {
  const input = pad([0, 1, 1, -1], { 4: 1, 6: 0.04, 7: 1 });
  const spatial = readPad(input, true);
  assert.equal(spatial.y, 1);
  assert.equal(spatial.z, 1);
  assert.equal(spatial.yaw, 1);
  assert.ok(spatial.roll < 0 && spatial.pitch < 0);
  const planar = readPad(input, false);
  assert.equal(planar.y, 0, 'The upward trigger and downward planar stick must cancel.');
  assert.equal(planar.z, 0);
  assert.equal(planar.pitch, 0);
  assert.equal(planar.yaw, 0);
  assert.equal(planar.roll, spatial.roll);
  assert.equal(readPad(pad([], { 6: 1 }), true).y, -1);
  assert.equal(readPad(pad([], { 5: 1 }), true).yaw, -1);
  assert.equal(readPad(pad([], { 6: 0.03, 7: 0.03 }), true).y, 0);
  assert.equal(readPad(pad([], { 6: 0.6, 7: 0.6 }), true).y, 0);
});

test('absent, partial, and nonstandard controllers produce safe idle axes', () => {
  assertIdle(readPad(null, true));
  assertIdle(readPad(pad([], {}, { mapping: '' }), true));
  assertIdle(readPad(pad([]), true));
});

test('controller actions fire on press edges and become eligible again after release', () => {
  const buttons = new PadButtons();
  assert.deepEqual(buttons.poll(pad([], { 0: 1, 3: 1 })), [0, 3]);
  assert.deepEqual(buttons.poll(pad([], { 0: 1, 3: 1 })), []);
  assert.deepEqual(buttons.poll(pad([], { 0: 1, 9: 1 })), [9]);
  assert.deepEqual(buttons.poll(pad()), []);
  assert.deepEqual(buttons.poll(pad([], { 3: 1 })), [3]);
});

test('disconnection and device changes clear held controller actions', () => {
  const buttons = new PadButtons();
  assert.deepEqual(buttons.poll(pad([], { 0: 1 })), [0]);
  assert.deepEqual(buttons.poll(null), []);
  assert.deepEqual(buttons.poll(pad([], { 0: 1 })), [0]);
  assert.deepEqual(buttons.poll(pad([], { 0: 1 }, { id: 'Another controller', index: 1 })), [0]);
  assert.deepEqual(buttons.poll(pad([], { 0: 1 }, { mapping: '' })), []);
  assert.deepEqual(buttons.poll(pad([], { 0: 1 })), [0]);
});
