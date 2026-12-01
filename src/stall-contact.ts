import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import profiles from './cup-profiles.json';
import tama from './tama-profile.json';
import type { KendamaPhysics } from './physics';

export type StallKind = 'big' | 'small' | 'handle';

/** The upper edge of each sideways cup, measured from the original model. */
export function stallRim(kind: StallKind): Vector3 {
  if (kind === 'handle') return new Vector3(profiles['Bottom Cup'].outer.at(-1)![1] / 1000,
    DIM.bottomCupRim[1], 0);
  const big = kind === 'big';
  return new Vector3((big ? DIM.bigCupRim : DIM.smallCupRim)[0],
    DIM.saradoY + profiles[big ? 'Big Cup' : 'Small Cup'].outer.at(-1)![1] / 1000, 0);
}

/** Observe a rim inside the real opening and an active physical contact.
 * This is a completion check; it never changes either body's motion.
 */
export function stallSupported(physics: KendamaPhysics, kind: StallKind): boolean {
  if (!physics.touchingKen()) return false;
  const kenRotation = new Quaternion().copy(physics.ken.rotation());
  let normal: Vector3;
  if (kind === 'handle') normal = new Vector3(0, -1, 0);
  else normal = new Vector3(kind === 'big' ? -1 : 1, 0, 0);
  normal.applyQuaternion(kenRotation);
  if (Math.abs(normal.y) > 0.65) return false;
  const point = stallRim(kind).applyQuaternion(kenRotation).add(physics.ken.translation())
    .sub(physics.ball.translation()).applyQuaternion(new Quaternion().copy(physics.ball.rotation()).invert());
  if (point.y < DIM.ballHoleLipY - 0.001 || point.y > DIM.ballHoleLipY + 0.014) return false;
  const profile = tama.bore;
  const index = profile.findIndex(([y]) => y / 1000 >= point.y);
  const low = profile[Math.max(0, index - 1)], high = profile[Math.max(0, index)];
  const progress = high[0] === low[0] ? 0 : (point.y * 1000 - low[0]) / (high[0] - low[0]);
  const radius = (low[1] + (high[1] - low[1]) * progress) / 1000;
  return Math.hypot(point.x, point.z) < radius + 0.001;
}
