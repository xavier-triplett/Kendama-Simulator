import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { RopeVisual } from '../src/rope-visual';

function length(points: readonly Vector3[]): number {
  return points.slice(1).reduce((total, point, i) => total + point.distanceTo(points[i]), 0);
}

test('visual string keeps exact anchors and bounded length through erratic movement and stops', () => {
  const rope = new RopeVisual();
  const a = new Vector3(), b = new Vector3();
  let maximumLength = 0;
  for (let tick = 0; tick < 1800; tick++) {
    const t = Math.min(tick, 600) / 120;
    a.set(Math.sin(t * 7) * 0.12, 0.45 + Math.sin(t * 5) * 0.15, -0.008);
    const angle = t * 9, distance = 0.02 + 0.379 * (0.5 + 0.5 * Math.sin(t * 3));
    b.copy(a).add(new Vector3(Math.sin(angle) * distance, -Math.cos(angle) * distance, 0.008));
    const points = rope.update(a, b, 1 / 120);
    assert.ok(points[0].distanceTo(a) < 1e-12);
    assert.ok(points.at(-1)!.distanceTo(b) < 1e-12);
    points.forEach(p => assert.ok(Number.isFinite(p.lengthSq())));
    maximumLength = Math.max(maximumLength, length(points));
  }
  assert.ok(maximumLength <= 0.400000001, `Maximum displayed length: ${maximumLength}`);
});

test('tiny slack changes do not instantly bow a vertical string sideways', () => {
  const rope = new RopeVisual();
  const a = new Vector3(0, 0.5, 0), b = new Vector3(0, 0.1, 0);
  const before = rope.update(a, b, 0).map(p => p.clone());
  b.y += 0.0001;
  const after = rope.update(a, b, 1 / 120);
  const maximumDisplacement = Math.max(...after.map((p, i) => p.distanceTo(before[i])));
  assert.ok(maximumDisplacement < 0.001, `100 µm endpoint motion moved a node ${maximumDisplacement} m`);
  assert.ok(Math.max(...after.map(p => Math.abs(p.x))) < 0.0001);
});

test('slack string retains motion when its endpoints stop, then dissipates it', () => {
  const rope = new RopeVisual();
  const a = new Vector3(-0.06, 0.5, 0), b = new Vector3(0.06, 0.4, 0);
  for (let i = 0; i < 180; i++) rope.update(a, b, 1 / 120);
  for (let i = 0; i < 30; i++) {
    a.x += 0.003; b.x += 0.003;
    rope.update(a, b, 1 / 120);
  }
  let before = rope.points.map(p => p.clone());
  const early = rope.update(a, b, 1 / 120);
  const initialMotion = Math.max(...early.map((p, i) => p.distanceTo(before[i])));
  assert.ok(initialMotion > 0.0001, `String should retain motion: ${initialMotion}`);
  for (let i = 0; i < 1200; i++) rope.update(a, b, 1 / 120);
  before = rope.points.map(p => p.clone());
  const late = rope.update(a, b, 1 / 120);
  const settledMotion = Math.max(...late.map((p, i) => p.distanceTo(before[i])));
  assert.ok(settledMotion < initialMotion * 0.1, `${initialMotion} -> ${settledMotion}`);
});

test('visual simulation follows the same linear input at 30 and 144 Hz', () => {
  function run(hz: number) {
    const rope = new RopeVisual();
    const a = new Vector3(-0.06, 0.5, 0), b = new Vector3(0.06, 0.4, 0);
    rope.update(a, b, 0);
    for (let i = 1; i <= hz * 2; i++) {
      a.x = -0.06 + i / hz * 0.03; b.x = 0.06 + i / hz * 0.03;
      rope.update(a, b, 1 / hz);
    }
    return rope.points;
  }
  const slow = run(30), fast = run(144);
  assert.ok(Math.max(...slow.map((p, i) => p.distanceTo(fast[i]))) < 1e-8);
});

test('reset clears previous string motion and floor prevents sag below the ground', () => {
  const rope = new RopeVisual();
  for (let i = 0; i < 100; i++) rope.update(new Vector3(i / 1000, 0.3, 0), new Vector3(0, 0.1, 0), 1 / 120);
  rope.reset();
  const a = new Vector3(0, 0.15, 0), b = new Vector3(0, -0.25, 0);
  const reset = rope.update(a, b, 0);
  reset.forEach((p, i) => assert.ok(p.distanceTo(a.clone().lerp(b, i / 24)) < 1e-12));
  a.set(-0.02, -0.22, 0); b.set(0.02, -0.25, 0);
  for (let i = 0; i < 300; i++) {
    const points = rope.update(a, b, 1 / 120);
    assert.ok(points.every(p => p.y >= -0.319250001));
    assert.ok(length(points) <= 0.400000001);
  }
});
