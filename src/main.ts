import './style.css';
import { createPhysics, STEP } from './physics';
import { KendamaScene } from './scene';
import { GripInput } from './input';
import { ImpactAudio } from './impact-audio';
import { SPIKE_DEMO, SPATIAL_SPIKE_DEMO } from './spike-demo';
import { FrameProfile } from './frame-profile';
import { CupSequence } from './cup-sequence';
import { StallSequence } from './stall-sequence';
import { BirdDemo } from './bird-demo';
import { CupDemo } from './cup-demo';
import { CatchAssist, NO_ASSIST, type AssistLevel } from './catch-assist';
import { PRACTICE_DRILLS, PracticeSession, spikeSupported, type PracticeDrill, type PracticeDrillId } from './practice';
import { loadPracticeBests, savePracticeBests } from './practice-storage';

const practicePreset = (id: PracticeDrillId): PracticeDrill => {
  const drill = PRACTICE_DRILLS.find(candidate => candidate.id === id);
  if (!drill) throw new Error(`Unknown practice preset: ${id}`);
  return drill;
};
const ORIENTATIONS: Partial<Record<string, PracticeDrill>> = {
  KeyW: practicePreset('spike'),
  KeyA: practicePreset('big'),
  KeyS: practicePreset('base'),
  KeyD: practicePreset('small'),
};
const STALL_DEMO_STAGES: Partial<Record<PracticeDrillId, readonly [number, number]>> = {
  'handle-stall': [2, 2],
};
const DEMO_LOCKED_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyB', 'KeyV', 'KeyC', 'KeyH', 'KeyM',
  'Digit1', 'Digit2', 'Digit3',
]);
const isFormControl = (target: EventTarget | null) => target instanceof HTMLElement
  && ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName);

async function main() {
  const app = document.querySelector<HTMLElement>('#app')!;
  const status = document.querySelector<HTMLElement>('#status')!;
  const mode = document.querySelector<HTMLElement>('#mode')!;
  const pace = document.querySelector<HTMLElement>('#pace')!;
  const soundLabel = document.querySelector<HTMLElement>('#sound')!;
  const drillSelect = document.querySelector<HTMLSelectElement>('#drill')!;
  const assistSelect = document.querySelector<HTMLSelectElement>('#assist')!;
  const demoButton = document.querySelector<HTMLButtonElement>('#demo')!;
  const attempts = document.querySelector<HTMLElement>('#attempts')!;
  const [physicsResult, sceneResult] = await Promise.allSettled([
    createPhysics(0.45 + 0.9144), // Raise the starting grip by three feet.
    KendamaScene.create(app, percent => { status.textContent = `Loading model: ${percent}%`; }),
  ]);
  if (physicsResult.status === 'rejected' || sceneResult.status === 'rejected') {
    if (physicsResult.status === 'fulfilled') physicsResult.value.dispose();
    if (sceneResult.status === 'fulfilled') sceneResult.value.dispose();
    if (sceneResult.status === 'rejected') throw sceneResult.reason;
    throw new Error('Could not start the physics engine (WebAssembly). Try another browser and reload to retry.');
  }
  const physics = physicsResult.value;
  physics.setSpatialMode(true);
  const scene = sceneResult.value;
  const audio = new ImpactAudio();
  const assist = new CatchAssist();
  let practiceStorage: Storage | null = null;
  try { practiceStorage = window.localStorage; } catch { practiceStorage = null; }
  const practice = new PracticeSession(loadPracticeBests(practiceStorage),
    bests => { savePracticeBests(practiceStorage, bests); });
  const profile = new URLSearchParams(location.search).has('profile') ? new FrameProfile() : null;
  window.addEventListener('resize', () => scene.resize());
  let demoTick = -1;
  let demoFailures = 0;
  let demoSequence: CupSequence | StallSequence | BirdDemo | CupDemo | null = null;
  let demoName = '';
  let timeScale = 1;
  let muted = false;
  let assistTouched = false;
  let colorIndex = 0;
  const colors = [0xc42d28, 0x216e9c, 0xcca131, 0x42745a, 0x292a30];
  const clearStatus = () => { status.textContent = practice.status(); };
  const updatePracticeHud = () => {
    const demoActive = demoTick >= 0;
    drillSelect.disabled = demoActive;
    assistSelect.disabled = demoActive;
    demoButton.disabled = !practice.active || demoActive;
    attempts.textContent = practice.active
      ? `Attempt ${practice.attempts} · PB ${practice.personalBest ?? '—'}` : 'Free play';
  };
  const setAssistLevel = (level: AssistLevel) => {
    assist.setLevel(level);
    assistSelect.value = level;
  };
  const resetPhysicsForPractice = () => physics.reset(practice.current.angle);
  const updateHud = () => {
    mode.textContent = physics.spatial ? 'FREE 3D' : 'PLANE PRACTICE';
    pace.textContent = timeScale === 1 ? 'REAL TIME' : Math.round(timeScale * 100) + '% SPEED';
    soundLabel.textContent = muted ? 'Sound off' : 'Sound on';
  };
  const cancelDemo = () => {
    if (demoTick < 0) return;
    demoTick = -1;
    demoSequence = null;
    input.setEnabled(true);
    updatePracticeHud();
    clearStatus();
  };
  const input = new GripInput(app, physics, (x, y, depth) => scene.pointerToWorld(x, y, depth),
    () => {
      cancelDemo();
      assist.reset();
      practice.retry();
      assist.setReceiver(practice.receiver);
      resetPhysicsForPractice();
      input.sync();
      scene.resetRope();
      updatePracticeHud();
      clearStatus();
    }, () => { cancelDemo(); assist.reset(); audio.unlock(); clearStatus(); });
  scene.onResize = () => input.resize();
  const resetBall = () => {
    cancelDemo();
    input.stop();
    assist.reset();
    physics.reset(physics.targetAngle, physics.targetPitch, physics.targetYaw);
    input.sync();
    practice.retry();
    assist.setReceiver(practice.receiver);
    scene.resetRope();
    updatePracticeHud();
    clearStatus();
  };
  const changeMode = () => {
    cancelDemo();
    input.clearAssistOffset();
    physics.setSpatialMode(!physics.spatial);
    resetPhysicsForPractice();
    input.stop();
    assist.reset();
    practice.ignoreMotion();
    assist.setReceiver(practice.receiver);
    if (!assistTouched) setAssistLevel(physics.spatial ? 'off' : 'low');
    scene.resetRope();
    updateHud();
    clearStatus();
  };
  const selectPractice = (id: string) => {
    const drill = PRACTICE_DRILLS.find(candidate => candidate.id === id) ?? PRACTICE_DRILLS[0];
    cancelDemo();
    practice.select(drill.id);
    input.clearAssistOffset();
    if (practice.active && physics.spatial) physics.setSpatialMode(false);
    resetPhysicsForPractice();
    input.stop();
    assist.setReceiver(practice.receiver);
    if (practice.active && !assistTouched) setAssistLevel('low');
    scene.resetRope();
    updateHud();
    updatePracticeHud();
    clearStatus();
  };
  const startDemo = () => {
    if (!practice.active) return;
    const drill = practice.current;
    practice.ignoreMotion();
    assist.setReceiver(practice.receiver);
    input.clearAssistOffset();
    physics.reset(drill.angle);
    input.stop();
    assist.reset();
    input.setAssistOffset(NO_ASSIST);
    scene.resetRope();
    demoTick = 0;
    input.setEnabled(false);
    const stallStages = STALL_DEMO_STAGES[drill.id];
    let birdDemo: BirdDemo | null = null;
    if (drill.id === 'big-bird') birdDemo = new BirdDemo(physics, 'big');
    if (drill.id === 'small-bird') birdDemo = new BirdDemo(physics, 'small');
    let cupDemo: CupDemo | null = null;
    if (drill.id === 'big' || drill.id === 'small' || drill.id === 'base') {
      cupDemo = new CupDemo(physics, drill.id);
    }
    demoSequence = drill.id === 'around-the-world' ? new CupSequence(physics)
      : stallStages !== undefined ? new StallSequence(physics, stallStages[0], stallStages[1])
        : birdDemo ?? cupDemo;
    demoName = drill.label;
    updateHud();
    updatePracticeHud();
    status.textContent = demoSequence ? `${demoName} demo · ${demoSequence.label}` : `${demoName} demo`;
  };
  const completeDemo = () => {
    demoTick = -1;
    demoSequence = null;
    input.clearAssistOffset();
    resetPhysicsForPractice();
    assist.reset();
    assist.setReceiver(practice.receiver);
    scene.resetRope();
    input.setEnabled(true);
    updatePracticeHud();
    clearStatus();
  };
  const failDemo = () => {
    demoFailures++;
    if (demoFailures < 2) startDemo();
    else {
      completeDemo();
      status.textContent = 'The demo missed twice. Press Demo to try again, or practice from the hanging start.';
    }
  };
  const cycleColor = () => scene.setBallColor(colors[++colorIndex % colors.length]);
  drillSelect.addEventListener('change', () => {
    selectPractice(drillSelect.value);
    app.focus({ preventScroll: true });
  });
  assistSelect.addEventListener('change', () => {
    assistTouched = true;
    if (assistSelect.value === 'low' || assistSelect.value === 'high') setAssistLevel(assistSelect.value);
    else setAssistLevel('off');
    app.focus({ preventScroll: true });
  });
  demoButton.addEventListener('click', () => {
    demoFailures = 0;
    startDemo();
    app.focus({ preventScroll: true });
  });
  window.addEventListener('keydown', event => {
    audio.unlock();
    if (event.code === 'Escape' && demoTick >= 0) {
      event.preventDefault();
      completeDemo();
      return;
    }
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || isFormControl(event.target)) return;
    if (demoTick >= 0) {
      if (DEMO_LOCKED_KEYS.has(event.code)) event.preventDefault();
      return;
    }
    const orientation = ORIENTATIONS[event.code];
    if (orientation) {
      event.preventDefault();
      input.orientTo(orientation.angle);
      if (!practice.active) assist.setReceiver(orientation.receiver);
      clearStatus();
    }
    if (event.code === 'KeyB') resetBall();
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
  updatePracticeHud();
  clearStatus();
  let previousTime = performance.now();
  let accumulator = 0;
  let frames = 0;
  scene.renderer.domElement.addEventListener('webglcontextlost', () => {
    input.stop();
    accumulator = 0;
    status.textContent = 'Graphics connection lost. Waiting for the browser to restore it.';
  });
  scene.renderer.domElement.addEventListener('webglcontextrestored', () => {
    previousTime = performance.now();
    accumulator = 0;
    scene.resize();
    clearStatus();
  });
  if (scene.contextLost) status.textContent = 'Graphics connection lost. Waiting for the browser to restore it.';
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
    if (scene.contextLost || document.hidden) {
      previousTime = now;
      accumulator = 0;
      requestAnimationFrame(frame);
      return;
    }
    const frameStarted = performance.now();
    const elapsed = (now - previousTime) / 1000;
    const frameDelta = Math.min((now - previousTime) / 1000, 0.1);
    previousTime = now;
    accumulator += frameDelta * timeScale;
    let intervals = 0;
    while (accumulator >= STEP) {
      if (demoTick < 0) {
        input.setAssistOffset(assist.step(physics, STEP));
        input.step(STEP);
      } else input.setAssistOffset(NO_ASSIST);
      if (demoTick >= 0) {
        if (demoSequence) {
          demoSequence.advance();
          const label = `${demoName} demo · ${demoSequence.label}`;
          if (status.textContent !== label) status.textContent = label;
          if (demoSequence.finished || demoSequence.failed) {
            const failed = demoSequence.failed;
            if (failed) failDemo();
            else completeDemo();
          }
        } else {
          const target = physics.spatial ? SPATIAL_SPIKE_DEMO[demoTick++] : SPIKE_DEMO[demoTick++];
          if (target) {
            physics.target.set(target[0], target[1] + (physics.resetHeight - 0.45), physics.spatial ? target[2] : 0);
            physics.targetAngle = physics.spatial ? target[3]! : target[2];
          } else {
            if (spikeSupported(physics)) completeDemo();
            else failDemo();
          }
        }
      }
      physics.step();
      if (demoTick < 0) {
        const previousAttempts = practice.attempts;
        const previousReceiver = practice.receiver;
        const caught = practice.observe(physics);
        if (caught || practice.attempts !== previousAttempts || practice.receiver !== previousReceiver) {
          assist.setReceiver(practice.receiver);
          updatePracticeHud();
          clearStatus();
        }
      }
      if (profile) intervals += physics.lastSubsteps;
      audio.observe(physics.ball.linvel(), physics.lastStepHadKenContact, STEP);
      accumulator -= STEP;
      if (performance.now() - frameStarted >= 8) {
        accumulator %= STEP;
        break;
      }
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
  const status = document.querySelector('#status')!;
  if (error instanceof Error) status.textContent = error.message;
  else status.textContent = 'Could not start the game. Reload to retry.';
});
