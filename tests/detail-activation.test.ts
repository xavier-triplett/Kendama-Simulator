import assert from 'node:assert/strict';
import test from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from '../src/assembly';
import { createPhysics, type KendamaPhysics } from '../src/physics';
import { createMetricBody, createMetricCollider, PHYSICS_UNITS_PER_METER as SCALE } from '../src/physics-units';
import { SPATIAL_SPIKE_DEMO } from '../src/spike-demo';
import { createTamaColliders } from '../src/tama-collider';
import { collisionGroupsAllowContact, TamaContactModel } from '../src/tama-contact';

const vector = (value: { x: number; y: number; z: number }) => new Vector3().copy(value);
function replay(physics: KendamaPhysics) {
  for (const [x, y, z, angle] of SPATIAL_SPIKE_DEMO) {
    physics.target.set(x, y, z);
    physics.targetAngle = angle;
    physics.step();
  }
}

function upperPieces(physics: KendamaPhysics) {
  return physics.ballColliders.filter(collider => {
    const shape = collider.shape;
    if (!(shape instanceof RAPIER.ConvexPolyhedron)) return false;
    for (let index = 1; index < shape.vertices.length; index += 3) {
      if (shape.vertices[index] / SCALE < 0.0232) return false;
    }
    return true;
  });
}

test('spike support only activates reachable ball pieces and withdrawal remains free', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    const liveColliders = physics.ballColliders;
    const sphere = physics.ballCollider;
    const mass = physics.ball.mass();
    const inertia = vector(physics.ball.principalInertia());
    replay(physics);
    assert.ok(physics.touchingKen(), 'The retained bore must physically support the demo landing.');
    assert.equal(upperPieces(physics).length, 0,
      'The distant upper shell must not burden the native solver while the spike is below it.');
    assert.ok(physics.ball.numColliders() <= 37);
    for (let tick = 0; tick < 60; tick++) physics.step();
    assert.ok(physics.touchingKen());

    const height = physics.ball.translation().y;
    const origin = physics.target.y;
    let separated = false;
    for (let tick = 1; tick <= 36; tick++) {
      physics.target.y = origin - 0.15 * Math.min(tick / 12, 1);
      physics.step();
      separated ||= !physics.touchingKen();
      assert.equal(physics.ballColliders, liveColliders);
      assert.equal(physics.ballCollider, sphere);
      assert.ok(Math.abs(physics.ball.mass() - mass) < 1e-8);
      assert.ok(vector(physics.ball.principalInertia()).distanceTo(inertia) < 1e-10);
    }
    assert.ok(separated);
    assert.ok(physics.ball.translation().y < height - 0.05,
      'Removing the support must let gravity pull the ball free.');
  } finally { physics.dispose(); }
});

test('a rotated upper shell returns before a fast centered or oblique spike impact', async () => {
  const physics = await createPhysics();
  try {
    physics.setSpatialMode(true);
    replay(physics);
    assert.equal(upperPieces(physics).length, 0);
    const mass = physics.ball.mass();
    const inertia = vector(physics.ball.principalInertia());
    let restoredUpperShell = false;
    const nativeStep = physics.world.step.bind(physics.world);
    physics.world.step = (events, hooks) => {
      restoredUpperShell ||= upperPieces(physics).length > 0;
      nativeStep(events, hooks);
    };
    for (const [pitch, yaw, tilt, speed] of [[0, 0, 0, 5], [0.45, -0.3, 0.3, 8]]) {
      physics.reset();
      physics.targetPitch = pitch;
      physics.targetYaw = yaw;
      physics.step();
      const kenRotation = new Quaternion().copy(physics.ken.rotation());
      const rotation = kenRotation.clone().multiply(new Quaternion()
        .setFromAxisAngle(new Vector3(0, 0, 1), Math.PI - tilt));
      physics.ball.setRotation(rotation, true);
      physics.ball.setTranslation(new Vector3(0, DIM.spikeTipY + DIM.ballRadius + 0.006, 0)
        .applyQuaternion(kenRotation).add(physics.ken.translation()), true);
      const incoming = new Vector3(0, -1, 0).applyQuaternion(kenRotation);
      physics.ball.setLinvel(incoming.clone().multiplyScalar(speed), true);
      physics.ball.setAngvel(new Vector3(), true);
      restoredUpperShell = false;
      physics.step();
      assert.ok(restoredUpperShell,
        'The exact upper shell must return when rotation brings it toward the spike.');
      assert.ok(physics.lastStepHadKenContact,
        'Swept activation must produce a collision during the first high-speed tick.');
      assert.ok(vector(physics.ball.linvel()).dot(incoming) < 0.5,
        'The returning shell must stop the incoming ball, not allow tunneling.');
      assert.ok(Math.abs(physics.ball.mass() - mass) < 1e-8);
      assert.ok(vector(physics.ball.principalInertia()).distanceTo(inertia) < 1e-10);
    }
  } finally { physics.dispose(); }
});

test('native masks exclude the opposite bore sector while retaining reachable contact geometry', async () => {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  try {
    world.lengthUnit = SCALE;
    world.timestep = 1 / 120;
    const ball = createMetricBody(world, RAPIER.RigidBodyDesc.dynamic().setCanSleep(false));
    const pieces = createTamaColliders(world, ball);
    const surfaces = [-1, 1].map(side => createMetricCollider(world,
      RAPIER.ColliderDesc.cuboid(0.001, 0.001, 0.001).setTranslation(side * 0.013, -0.026, 0)));
    const model = new TamaContactModel(world, ball, pieces, surfaces);
    model.update();
    const ranges = (collider: RAPIER.Collider) => {
      const shape = collider.shape;
      if (!(shape instanceof RAPIER.ConvexPolyhedron)) return null;
      const vertices = shape.vertices;
      const xs: number[] = [], ys: number[] = [], zs: number[] = [];
      for (let index = 0; index < vertices.length; index += 3) {
        xs.push(vertices[index] / SCALE);
        ys.push(vertices[index + 1] / SCALE);
        zs.push(vertices[index + 2] / SCALE);
      }
      return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys),
        minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    };
    const right = pieces.find(piece => {
      const bounds = ranges(piece);
      return bounds && bounds.minX > 0.001 && bounds.minY < -0.02
        && Math.min(Math.abs(bounds.minZ), Math.abs(bounds.maxZ)) < 1e-5;
    });
    const left = pieces.find(piece => {
      const bounds = ranges(piece);
      return bounds && bounds.maxX < -0.001 && bounds.minY < -0.02
        && Math.min(Math.abs(bounds.minZ), Math.abs(bounds.maxZ)) < 1e-5;
    });
    assert.ok(left && right, 'Both facing sectors must retain their exact colliders.');
    assert.ok(collisionGroupsAllowContact(left, surfaces[0]));
    assert.ok(collisionGroupsAllowContact(right, surfaces[1]));
    assert.equal(collisionGroupsAllowContact(left, surfaces[1]), false);
    assert.equal(collisionGroupsAllowContact(right, surfaces[0]), false);
  } finally { world.free(); }
});
