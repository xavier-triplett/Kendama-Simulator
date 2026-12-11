import { Vector3 } from 'three';

/** Taut line to a spherical tama, in coordinates relative to its center.
 * Tension acts at the tangent. Rotating the hole beyond it consumes cord
 * along a great circle even when the tangent itself stays still. */
export class BallWrap {
  readonly exit = new Vector3();
  arc = 0;
  private readonly radial = new Vector3();
  private readonly across = new Vector3();
  private angle = 0;
  private radius = 0;

  solve(toKen: Vector3, hole: Vector3, radius: number) {
    this.exit.copy(hole);
    this.arc = 0;
    const distance = toKen.length();
    if (radius <= 0 || distance <= radius || hole.lengthSq() < 1e-12) return;
    this.radius = radius;
    this.radial.copy(toKen).divideScalar(distance);
    this.angle = Math.acos(radius / distance);
    const turn = this.radial.angleTo(hole) - this.angle;
    if (turn <= 0) return;
    this.across.copy(hole).normalize();
    this.across.addScaledVector(this.radial, -this.across.dot(this.radial));
    if (this.across.lengthSq() < 1e-12) {
      const { x, y, z } = this.radial;
      if (Math.abs(z) < 0.9) this.across.set(-y, x, 0);
      else this.across.set(0, -z, y);
    }
    this.across.normalize();
    this.arc = radius * turn;
    this.surface(0, this.exit);
  }

  /** Distance along the arc from the tangent toward the hole. */
  surface(distance: number, target: Vector3) {
    const angle = this.angle + distance / this.radius;
    return target.copy(this.radial).multiplyScalar(Math.cos(angle))
      .addScaledVector(this.across, Math.sin(angle)).multiplyScalar(this.radius);
  }
}
