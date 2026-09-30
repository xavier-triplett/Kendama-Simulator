import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { hasKenContact } from './contact-helpers';
import { BALL_ANCHOR, BALL_RADIUS, CUP_RIM, KEN_ANCHOR, createPhysics, ROPE_LENGTH } from '../src/physics';

test('the string has a hard maximum length and the ball stays in the control plane', async () => {
  const physics = await createPhysics();
  try {
    let maximum = 0;
    for (let tick = 0; tick < 1200; tick++) {
      const phase = Math.floor(tick / 18) % 4;
      physics.target.set(phase < 2 ? -0.2 : 0.2, phase % 2 ? 0.68 : 0.24, 0);
      physics.targetAngle = phase < 2 ? -0.45 : 0.45;
      physics.step();
      maximum = Math.max(maximum, physics.ropeDistance());
      assert.equal(physics.ball.translation().z, 0);
      assert.equal(physics.ken.translation().z, 0);
      assert.equal(physics.ball.rotation().x, 0);
      assert.equal(physics.ball.rotation().y, 0);
      for (const alpha of [0.25, 0.5, 0.75]) {
        const pose = physics.sample(alpha);
        const kenEnd = KEN_ANCHOR.clone().applyQuaternion(pose.kenRotation).add(pose.kenPosition);
        const ballEnd = BALL_ANCHOR.clone().applyQuaternion(pose.ballRotation).add(pose.ballPosition);
        assert.ok(kenEnd.distanceTo(ballEnd) <= ROPE_LENGTH + 1e-6, 'Render interpolation must preserve maximum string length.');
        assert.equal(pose.ballPosition.z, 0);
      }
    }
    assert.ok(maximum <= ROPE_LENGTH + 1e-6, `String stretched to ${maximum} m`);
  } finally { physics.dispose(); }
});

test('recorded cup practice movement lofts the hanging ball into solid ken contact without attaching it', async () => {
  const physics = await createPhysics();
  // This fixture contains only pointer target X/Y and grip angle, one per fixed tick.
  // Cup practice starts from the same stationary hanging pose as the player reset.
  // Replay only moves the held ken; it never places, steers, or applies forces to the ball.
  physics.reset();
  const path: number[][] = JSON.parse(readFileSync(new URL('./cup-catch-path.json', import.meta.url), 'utf8'));
  const startingHeight = physics.ball.translation().y;
  let highest = startingHeight;
  let solidContact = false;
  let finalContact = false;
  let consecutiveContactTicks = 0;
  try {
    for (const [x, y, angle] of path) {
      physics.target.set(x, y, 0);
      physics.targetAngle = angle;
      physics.step();
      highest = Math.max(highest, physics.ball.translation().y);
      finalContact = false;
      assert.equal(physics.world.impulseJoints.len(), 1, 'No attachment may be created during the demonstration.');
      finalContact = hasKenContact(physics);
      solidContact ||= finalContact;
      consecutiveContactTicks = finalContact ? consecutiveContactTicks + 1 : 0;
    }
    assert.ok(highest > startingHeight + 0.4, 'Grip movement must physically loft the hanging ball.');
    assert.ok(solidContact, 'The ball must hit solid ken geometry.');
    assert.ok(consecutiveContactTicks >= 60, 'The cup must support the ball through persistent contact for the last half-second of the demonstration.');
    // The final grip is rotated -90 degrees, so the big cup points upward.
    // Confirm that persistent contact is inside that bowl, not elsewhere on the ken.
    const ball = physics.ball.translation();
    const ken = physics.ken.translation();
    const aboveRim = ball.y - (ken.y - CUP_RIM.x);
    assert.ok(Math.abs(ball.x - (ken.x + CUP_RIM.y)) < 0.003, 'The ball must finish centered over the big cup.');
    assert.ok(aboveRim > BALL_RADIUS * 0.6 && aboveRim < BALL_RADIUS, 'The ball must sit inside the big cup rim.');
    assert.ok(Math.hypot(...Object.values(physics.ball.linvel())) < 0.02, 'The supported ball must finish at rest.');
    assert.equal(physics.world.impulseJoints.len(), 1);
    physics.world.impulseJoints.forEach(joint => {
      assert.notEqual(joint.type(), RAPIER.JointType.Fixed, 'Physical contact must never create a fixed attachment.');
      assert.equal(joint.contactsEnabled(), true);
    });
  } finally { physics.dispose(); }
});

test('the ball collides with the shaft and cannot pass through the ken', async () => {
  const physics = await createPhysics();
  try {
    physics.ball.setTranslation({ x: -0.075, y: 0.400, z: 0 }, true);
    physics.ball.setLinvel({ x: 1.2, y: 0, z: 0 }, true);
    let contact = false;
    let minimumXVelocity = Infinity;
    for (let tick = 0; tick < 14; tick++) {
      physics.step();
      minimumXVelocity = Math.min(minimumXVelocity, physics.ball.linvel().x);
      contact ||= physics.lastStepHadKenContact || hasKenContact(physics);
      assert.ok(physics.ball.translation().x < physics.ken.translation().x, 'The ball must remain on the impact side.');
    }
    assert.ok(contact, 'The rigid body solver must report actual solid contact.');
    assert.ok(minimumXVelocity < 0, 'The shaft must reverse the incoming ball velocity.');
    assert.equal(physics.world.impulseJoints.len(), 1, 'A shaft impact must not attach the ball.');
  } finally { physics.dispose(); }
});

test('plane practice lets a ball perched on the rounded ken roll off as it would in 3D', async () => {
  const physics = await createPhysics(0.45 + 0.9144);
  try {
    physics.setSpatialMode(false);
    physics.reset(-Math.PI / 2);
    const ken = physics.ken.translation();
    physics.ball.setTranslation({ x: ken.x - 0.06, y: ken.y + 0.13, z: 0 }, true);
    let restingTicks = 0, leftAfter = -1;
    for (let tick = 0; tick < 480 && leftAfter < 0; tick++) {
      physics.step();
      const speed = Math.hypot(physics.ball.linvel().x, physics.ball.linvel().y);
      if (physics.touchingKen() && speed < 0.03) restingTicks++;
      if (restingTicks > 12 && physics.ball.translation().y < ken.y - 0.1) leftAfter = tick;
    }
    assert.ok(restingTicks > 12, 'The ball must first come to rest on the ken.');
    assert.ok(leftAfter > 0, 'A ball on a rounded ridge must not balance there indefinitely.');
    assert.equal(physics.world.impulseJoints.len(), 1);
  } finally { physics.dispose(); }
});

test('the cup practice replay keeps catching after idle, reset, contact, and arbitrary play without attachments', async () => {
  const physics = await createPhysics();
  const path: number[][] = JSON.parse(readFileSync(new URL('./cup-catch-path.json', import.meta.url), 'utf8'));
  const replay = (context: string) => {
    physics.reset();
    let consecutiveContactTicks = 0;
    for (const [x, y, angle] of path) {
      physics.target.set(x, y, 0);
      physics.targetAngle = angle;
      physics.step();
      consecutiveContactTicks = hasKenContact(physics) ? consecutiveContactTicks + 1 : 0;
    }
    assert.ok(consecutiveContactTicks >= 60, `${context}: the cup must support the ball for the final half-second.`);
    // The recorded input ending must not let the ball fall away or depend on a latch.
    for (let tick = 0; tick < 240; tick++) {
      physics.step();
      assert.ok(hasKenContact(physics), `${context}: physical cup support must continue after playback ends (tick ${tick}).`);
    }
    assert.equal(physics.world.impulseJoints.len(), 1);
    physics.world.impulseJoints.forEach(joint => assert.equal(joint.contactsEnabled(), true));
    for (const value of Object.values(physics.ball.translation())) assert.ok(Number.isFinite(value));
  };
  try {
    for (let tick = 0; tick < 600; tick++) physics.step();
    replay('after idle');
    replay('after a previous demonstration');
    physics.reset();
    replay('after player reset');
    for (let tick = 0; tick < 240; tick++) {
      physics.target.set(Math.sin(tick / 13) * 0.4, 0.5 + Math.cos(tick / 19) * 0.3, 0);
      physics.targetAngle = Math.sin(tick / 17);
      physics.step();
    }
    replay('after arbitrary play');
  } finally { physics.dispose(); }
});
