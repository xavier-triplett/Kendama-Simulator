import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { BALL_ANCHOR, BALL_RADIUS, KEN_ANCHOR, ROPE_LENGTH } from './cord-geometry';

const VIEW = new Vector3(0, 0.95, 1.45).normalize();
const UP = new Vector3(0, 1.45, -0.95).normalize();
// A sphere around the grip contains both holes, the entire string and the
// far side of the tama, regardless of spin or which side it passes on.
const REACH = KEN_ANCHOR.length() + ROPE_LENGTH + BALL_ANCHOR.length() + BALL_RADIUS;
// A longer lens reduces the apparent size change between the near and
// far sides of an orbit, so we can frame the toy more tightly.
const LENS_ZOOM = 1.6;
const PADDING = 0.036;
// Leave extra space on the near (high) side of a vertical orbit.
const HEADROOM = 0.03;
const HAND_ROOM = 0.17;
export const PLAY_ZOOM = 1.4;

/** Only grip travel can move the view. A revolution, wrap or release cannot
 * move the background, change pointer scale or trigger a zoom. */
export class GripCamera {
  private readonly target = new Vector3();
  private readonly offset = new Vector3();
  private readonly previousGrip = new Vector3();
  private distance = 0;
  private horizontalLimit = 0;
  private verticalLimit = 0;
  private ready = false;
  private fit = 1;
  private aimHeight = HEADROOM / 2;

  constructor(private magnification = 1) {}

  /** Zero restores full orbit framing. Only explicit input changes zoom. */
  adjustZoom(camera: PerspectiveCamera, step: number) {
    this.magnification = step === 0 ? 1 : MathUtils.clamp(this.magnification + 0.1 * step, 1, 1.9);
    this.updateLens(camera);
  }

  private updateLens(camera: PerspectiveCamera) {
    camera.zoom = LENS_ZOOM * this.fit * this.magnification;
    camera.updateProjectionMatrix();
    // Keep the hanging tama in the tighter crop without tracking its motion.
    this.aimHeight = HEADROOM / 2 - 0.7 * REACH * (1 - 1 / this.magnification);
  }

  reset() { this.ready = false; }

  resize(camera: PerspectiveCamera, width: number, height: number) {
    camera.aspect = width / height;
    // Keep the orbit clear of compact controls. On narrow screens widen
    // the lens instead of retreating through the scene's fog.
    const usable = width < 600 ? Math.max(0.2, 1 - 290 / height) : 1;
    const tangent = Math.tan(MathUtils.degToRad(camera.fov / 2));
    this.fit = Math.min(1, usable, camera.aspect);
    this.updateLens(camera);
    // Distance to a perspective side plane is (depth * slope - offset)
    // divided by sqrt(1 + slope^2). The shorter usable axis limits the fit.
    const slope = tangent / LENS_ZOOM;
    this.distance = (REACH * Math.hypot(1, slope) + PADDING + HEADROOM / 2) / slope;

    // Keep the hand's tracking limits independent of lens zoom.
    const x = tangent * camera.aspect / this.fit;
    const y = tangent * usable / this.fit;
    const trackingDistance = (REACH * Math.hypot(1, tangent) + HAND_ROOM) / tangent;
    this.horizontalLimit = Math.min(0.34, (trackingDistance * x - REACH * Math.hypot(1, x)) * 0.8);
    this.verticalLimit = Math.min(0.16, (trackingDistance * y - REACH * Math.hypot(1, y)) * 0.8);
    this.reset();
  }

  follow(camera: PerspectiveCamera, grip: Vector3, seconds: number) {
    // Reacquire a discontinuous placement beyond the old swing radius.
    if (!this.ready || grip.distanceToSquared(this.previousGrip) > REACH ** 2) {
      this.target.copy(grip);
      this.ready = true;
    } else {
      const delta = this.offset.subVectors(grip, this.target);
      const blend = 1 - Math.exp(-6 * MathUtils.clamp(seconds, 0, 0.1));
      // Ease into following near the edge, retaining a hard outer limit
      // even on the fastest lift. Allow for 9 cm of travel towards the lens.
      const follow = (travel: number, limit: number) => {
        const excess = Math.abs(travel) - limit * 0.9;
        return Math.sign(travel) * Math.max(0, excess * blend, Math.abs(travel) - limit);
      };
      this.target.x += follow(delta.x, this.horizontalLimit);
      this.target.addScaledVector(UP, follow(delta.dot(UP), this.verticalLimit));
      this.target.addScaledVector(VIEW, follow(delta.dot(VIEW), 0.09));
    }
    this.previousGrip.copy(grip);
    const aim = this.offset.copy(this.target).addScaledVector(UP, this.aimHeight);
    camera.position.copy(aim).addScaledVector(VIEW, this.distance);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
  }
}
