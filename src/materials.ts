/** Body and contact properties shared by the complete tama and its proxies. */
export const TAMA_MASS = 0.070;
export const TAMA_LINEAR_DAMPING = 0.01;
export const TAMA_ANGULAR_DAMPING = 0.02;
// A hand-held ken has about the tama's effective mass and recoils into a damped
// grip, so a catch barely rebounds. Average rule: ken-tama 0.05, tama-floor 0.20.
export const KEN_TAMA_RESTITUTION = 0.05;
export const FLOOR_RESTITUTION = 0.35;
export const SPIKE_FRICTION = 0.6;
// Resistance to the string moving sideways across the wood, the only way its
// bends travel. A round cord rolls that way rather than sliding, so the wood
// takes next to nothing from it. Held bends that let go at a stroke would cost
// far more than any real rubbing, so the string is taken to roll freely.
export const STRING_KEN_FRICTION = 0;
