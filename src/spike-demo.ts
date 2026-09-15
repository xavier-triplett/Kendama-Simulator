import { Vector3 } from 'three';
import { BALL_ANCHOR, KEN_ANCHOR, STEP } from './physics';
import { GripMotion } from './grip-motion';

/** Desired hand targets: lift, pass around the rising ball, then hold the spike
 * under its flight path. Every target passes through the player's GripMotion.
 */
function makeSpikeDemo(spatial: boolean): readonly (readonly [number, number, number, number])[] {
  const grip = new GripMotion();
  grip.reset(new Vector3(0, 0.45, 0), 0);
  return Array.from({ length: 360 }, (_, tick): [number, number, number, number] => {
    let x = 0;
    let y = 0.45;
    if (tick >= 30 && tick < 54) {
      y = 0.45 + 0.4 * (tick - 29) / 24;
    } else if (tick >= 54 && tick < 78) {
      const progress = (tick - 53) / 24;
      x = 0.13 * Math.sin(Math.PI * progress);
      y = 0.85 - 0.5 * progress;
    } else if (tick >= 78) {
      y = 0.35;
    }
    const clearance = Math.max(0, Math.min(1, (tick - 53) / 24));
    const z = spatial ? (KEN_ANCHOR.z - BALL_ANCHOR.z) * clearance : 0;
    grip.target.set(x, y, z);
    grip.advance(STEP);
    return [grip.position.x, grip.position.y, grip.position.z, grip.angle];
  });
}

/** Fixed-plane grip poses [X, Y, roll], sampled at the normal physics rate.
 * The ball is never placed, launched, or steered by the demonstration.
 */
export const SPIKE_DEMO: readonly (readonly [number, number, number])[] = makeSpikeDemo(false)
  .map(([x, y, , roll]) => [x, y, roll] as const);

/** Full 3D grip poses [X, Y, Z, roll]. The ordinary reset hangs slightly behind
 * the spike, so the hand follows that measured attachment depth during clearance.
 * Precomputing the same player smoother keeps both speed and acceleration feasible.
 */
export const SPATIAL_SPIKE_DEMO = makeSpikeDemo(true);
