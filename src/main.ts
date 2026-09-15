import './style.css';
import { createPhysics, STEP } from './physics';
import { KendamaScene } from './scene';
import { GripInput } from './input';
import catchDemo from '../tests/cup-catch-path.json';

async function main() {
  const app = document.querySelector<HTMLElement>('#app')!;
  const status = document.querySelector<HTMLElement>('#status')!;
  const physics = await createPhysics();
  const scene = await KendamaScene.create(app);
  window.addEventListener('resize', () => scene.resize());
  let demoTick = -1;
  const clearStatus = () => { status.textContent = ''; };
  new GripInput(app, physics, (x, y) => scene.pointerToWorld(x, y), clearStatus);
  const cancelDemo = () => { demoTick = -1; clearStatus(); };
  const resetBallButton = document.querySelector<HTMLButtonElement>('#reset-ball')!;
  resetBallButton.disabled = false;
  resetBallButton.addEventListener('click', () => {
    cancelDemo();
    physics.resetBall();
  });
  app.addEventListener('pointerdown', cancelDemo);
  app.addEventListener('wheel', cancelDemo);
  window.addEventListener('keydown', event => {
    if (event.code === 'KeyR') cancelDemo();
    if (event.code === 'KeyD' && !event.repeat) {
      physics.reset();
      demoTick = 0;
      clearStatus();
      status.textContent = 'Physics demonstration · drag to take over';
    }
  });
  clearStatus();
  let previousTime = performance.now();
  let accumulator = 0;
  let frames = 0;
  // Read-only browser diagnostics; simulation tests import the physics module directly.
  Object.defineProperty(window, '__kendama', { value: {
    snapshot: () => ({ ready: true, frames,
      ken: { ...physics.ken.translation() }, ball: { ...physics.ball.translation() },
      target: physics.target.toArray(), ropeDistance: physics.ropeDistance() }),
  } });
  document.addEventListener('visibilitychange', () => { previousTime = performance.now(); accumulator = 0; });
  function frame(now: number) {
    accumulator += Math.min((now - previousTime) / 1000, 0.1);
    previousTime = now;
    while (accumulator >= STEP) {
      if (demoTick >= 0) {
        const target = catchDemo[demoTick++];
        if (target) {
          physics.target.set(target[0], target[1], 0);
          physics.targetAngle = target[2];
        } else cancelDemo();
      }
      physics.step();
      accumulator -= STEP;
    }
    const pose = physics.sample(accumulator / STEP);
    scene.render(pose.kenPosition, pose.kenRotation, pose.ballPosition, pose.ballRotation);
    frames++;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch(error => {
  console.error(error);
  document.querySelector('#status')!.textContent = 'Could not load the original model or physics. Reload to retry.';
});
