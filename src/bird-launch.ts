import { BALL_ANCHOR, KEN_ANCHOR, type KendamaPhysics } from './physics';
import type { GripMotion } from './grip-motion';

/** Lift the hanging ball, clear its flight path, and present the big-cup rim.
 * The slight ken tilt gives the downward-facing hole a stable bevel to land on.
 */
export function commandBirdLaunch(tick: number, physics: KendamaPhysics, grip: GripMotion): void {
  let x = 0, y = 0.45, angle = 0;
  const progress = Math.max(0, Math.min(1, (tick - 53) / 24));
  if (tick >= 30 && tick < 54) {
    y = 0.45 + 0.4 * (tick - 29) / 24;
  } else if (tick >= 54 && tick < 78) {
    x = 0.16 * Math.sin(Math.PI * progress) + 0.020 * progress;
    y = 0.85 - 0.5 * progress;
    angle = -0.3 * progress;
  } else if (tick >= 78) {
    x = 0.020; y = 0.35; angle = -0.3;
  }
  const depth = physics.spatial ? (KEN_ANCHOR.z - BALL_ANCHOR.z) * progress : 0;
  grip.target.set(x, y + (physics.resetHeight - 0.45), depth);
  grip.targetAngle = angle;
}
