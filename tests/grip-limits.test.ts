import assert from 'node:assert/strict';
import test from 'node:test';
import { Euler, Quaternion, Vector3 } from 'three';
import { GripMotion, MAX_GRIP_ANGULAR_SPEED, MAX_GRIP_SPEED } from '../src/grip-motion';

function orientation(grip: GripMotion) {
  return new Quaternion().setFromEuler(new Euler(grip.pitch, grip.yaw, grip.angle, 'YXZ'));
}

for (const dt of [1 / 30, 1 / 60, 1 / 120, 1 / 240]) {
  test(`huge alternating cursor targets retain the total grip speed limit at ${1 / dt} Hz`, () => {
    const grip = new GripMotion();
    grip.reset(new Vector3(0, 0.45, 0), 0);
    let maximumSpeed = 0;
    for (let tick = 0; tick < 240; tick++) {
      const sign = Math.floor(tick / 17) % 2 ? -1 : 1;
      grip.target.set(sign * 100, sign * 50, -sign * 30);
      const previous = grip.position.clone();
      grip.advance(dt);
      const speed = grip.position.distanceTo(previous) / dt;
      assert.ok(speed <= MAX_GRIP_SPEED + 1e-8, `A diagonal target commanded ${speed} m/s.`);
      maximumSpeed = Math.max(maximumSpeed, speed);
    }
    assert.ok(maximumSpeed > MAX_GRIP_SPEED * 0.99, 'The test must exercise saturation rather than idle smoothing.');
  });
}

test('combined roll, pitch, and yaw commands bound actual 3D angular speed', () => {
  for (const dt of [1 / 60, 1 / 120]) {
    const grip = new GripMotion();
    grip.reset(new Vector3(), 0, 1.5, 0);
    for (let tick = 0; tick < 360; tick++) {
      const sign = Math.floor(tick / 41) % 2 ? -1 : 1;
      grip.targetAngle = sign * 100;
      grip.targetYaw = -sign * 100;
      grip.targetPitch = 1.5 + 0.2 * Math.sin(tick / 11);
      const previous = orientation(grip);
      grip.advance(dt);
      const speed = previous.angleTo(orientation(grip)) / dt;
      assert.ok(speed <= MAX_GRIP_ANGULAR_SPEED + 1e-5,
        `Combined input rotated the actual grip at ${speed} rad/s.`);
    }
  }
});

test('reset clears saturated movement and a stationary command stays exactly stationary', () => {
  const grip = new GripMotion();
  grip.reset(new Vector3(), 0);
  grip.target.set(100, -100, 100);
  grip.targetAngle = 100;
  grip.targetPitch = -100;
  grip.targetYaw = 100;
  for (let tick = 0; tick < 10; tick++) grip.advance(1 / 120);
  const position = new Vector3(0.13, 0.52, -0.2);
  grip.reset(position, 0.4, 1.2, -2);
  for (let tick = 0; tick < 240; tick++) grip.advance(1 / 120);
  assert.deepEqual(grip.position.toArray(), position.toArray());
  assert.deepEqual([grip.angle, grip.pitch, grip.yaw], [0.4, 1.2, -2]);
});

test('speed limits preserve continuous tracking of subpixel vertical motion and settle without creep', () => {
  const grip = new GripMotion();
  grip.reset(new Vector3(0, 0.45, 0), 0);
  const speed = 0.00005;
  let previous = grip.position.y;
  for (let tick = 1; tick <= 600; tick++) {
    grip.target.y = 0.45 + speed * tick / 120;
    grip.advance(1 / 120);
    assert.ok(grip.position.y >= previous && grip.position.y <= grip.target.y,
      'Tiny deliberate input must remain monotonic without overshoot.');
    assert.ok(grip.target.y - grip.position.y < 0.000003, 'The grip must track rather than discard subpixel movement.');
    assert.ok((grip.position.y - previous) * 120 < speed * 1.01, 'Slow motion must not be converted into abrupt steps.');
    previous = grip.position.y;
  }
  assert.ok(grip.position.y > 0.45024);
  for (let tick = 0; tick < 240; tick++) grip.advance(1 / 120);
  assert.equal(grip.position.y, grip.target.y);
  const stopped = grip.position.clone();
  grip.advance(0);
  grip.advance(-1);
  assert.deepEqual(grip.position.toArray(), stopped.toArray());
});
