import { Vector3 } from 'three';
import { STRAND_FRICTION } from './materials';

const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** Capsule contact between non-neighbouring links of a slack cord.
 * Endpoint weights distribute impulses without moving either knot. */
export class StrandContact {
  private readonly u = new Vector3();
  private readonly v = new Vector3();
  private readonly gap = new Vector3();
  private readonly normal = new Vector3();
  private readonly slip = new Vector3();
  private readonly startGap = new Vector3();
  private readonly shift = new Vector3();
  private readonly oldShift = new Vector3();

  constructor(private readonly diameter: number) {}

  solve(points: Vector3[], previous: readonly Vector3[], old: Vector3[]) {
    const last = points.length - 1;
    for (let i = 0; i < last - 2; i++) {
      const a = points[i], b = points[i + 1];
      const a0 = previous[i], b0 = previous[i + 1];
      const minX = Math.min(a.x, b.x, a0.x, b0.x) - this.diameter;
      const maxX = Math.max(a.x, b.x, a0.x, b0.x) + this.diameter;
      const minY = Math.min(a.y, b.y, a0.y, b0.y) - this.diameter;
      const maxY = Math.max(a.y, b.y, a0.y, b0.y) + this.diameter;
      const minZ = Math.min(a.z, b.z, a0.z, b0.z) - this.diameter;
      const maxZ = Math.max(a.z, b.z, a0.z, b0.z) + this.diameter;
      for (let j = i + 2; j < last; j++) {
        const c = points[j], d = points[j + 1];
        const c0 = previous[j], d0 = previous[j + 1];
        if (Math.max(c.x, d.x, c0.x, d0.x) < minX || Math.min(c.x, d.x, c0.x, d0.x) > maxX
          || Math.max(c.y, d.y, c0.y, d0.y) < minY || Math.min(c.y, d.y, c0.y, d0.y) > maxY
          || Math.max(c.z, d.z, c0.z, d0.z) < minZ || Math.min(c.z, d.z, c0.z, d0.z) > maxZ) continue;

        // Closest material coordinates on the finite segments, including
        // end-on-side contact and nearly parallel strands.
        const u = this.u.subVectors(b, a), v = this.v.subVectors(d, c);
        const gap = this.gap.subVectors(a, c);
        const uu = u.lengthSq(), vv = v.lengthSq(), uv = u.dot(v);
        if (uu < 1e-14 || vv < 1e-14) continue;
        const gu = gap.dot(u), gv = gap.dot(v);
        const det = uu * vv - uv * uv;
        let s = det > 1e-9 * uu * vv ? clamp((uv * gv - vv * gu) / det) : 0;
        const t = clamp((gv + s * uv) / vv);
        s = clamp((t * uv - gu) / uu);
        gap.addScaledVector(u, s).addScaledVector(v, -t);
        const distance = gap.length();
        const interior = s > 0 && s < 1 && t > 0 && t < 1;
        if (!interior && distance >= this.diameter) continue;
        const start = this.startGap.lerpVectors(a0, b0, s).sub(this.slip.lerpVectors(c0, d0, t));
        const normal = this.normal;
        if (distance > 1e-10) normal.copy(gap).divideScalar(distance);
        else {
          normal.crossVectors(u, v);
          if (normal.lengthSq() < 1e-20) normal.copy(start);
          if (normal.lengthSq() < 1e-20) continue;
          normal.normalize();
        }
        // Preserve the side on which the strands approached. Check the
        // crossing at the same material coordinates to reject near misses.
        if (interior && start.dot(normal) < 0) {
          const time = -start.dot(normal) / (distance - start.dot(normal));
          if (this.slip.lerpVectors(start, gap, time).lengthSq() <= this.diameter ** 2) normal.negate();
        }
        const depth = this.diameter - gap.dot(normal);
        if (depth <= 0) continue;
        const wa = i === 0 ? 0 : 1 - s, wb = s, wc = t - 1, wd = j + 1 === last ? 0 : -t;
        const weight = wa * wa + wb * wb + wc * wc + wd * wd;
        if (weight < 1e-6) continue;

        const slip = this.slip.subVectors(gap, start);
        const speed = slip.dot(normal);
        slip.addScaledVector(normal, -speed);
        const friction = Math.min(1, STRAND_FRICTION * depth / Math.max(1e-12, slip.length()));
        this.shift.copy(normal).multiplyScalar(depth).addScaledVector(slip, -friction).divideScalar(weight);
        // Project existing overlap without turning it into bounce velocity.
        this.oldShift.copy(normal).multiplyScalar((depth + Math.min(0, speed)) / weight);
        a.addScaledVector(this.shift, wa); old[i].addScaledVector(this.oldShift, wa);
        b.addScaledVector(this.shift, wb); old[i + 1].addScaledVector(this.oldShift, wb);
        c.addScaledVector(this.shift, wc); old[j].addScaledVector(this.oldShift, wc);
        d.addScaledVector(this.shift, wd); old[j + 1].addScaledVector(this.oldShift, wd);
      }
    }
  }
}
