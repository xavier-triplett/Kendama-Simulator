import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { GripInput, PRESET_ROTATION_SPEED_MULTIPLIER } from '../src/input';
import { MAX_GRIP_ANGULAR_SPEED } from '../src/grip-motion';
import type { KendamaPhysics } from '../src/physics';

function withInputFixture(run: (fixture: ReturnType<typeof inputFixture>) => void) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const events = new EventTarget();
  Object.defineProperty(globalThis, 'window', { value: events, configurable: true });
  try { run(inputFixture(events)); }
  finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
}

function inputFixture(events: EventTarget) {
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
  let projectionScale = 0.001;
  const depths: (number | undefined)[] = [];
  const input = new GripInput(element as HTMLElement, physics as KendamaPhysics,
    (x, y, depth) => { depths.push(depth); return new Vector3(x * projectionScale, y * projectionScale, depth); },
    () => {}, () => { intents++; });
  const dispatch = (target: EventTarget, type: string, properties: object = {}) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, properties);
    target.dispatchEvent(event);
    return event;
  };
  const key = (type: 'keydown' | 'keyup', code: string, modifiers: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat', boolean>> = {}) =>
    dispatch(events, type, { code, repeat: false, shiftKey: false, ...modifiers });
  const pointer = (type: string, x: number, y: number, button = 0, shiftKey = false, pointerId = 1) =>
    dispatch(element, type, { pointerId, button, clientX: x, clientY: y, shiftKey });
  const wheel = (deltaY: number) => dispatch(element, 'wheel', { deltaY });
  const step = (count = 1) => { for (let tick = 0; tick < count; tick++) input.step(1 / 120); };
  const pose = () => [...physics.target.toArray(), physics.targetAngle, physics.targetPitch, physics.targetYaw];
  return { input, physics, key, pointer, wheel, step, pose, captured, depths,
    setProjectionScale: (scale: number) => { projectionScale = scale; },
    blur: () => dispatch(events, 'blur'), focus: () => dispatch(events, 'focus'), intents: () => intents };
}

for (const eventType of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  test(`${eventType} from another pointer preserves the active drag`, () => withInputFixture(f => {
    f.pointer('pointerdown', 0, 0);
    f.pointer('pointermove', 1000, 200);
    f.step();
    const previous = f.physics.target.clone();
    f.pointer(eventType, 0, 0, 0, false, 2);
    assert.equal(f.captured.has(1), true);
    f.step();
    assert.ok(f.physics.target.x > previous.x && f.physics.target.y > previous.y);
  }));

  for (const mode of ['translation', 'shift roll', 'spatial rotation', 'planar rotation']) {
    test(`${eventType} stops queued ${mode}`, () => withInputFixture(f => {
      const button = mode.endsWith('rotation') ? 2 : 0;
      const shift = mode === 'shift roll';
      if (mode === 'planar rotation') {
        f.physics.spatial = false;
        f.physics.target.z = 0;
        f.input.sync();
      }
      f.pointer('pointerdown', 0, 0, button, shift);
      f.pointer('pointermove', 1000, 200, button, shift);
      f.step();
      const released = f.pose();
      f.pointer(eventType, 1000, 200, button, shift);
      f.step(120);
      assert.deepEqual(f.pose(), released);
      assert.equal(f.captured.size, 0);
    }));
  }
}

test('releasing a translation drag preserves held keyboard rotation', () => withInputFixture(f => {
  f.pointer('pointerdown', 0, 0);
  f.pointer('pointermove', 1000, 200);
  f.key('keydown', 'ArrowLeft');
  f.step();
  const position = f.physics.target.clone();
  const angle = f.physics.targetAngle;
  f.pointer('pointerup', 1000, 200);
  f.step(20);
  assert.deepEqual(f.physics.target.toArray(), position.toArray());
  assert.ok(f.physics.targetAngle > angle);
}));

test('WASD stays available for receiver presets and never translates the grip', () => withInputFixture(f => {
  const original = f.pose();
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) {
    assert.equal(f.key('keydown', code).defaultPrevented, false);
    f.step(20);
    f.key('keyup', code);
  }
  assert.deepEqual(f.pose(), original);
  assert.equal(f.intents(), 0);
}));

test('disabled input cannot take over a demonstration', () => withInputFixture(f => {
  const original = f.pose();
  f.input.setEnabled(false);
  f.pointer('pointerdown', 0, 0);
  f.pointer('pointermove', 200, -200);
  f.key('keydown', 'ArrowLeft');
  f.key('keydown', 'KeyR');
  assert.equal(f.wheel(100).defaultPrevented, true);
  f.input.orientTo(Math.PI / 2);
  f.step(120);
  assert.deepEqual(f.pose(), original);
  assert.equal(f.captured.size, 0);
  assert.equal(f.intents(), 0);

  f.input.setEnabled(true);
  f.pointer('pointerdown', 0, 0);
  f.pointer('pointermove', 100, 50);
  f.step(20);
  assert.notDeepEqual(f.pose(), original);
}));

for (const shiftKey of [false, true]) {
  test(`arrow rotation axes combine and stop immediately${shiftKey ? ' with Shift' : ''}`, () => withInputFixture(f => {
    const codes = shiftKey ? ['ArrowRight', 'ArrowDown'] : ['ArrowLeft', 'ArrowDown'];
    for (const code of codes) assert.equal(f.key('keydown', code, { shiftKey }).defaultPrevented, true);
    f.step(20);
    assert.deepEqual(f.physics.target.toArray(), [0, 0.45, 0.2]);
    assert.ok(f.physics.targetPitch > 0, 'Up/down arrows must control pitch alongside the other rotation axis.');
    if (shiftKey) {
      assert.ok(f.physics.targetYaw > 0);
      assert.equal(f.physics.targetAngle, 0, 'Shift + Right must yaw without rolling.');
    } else {
      assert.ok(f.physics.targetAngle > 0);
      assert.equal(f.physics.targetYaw, 0);
    }
    const released = f.pose();
    for (const code of codes) f.key('keyup', code, { shiftKey });
    f.step(120);
    assert.deepEqual(f.pose(), released, 'Released keys must not leave the hand following an old target.');
  }));
}

test('pressing and releasing Shift reroutes held arrows without drifting along their old axes', () => withInputFixture(f => {
  f.key('keydown', 'ArrowLeft');
  f.step(12);
  const rolled = f.physics.targetAngle;
  assert.ok(rolled > 0);
  const intentions = f.intents();
  f.key('keydown', 'ShiftLeft', { shiftKey: true });
  assert.equal(f.intents(), intentions, 'Shift itself must not claim new movement intent.');
  f.step(12);
  assert.equal(f.physics.targetAngle, rolled, 'Switching to yaw must stop the queued roll immediately.');
  const yaw = f.physics.targetYaw;
  assert.ok(yaw < 0);
  f.key('keyup', 'ShiftLeft');
  f.step(12);
  assert.equal(f.physics.targetYaw, yaw, 'Releasing Shift must stop the queued yaw immediately.');
  assert.ok(f.physics.targetAngle > rolled);
  f.key('keyup', 'ArrowLeft');
  const stopped = f.pose();
  f.step(120);
  assert.deepEqual(f.pose(), stopped);
}));

test('Shift by itself leaves the current pose and demonstration intent untouched', () => withInputFixture(f => {
  const original = f.pose();
  for (const code of ['ShiftLeft', 'ShiftRight']) {
    f.key('keydown', code, { shiftKey: true });
    f.step(30);
    f.key('keyup', code);
    f.step(30);
  }
  assert.deepEqual(f.pose(), original);
  assert.equal(f.intents(), 0);
}));

test('window blur releases pointer capture and clears keyboard movement', () => withInputFixture(f => {
  f.pointer('pointerdown', 0, 0);
  f.pointer('pointermove', 100, 50);
  f.key('keydown', 'ArrowRight', { shiftKey: true });
  f.step(5);
  f.blur();
  assert.equal(f.captured.size, 0);
  const stopped = f.pose();
  const intentions = f.intents();
  f.pointer('pointermove', 300, 300);
  f.step(120);
  assert.deepEqual(f.pose(), stopped);
  assert.equal(f.intents(), intentions, 'An unfocused control must not take over a demonstration.');
  f.focus();
  f.step(30);
  assert.deepEqual(f.pose(), stopped, 'Focus return must not revive held keys or stale drag input.');
  f.key('keydown', 'ArrowLeft');
  f.step(12);
  assert.ok(f.physics.targetAngle > stopped[3], 'A new unmodified arrow press must roll after focus returns.');
  assert.deepEqual(f.physics.target.toArray(), stopped.slice(0, 3));
}));

test('reset clears held modified controls and starts fresh movement from the reset pose', () => withInputFixture(f => {
  f.key('keydown', 'ArrowRight', { shiftKey: true });
  f.step(20);
  f.key('keydown', 'KeyR', { shiftKey: true });
  f.step(60);
  assert.deepEqual(f.pose(), [0, 0.45, 0, 0, 0, 0], 'Reset must clear every queued translation and rotation.');
  f.key('keydown', 'ArrowLeft');
  f.step(12);
  assert.ok(f.physics.targetAngle > 0);
  assert.deepEqual(f.physics.target.toArray(), [0, 0.45, 0]);
  assert.equal(f.physics.target.z, 0);
  assert.equal(f.physics.targetYaw, 0);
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

test('planar practice ignores spatial arrow modifiers and maps right drag to roll', () => withInputFixture(f => {
  f.physics.spatial = false;
  f.physics.target.z = 0;
  f.input.sync();
  f.key('keydown', 'ArrowDown', { shiftKey: true });
  f.key('keydown', 'ArrowRight', { shiftKey: true });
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
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'ArrowLeft', 'ArrowUp', 'KeyD', 'KeyR']) {
      const event = f.key('keydown', code, { [modifier]: true });
      assert.equal(event.defaultPrevented, false, `${modifier} + ${code} must remain available to the browser.`);
      f.step(2);
      assert.deepEqual(f.pose(), original, 'A browser shortcut must not move or reset the ken.');
      f.key('keyup', code, { [modifier]: true });
    }
  }
  assert.equal(f.intents(), 0, 'Browser shortcuts must not take over a running demonstration.');
}));

test('pointer translation keeps the scale captured at drag start', () => withInputFixture(f => {
  f.pointer('pointerdown', 0, 0);
  f.setProjectionScale(0.004);
  f.pointer('pointermove', 100, 50);
  f.step(120);
  assert.deepEqual(f.physics.target.toArray(), [0.1, 0.5, 0.2],
    'Camera projection changes during a drag must not change its world scale.');
}));

test('receiver shortcuts take the shortest route at triple angular speed', () => withInputFixture(f => {
  const position = f.physics.target.clone();
  f.physics.targetAngle = -Math.PI / 2;
  f.input.sync();
  f.input.orientTo(Math.PI);
  f.step();
  const firstTurn = f.physics.targetAngle + Math.PI / 2;
  assert.ok(firstTurn < 0, 'Big cup to base cup must turn 90° along the shorter negative route.');
  assert.ok(Math.abs(firstTurn) * 120 >= MAX_GRIP_ANGULAR_SPEED * PRESET_ROTATION_SPEED_MULTIPLIER - 1e-8);
  f.step(180);
  assert.deepEqual(f.physics.target.toArray(), position.toArray());
  assert.ok(Math.abs(f.physics.targetAngle + Math.PI) < 1e-7);
  assert.ok(Math.abs(f.physics.targetPitch) < 1e-7);
  assert.ok(Math.abs(f.physics.targetYaw) < 1e-7);
  assert.equal(f.intents(), 1);
}));

test('resize rebases an active drag without moving the grip and uses the new projection scale', () => withInputFixture(f => {
  f.pointer('pointerdown', 0, 0);
  f.pointer('pointermove', 100, 50);
  f.step(120);
  const before = f.pose();
  f.setProjectionScale(0.004);
  f.input.resize();
  assert.deepEqual(f.pose(), before);
  f.step(120);
  assert.deepEqual(f.pose(), before, 'Resize must keep the commanded grip target.');
  f.pointer('pointermove', 125, 75);
  f.step(120);
  assert.ok(Math.abs(f.physics.target.x - (before[0] + 0.1)) < 1e-10);
  assert.ok(Math.abs(f.physics.target.y - (before[1] + 0.1)) < 1e-10);
}));

test('resize during a moving drag keeps the grip velocity continuous', () => withInputFixture(f => {
  f.pointer('pointerdown', 0, 0);
  f.pointer('pointermove', 200, 0);
  f.step(3);
  const previous = f.physics.target.x;
  f.step();
  const speed = (f.physics.target.x - previous) * 120;
  f.input.resize();
  const beforeStep = f.physics.target.x;
  f.step();
  const nextSpeed = (f.physics.target.x - beforeStep) * 120;
  assert.ok(speed > 0.1, 'The grip must still be moving when the viewport changes.');
  assert.ok(Math.abs(nextSpeed - speed) <= 60 / 120 + 1e-9,
    'A viewport change must not stop the hand faster than its acceleration limit.');
}));

