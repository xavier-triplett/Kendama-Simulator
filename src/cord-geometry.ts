import { Vector3 } from 'three';
import { MODEL_DIMENSIONS as DIM } from './assembly';

export const STEP = 1 / 120;
export const ROPE_LENGTH = 0.4;
export const BALL_RADIUS = DIM.ballRadius;
export const FLOOR_Y = -0.32;
export const KEN_ANCHOR = new Vector3(0, 0.0177681732, -0.00834);
export const BALL_ANCHOR = new Vector3(0.00010475, 0.02959385, 0.00000020);
