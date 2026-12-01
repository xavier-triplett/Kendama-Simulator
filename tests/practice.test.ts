import assert from 'node:assert/strict';
import test from 'node:test';
import { CupDemo } from '../src/cup-demo';
import { CupSequence } from '../src/cup-sequence';
import { createPhysics } from '../src/physics';
import { PracticeSession, spikeSupported, type PracticeDrillId } from '../src/practice';

test('practice drills count explicit attempts and reset when the drill changes', () => {
  const practice = new PracticeSession();
  assert.equal(practice.active, false);
  practice.select('big');
  assert.equal(practice.active, true);
  assert.equal(practice.attempts, 1);
  assert.equal(practice.status(), 'Big cup · attempt 1 · PB — · Press R or B to reset');
  practice.retry();
  assert.equal(practice.attempts, 2);
  practice.select('small-bird');
  assert.equal(practice.attempts, 1);
  assert.match(practice.status(), /Small bird · attempt 1/);
  practice.select('big');
  assert.equal(practice.attempts, 2);
  practice.select('free');
  assert.equal(practice.active, false);
  assert.equal(practice.status(), '');
  practice.select('big');
  assert.equal(practice.attempts, 2);
});

test('one above-to-below pass counts once and a reset does not count it twice', async () => {
  const physics = await createPhysics(0.45 + 0.9144);
  const practice = new PracticeSession();
  try {
    practice.select('big');
    const ken = physics.ken.translation();
    physics.ball.setTranslation({ x: ken.x, y: ken.y + 0.02, z: ken.z }, true);
    practice.observe(physics);
    assert.equal(practice.attempts, 1);

    physics.ball.setTranslation({ x: ken.x, y: ken.y - 0.02, z: ken.z }, true);
    practice.observe(physics);
    practice.observe(physics);
    assert.equal(practice.attempts, 2);

    practice.retry();
    assert.equal(practice.attempts, 2);
    practice.retry();
    assert.equal(practice.attempts, 3);

    physics.ball.setTranslation({ x: ken.x, y: ken.y + 0.005, z: ken.z }, true);
    practice.observe(physics);
    physics.ball.setTranslation({ x: ken.x, y: ken.y - 0.005, z: ken.z }, true);
    practice.observe(physics);
    assert.equal(practice.attempts, 3);
  } finally { physics.dispose(); }
});

test('a successful catch records a PB and the next reset starts at attempt one', async () => {
  const physics = await createPhysics(0.45 + 0.9144);
  const writes: number[] = [];
  try {
    physics.setSpatialMode(false);
    physics.reset(-Math.PI / 2);
    const demo = new CupDemo(physics, 'big');
    while (!demo.finished && !demo.failed) {
      demo.advance();
      physics.step();
    }
    assert.equal(demo.finished, true);

    const practice = new PracticeSession({}, bests => { writes.push(bests.big ?? 0); });
    practice.select('big');
    practice.retry();
    practice.retry();
    for (let tick = 0; tick < 24; tick++) practice.observe(physics);
    assert.equal(practice.personalBest, 3);
    assert.deepEqual(writes, [3]);
    assert.equal(practice.status(), 'Big cup caught · 3 attempts · PB 3');

    practice.retry();
    assert.equal(practice.attempts, 1);
    assert.equal(practice.personalBest, 3);
    assert.equal(practice.status(), 'Big cup · attempt 1 · PB 3 · Press R or B to reset');
    for (let tick = 0; tick < 24; tick++) practice.observe(physics);
    assert.equal(practice.personalBest, 1);
    assert.deepEqual(writes, [3, 1]);

    practice.select('small');
    practice.select('big');
    assert.equal(practice.attempts, 1);
  } finally { physics.dispose(); }
});

test('restoring a hanging start clears completed practice without discarding personal bests', async () => {
  const physics = await createPhysics();
  const practice = new PracticeSession();
  try {
    practice.select('big');
    practice.retry();
    practice.ignoreMotion();
    assert.equal(practice.attempts, 2, 'An unfinished attempt count must be preserved.');
    practice.retry();
    physics.reset(-Math.PI / 2);
    const demo = new CupDemo(physics, 'big');
    while (!demo.finished && !demo.failed) {
      demo.advance();
      physics.step();
    }
    assert.equal(demo.finished, true);
    for (let tick = 0; tick < 24; tick++) practice.observe(physics);
    assert.equal(practice.personalBest, 3);
    practice.ignoreMotion();
    assert.equal(practice.attempts, 1);
    assert.equal(practice.personalBest, 3);
    assert.doesNotMatch(practice.status(), /caught/);
    for (let tick = 0; tick < 24; tick++) practice.observe(physics);
    assert.equal(practice.personalBest, 1, 'The next catch must be scored after restoring practice.');
  } finally { physics.dispose(); }
});

test('each drill has a stable reset presentation', () => {
  const practice = new PracticeSession();
  const angles = new Map<PracticeDrillId, number>([
    ['big', -Math.PI / 2], ['small', Math.PI / 2], ['base', Math.PI], ['spike', 0],
    ['big-bird', -0.3], ['small-bird', 0.3], ['handle-stall', Math.PI / 2],
    ['around-the-world', 0],
  ]);
  for (const [id, angle] of angles) {
    practice.select(id);
    assert.equal(practice.current.angle, angle);
  }
});

test('Around the world registers four ordered stable catches from the physical cup sequence', async () => {
  const physics = await createPhysics();
  const practice = new PracticeSession();
  try {
    physics.setSpatialMode(false);
    practice.select('around-the-world');
    const demo = new CupSequence(physics);
    const stages = new Set([practice.receiver]);
    let caught = false;
    for (let tick = 0; tick < 1100 && !demo.failed && !caught; tick++) {
      demo.advance();
      physics.step();
      caught = practice.observe(physics);
      stages.add(practice.receiver);
    }
    assert.equal(demo.failed, false);
    assert.equal(caught, true);
    assert.deepEqual([...stages], ['big', 'small', 'base', 'spike']);
    assert.match(practice.status(), /Around the world caught/);
    assert.equal(practice.personalBest, 1);
    assert.equal(spikeSupported(physics), true);
  } finally { physics.dispose(); }
});

test('a drop clears Around the world progress and a later cup cannot skip the first stage', async () => {
  const physics = await createPhysics();
  const practice = new PracticeSession();
  try {
    physics.setSpatialMode(false);
    practice.select('around-the-world');
    const demo = new CupSequence(physics);
    for (let tick = 0; tick < 240 && practice.receiver === 'big'; tick++) {
      demo.advance(); physics.step(); practice.observe(physics);
    }
    assert.equal(practice.receiver, 'small');
    assert.match(practice.status(), /1\/4 · Next: Small cup/);
    const ken = physics.ken.translation();
    physics.ball.setTranslation({ x: ken.x, y: ken.y - 0.1, z: ken.z }, true);
    practice.observe(physics);
    assert.equal(practice.attempts, 2);
    assert.equal(practice.receiver, 'big');
    assert.match(practice.status(), /0\/4 · Next: Big cup/);
    physics.reset(Math.PI / 2);
    const small = new CupDemo(physics, 'small');
    for (let tick = 0; tick < 1000 && !small.finished && !small.failed; tick++) {
      small.advance(); physics.step(); practice.observe(physics);
    }
    assert.equal(small.finished, true);
    for (let tick = 0; tick < 24; tick++) assert.equal(practice.observe(physics), false);
    assert.equal(practice.receiver, 'big');
    assert.equal(practice.personalBest, null);
  } finally { physics.dispose(); }
});
