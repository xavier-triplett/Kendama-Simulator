import RAPIER from '@dimforge/rapier3d-compat';
import { KEN_TAMA_RESTITUTION } from './materials';
import { MODEL_DIMENSIONS as DIM } from './assembly';
import measured from './tama-profile.json';
import { createMetricCollider, type MetricBody } from './physics-units';

const PROFILE = measured.bore.map(([y, radius]) => [y / 1000, radius / 1000]);
const SECTORS = 12;
const HALF_TURN = Math.PI;

/** Convex pieces of the wooden tama; the measured spike bore remains empty. */
export function createTamaColliders(world: RAPIER.World, ball: MetricBody) {
  const inner = (y: number) => {
    // Continue the last measured taper to the axis above the bore end.
    // The submillimeter string tunnel is omitted from contact geometry.
    if (y > PROFILE.at(-1)![0]) return Math.max(0, PROFILE.at(-1)![1] - (y - PROFILE.at(-1)![0]));
    const i = PROFILE.findIndex(p => p[0] >= y);
    if (i <= 0) return PROFILE[Math.max(i, 0)][1];
    const a = PROFILE[i - 1], b = PROFILE[i];
    return a[1] + (b[1] - a[1]) * (y - a[0]) / (b[0] - a[0]);
  };
  // Each interval has a convex meridian. Splitting where its curvature changes
  // prevents a convex hull from bridging across the actual bore wall.
  const cuts = [PROFILE[0][0], -0.0036203, 0.0106329, 0.0232033, DIM.ballRadius];
  const colliders: RAPIER.Collider[] = [];
  const make = (vertices: number[]) => {
    const shape = RAPIER.ColliderDesc.convexHull(new Float32Array(vertices));
    if (!shape) throw new Error('Could not build a tama bore collider');
    colliders.push(createMetricCollider(world, shape.setDensity(0)
      .setFriction(0.65).setRestitution(KEN_TAMA_RESTITUTION), ball));
  };
  for (let band = 0; band < cuts.length - 1; band++) {
    const low = cuts[band], high = cuts[band + 1];
    const sectors = band === 3 ? 24 : SECTORS;
    const angularSteps = band === 3 ? 2 : 4;
    const stations = [low, high, ...(band === 3 ? [0.0282546] : []), ...PROFILE.map(p => p[0]).filter(y => y > low && y < high)];
    // Fine exterior sampling keeps cup and floor contacts smooth. Internal
    // sector boundaries meet exactly and do not alter the ball's silhouette.
    for (let polar = 1; polar < 45; polar++) {
      const y = DIM.ballRadius * Math.cos(polar * HALF_TURN / 45);
      if (y > low && y < high) stations.push(y);
    }
    for (let sector = 0; sector < sectors; sector++) {
      const vertices: number[] = [];
      for (const y of stations) {
        const outer = Math.sqrt(DIM.ballRadius ** 2 - y ** 2);
        for (let step = 0; step <= angularSteps; step++) {
          const angle = (sector + step / angularSteps) * 2 * Math.PI / sectors;
          // The inner chord is circumscribed, preserving the measured opening
          // radius at each sector midpoint; vertices overestimate it by at most
          // 0.364 mm. Exterior sampling remains at 7.5 degrees.
          for (const r of [inner(y) / Math.cos(Math.PI / sectors), outer]) {
            vertices.push(r * Math.cos(angle), y, r * Math.sin(angle));
          }
        }
      }
      make(vertices);
    }
  }
  return colliders;
}
