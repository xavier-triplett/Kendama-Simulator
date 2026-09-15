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
