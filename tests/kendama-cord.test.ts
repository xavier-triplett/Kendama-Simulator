import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { KendamaCord } from '../src/kendama-cord';
import { GripMotion } from '../src/grip-motion';
import { BALL_RADIUS, BALL_ANCHOR, KEN_ANCHOR, ROPE_LENGTH, STEP, createPhysics } from '../src/physics';
import { CORD_STEP, ROPE_RINGS, RopeVisual } from '../src/rope-visual';
import { TAMA_MASS } from '../src/materials';

const rings = () => Array.from({ length: ROPE_RINGS }, () => new Vector3());

test('a ball crossing a loose strand between samples exchanges the incident normal momentum', () => {
  const cord = new RopeVisual();
  const a = new Vector3(-0.2, 0.5, 0), b = new Vector3(0.2, 0.5, 0);
  // Start straight. A small probe crosses just the central mass, ending
  // completely outside it. Match its fall to the freely falling strand.
  const center = new Vector3(0, 0.5, -0.01);
  // Initialize an unwrapped straight line before introducing the probe.
  cord.update(a, b, 0, center);
  b.x -= 0.01;
  center.set(0, 0.5 - 9.81 * CORD_STEP ** 2, 0.01);
  cord.advance(a, b, center, 0.005);
  const mass = 0.00075 * ROPE_LENGTH / 24;
  const expected = -(0.02 / CORD_STEP) / (1 / TAMA_MASS + 1 / mass);
  assert.ok(Math.abs(cord.impulse.z - expected) < 1e-10);
  assert.ok(Math.hypot(cord.impulse.x, cord.impulse.y) < 1e-10);
  cord.reset();
  assert.equal(cord.impulse.length(), 0);
});

test('a narrow obstacle displaces the inside of a loose link even when neither node hits it', () => {
  const cord = new RopeVisual();
  const a = new Vector3(-0.2, 0.5, 0), b = new Vector3(0.2, 0.5, 0);
  cord.update(a, b, 0);
  b.x -= 0.01;
  const midpoint = ROPE_LENGTH / 48;
  const points = cord.advance(a, b, undefined, 0, {
    loaded: false, bends: [],
    clear(point) {
      if (Math.abs(point.x - midpoint) < 0.002) point.z = Math.max(point.z, 0.002);
    },
  });
  assert.ok(points[12].x < midpoint - 0.002 && points[13].x > midpoint + 0.002);
  assert.ok((points[12].z + points[13].z) / 2 >= 0.00199);
});

test('a fast 3D shake keeps the drawn cord on the ball surface and preserves its length', async () => {
  const physics = await createPhysics(1.3644);
  try {
    physics.setSpatialMode(true);
    const cord = physics.cord;
    const grip = new GripMotion();
    grip.reset(physics.target, 0);
    const course = rings();
    const middle = new Vector3();
    let slack = 0, taut = 0, collisions = 0;
    const advance = cord.advance.bind(cord);
    const before = new Vector3();
    cord.advance = (simulation, start) => {
      before.copy(simulation.ball.linvel());
      advance(simulation, start);
    };
    for (let tick = 0; tick < 360; tick++) {
      const event = Math.floor(tick / 11);
      grip.target.set(0.23 * Math.sin(event * 2.41), physics.resetHeight + 0.23 * Math.cos(event * 1.17),
        0.08 * Math.sin(event * 0.9));
      grip.targetAngle = 0.6 * Math.sin(event * 0.83);
      grip.advance(STEP);
      physics.target.copy(grip.position);
      physics.targetAngle = grip.angle;
      physics.step();
      if (cord.impulse.length() > 1e-6) {
        const change = new Vector3().copy(physics.ball.linvel()).sub(before).multiplyScalar(TAMA_MASS);
        assert.ok(change.distanceTo(cord.impulse) < 1e-7);
        collisions++;
      }
      for (const alpha of [0.375, 1]) {
        const pose = physics.sample(alpha);
        if (pose.stringLoaded) taut++; else slack++;
        cord.sample(physics, pose, alpha, course);
        const a = KEN_ANCHOR.clone().applyQuaternion(pose.kenRotation).add(pose.kenPosition);
        const b = BALL_ANCHOR.clone().applyQuaternion(pose.ballRotation).add(pose.ballPosition);
        assert.ok(course[0].distanceTo(a) < 1e-10 && course.at(-1)!.distanceTo(b) < 1e-10);
        let length = 0;
        for (let i = 1; i < course.length; i++) {
          length += course[i].distanceTo(course[i - 1]);
          middle.lerpVectors(course[i - 1], course[i], 0.5);
          assert.ok(middle.distanceTo(pose.ballPosition) >= BALL_RADIUS - 0.0005, `Cut into ball at tick ${tick}, ring ${i}`);
        }
        assert.ok(Math.abs(length - ROPE_LENGTH) < 0.005, `Drawn length ${length} at tick ${tick}`);
      }
      assert.ok(physics.stringLength() <= ROPE_LENGTH + 1e-6);
    }
    assert.ok(slack > 60 && taut > 60);
    assert.ok(collisions > 0, 'A loose strand should strike the moving ball during this shake.');
  } finally { physics.dispose(); }
});

test('drawing extra frames never changes the subsequent motion of a slack cord', async () => {
  const physics = await createPhysics(1);
  try {
    const sparse = new KendamaCord(), frequent = new KendamaCord();
    const a = rings(), b = rings();
    physics.ball.setTranslation(new Vector3(0.16, 0.85, 0), true);
    physics.ball.setLinvel(new Vector3(0, 1.5, 0), true);
    for (let tick = 0; tick < 40; tick++) {
      physics.step();
      sparse.advance(physics);
      frequent.advance(physics);
      for (const alpha of [0, 0.15, 0.75, 1]) frequent.sample(physics, physics.sample(alpha), alpha, a);
    }
    const pose = physics.sample(0.6);
    assert.equal(pose.stringLoaded, false);
    frequent.sample(physics, pose, 0.6, a);
    sparse.sample(physics, pose, 0.6, b);
    assert.deepEqual(a, b);
  } finally { physics.dispose(); }
});
