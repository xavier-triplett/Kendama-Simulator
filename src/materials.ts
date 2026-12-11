/** Body and contact properties shared by the complete tama and its proxies. */
export const TAMA_MASS = 0.070;
// The assembled mass includes the stopper. Estimate 20 mm of tied cord
// just below the narrow tunnel, separate from the free 40 cm strand.
export const CORD_DENSITY = 0.00075; // kg/m
export const KNOT_MASS = 0.020 * CORD_DENSITY;
export const KNOT_OFFSET = 0.024;
export const STRAND_FRICTION = 0.14;
export const CORD_BALL_FRICTION = 0.18;
export const TAMA_LINEAR_DAMPING = 0.01;
export const TAMA_ANGULAR_DAMPING = 0.02;
// A hand-held ken has about the tama's effective mass and recoils into a damped
// grip, so a catch barely rebounds. Average rule: ken-tama 0.05, tama-floor 0.20.
export const KEN_TAMA_RESTITUTION = 0.05;
export const FLOOR_RESTITUTION = 0.35;
export const SPIKE_FRICTION = 0.6;
// A loaded bend moves sideways by rolling on the ken. Use much less
// resistance than for sliding one strand lengthwise across another.
export const STRING_KEN_FRICTION = 0.005;
