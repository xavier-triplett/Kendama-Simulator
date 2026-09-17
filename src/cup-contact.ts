/** Shared geometry checks for named cup catches. */
import { Quaternion, Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import type { KendamaPhysics } from './physics';

export type CupKind = 'big' | 'small' | 'base';

const RIMS: Record<CupKind, readonly [number, number, number]> = {
  big: DIM.bigCupRim,
  small: DIM.smallCupRim,
  base: DIM.bottomCupRim,
};

const NORMALS: Record<CupKind, readonly [number, number, number]> = {
  big: [-1, 0, 0],
  small: [1, 0, 0],
  base: [0, -1, 0],
};

export function cupFeature(physics: KendamaPhysics, kind: CupKind) {
  const rotation = new Quaternion().copy(physics.ken.rotation());
  return {
    rim: new Vector3(...RIMS[kind]).applyQuaternion(rotation).add(physics.ken.translation()),
    normal: new Vector3(...NORMALS[kind]).applyQuaternion(rotation),
  };
}

export function cupSupported(physics: KendamaPhysics, kind: CupKind, maximumSpeed = 0.05): boolean {
  if (!physics.touchingKen()) return false;
  const { rim, normal } = cupFeature(physics, kind);
  const offset = new Vector3().copy(physics.ball.translation()).sub(rim);
  const height = offset.dot(normal);
  return normal.y > 0.99 && height > 0.015 && height < DIM.ballRadius
    && offset.addScaledVector(normal, -height).length() < 0.004
    && new Vector3().copy(physics.ball.linvel()).length() < maximumSpeed;
}
