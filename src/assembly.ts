import * as THREE from 'three';

/** Original Printables 150764 files, with their millimeter print-bed coordinates. */
export const SOURCE_FILES = [
  'Ken A.stl', 'Ken B.stl', 'Big Cup.stl', 'Small Cup.stl',
  'Bottom Cup.stl', 'Spike.stl', 'Tama - Model.stl',
];

// Measurements come from source vertices and mating shoulders, not a fitted silhouette.
const SARADO_Y_MM = 13.4493408203125;
const BOTTOM_SHOULDER_Y_MM = 53.812095642089844 - 105;
const SPIKE_SHOULDER_Y_MM = 162.31634521484375 - 105;
const BOTTOM_BACK_Z_MM = 45.54425811767578;
const TAMA_SEAM_TO_CENTER_MM = (11.34547233581543 + 12.455111503601074) / 2;

export const MODEL_DIMENSIONS = {
  saradoY: SARADO_Y_MM / 1000,
  bigCupRim: [-0.03653353118896484, SARADO_Y_MM / 1000, 0] as const,
  smallCupRim: [0.034764892578125, SARADO_Y_MM / 1000, 0] as const,
  bottomCupRim: [0, (BOTTOM_SHOULDER_Y_MM - 40.04924774169922) / 1000, 0] as const,
  bigCupRadius: 0.021,
  smallCupRadius: 0.019,
  bottomCupRadius: 0.019,
  bigCupDepth: (19.533531188964844 - 10.835670471191406) / 1000,
  smallCupDepth: (17.764892578125 - 10.895610809326172) / 1000,
  bottomCupDepth: (85.593505859375 - 78.7208480834961) / 1000,
  bottomShoulderY: BOTTOM_SHOULDER_Y_MM / 1000,
  spikeShoulderY: SPIKE_SHOULDER_Y_MM / 1000,
  spikeTipY: (SPIKE_SHOULDER_Y_MM + 11.24686050415039) / 1000,
  ballRadius: 0.03004,
  ballHoleRadius: 0.01030,
  ballHoleLipY: -(15.478273391723633 + TAMA_SEAM_TO_CENTER_MM) / 1000,
};

export type AssembledPart = { part: 'ken' | 'tama'; name: string; geometry: THREE.BufferGeometry };

function transform(
  source: THREE.BufferGeometry,
  rows: readonly [number, number, number, number, number, number, number, number, number],
  shift: readonly [number, number, number],
): THREE.BufferGeometry {
  const g = source.clone();
  g.applyMatrix4(new THREE.Matrix4().set(
    rows[0] / 1000, rows[1] / 1000, rows[2] / 1000, shift[0] / 1000,
    rows[3] / 1000, rows[4] / 1000, rows[5] / 1000, shift[1] / 1000,
    rows[6] / 1000, rows[7] / 1000, rows[8] / 1000, shift[2] / 1000,
    0, 0, 0, 1,
  ));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Rigid assembly only: original triangles remain at their original uniform scale. */
export function assemblePart(name: string, geometry: THREE.BufferGeometry): AssembledPart[] {
  const ken = (g: THREE.BufferGeometry): AssembledPart[] => [{ part: 'ken', name, geometry: g }];
  switch (name) {
    case 'Ken A.stl':
      return ken(transform(geometry, [1, 0, 0, 0, -1, 0, 0, 0, -1], [-125, 105, 0]));
    case 'Ken B.stl':
      return ken(transform(geometry, [1, 0, 0, 0, 1, 0, 0, 0, 1], [-125, -105, 0]));
    case 'Big Cup.stl':
      return ken(transform(geometry, [0, 0, -1, 0, 1, 0, 1, 0, 0], [-17, SARADO_Y_MM - 105, -125]));
    case 'Small Cup.stl':
      return ken(transform(geometry, [0, 0, 1, 0, 1, 0, -1, 0, 0], [17, SARADO_Y_MM - 105, 125]));
    case 'Bottom Cup.stl':
      return ken(transform(geometry, [1, 0, 0, 0, 0, -1, 0, 1, 0], [0, BOTTOM_SHOULDER_Y_MM + BOTTOM_BACK_Z_MM, 0]));
    case 'Spike.stl':
      return ken(transform(geometry, [1, 0, 0, 0, 0, 1, 0, -1, 0], [-125, SPIKE_SHOULDER_Y_MM, 105]));
    case 'Tama - Model.stl': {
      const raw = geometry.index ? geometry.toNonIndexed() : geometry;
      const positions = raw.getAttribute('position');
      const normals = raw.getAttribute('normal');
      const parts: AssembledPart[] = [];
      for (const top of [true, false]) {
        const p: number[] = [], n: number[] = [];
        for (let i = 0; i < positions.count; i += 3) {
          // The two print-bed pieces are disjoint across x=125 mm.
          const triangleX = (positions.getX(i) + positions.getX(i + 1) + positions.getX(i + 2)) / 3;
          if ((triangleX < 125) !== top) continue;
          for (let j = 0; j < 3; j++) {
            p.push(positions.getX(i + j), positions.getY(i + j), positions.getZ(i + j));
            n.push(normals.getX(i + j), normals.getY(i + j), normals.getZ(i + j));
          }
        }
        const split = new THREE.BufferGeometry();
        split.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        split.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
        // Both halves share the same z=0 mating circle. Keep that seam exact.
        let g: THREE.BufferGeometry;
        if (top) {
          g = transform(split, [1, 0, 0, 0, 0, 1, 0, -1, 0], [-94.5687255859375, -TAMA_SEAM_TO_CENTER_MM, 103.2985]);
        } else {
          g = transform(split, [1, 0, 0, 0, 0, -1, 0, 1, 0], [-157.89295959472656, -TAMA_SEAM_TO_CENTER_MM, -109.162762]);
        }
        split.dispose();
        parts.push({ part: 'tama', name: top ? 'Tama upper shell' : 'Tama lower shell and hole', geometry: g });
      }
      if (raw !== geometry) raw.dispose();
      return parts;
    }
    default: throw new Error(`Unknown authentic kendama source part: ${name}`);
  }
}
