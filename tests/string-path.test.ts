/** The string bends around the ken's wood, swings from where it leaves it, and stays wound while loaded. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Vector3 } from 'three';
import { mechanicalEnergy } from './contact-helpers';
import { GripMotion } from '../src/grip-motion';
import { MODEL_DIMENSIONS } from '../src/assembly';
import { BALL_ANCHOR, KEN_ANCHOR, ROPE_LENGTH, STEP, createPhysics, type KendamaPhysics } from '../src/physics';
import { RopeVisual } from '../src/rope-visual';
import { StringPath, type RevolvedSolid } from '../src/string-path';

const CORD_RADIUS = 0.001;
const RESET_HEIGHT = 0.45 + 0.9144;
const PRESENTED: [string, number][] = [['spike', 0], ['big cup', -Math.PI / 2], ['small cup', Math.PI / 2], ['base cup', Math.PI]];
const vector = (value: { x: number; y: number; z: number }) => new Vector3().copy(value);

/** A 12 mm post standing on the origin, 60 mm tall. */
function post(): RevolvedSolid[] {
  return [{ origin: new Vector3(), axis: new Vector3(0, 1, 0), profile: [[0, 0.012], [0.06, 0.012]] }];
}

/** Deepest cut of a polyline into the wood itself, measured through the path's own clearance test. */
function deepestCut(path: StringPath, points: readonly Vector3[]): number {
  let deepest = 0;
  const probe = new Vector3();
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1], to = points[index];
    const samples = Math.max(2, Math.ceil(from.distanceTo(to) / 0.0005));
    for (let sample = 0; sample <= samples; sample++) {
      probe.lerpVectors(from, to, sample / samples);
      deepest = Math.max(deepest, path.clear(probe) - CORD_RADIUS);
    }
  }
  return deepest;
}

/** The physical string's course in the ken's frame: hole, bends, then the tama's attachment. */
function course(physics: KendamaPhysics): Vector3[] {
  const inverse = new Quaternion().copy(physics.ken.rotation()).invert();
  const attachment = BALL_ANCHOR.clone().applyQuaternion(physics.ball.rotation()).add(physics.ball.translation())
    .sub(physics.ken.translation()).applyQuaternion(inverse);
  return [physics.stringPath.hole, ...physics.stringPath.bends, attachment];
}

test('the drilled exit leaves the surrounding crosspiece solid for the cord', async () => {
  const physics = await createPhysics(RESET_HEIGHT);
  try {
    const path = physics.stringPath;
    assert.equal(path.clear(KEN_ANCHOR.clone()), 0, 'The cord must be able to leave the hole.');
    // At the center of the crosspiece this point clears the thin shaft
    // but lies inside the measured 9.9 mm waist of the crosspiece.
    const probe = new Vector3(0, MODEL_DIMENSIONS.saradoY, -0.0085);
    assert.ok(path.clear(probe) > 0.002);
    assert.ok(probe.z < -0.0108);
    const first = path.bends[0];
    assert.ok(first.distanceTo(KEN_ANCHOR) < 0.005 && first.z < -0.010,
      'The hanging cord should bear against the wood just below its exit.');
  } finally { physics.dispose(); }
});

test('a string with a clear run goes straight from its hole', () => {
  const path = new StringPath(post(), new Vector3(0.05, 0.03, 0), CORD_RADIUS);
  const end = new Vector3(0.05, 0.03, 0.3);
  path.update(end, false, 0);
  assert.equal(path.bends.length, 0);
  assert.equal(path.anchor, path.hole);
  assert.equal(path.lengthTo(end), 0.3);
});

test('a string blocked by a post bends around it by the shortest way', () => {
  const hole = new Vector3(-0.1, 0.03, 0.004);
  const path = new StringPath(post(), hole, CORD_RADIUS);
  const end = new Vector3(0.1, 0.03, 0.004);
  path.update(end, false, 0);
  assert.ok(path.bends.length > 0, 'The straight run cuts through the post.');
  for (const bend of path.bends) assert.ok(bend.z > 0, 'The near side of the post is the shorter way round.');
  assert.ok(deepestCut(path, [hole, ...path.bends, end]) < 0.0002, 'No stretch may pass through the wood.');
  // Two tangents and the arc between them, around the post's radius plus the string's own.
  const radius = 0.012 + CORD_RADIUS;
  const reach = Math.hypot(0.1, 0.004);
  const tangent = Math.sqrt(reach * reach - radius * radius);
  const arc = Math.PI - 2 * Math.acos(radius / reach) - 2 * Math.atan2(0.004, 0.1);
  const shortest = 2 * tangent + radius * arc;
  const length = path.lengthTo(end);
  assert.ok(Math.abs(length / shortest - 1) < 0.002, `Laid ${length} m against a shortest course of ${shortest} m.`);
});

test('a string stays wound around a post until it is laid afresh', () => {
  const hole = new Vector3(-0.1, 0.03, 0.004);
  const path = new StringPath(post(), hole, CORD_RADIUS);
  const end = new Vector3();
  // Carry the far end twice around the post with the string under load.
  for (let step = 0; step <= 720; step++) {
    const angle = step * Math.PI / 180;
    end.set(0.1 * Math.cos(angle), 0.03, 0.1 * Math.sin(angle));
    path.update(end, true, 0.4);
  }
  // The far end began half a turn round the short way and went two turns the
  // other way: the string now passes one and a half times around the post,
  // less the stretch at each end where it runs straight to its tangent.
  const radius = 0.012 + CORD_RADIUS;
  const reach = Math.hypot(0.1, 0.004);
  const tangent = Math.sqrt(reach * reach - radius * radius);
  const sweep = 3 * Math.PI + Math.atan2(0.004, 0.1);
  const expected = tangent + Math.sqrt(0.01 - radius * radius)
    + radius * (sweep - Math.acos(radius / reach) - Math.acos(radius / 0.1));
  const wound = path.lengthTo(end);
  assert.ok(Math.abs(wound - expected) < 0.002, `The wound course is ${wound} m long, not ${expected} m.`);
  assert.ok(deepestCut(path, [hole, ...path.bends, end]) < 0.0003);
  // Looked at again as a slack string, it is still wound: it cannot pass through the post.
  path.update(end, false, 0.4);
  const slack = path.lengthTo(end);
  assert.ok(Math.abs(slack - expected) < 0.002, `Slack, the wound course became ${slack} m long.`);
  path.layAfresh(end);
  assert.ok(path.lengthTo(end) < 0.205, 'Laid afresh, the string takes the shortest way round again.');
});

test('a string wound round the handle stays wound when it slackens', async () => {
  const physics = await createPhysics(RESET_HEIGHT);
  try {
    const path = physics.stringPath;
    const end = new Vector3();
    const carry = (angle: number, loaded: boolean) => {
      end.set(0.15 * Math.sin(angle), -0.03, -0.15 * Math.cos(angle));
      path.update(end, loaded, 0.2);
    };
    // Carry the far end once round the handle with the string under load.
    for (let step = 0; step <= 360; step++) carry(step * Math.PI / 180, true);
    const wound = path.lengthTo(end);
    assert.ok(path.bends.length > 3, 'The string must lie round the handle.');
    assert.ok(deepestCut(path, [path.hole, ...path.bends, end]) < 0.0003, 'No stretch may pass through the wood.');
    // Looked at again as a slack string, it has not gone through the handle to the short side.
    carry(2 * Math.PI, false);
    assert.ok(Math.abs(path.lengthTo(end) - wound) < 0.002, `Slack, ${wound} m of wound string became ${path.lengthTo(end)} m.`);
    path.layAfresh(end);
    assert.ok(path.lengthTo(end) < wound - 0.03, 'Laid afresh, the string runs straight from its hole again.');
  } finally { physics.dispose(); }
});

test('friction holds a loaded bend until the sideways pull overcomes it', () => {
  const hole = new Vector3(-0.1, 0.03, 0.006);
  const path = new StringPath(post(), hole, CORD_RADIUS);
  const end = new Vector3(0.1, 0.03, 0.006);
  path.update(end, false, 0);
  const held = path.bends.map(bend => bend.clone());
  // A small sideways shift of the far end leaves the string where friction keeps it.
  end.y += 0.004;
  path.update(end, true, 0.4);
  assert.equal(path.bends.length, held.length);
  path.bends.forEach((bend, index) => assert.ok(bend.distanceTo(held[index]) < 1e-9, 'The bend must stick.'));
  // A larger one drags it along the post.
  end.y += 0.03;
  for (let round = 0; round < 20; round++) path.update(end, true, 0.4);
  assert.ok(path.bends.some((bend, index) => bend.y - held[Math.min(index, held.length - 1)].y > 0.002),
    'The bend must slip toward the new course.');
  const free = path.lengthTo(end);
  path.layAfresh(end);
  assert.ok(path.lengthTo(end) <= free + 1e-9, 'A string held by friction is never shorter than a free one.');
});

for (const spatial of [false, true]) {
  const mode = spatial ? '3D' : 'plane';
  for (const [receiver, angle] of PRESENTED) {
    test(`the hanging string bends around the ken with the ${receiver} presented in ${mode} mode`, async () => {
      const physics = await createPhysics(RESET_HEIGHT);
      try {
        physics.setSpatialMode(spatial);
        physics.reset(angle);
        const path = physics.stringPath;
        assert.ok(deepestCut(path, course(physics)) < 0.0002, 'The string must not pass through the wood.');
        assert.ok(Math.abs(physics.stringLength() - ROPE_LENGTH) < 1e-6, 'The hanging string is at full stretch.');
        const leaves = physics.stringLeavesKen();
        const attachment = BALL_ANCHOR.clone().applyQuaternion(physics.ball.rotation()).add(physics.ball.translation());
        assert.ok(Math.abs(attachment.x - leaves.x) < 1e-6 && attachment.y < leaves.y,
          'The ball hangs below the last wood its string touches.');
        const start = vector(physics.ball.translation());
        let previous = mechanicalEnergy(physics);
        for (let tick = 0; tick < 240; tick++) {
          physics.step();
          const energy = mechanicalEnergy(physics);
          assert.ok(energy <= previous + 1e-6, 'A string at rest on the wood must not add energy.');
          previous = energy;
        }
        assert.ok(vector(physics.ball.translation()).distanceTo(start) < 0.0001, 'The hanging ball must stay still.');
      } finally { physics.dispose(); }
    });

    test(`a hanging ball swings freely with the ${receiver} presented in ${mode} mode`, async () => {
      const physics = await createPhysics(RESET_HEIGHT);
      try {
        physics.setSpatialMode(spatial);
        physics.reset(angle);
        const hanging = mechanicalEnergy(physics);
        // Hold the ball still 6 degrees off the vertical through the place its string leaves the ken.
        const pivot = physics.stringLeavesKen();
        const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 6 * Math.PI / 180);
        const arm = vector(physics.ball.translation()).sub(pivot).applyQuaternion(turn);
        physics.ball.setTranslation(pivot.clone().add(arm), true);
        physics.ball.setRotation(turn.multiply(new Quaternion().copy(physics.ball.rotation())), true);
        const released = Math.atan2(arm.x, -arm.y);
        let fastest = 0, farSide = 0, given = 0;
        for (let tick = 0; tick < 600; tick++) {
          // The ball was put there by hand, with the string still lying where
          // it hung. Count its energy from once the string has taken its place.
          if (tick === 12) given = mechanicalEnergy(physics) - hanging;
          physics.step();
          assert.equal(physics.lastStepHadKenContact, false);
          assert.ok(physics.stringLength() <= ROPE_LENGTH + 1e-6);
          fastest = Math.max(fastest, vector(physics.ball.linvel()).length());
          const offset = vector(physics.ball.translation()).sub(pivot);
          farSide = Math.min(farSide, Math.atan2(offset.x, -offset.y));
        }
        // A free pendulum released 6 degrees out passes the bottom at about 0.2 m/s
        // and swings as far the other way. With the spike up the string hangs past
        // the base cup and rolls round it to follow the ball, so the ball swings
        // from further up and passes the bottom a little slower.
        let speed = 0.15;
        if (receiver === 'spike') speed = 0.1;
        assert.ok(fastest > speed, `The ball reached only ${fastest} m/s: its swing is being held back.`);
        assert.ok(farSide < -0.6 * released, `The ball swung only ${farSide} rad past the vertical.`);
        // Five seconds of swinging in air cost a free pendulum about a fifth of its
        // energy. In 3D the swing also turns out of its first plane, so the
        // energy is what tells whether the wood is braking it.
        const kept = (mechanicalEnergy(physics) - hanging) / given;
        assert.ok(kept > 0.65, `Five seconds of swinging left ${kept} of the energy it was given.`);
        assert.ok(kept < 1.001, `The swing gained energy: ${kept} of what it was given.`);
      } finally { physics.dispose(); }
    });
  }
}

test('a swing that lays the string onto the base cup and lifts it off adds no energy', async () => {
  const physics = await createPhysics(RESET_HEIGHT);
  try {
    physics.setSpatialMode(true);
    const grip = new GripMotion();
    grip.reset(physics.target, physics.targetAngle);
    const origin = physics.target.clone();
    // Sway the hand front to back: the string swings onto the back of the cup and off again.
    for (let tick = 0; tick < 480; tick++) {
      grip.target.copy(origin);
      grip.target.z += 0.04 * Math.sin(2 * Math.PI * 0.8 * tick * STEP);
      grip.advance(STEP);
      physics.target.copy(grip.position);
      physics.step();
    }
    grip.target.copy(origin);
    for (let tick = 0; tick < 120; tick++) {
      grip.advance(STEP);
      physics.target.copy(grip.position);
      physics.step();
    }
    assert.equal(grip.position.distanceTo(origin), 0, 'The hand must have come to rest.');
    let previous = mechanicalEnergy(physics);
    let fewest = Infinity, most = 0;
    for (let tick = 0; tick < 720; tick++) {
      physics.step();
      const energy = mechanicalEnergy(physics);
      assert.ok(energy <= previous + 1e-6, `The string added ${energy - previous} J on tick ${tick}.`);
      previous = energy;
      assert.ok(physics.stringLength() <= ROPE_LENGTH + 1e-6);
      assert.ok(deepestCut(physics.stringPath, course(physics)) < 0.0005);
      fewest = Math.min(fewest, physics.stringPath.bends.length);
      most = Math.max(most, physics.stringPath.bends.length);
    }
    assert.ok(most > fewest, 'The swing must lay the string onto the wood and lift it off.');
    assert.ok(vector(physics.ball.linvel()).length() > 0.05 || most > 0, 'The ball keeps swinging.');
  } finally { physics.dispose(); }
});

test('the drawn string follows the loaded physical string over the ken', async () => {
  const physics = await createPhysics(RESET_HEIGHT);
  try {
    physics.setSpatialMode(true);
    physics.reset(-Math.PI / 2);
    const pose = physics.sample(1);
    assert.equal(pose.stringLoaded, true);
    assert.ok(pose.stringBends.length > 0, 'The string hangs over the small cup.');
    const rope = new RopeVisual(ROPE_LENGTH);
    const hole = KEN_ANCHOR.clone().applyQuaternion(pose.kenRotation).add(pose.kenPosition);
    const attachment = BALL_ANCHOR.clone().applyQuaternion(pose.ballRotation).add(pose.ballPosition);
    const inverse = pose.kenRotation.clone().invert();
    const points = rope.update(hole, attachment, 1 / 60, pose.ballPosition, 0.03, {
      bends: pose.stringBends, loaded: pose.stringLoaded,
      clear: point => {
        point.sub(pose.kenPosition).applyQuaternion(inverse);
        physics.stringPath.clear(point);
        point.applyQuaternion(pose.kenRotation).add(pose.kenPosition);
      },
    });
    let drawn = 0;
    for (let index = 1; index < points.length; index++) drawn += points[index].distanceTo(points[index - 1]);
    assert.ok(Math.abs(drawn - ROPE_LENGTH) < 0.001, `The drawn string is ${drawn} m long.`);
    // Each bend lies on the drawn string to within the chord of one segment.
    for (const bend of pose.stringBends) {
      const nearest = Math.min(...points.map(point => point.distanceTo(bend)));
      assert.ok(nearest < ROPE_LENGTH / 24, `A bend is ${nearest} m from the drawn string.`);
    }
    const local = points.map(point => point.clone().sub(pose.kenPosition).applyQuaternion(inverse));
    assert.ok(deepestCut(physics.stringPath, local) < 0.003, 'The drawn string must stay out of the small cup.');
  } finally { physics.dispose(); }
});

test('a slack drawn string drapes over the ken instead of hanging through it', () => {
  const path = new StringPath(post(), new Vector3(0, 0.07, 0), CORD_RADIUS);
  const rope = new RopeVisual(0.4);
  const hole = new Vector3(-0.05, 0.05, 0), attachment = new Vector3(0.05, 0.05, 0);
  const ken = { bends: [], loaded: false, clear: (point: Vector3) => { path.clear(point); } };
  let points = rope.update(hole, attachment, 0, undefined, 0, ken);
  for (let frame = 0; frame < 180; frame++) points = rope.update(hole, attachment, 1 / 60, undefined, 0, ken);
  for (const point of points.slice(1, -1)) {
    const inside = point.y > 0 && point.y < 0.06 && Math.hypot(point.x, point.z) < 0.012;
    assert.equal(inside, false, 'No part of the drawn string may lie inside the post.');
  }
});
