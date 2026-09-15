import './style.css';
import { createPhysics, STEP } from './physics';
import { KendamaScene } from './scene';
import { GripInput } from './input';

async function main() {
  const app = document.querySelector<HTMLElement>('#app')!;
  const status = document.querySelector<HTMLElement>('#status')!;
  const physics = await createPhysics();
  const scene = new KendamaScene(app);
  window.addEventListener('resize', () => scene.resize());
  let statusUntil = 0;
  const clearStatus = () => { status.textContent = ''; status.classList.remove('caught'); };
  new GripInput(app, physics, (x, y) => scene.pointerToWorld(x, y), clearStatus);
  physics.onCatch = kind => {
    status.textContent = kind === 'cup' ? 'Big cup. Caught!' : 'On the spike. Caught!';
    status.classList.add('caught');
    statusUntil = performance.now() + 2500;
    console.info(`Caught! ${kind}`);
  };
  clearStatus();
  let previousTime = performance.now();
  let accumulator = 0;
  let frames = 0;
  // Read-only browser diagnostics; simulation tests import the physics module directly.
  Object.defineProperty(window, '__kendama', { value: {
    snapshot: () => ({ ready: true, frames, caught: physics.caught,
      ken: { ...physics.ken.translation() }, ball: { ...physics.ball.translation() },
      target: physics.target.toArray(), ropeDistance: physics.ropeDistance() }),
  } });
  document.addEventListener('visibilitychange', () => { previousTime = performance.now(); accumulator = 0; });
  function frame(now: number) {
    accumulator += Math.min((now - previousTime) / 1000, 0.1);
    previousTime = now;
    while (accumulator >= STEP) { physics.step(); accumulator -= STEP; }
    const pose = physics.sample(accumulator / STEP);
    scene.render(pose.kenPosition, pose.kenRotation, pose.ballPosition, pose.ballRotation, now / 1000, physics.caught);
    if (statusUntil && now > statusUntil) { clearStatus(); statusUntil = 0; }
    frames++;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch(error => {
  console.error(error);
  document.querySelector('#status')!.textContent = 'Could not start WebGL / physics. Reload to retry.';
});
