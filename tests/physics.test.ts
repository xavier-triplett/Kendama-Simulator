import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { BALL_ANCHOR, CUP_SEAT, SPIKE_SEAT, KEN_ANCHOR, ROPE_LENGTH, createPhysics, type KendamaPhysics } from '../src/physics';

const zero = new Vector3();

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

test('taut rope stops outward travel and transfers force to the ken', async () => {
  await withPhysics(physics => {
    physics.world.gravity = zero;
    const local = KEN_ANCHOR.clone().add(new Vector3(ROPE_LENGTH, 0, 0)).sub(BALL_ANCHOR);
    placeBall(physics, local, new Vector3(2, 0, 0));
    physics.step();
    assert.ok(physics.ropeDistance() < ROPE_LENGTH + 0.005);
    assert.ok(physics.ball.linvel().x < 1.9, 'Tension must slow the outward-moving ball.');
    assert.ok(physics.ken.linvel().x > 0.01, 'The dynamic ken must react to string tension.');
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
    assert.equal(first.caught, second.caught);
  } finally { first.dispose(); second.dispose(); }
});

test('a slow centered drop catches on real cup contact and emits one event', async () => {
  await withPhysics(physics => {
    const catches: string[] = [];
    physics.onCatch = kind => catches.push(kind);
    turnBigCupUp(physics);
    placeBall(physics, CUP_SEAT.clone().add(new Vector3(-0.015, 0, 0)), new Vector3(0, -0.1, 0));
    for (let tick = 0; tick < 90; tick++) physics.step();
    assert.equal(physics.caught, 'cup');
    assert.deepEqual(catches, ['cup']);
    physics.release();
    assert.equal(physics.caught, null);
  });
});

test('a caught ball follows a moving grip, then resumes physical motion on release', async () => {
  await withPhysics(physics => {
    turnBigCupUp(physics);
    placeBall(physics, CUP_SEAT.clone().add(new Vector3(-0.015, 0, 0)), new Vector3(0, -0.1, 0));
    for (let tick = 0; tick < 45; tick++) physics.step();
    assert.equal(physics.caught, 'cup');

    physics.target.set(0.15, 0.55, 0);
    physics.targetAngle = 0;
    const localBall = () => new Vector3().copy(physics.ball.translation()).sub(physics.ken.translation())
      .applyQuaternion(new Quaternion().copy(physics.ken.rotation()).invert());
    const seat = CUP_SEAT;
    for (let tick = 0; tick < 120; tick++) {
      physics.step();
      assert.ok(localBall().distanceTo(seat) < 0.003, 'The caught ball must follow the ken while its grip moves and turns.');
    }
    assert.equal(physics.caught, 'cup');
    physics.release();
    for (let tick = 0; tick < 20; tick++) physics.step();
    assert.equal(physics.caught, null);
    assert.ok(localBall().distanceTo(seat) > 0.015, 'Releasing the joint must allow gravity to move the ball away from the sideways cup.');
    assert.ok(physics.ropeDistance() <= ROPE_LENGTH + 0.005);
  });
});

test('fast cup impact does not immediately become a successful catch', async () => {
  await withPhysics(physics => {
    turnBigCupUp(physics);
    placeBall(physics, CUP_SEAT.clone().add(new Vector3(-0.010, 0, 0)), new Vector3(0, -3, 0));
    for (let tick = 0; tick < 5; tick++) physics.step();
    assert.equal(physics.caught, null);
  });
});

test('passing through the cup region sideways does not score', async () => {
  await withPhysics(physics => {
    turnBigCupUp(physics);
    placeBall(physics, CUP_SEAT.clone().add(new Vector3(-0.015, 0, 0)), new Vector3(3, -0.1, 0));
    for (let tick = 0; tick < 8; tick++) physics.step();
    assert.equal(physics.caught, null);
  });
});

test('proximity above a cup cannot score without solid contact', async () => {
  await withPhysics(physics => {
    physics.world.gravity = zero;
    turnBigCupUp(physics);
    placeBall(physics, CUP_SEAT.clone().add(new Vector3(-0.015, 0, 0)));
    physics.step();
    assert.equal(physics.caught, null);
  });
});

test('a sideways cup does not catch a ball that overlaps its seat', async () => {
  await withPhysics(physics => {
    // With the ken upright, the big cup opens sideways along its local -X axis.
    placeBall(physics, CUP_SEAT.clone());
    for (let tick = 0; tick < 12; tick++) physics.step();
    assert.equal(physics.caught, null);
  });
});

test('slow spike entry catches only with the hole pointing toward the spike', async () => {
  await withPhysics(physics => {
    placeBall(physics, SPIKE_SEAT.clone().add(new Vector3(0, 0.015, 0)), new Vector3(0, -0.12, 0));
    for (let tick = 0; tick < 30; tick++) physics.step();
    assert.equal(physics.caught, 'spike');
  });
  await withPhysics(physics => {
    placeBall(physics, SPIKE_SEAT.clone().add(new Vector3(0, 0.015, 0)), new Vector3(0, -0.12, 0),
      new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI));
    for (let tick = 0; tick < 30; tick++) physics.step();
    assert.equal(physics.caught, null);
  });
});

test('reset releases catches and restores the initial reproducible pose', async () => {
  await withPhysics(physics => {
    const original = new Vector3().copy(physics.ball.translation());
    turnBigCupUp(physics);
    placeBall(physics, CUP_SEAT.clone().add(new Vector3(-0.015, 0, 0)), new Vector3(0, -0.1, 0));
    for (let tick = 0; tick < 30; tick++) physics.step();
    assert.equal(physics.caught, 'cup');
    physics.reset();
    assert.equal(physics.caught, null);
    assert.ok(new Vector3().copy(physics.ball.translation()).distanceTo(original) < 1e-8);
    assert.ok(Math.abs(physics.ropeDistance() - ROPE_LENGTH) < 1e-6);
    assert.ok(new Vector3().copy(physics.ball.linvel()).length() === 0);
  });
});
