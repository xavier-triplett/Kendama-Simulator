import './style.css';
import { createPhysics, STEP } from './physics';
import { KendamaScene } from './scene';
import { GripInput } from './input';
import { ImpactAudio } from './impact-audio';
import { SPIKE_DEMO, SPATIAL_SPIKE_DEMO } from './spike-demo';
import { FrameProfile } from './frame-profile';
import { CupSequence } from './cup-sequence';
import { StallSequence } from './stall-sequence';

async function main() {
  const app = document.querySelector<HTMLElement>('#app')!;
  const status = document.querySelector<HTMLElement>('#status')!;
  const mode = document.querySelector<HTMLElement>('#mode')!;
  const pace = document.querySelector<HTMLElement>('#pace')!;
  const device = document.querySelector<HTMLElement>('#device')!;
  const soundLabel = document.querySelector<HTMLElement>('#sound')!;
  const physics = await createPhysics(0.45 + 0.9144); // Raise the starting grip by three feet.
  physics.setSpatialMode(true);
  const scene = await KendamaScene.create(app);
  const audio = new ImpactAudio();
  const profile = new URLSearchParams(location.search).has('profile') ? new FrameProfile() : null;
  window.addEventListener('resize', () => scene.resize());
  let demoTick = -1;
  let demoSequence: CupSequence | StallSequence | null = null;
  let sequenceName = '';
  let sequenceKey = '';
  let timeScale = 1;
  let muted = false;
  let colorIndex = 0;
  const colors = [0xc42d28, 0x216e9c, 0xcca131, 0x42745a, 0x292a30];
  const clearStatus = () => { status.textContent = ''; };
  const updateHud = () => {
    mode.textContent = physics.spatial ? 'FREE 3D' : 'PLANE PRACTICE';
    pace.textContent = timeScale === 1 ? 'REAL TIME' : Math.round(timeScale * 100) + '% SPEED';
    soundLabel.textContent = muted ? 'Sound off' : 'Sound on';
  };
  const cancelDemo = () => {
    if (demoTick >= 0) { demoTick = -1; demoSequence = null; input.sync(); clearStatus(); }
  };
  const input = new GripInput(app, physics, (x, y, depth) => scene.pointerToWorld(x, y, depth),
    () => { cancelDemo(); scene.resetRope(); clearStatus(); }, () => { cancelDemo(); audio.unlock(); });
  const resetBall = () => {
    cancelDemo();
    input.stop();
    physics.resetBall();
    scene.resetRope();
    clearStatus();
  };
  const resetAll = () => {
    cancelDemo();
    physics.reset();
    input.stop();
    scene.resetRope();
    clearStatus();
  };
  const changeMode = () => {
    cancelDemo();
    clearStatus();
    physics.setSpatialMode(!physics.spatial);
    input.stop();
    scene.resetRope();
    updateHud();
  };
  const startDemo = (kind: 'spike' | 'cups' | 'stalls' = 'spike') => {
    physics.reset();
    input.stop();
    scene.resetRope();
    demoTick = 0;
    demoSequence = kind === 'cups' ? new CupSequence(physics)
      : kind === 'stalls' ? new StallSequence(physics) : null;
    sequenceName = kind === 'stalls' ? 'Stall sequence' : 'Cup sequence';
    sequenceKey = kind === 'stalls' ? 'G' : 'F';
    updateHud();
    status.textContent = demoSequence ? `${sequenceName} · ${demoSequence.label} · move to take over`
      : 'Spike demo · move to take over';
  };
  const cycleColor = () => scene.setBallColor(colors[++colorIndex % colors.length]);
  window.addEventListener('keydown', event => {
    audio.unlock();
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyB') resetBall();
    if (event.code === 'KeyT') startDemo();
    if (event.code === 'KeyF') startDemo('cups');
    if (event.code === 'KeyG') startDemo('stalls');
    if (event.code === 'KeyV') changeMode();
    if (event.code === 'KeyC') cycleColor();
    if (event.code === 'KeyH') document.body.classList.toggle('hide-help');
    if (event.code === 'KeyM') { muted = !muted; audio.setMuted(muted); }
    if (event.code === 'Digit1') timeScale = 0.5;
    if (event.code === 'Digit2') timeScale = 0.75;
    if (event.code === 'Digit3') timeScale = 1;
    updateHud();
  });
  updateHud();
  clearStatus();
  let previousTime = performance.now();
  let accumulator = 0;
  let frames = 0;
  let lastDevice = '';
  Object.defineProperty(window, '__kendama', { value: {
    snapshot: () => ({ ready: true, frames, spatial: physics.spatial, timeScale,
      ken: { ...physics.ken.translation() }, ball: { ...physics.ball.translation() },
      target: physics.target.toArray(), ropeDistance: physics.ropeDistance() }),
  } });
  document.addEventListener('visibilitychange', () => {
    previousTime = performance.now(); accumulator = 0;
    if (document.hidden) input.stop();
  });
  function frame(now: number) {
    const frameStarted = profile ? performance.now() : 0;
    const elapsed = (now - previousTime) / 1000;
    const frameDelta = Math.min((now - previousTime) / 1000, 0.1);
    previousTime = now;
    const buttons = input.pollGamepad();
    if (buttons.length) audio.unlock();
    for (const button of buttons) {
      if (button === 0) resetBall();
      if (button === 1) resetAll();
      if (button === 2) startDemo();
      if (button === 3) cycleColor();
      if (button === 8) changeMode();
      if (button === 9) { timeScale = timeScale === 1 ? 0.5 : timeScale === 0.5 ? 0.75 : 1; updateHud(); }
    }
    const deviceText = input.controllerConnected ? 'Controller connected' : 'Mouse / keyboard · controller ready';
    if (deviceText !== lastDevice) { device.textContent = lastDevice = deviceText; }
    accumulator += frameDelta * timeScale;
    let intervals = 0;
    while (accumulator >= STEP) {
      if (demoTick < 0) input.step(STEP);
      if (demoTick >= 0) {
        if (demoSequence) {
          demoSequence.advance();
          const label = `${sequenceName} · ${demoSequence.label} · move to take over`;
          if (status.textContent !== label) status.textContent = label;
          if (demoSequence.finished || demoSequence.failed) {
            const failed = demoSequence.failed;
            cancelDemo();
            status.textContent = failed ? `Missed the catch · ${sequenceKey} to retry` : 'Sequence complete · your turn';
          }
        } else {
          const target = physics.spatial ? SPATIAL_SPIKE_DEMO[demoTick++] : SPIKE_DEMO[demoTick++];
          if (target) {
            physics.target.set(target[0], target[1] + (physics.resetHeight - 0.45), physics.spatial ? target[2] : 0);
            physics.targetAngle = physics.spatial ? target[3]! : target[2];
          } else {
            cancelDemo();
            status.textContent = 'Your turn · B to reset the ball';
          }
        }
      }
      physics.step();
      if (profile) intervals += physics.lastSubsteps;
      audio.observe(physics.ball.linvel(), physics.lastStepHadKenContact, STEP);
      accumulator -= STEP;
    }
    const pose = physics.sample(accumulator / STEP);
    const renderingStarted = profile ? performance.now() : 0;
    scene.render(pose.kenPosition, pose.kenRotation, pose.ballPosition, pose.ballRotation, frameDelta * timeScale);
    profile?.record(elapsed, renderingStarted - frameStarted, performance.now() - renderingStarted, intervals);
    frames++;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch(error => {
  console.error(error);
  document.querySelector('#status')!.textContent = 'Could not load the model or physics. Reload to retry.';
});
