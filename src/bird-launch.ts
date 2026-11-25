import { hangingDepth, type KendamaPhysics } from './physics';
import type { GripMotion } from './grip-motion';

export type BirdKind = 'big' | 'small';

/** Lift the hanging ball, clear its flight path, and present the selected cup rim.
 * The slight ken tilt gives the downward-facing hole a stable bevel to land on.
 */
export function commandBirdLaunch(tick: number, physics: KendamaPhysics, grip: GripMotion,
  kind: BirdKind = 'big', startPresented = false): void {
  const direction = kind === 'big' ? 1 : -1;
  const receivingAngle = direction * -0.3;
  const receivingX = kind === 'big' ? 0.020 : -0.025;
  const receivingY = kind === 'big' ? 0.35 : 0.36;
  const startAngle = startPresented ? receivingAngle : 0;
  let x = 0, y = 0.45, angle = startAngle;
  const progress = Math.max(0, Math.min(1, (tick - 53) / 24));
  if (tick >= 30 && tick < 54) {
    y = 0.45 + 0.4 * (tick - 29) / 24;
  } else if (tick >= 54 && tick < 78) {
    x = direction * 0.16 * Math.sin(Math.PI * progress) + receivingX * progress;
    y = 0.85 + (receivingY - 0.85) * progress;
    angle += (receivingAngle - angle) * progress;
  } else if (tick >= 78) {
    x = receivingX; y = receivingY; angle = receivingAngle;
  }
  const depth = physics.spatial ? hangingDepth(startAngle) * progress : 0;
  grip.target.set(x, y + (physics.resetHeight - 0.45), depth);
  grip.targetAngle = angle;
}
