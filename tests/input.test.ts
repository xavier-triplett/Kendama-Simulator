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
