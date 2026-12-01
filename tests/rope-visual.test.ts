import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { RopeVisual } from '../src/rope-visual';
import { CupSequence } from '../src/cup-sequence';
import { createPhysics, BALL_ANCHOR, BALL_RADIUS, KEN_ANCHOR } from '../src/physics';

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

test('slack string excludes the ball while keeping its attachment and length exact', () => {
  const rope = new RopeVisual();
  const center = new Vector3(0.04, 0.45, 0);
  const radius = 0.03004;
  const a = new Vector3(-0.03, 0.42, -0.008);
  const b = center.clone().add(new Vector3(0, 0.02959385, 0));
  for (let tick = 0; tick < 600; tick++) {
    center.x = 0.04 + Math.sin(Math.min(tick, 180) / 30) * 0.02;
    b.copy(center).add(new Vector3(0, 0.02959385, 0));
    const points = rope.update(a, b, 1 / 120, center, radius);
    assert.ok(points[0].distanceTo(a) < 1e-12);
    assert.ok(points.at(-1)!.distanceTo(b) < 1e-12);
    for (const point of points.slice(1, -1)) assert.ok(point.distanceTo(center) >= radius - 1e-10);
    assert.ok(length(points) <= 0.400000001, `Displayed length: ${length(points)}`);
  }
});

test('visual rope stays outside the tama during physical Around the world catches', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(false);
    const demo = new CupSequence(physics);
    const rope = new RopeVisual();
    for (let tick = 0; tick < 1000 && !demo.failed; tick++) {
      demo.advance(); physics.step();
      const pose = physics.sample(1);
      const center = pose.ballPosition;
      const a = KEN_ANCHOR.clone().applyQuaternion(pose.kenRotation).add(pose.kenPosition);
      const b = BALL_ANCHOR.clone().applyQuaternion(pose.ballRotation).add(center);
      const points = rope.update(a, b, 1 / 120, center, BALL_RADIUS);
      assert.ok(points[0].distanceTo(a) < 1e-12);
      assert.ok(points.at(-1)!.distanceTo(b) < 1e-12);
      assert.ok(length(points) <= 0.400000001, `Tick ${tick} length ${length(points)}`);
      for (const point of points.slice(1, -1)) assert.ok(point.distanceTo(center) >= BALL_RADIUS - 1e-10);
    }
    assert.equal(demo.finished, true);
  } finally { physics.dispose(); }
});

test('antipodal rope wrapping stays outside the ball on every world axis', () => {
  const center = new Vector3(0, 0.5, 0);
  const radius = 0.03004;
  for (const axis of [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]) {
    for (const direction of [-1, 1]) {
      const rope = new RopeVisual();
      const a = center.clone().addScaledVector(axis, direction * 0.4);
      const b = center.clone().addScaledVector(axis, -direction * 0.02959385);
      const points = rope.update(a, b, 0, center, radius);
      assert.ok(points[0].distanceTo(a) < 1e-12);
      assert.ok(points.at(-1)!.distanceTo(b) < 1e-12);
      for (const point of points.slice(1, -1)) {
        assert.ok(point.distanceTo(center) >= radius - 1e-10, `Rope cut through ball along ${axis.toArray()}`);
      }
    }
  }
});

test('a taut rope wraps continuously around the ball when its attachment faces away from the ken', () => {
  const center = new Vector3(0, 0.5, 0), b = new Vector3(0, 0.52959385, 0);
  for (const separation of [0.398, 0.4]) {
    const rope = new RopeVisual();
    const a = b.clone().add(new Vector3(0, -separation, 0));
    const points = rope.update(a, b, 0, center, 0.03004);
    assert.ok(points[0].distanceTo(a) < 1e-12);
    assert.ok(points.at(-1)!.distanceTo(b) < 1e-12);
    for (const point of points.slice(1, -1)) assert.ok(point.distanceTo(center) >= 0.03004 - 1e-10);
    // No stretch of cord may collapse onto one end: every link stays short.
    for (let i = 1; i < points.length; i++) {
      assert.ok(points[i].distanceTo(points[i - 1]) < 0.03, `Link ${i} spans ${points[i].distanceTo(points[i - 1])} m`);
    }
    assert.ok(length(points) <= separation + Math.PI * 0.03004, `Displayed length ${length(points)}`);
  }
});
