import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { hasKenContact } from './contact-helpers';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { BALL_ANCHOR, KEN_ANCHOR, ROPE_LENGTH, createPhysics, type KendamaPhysics } from '../src/physics';

const zero = new Vector3();
// Geometric resting position is used only to arrange controlled collision tests.
const cupRest = new Vector3(...DIM.bigCupRim).add(new Vector3(
  -Math.sqrt(DIM.ballRadius ** 2 - DIM.bigCupRadius ** 2), 0, 0));

function assertFreeContact(physics: KendamaPhysics) {
  assert.equal(physics.world.impulseJoints.len(), 1, 'Only the string joint may connect the bodies.');
  physics.world.impulseJoints.forEach(joint => {
    assert.notEqual(joint.type(), RAPIER.JointType.Fixed, 'Physical contact must never create a fixed attachment.');
    assert.equal(joint.contactsEnabled(), true, 'Ken and ball contacts must remain enabled.');
  });
  assert.equal(physics.ball.isDynamic(), true);
}

function localBall(physics: KendamaPhysics) {
  return new Vector3().copy(physics.ball.translation()).sub(physics.ken.translation())
    .applyQuaternion(new Quaternion().copy(physics.ken.rotation()).invert());
}

async function withPhysics(run: (physics: KendamaPhysics) => void) {
  const physics = await createPhysics();
  try { run(physics); } finally { physics.dispose(); }
}

function placeBall(physics: KendamaPhysics, local: Vector3, velocity = zero, rotation = new Quaternion()) {
  const kenRotation = new Quaternion().copy(physics.ken.rotation());
  physics.ball.setTranslation(local.clone().applyQuaternion(kenRotation).add(physics.ken.translation()), true);
  physics.ball.setRotation(rotation, true);
  physics.ball.setLinvel(velocity, true);
  physics.ball.setAngvel(zero, true);
}

function turnBigCupUp(physics: KendamaPhysics) {
  physics.targetAngle = -Math.PI / 2;
  physics.ken.setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -Math.PI / 2), true);
  physics.ken.setLinvel(zero, true);
  physics.ken.setAngvel(zero, true);
}

function drive(physics: KendamaPhysics, tick: number) {
  const phase = Math.floor(tick / 18) % 4;
  physics.target.set(phase < 2 ? -0.20 : 0.20, phase % 2 ? 0.68 : 0.24, 0);
  physics.targetAngle = phase < 2 ? -0.45 : 0.45;
  physics.step();
}

test('rope permits slack without pushing the ball to its maximum length', async () => {
  await withPhysics(physics => {
    physics.world.gravity = zero;
    const local = KEN_ANCHOR.clone().add(new Vector3(0.20, 0, 0)).sub(BALL_ANCHOR);
    placeBall(physics, local);
    const before = new Vector3().copy(physics.ball.translation());
    physics.step();
    assert.ok(new Vector3().copy(physics.ball.translation()).distanceTo(before) < 1e-6);
    assert.ok(physics.ropeDistance() < 0.21, 'A slack rope must not behave like a rigid rod.');
  });
});

test('taut rope stops outward travel while the player holds the ken still', async () => {
  await withPhysics(physics => {
    physics.world.gravity = zero;
    const local = KEN_ANCHOR.clone().add(new Vector3(ROPE_LENGTH, 0, 0)).sub(BALL_ANCHOR);
    placeBall(physics, local, new Vector3(2, 0, 0));
    physics.step();
    assert.ok(physics.ropeDistance() < ROPE_LENGTH + 0.005);
    assert.ok(physics.ball.linvel().x < 1.9, 'Tension must slow the outward-moving ball.');
    assert.equal(physics.ken.translation().x, physics.target.x, 'String tension cannot move the held ken.');
    assert.equal(physics.ken.linvel().x, 0);
  });
});

test('repeated strong grip flicks remain finite and preserve the string length', async () => {
  await withPhysics(physics => {
    let maximumDistance = 0;
    for (let tick = 0; tick < 1200; tick++) {
      drive(physics, tick);
      maximumDistance = Math.max(maximumDistance, physics.ropeDistance());
      for (const body of [physics.ken, physics.ball]) {
        for (const component of Object.values(body.translation())) assert.ok(Number.isFinite(component));
        for (const component of Object.values(body.linvel())) assert.ok(Number.isFinite(component));
      }
    }
    assert.ok(maximumDistance < ROPE_LENGTH + 0.02, `Rope stretched to ${maximumDistance} m.`);
  });
});

test('identical fixed-tick input replays produce identical body states', async () => {
  const first = await createPhysics();
  const second = await createPhysics();
  try {
    for (let tick = 0; tick < 720; tick++) { drive(first, tick); drive(second, tick); }
    const state = (physics: KendamaPhysics) => [physics.ken, physics.ball].map(body => ({
      translation: body.translation(), rotation: body.rotation(), velocity: body.linvel(), angularVelocity: body.angvel(),
    }));
    assert.deepEqual(state(first), state(second));
    assertFreeContact(first);
    assertFreeContact(second);
  } finally { first.dispose(); second.dispose(); }
});

test('a slow centered drop settles in the upward cup through persistent solid contact', async () => {
  await withPhysics(physics => {
    turnBigCupUp(physics);
    placeBall(physics, cupRest.clone().add(new Vector3(-0.015, 0, 0)), new Vector3(0, -0.1, 0));
    let contactTicks = 0;
    for (let tick = 0; tick < 240; tick++) {
      physics.step();
      assertFreeContact(physics);
      if (tick >= 180 && hasKenContact(physics)) contactTicks++;
    }
    assert.ok(contactTicks > 50, 'The cup must support the ball with persistent solver contact.');
    assert.ok(localBall(physics).distanceTo(cupRest) < 0.008, 'The ball must rest in the bowl.');
    assert.ok(new Vector3().copy(physics.ball.linvel()).length() < 0.04, 'The ball must settle without a fixed joint.');
  });
});

test('turning a supporting cup sideways lets the ball fall away without any release action', async () => {
  await withPhysics(physics => {
    turnBigCupUp(physics);
    placeBall(physics, cupRest.clone().add(new Vector3(-0.015, 0, 0)), new Vector3(0, -0.1, 0));
    for (let tick = 0; tick < 180; tick++) physics.step();
    assert.ok(hasKenContact(physics));
    const supportedHeight = physics.ball.translation().y;
    let separated = false;
    // A half-second smooth turn models a hand tilt; then hold for one second.
    for (let tick = 0; tick < 180; tick++) {
      const progress = Math.min(1, (tick + 1) / 60);
      const blend = progress * progress * (3 - 2 * progress);
      physics.targetAngle = -Math.PI / 2 * (1 - blend);
      physics.step();
      assertFreeContact(physics);
      if (!hasKenContact(physics) && localBall(physics).distanceTo(cupRest) > 0.05) separated = true;
    }
    assert.ok(separated, 'Gravity must remove the ball from the turned cup without a release command.');
    assert.ok(physics.ball.translation().y < supportedHeight - 0.1);
    assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
  });
});

test('a fast cup impact produces collision response without attaching the ball', async () => {
  await withPhysics(physics => {
    turnBigCupUp(physics);
    placeBall(physics, cupRest.clone().add(new Vector3(-0.010, 0, 0)), new Vector3(0, -3, 0));
    let contact = false;
    let maximumVerticalVelocity = -Infinity;
    for (let tick = 0; tick < 30; tick++) {
      physics.step();
      contact ||= hasKenContact(physics);
      maximumVerticalVelocity = Math.max(maximumVerticalVelocity, physics.ball.linvel().y);
      assertFreeContact(physics);
    }
    assert.ok(contact, 'The ball must strike solid cup geometry.');
    assert.ok(maximumVerticalVelocity > -1, 'The cup must oppose the incoming velocity.');
  });
});

test('a sideways pass retains free motion instead of snapping into the cup', async () => {
  await withPhysics(physics => {
    turnBigCupUp(physics);
    placeBall(physics, cupRest.clone().add(new Vector3(-0.015, 0, 0)), new Vector3(3, -0.1, 0));
    for (let tick = 0; tick < 12; tick++) {
      physics.step();
      assertFreeContact(physics);
    }
    assert.ok(localBall(physics).distanceTo(cupRest) > 0.1);
  });
});

test('a nearby ball is not attracted or snapped to the cup', async () => {
  await withPhysics(physics => {
    physics.world.gravity = zero;
    turnBigCupUp(physics);
    placeBall(physics, cupRest.clone().add(new Vector3(-0.015, 0, 0)));
    const before = new Vector3().copy(physics.ball.translation());
    physics.step();
    assert.ok(new Vector3().copy(physics.ball.translation()).distanceTo(before) < 1e-6);
    assert.equal(hasKenContact(physics), false);
    assertFreeContact(physics);
  });
});

test('a ball beside an unsupported sideways cup falls under gravity', async () => {
  await withPhysics(physics => {
    placeBall(physics, cupRest.clone());
    const before = physics.ball.translation().y;
    for (let tick = 0; tick < 30; tick++) {
      physics.step();
      assertFreeContact(physics);
    }
    assert.ok(physics.ball.translation().y < before - 0.05);
    assert.ok(localBall(physics).distanceTo(cupRest) > 0.05);
  });
});

test('spike contact keeps the ball dynamic and never adds an attachment joint', async () => {
  await withPhysics(physics => {
    placeBall(physics, new Vector3(0.004, DIM.spikeTipY + DIM.ballRadius + 0.012, 0), new Vector3(0, -0.12, 0));
    let contact = false;
    for (let tick = 0; tick < 120; tick++) {
      physics.step();
      contact ||= hasKenContact(physics);
      assertFreeContact(physics);
    }
    assert.ok(contact, 'The spike must participate in ordinary solid collision.');
  });
});

test('reset after cup contact preserves only the string and restores the initial pose', async () => {
  await withPhysics(physics => {
    const original = new Vector3().copy(physics.ball.translation());
    turnBigCupUp(physics);
    placeBall(physics, cupRest.clone().add(new Vector3(-0.015, 0, 0)), new Vector3(0, -0.1, 0));
    for (let tick = 0; tick < 180; tick++) physics.step();
    assert.ok(hasKenContact(physics));
    physics.reset();
    assertFreeContact(physics);
    assert.ok(new Vector3().copy(physics.ball.translation()).distanceTo(original) < 1e-8);
    assert.ok(Math.abs(physics.stringLength() - ROPE_LENGTH) < 1e-6);
    assert.equal(new Vector3().copy(physics.ball.linvel()).length(), 0);
  });
});


test('reset starts motionless below the ken and stays still until the grip moves', async () => {
  await withPhysics(physics => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        for (let tick = 0; tick < 120; tick++) drive(physics, tick);
        physics.reset();
      }
      const start = new Vector3().copy(physics.ball.translation());
      assert.ok(Math.abs(start.x - physics.ken.translation().x) < 1e-7);
      assert.ok(start.y < physics.ken.translation().y);
      assert.equal(new Vector3().copy(physics.ball.linvel()).length(), 0);
      assert.equal(new Vector3().copy(physics.ball.angvel()).length(), 0);
      // Kinematic velocity is derived from the next pose during the solver step;
      // reset must schedule an unchanged pose, regardless of prior movement.
      assert.ok(new Vector3().copy(physics.ken.nextTranslation()).distanceTo(physics.ken.translation()) < 1e-7);
      assert.ok(Math.abs(physics.stringLength() - ROPE_LENGTH) < 1e-6);
      for (const alpha of [0, 0.5, 1]) {
        assert.ok(physics.sample(alpha).ballPosition.distanceTo(start) < 1e-7,
          'Reset must also discard the previous rendered swing.');
      }
      for (let tick = 0; tick < 600; tick++) {
        physics.step();
        assert.ok(new Vector3().copy(physics.ball.translation()).distanceTo(start) < 0.0001,
          'An untouched reset must remain still within a tenth of a millimeter.');
        assert.ok(new Vector3().copy(physics.ball.linvel()).length() < 0.0002);
        assertFreeContact(physics);
      }
      physics.target.x += 0.15;
      for (let tick = 0; tick < 60; tick++) physics.step();
      assert.ok(new Vector3().copy(physics.ball.translation()).distanceTo(start) > 0.01,
        'The ball must respond freely as soon as the player moves the grip.');
    }
  });
});


test('ball impacts and sustained string tension cannot move an untouched ken', async () => {
  await withPhysics(physics => {
    const position = new Vector3().copy(physics.ken.translation());
    const rotation = new Quaternion().copy(physics.ken.rotation());
    // Swing a ball into the ken, then let the taut string pull on its anchor.
    physics.ball.setTranslation({ x: -0.075, y: 0.425, z: 0 }, true);
    physics.ball.setLinvel({ x: 1.2, y: 0, z: 0 }, true);
    let contacted = false;
    let tensionTicks = 0;
    for (let tick = 0; tick < 600; tick++) {
      physics.step();
      contacted ||= hasKenContact(physics);
      // The chord between the holes cuts through the crosspiece. Count
      // tension along the actual wrapped path, including the ball's arc.
      assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
      assert.ok(physics.stringLength() <= ROPE_LENGTH + 1e-6);
      if (physics.sample(1).stringLoaded && physics.stringLength() > ROPE_LENGTH - 0.0001) tensionTicks++;
      assert.ok(new Vector3().copy(physics.ken.translation()).distanceTo(position) < 1e-7);
      assert.ok(new Quaternion().copy(physics.ken.rotation()).angleTo(rotation) < 1e-7);
      assert.equal(new Vector3().copy(physics.ken.linvel()).length(), 0);
      const pose = physics.sample(0.5);
      assert.ok(pose.kenPosition.distanceTo(position) < 1e-7,
        'The render string correction must never move the held ken.');
    }
    assert.ok(contacted, 'The scenario must include solid ball-to-ken contact.');
    assert.ok(tensionTicks > 480, 'The scenario must include sustained string tension.');
  });
});

test('moving the held ken transfers motion to the ball through the string', async () => {
  await withPhysics(physics => {
    const start = new Vector3().copy(physics.ball.translation());
    for (let tick = 1; tick <= 60; tick++) {
      physics.target.set(0.15 * tick / 60, 0.45 + 0.1 * tick / 60, 0);
      physics.targetAngle = 0.2 * tick / 60;
      physics.step();
      assert.ok(new Vector3().copy(physics.ken.translation()).distanceTo(physics.target) < 1e-7);
      const expected = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), physics.targetAngle);
      assert.ok(new Quaternion().copy(physics.ken.rotation()).normalize().angleTo(expected) < 1e-6);
      assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 1e-6);
    }
    assert.ok(new Vector3().copy(physics.ball.translation()).distanceTo(start) > 0.05);
    assert.ok(new Vector3().copy(physics.ball.linvel()).length() > 0.05);
  });
});
