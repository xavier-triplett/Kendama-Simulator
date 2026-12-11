import { Quaternion, Vector3 } from 'three';
import { createPhysics, KEN_ANCHOR, MAX_SWING_DAMPING, STEP, TAUT_SWING_DAMPING } from '../src/physics';

/** Base cup up, stationary ken, release from rest with the hole facing the pivot.
 * Measure successive maxima on the release side, in degrees and seconds. */
export async function measureSwing(degrees: number, cycles: number, damping = TAUT_SWING_DAMPING) {
  if (!(degrees >= 5 && degrees <= 45 && Number.isInteger(cycles) && cycles >= 1 && cycles <= 12)) {
    throw new RangeError('Use 5–45 degrees and 1–12 whole cycles.');
  }
  const physics = await createPhysics(1, damping);
  try {
    physics.reset(Math.PI);
    const pivot = KEN_ANCHOR.clone().applyQuaternion(physics.ken.rotation()).add(physics.target);
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), degrees * Math.PI / 180);
    const arm = new Vector3().copy(physics.ball.translation()).sub(pivot);
    physics.ball.setTranslation(arm.applyQuaternion(turn).add(pivot), true);
    physics.ball.setRotation(turn.multiply(new Quaternion().copy(physics.ball.rotation())), true);
    let before = degrees, peak = degrees, count = 0;
    for (let tick = 1; tick <= 2 * cycles / STEP; tick++) {
      physics.step();
      if (physics.lastStepHadKenContact) throw new Error('Contact interrupted the free swing.');
      arm.copy(physics.ball.translation()).sub(pivot);
      const angle = Math.atan2(arm.x, -arm.y) * 180 / Math.PI;
      if (peak > 0 && peak > before && peak >= angle && ++count === cycles) {
        // Parabolic interpolation removes most of the 120 Hz peak timing error.
        const shift = (angle - before) / (2 * (2 * peak - before - angle));
        return { damping, degrees: peak + (angle - before) * shift / 4, seconds: (tick - 1 + shift) * STEP };
      }
      before = peak;
      peak = angle;
    }
    throw new Error('Could not identify the requested swing peaks.');
  } finally { physics.dispose(); }
}

/** Fit against the complete simulator so drag and numerical losses are not
 * counted a second time as knot friction. Reject unphysical extrapolation. */
export async function fitSwing(degrees: number, cycles: number, finalDegrees: number) {
  if (!(finalDegrees > 0 && finalDegrees < degrees)) throw new RangeError('Expected a smaller positive final peak.');
  let low = await measureSwing(degrees, cycles, 0);
  let high = await measureSwing(degrees, cycles, MAX_SWING_DAMPING);
  if (finalDegrees > low.degrees || finalDegrees < high.degrees) {
    throw new RangeError('Measured decay is outside the model range. Check the setup and cycle count.');
  }
  for (let i = 0; i < 11; i++) {
    const trial = await measureSwing(degrees, cycles, (low.damping + high.damping) / 2);
    if (trial.degrees > finalDegrees) low = trial;
    else high = trial;
  }
  return low.degrees - finalDegrees < finalDegrees - high.degrees ? low : high;
}
