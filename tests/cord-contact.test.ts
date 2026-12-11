import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { StrandContact } from '../src/strand-contact';
import { CORD_RADIUS, CORD_STEP, RopeVisual } from '../src/rope-visual';
import { BALL_ANCHOR, BALL_RADIUS, createPhysics } from '../src/physics';
import { fromPhysicsVector } from '../src/physics-units';
import { CORD_BALL_FRICTION, KNOT_MASS, KNOT_OFFSET, STRAND_FRICTION, TAMA_MASS } from '../src/materials';

const diameter = 2 * CORD_RADIUS;
const clone = (points: Vector3[]) => points.map(point => point.clone());
const center = (points: Vector3[]) => points.reduce((sum, point) => sum.add(point), new Vector3());
const near = (actual: number, expected: number, tolerance = 1e-10) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} vs ${expected}`);

function crossing(z: number, slide: number) {
  const points = [
    new Vector3(-0.02, 0, 0), new Vector3(-0.01, 0, 0), new Vector3(0.01, 0, 0),
    new Vector3(0, -0.01, z), new Vector3(0, 0.01, z), new Vector3(0, 0.02, z),
  ];
  const previous = clone(points);
  for (const p of previous.slice(3)) { p.z = 0.002; p.y -= slide; }
  const old = clone(previous);
  const before = clone(points);
  new StrandContact(diameter).solve(points, previous, old);
  assert.deepEqual(points[0], before[0]);
  assert.deepEqual(points.at(-1), before.at(-1));
  near(center(points).distanceTo(center(before)), 0);
  return { points, old, before };
}

test('a fast crossing cannot swap strand order between samples or create a rebound', () => {
  const { points, old } = crossing(-0.002, 0);
  near(points[3].z - points[1].z, diameter);
  near(points[3].z - old[3].z, points[1].z - old[1].z);
});

test('crossing friction arrests small slips, caps larger ones and vanishes in a near miss', () => {
  for (const slide of [0.00001, 0.0005, -0.0005]) {
    const { points, old } = crossing(0.001, slide);
    const relative = points[3].y - old[3].y - (points[1].y - old[1].y);
    near(relative, Math.sign(slide) * Math.max(0, Math.abs(slide) - STRAND_FRICTION * (diameter - 0.001)));
  }
  const { points, before } = crossing(0.0016, 0.0004);
  assert.deepEqual(points, before);
});

test('a sliding strand opposes spin, respects the friction cone and transfers torque through the surface', () => {
  for (const spin of [-1, 0, 1]) {
    const cord = new RopeVisual();
    const a = new Vector3(-0.2, 0.5, 0), b = new Vector3(0.2, 0.5, 0);
    const center = new Vector3(0, 0.5, -0.006);
    cord.update(a, b, 0, center);
    b.x -= 0.01;
    center.z += 0.0005;
    cord.advance(a, b, center, 0.005, undefined, new Vector3(), new Vector3(0, spin * 60 * CORD_STEP, 0));
    assert.ok(cord.impulse.z < 0);
    near(cord.impulse.x, spin * CORD_BALL_FRICTION * cord.impulse.z);
    near(cord.angularImpulse.y, 0.005 * cord.impulse.x);
    assert.ok(cord.angularImpulse.y * spin <= 0);
    cord.reset();
    near(cord.angularImpulse.length(), 0);
  }
});

test('the stopper shifts balance and inertia while preserving assembled weight and torque units', async () => {
  const p = await createPhysics();
  try {
    p.setSpatialMode(true);
    const com = new Vector3().copy(fromPhysicsVector(p.ball.raw.localCom()));
    near(p.ball.mass(), TAMA_MASS, 1e-8);
    near(com.length(), KNOT_OFFSET * KNOT_MASS / TAMA_MASS);
    near(com.angleTo(BALL_ANCHOR), 0, 1e-6);
    const axial = 0.4 * (TAMA_MASS - KNOT_MASS) * BALL_RADIUS ** 2;
    const transverse = axial + KNOT_MASS * (1 - KNOT_MASS / TAMA_MASS) * KNOT_OFFSET ** 2;
    near(p.ball.principalInertia().x, transverse);
    near(p.ball.principalInertia().y, axial);
    p.ball.applyTorqueImpulse(new Vector3(0, 0, transverse), true);
    near(p.ball.angvel().z, 1, 1e-5);
  } finally { p.dispose(); }
});
