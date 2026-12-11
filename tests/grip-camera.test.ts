import assert from 'node:assert/strict';
import test from 'node:test';
import { Frustum, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { createPhysics, STEP } from '../src/physics';
import { GripMotion } from '../src/grip-motion';
import { GripCamera, PLAY_ZOOM } from '../src/grip-camera';
import { BALL_ANCHOR, BALL_RADIUS, KEN_ANCHOR, ROPE_LENGTH } from '../src/cord-geometry';

const reach = BALL_ANCHOR.length() + BALL_RADIUS + KEN_ANCHOR.length() + ROPE_LENGTH;

test('play starts close, holds steady during spins, and can return to the full swing', async () => {
  const physics = await createPhysics(1.3644);
  try {
    physics.setSpatialMode(true);
    const view = new GripCamera(PLAY_ZOOM);
    const camera = new PerspectiveCamera(36, 1, 0.01, 20);
    const start = physics.target.clone();
    const grip = new GripMotion();
    grip.reset(start, 0);
    view.resize(camera, 1536, 960);
    view.follow(camera, start, 0);
    const initial = camera.zoom;
    const frame = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const ball = new Vector3().copy(physics.ball.translation());
    const frustum = new Frustum().setFromProjectionMatrix(frame);
    assert.ok(frustum.planes.every(plane => plane.distanceToPoint(ball) >= BALL_RADIUS));
    for (let tick = 0; tick < 480; tick++) {
      const t = 5 * Math.PI * tick * STEP;
      grip.target.set(0.15 * (Math.cos(t) - 1), start.y + 0.15 * Math.sin(t), 0);
      grip.advance(STEP);
      view.follow(camera, grip.position, STEP);
      assert.ok(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).equals(frame));
    }
    view.adjustZoom(camera, 1);
    assert.ok(camera.zoom > initial);
    view.adjustZoom(camera, -1);
    assert.ok(Math.abs(camera.zoom - initial) < 1e-9);
    view.adjustZoom(camera, 0);
    assert.ok(initial / camera.zoom >= 1.39);
    const full = camera.zoom;
    view.resize(camera, 1280, 720);
    assert.equal(camera.zoom, full);
  } finally { physics.dispose(); }
});
for (const [width, height] of [[1536, 960], [390, 844], [568, 360]]) {
  test(`fast orbits stay in view without camera bob at ${width} by ${height}`, () => {
    const camera = new PerspectiveCamera(36, 1, 0.01, 20);
    const view = new GripCamera();
    view.resize(camera, width, height);
    const grip = new Vector3(0, 1.3644, 0);
    view.follow(camera, grip, 0);
    const start = camera.matrixWorld.clone();
    const vertical = width < 600 ? Math.max(0.2, 1 - 290 / height) : 1;
    for (let i = 0; i < 720; i++) {
      const phase = i * 0.26;
      grip.set(0.035 * Math.cos(phase), 1.3644 + 0.035 * Math.sin(phase), 0);
      view.follow(camera, grip, 1 / 60);
      assert.deepEqual(camera.matrixWorld, start);
      const tip = new Vector3(Math.cos(phase) * Math.sin(i / 120), Math.sin(phase),
        Math.cos(phase) * Math.cos(i / 120)).multiplyScalar(reach).add(grip).project(camera);
      assert.ok(Math.abs(tip.x) <= 1 && Math.abs(tip.y) <= vertical);
    }
    const zoom = camera.zoom;
    grip.set(0.8, 2, 0.3);
    view.follow(camera, grip, 1 / 60);
    assert.ok(camera.position.x > 0.4);
    for (let i = 0; i < 1500; i++) {
      const tip = new Vector3().setFromSphericalCoords(reach, Math.acos(1 - i / 750), i * 2.4).add(grip).project(camera);
      assert.ok(Math.abs(tip.x) <= 1 && Math.abs(tip.y) <= vertical);
    }
    view.reset();
    grip.set(0, 1.3644, 0);
    view.follow(camera, grip, 0);
    assert.deepEqual(camera.matrixWorld, start);
    assert.equal(camera.zoom, zoom);
  });
}

test('the whirling hand gesture leaves the background stationary throughout ten revolutions', () => {
  const camera = new PerspectiveCamera(36, 1, 0.01, 20);
  const view = new GripCamera();
  const grip = new GripMotion();
  const start = new Vector3(0, 1.3644, 0);
  grip.reset(start, 0);
  view.resize(camera, 1536, 960);
  view.follow(camera, start, 0);
  const background = camera.matrixWorld.clone();
  for (let i = 0; i < 480; i++) {
    const phase = 5 * Math.PI * i / 120;
    grip.target.set(0.15 * (Math.cos(phase) - 1), start.y + 0.15 * Math.sin(phase), 0);
    grip.advance(1 / 120);
    view.follow(camera, grip.position, 1 / 120);
    assert.deepEqual(camera.matrixWorld, background);
  }
});

for (const spatial of [false, true]) {
  test(`close framing fits the spinning ball in ${spatial ? '3D' : 'plane'} without changing the view`, async () => {
    const physics = await createPhysics(1.3644);
    try {
      physics.setSpatialMode(spatial);
      const camera = new PerspectiveCamera(36, 1, 0.01, 20);
      const view = new GripCamera();
      const grip = new GripMotion();
      const start = physics.target.clone();
      grip.reset(start, 0);
      view.resize(camera, 1536, 960);
      view.follow(camera, start, 0);
      // At grip depth the 60 mm ball should span at least 53 pixels on
      // this display. The preceding framing rendered it at about 51.
      const edge = start.clone();
      edge.x += 2 * BALL_RADIUS;
      assert.ok((edge.project(camera).x - start.clone().project(camera).x) * 1536 / 2 >= 53);
      const frame = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const frustum = new Frustum().setFromProjectionMatrix(frame);
      const center = new Vector3();
      const current = new Matrix4();
      for (let tick = 0; tick < 720; tick++) {
        const phase = 5 * Math.PI * Math.min(tick * STEP, 4);
        grip.target.set(0.15 * (Math.cos(phase) - 1), start.y + 0.15 * Math.sin(phase), 0);
        grip.advance(STEP);
        physics.target.copy(grip.position);
        physics.step();
        view.follow(camera, grip.position, STEP);
        assert.ok(current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).equals(frame));
        center.copy(physics.ball.translation());
        assert.ok(frustum.planes.every(plane => plane.distanceToPoint(center) >= BALL_RADIUS),
          `Ball clipped at tick ${tick}`);
      }
    } finally { physics.dispose(); }
  });
}
