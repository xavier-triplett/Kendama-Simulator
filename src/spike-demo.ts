import { BALL_ANCHOR, KEN_ANCHOR } from './physics';

/** A reproducible straight pull, clearance arc, and spike landing at 120 Hz.
 * These are grip positions only. The ball is never placed or steered by playback.
 */
export const SPIKE_DEMO: readonly (readonly [number, number, number])[] = Array.from(
  { length: 360 }, (_, tick): [number, number, number] => {
    // Start at the player's ordinary, motionless reset pose.
    if (tick < 30) return [0, 0.45, 0];
    // Lift 40 cm in 0.2 seconds to loft the hanging ball with the taut string.
    if (tick < 54) return [0, 0.45 + 0.4 * (tick - 29) / 24, 0];
    // Move around the rising ball while lowering the upright ken beneath it.
    if (tick < 78) {
      const progress = (tick - 53) / 24;
      return [0.13 * Math.sin(Math.PI * progress), 0.85 - 0.5 * progress, 0];
    }
    // Hold still. Gravity and the bore's collision surfaces complete the spike.
    return [0, 0.35, 0];
  },
);

/** Full 3D counterpart: [X, Y, Z, roll], in meters and radians at 120 Hz.
 * The ordinary reset hangs below the measured string attachment, slightly
 * behind the spike. Move the grip to that fixed depth during the clearance arc.
 * This prerecorded path never reads or adjusts the simulated ball.
 */
export const SPATIAL_SPIKE_DEMO: readonly (readonly [number, number, number, number])[] = SPIKE_DEMO.map(
  ([x, y, roll], tick) => {
    const clearance = Math.max(0, Math.min(1, (tick - 53) / 24));
    return [x, y, (KEN_ANCHOR.z - BALL_ANCHOR.z) * clearance, roll];
  },
);
