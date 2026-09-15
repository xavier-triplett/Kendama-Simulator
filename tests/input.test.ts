import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { GripInput } from '../src/input';
import type { KendamaPhysics } from '../src/physics';

test('D ends a held drag so old pointer motion cannot disrupt the demonstration landing', () => {
  const windowEvents = new EventTarget();
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { value: windowEvents, configurable: true });
  const element = new EventTarget();
  const captured = new Set<number>();
  const classes = new Set<string>();
  Object.assign(element, {
    classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) },
    setPointerCapture: (id: number) => captured.add(id),
    hasPointerCapture: (id: number) => captured.has(id),
    releasePointerCapture: (id: number) => captured.delete(id),
  });
  const physics = { target: new Vector3(), targetAngle: 0 };
  const dispatch = (target: EventTarget, type: string, properties: object) => {
    const event = new Event(type);
    Object.assign(event, properties);
    target.dispatchEvent(event);
  };
  try {
    const input = new GripInput(element as HTMLElement, physics as KendamaPhysics,
      (x, y) => new Vector3(x, y, 0), () => {});
    dispatch(element, 'pointerdown', { pointerId: 1, button: 0, clientX: 0, clientY: 0, shiftKey: false });
    dispatch(element, 'pointermove', { pointerId: 1, clientX: 0.2, clientY: 0.3 });
    for (let tick = 0; tick < 90; tick++) input.step(1 / 120);
    assert.equal(physics.target.x, 0.2, 'Drag must control the handle after the brief input smoothing.');
    dispatch(windowEvents, 'keydown', { code: 'KeyD', repeat: false });
    assert.equal(captured.size, 0, 'Demo start must relinquish the old drag capture.');
    assert.equal(classes.has('dragging'), false);
    // The demo has finished at its final grip target; an old held pointer moves.
    physics.target.set(0, 0.45, 0);
    dispatch(element, 'pointermove', { pointerId: 1, clientX: -0.5, clientY: 0.2 });
    for (let tick = 0; tick < 90; tick++) input.step(1 / 120);
    assert.deepEqual(physics.target.toArray(), [0, 0.45, 0]);
    // An intentional new drag can still take control normally.
    dispatch(element, 'pointerdown', { pointerId: 2, button: 0, clientX: 0, clientY: 0, shiftKey: false });
    dispatch(element, 'pointermove', { pointerId: 2, clientX: 0.1, clientY: 0.1 });
    for (let tick = 0; tick < 90; tick++) input.step(1 / 120);
    assert.equal(physics.target.x, 0.1);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

function withInputFixture(run: (fixture: ReturnType<typeof inputFixture>) => void) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const events = new EventTarget();
  let pads: Gamepad[] = [];
  Object.defineProperty(globalThis, 'window', { value: events, configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => pads }, configurable: true });
  try { run(inputFixture(events, (next: Gamepad[]) => { pads = next; })); }
  finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
}

function inputFixture(events: EventTarget, setPads: (pads: Gamepad[]) => void) {
  const element = new EventTarget();
  const captured = new Set<number>();
  Object.assign(element, {
    classList: { add() {}, remove() {} },
    setPointerCapture: (id: number) => captured.add(id),
    hasPointerCapture: (id: number) => captured.has(id),
    releasePointerCapture: (id: number) => captured.delete(id),
  });
  const physics = {
    target: new Vector3(0, 0.45, 0.2), targetAngle: 0, targetPitch: 0, targetYaw: 0, spatial: true,
    reset() { this.target.set(0, 0.45, 0); this.targetAngle = this.targetPitch = this.targetYaw = 0; },
  };
  let intents = 0;
  const depths: (number | undefined)[] = [];
  const input = new GripInput(element as HTMLElement, physics as KendamaPhysics,
    (x, y, depth) => { depths.push(depth); return new Vector3(x / 1000, y / 1000, depth); },
    () => {}, () => { intents++; });
  const dispatch = (target: EventTarget, type: string, properties: object = {}) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, properties);
    target.dispatchEvent(event);
    return event;
  };
  const key = (type: 'keydown' | 'keyup', code: string, modifiers: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) =>
    dispatch(events, type, { code, repeat: false, ...modifiers });
  const pointer = (type: string, x: number, y: number, button = 0, shiftKey = false) =>
    dispatch(element, type, { pointerId: 1, button, clientX: x, clientY: y, shiftKey });
  const step = (count = 1) => { for (let tick = 0; tick < count; tick++) input.step(1 / 120); };
  const pose = () => [...physics.target.toArray(), physics.targetAngle, physics.targetPitch, physics.targetYaw];
  return { input, physics, key, pointer, step, pose, captured, depths, setPads,
    blur: () => dispatch(events, 'blur'), focus: () => dispatch(events, 'focus'), intents: () => intents };
}

test('releasing movement and rotation keys immediately discards their queued path', () => withInputFixture(f => {
  const codes = ['ArrowRight', 'KeyS', 'KeyQ', 'KeyK', 'KeyL'];
  for (const code of codes) assert.equal(f.key('keydown', code).defaultPrevented, true);
  f.step(45);
  assert.ok(f.physics.target.x > 0 && f.physics.target.z > 0.2);
  assert.ok(f.physics.targetAngle > 0 && f.physics.targetPitch > 0 && f.physics.targetYaw > 0);
  const released = f.pose();
  for (const code of codes) f.key('keyup', code);
  f.step(120);
  assert.deepEqual(f.pose(), released, 'A released key must not leave the hand following an old target.');
}));

test('window blur releases pointer capture and clears keyboard and controller movement', () => withInputFixture(f => {
  f.pointer('pointerdown', 0, 0);
  f.pointer('pointermove', 100, 50);
  f.key('keydown', 'ArrowRight');
  f.setPads([{
    connected: true, mapping: 'standard', index: 0, id: 'Test pad', axes: [1, 0, 0, 0], buttons: [],
  } as unknown as Gamepad]);
  f.input.pollGamepad();
  f.step(5);
  f.blur();
  assert.equal(f.captured.size, 0);
  const stopped = f.pose();
  const intentions = f.intents();
  f.input.pollGamepad();
  f.pointer('pointermove', 300, 300);
  f.step(120);
  assert.deepEqual(f.pose(), stopped);
  assert.equal(f.input.controllerConnected, false);
  assert.equal(f.intents(), intentions, 'An unfocused controller must not take control of a demonstration.');
  f.setPads([]);
  f.focus();
  f.step(30);
  assert.deepEqual(f.pose(), stopped, 'Focus return must not revive held keys or stale drag input.');
}));

test('D cancels held keys and an intentional new key resumes from the demonstration pose', () => withInputFixture(f => {
  f.key('keydown', 'ArrowRight');
  f.key('keydown', 'KeyS');
  f.step(12);
  f.key('keydown', 'KeyD');
  f.physics.target.set(-0.2, 0.65, -0.1);
  f.physics.targetAngle = 0.3;
  f.physics.targetPitch = -0.2;
  f.physics.targetYaw = 0.7;
  const demo = f.pose();
  f.step(90);
  assert.deepEqual(f.pose(), demo, 'Old held keys must not disturb the demo path.');
  const intentions = f.intents();
  f.key('keydown', 'ArrowLeft');
  assert.equal(f.intents(), intentions + 1, 'Fresh keyboard intent must notify the demo controller.');
  f.step();
  assert.ok(f.physics.target.x < -0.2 && f.physics.target.x > -0.225);
  assert.equal(f.physics.target.y, 0.65);
  assert.equal(f.physics.target.z, -0.1);
  assert.equal(f.physics.targetPitch, -0.2);
  assert.equal(f.physics.targetYaw, 0.7);
}));

test('pointer translation uses the current depth and right drag controls pitch and yaw separately', () => withInputFixture(f => {
  f.pointer('pointerdown', 0, 0);
  f.pointer('pointermove', 100, 50);
  f.step(120);
  assert.deepEqual(f.physics.target.toArray(), [0.1, 0.5, 0.2]);
  assert.ok(f.depths.every(depth => depth === 0.2), 'Pointer projection must receive the current 3D grip depth.');
  f.pointer('pointerup', 100, 50);
  const position = f.physics.target.clone();
  f.pointer('pointerdown', 100, 50, 2);
  f.pointer('pointermove', 200, 100, 2);
  f.step(180);
  assert.deepEqual(f.physics.target.toArray(), position.toArray());
  assert.equal(f.physics.targetAngle, 0);
  assert.equal(f.physics.targetPitch, 0.4);
  assert.equal(f.physics.targetYaw, 0.8);
}));

test('planar practice ignores depth keys and maps right drag to roll', () => withInputFixture(f => {
  f.physics.spatial = false;
  f.physics.target.z = 0;
  f.input.sync();
  f.key('keydown', 'KeyS');
  f.key('keydown', 'KeyK');
  f.key('keydown', 'KeyL');
  f.step(60);
  assert.equal(f.physics.target.z, 0);
  assert.equal(f.physics.targetPitch, 0);
  assert.equal(f.physics.targetYaw, 0);
  f.pointer('pointerdown', 0, 0, 2);
  f.pointer('pointermove', 100, 50, 2);
  f.step(120);
  assert.equal(f.physics.targetAngle, -0.8);
  assert.equal(f.physics.targetPitch, 0);
  assert.equal(f.physics.targetYaw, 0);
}));

test('browser shortcuts with Ctrl, Meta, or Alt are not consumed as game controls', () => withInputFixture(f => {
  f.physics.target.set(0.15, 0.55, -0.25);
  f.physics.targetAngle = 0.2;
  f.physics.targetPitch = 0.3;
  f.physics.targetYaw = -0.4;
  f.input.sync();
  const original = f.pose();
  for (const modifier of ['ctrlKey', 'metaKey', 'altKey'] as const) {
    for (const code of ['KeyW', 'KeyL', 'KeyS', 'ArrowLeft', 'KeyD', 'KeyR']) {
      const event = f.key('keydown', code, { [modifier]: true });
      assert.equal(event.defaultPrevented, false, `${modifier} + ${code} must remain available to the browser.`);
      f.step(2);
      assert.deepEqual(f.pose(), original, 'A browser shortcut must not move or reset the ken.');
      f.key('keyup', code, { [modifier]: true });
    }
  }
  assert.equal(f.intents(), 0, 'Browser shortcuts must not take over a running demonstration.');
}));

for (const [key, sign] of [['KeyW', -1], ['KeyS', 1]] as const) {
  test(`${key} depth movement combines with right-drag rotation and releases only its own axis`, () => withInputFixture(f => {
    f.pointer('pointerdown', 0, 0, 2);
    f.pointer('pointermove', 50, 25, 2);
    f.key('keydown', key);
    f.step(30);
    assert.ok((f.physics.target.z - 0.2) * sign > 0.01, 'The held depth key must move the ken.');
    assert.ok(f.physics.targetPitch > 0.1 && f.physics.targetYaw > 0.2,
      'Depth input must not overwrite the simultaneous mouse rotation target.');
    assert.equal(f.physics.target.x, 0);
    assert.equal(f.physics.target.y, 0.45);
    const releasedDepth = f.physics.target.z;
    f.key('keyup', key);
    f.step(180);
    assert.equal(f.physics.target.z, releasedDepth, 'Releasing the depth key must stop depth motion without a queued path.');
    assert.equal(f.physics.targetPitch, 0.2);
    assert.equal(f.physics.targetYaw, 0.4);
    f.pointer('pointermove', 75, 50, 2);
    f.step(180);
    assert.equal(f.physics.target.z, releasedDepth, 'The still-held mouse drag must preserve the new depth.');
    assert.equal(f.physics.targetPitch, 0.4);
    assert.equal(f.physics.targetYaw, 0.6);
  }));
}
