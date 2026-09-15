import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { assemblePart, SOURCE_FILES } from './assembly';

/** Load the author's original meshes. Missing assets are fatal: no substitute shape. */
export async function loadAuthenticModel(ballMaterial: THREE.MeshPhysicalMaterial) {
  const loader = new STLLoader();
  const ken = new THREE.Group();
  const tama = new THREE.Group();
  ken.name = 'JH authentic kendama — original assembled STL parts';
  tama.name = 'JH authentic tama — original assembled STL halves';
  const wood = new THREE.MeshPhysicalMaterial({
    color: 0xbf935f, roughness: 0.48, clearcoat: 0.12, clearcoatRoughness: 0.55,
  });
  const loaded = await Promise.all(SOURCE_FILES.map(async name => ({
    name,
    geometry: await loader.loadAsync(`/models/authentic/${encodeURIComponent(name)}`),
  })));
  for (const { name, geometry } of loaded) {
    // Three's crease utility uses a fixed coordinate hash tolerance. Compute in
    // original millimeters, before scaling to meters, to avoid centimeter-wide
    // normal buckets and visible bands across these small objects.
    const shadedSource = toCreasedNormals(geometry, Math.PI * 35 / 180);
    for (const part of assemblePart(name, shadedSource)) {
      const mesh = new THREE.Mesh(part.geometry,
        part.part === 'ken' ? wood : ballMaterial);
      mesh.name = part.name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      (part.part === 'ken' ? ken : tama).add(mesh);
    }
    shadedSource.dispose();
  }
  return { ken, tama };
}
