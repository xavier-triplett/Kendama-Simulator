import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { assemblePart, SOURCE_FILES } from './assembly';

/** Paint follows the assembled tama coordinates, including its physical hole. */
function addTamaGuideBand(material: THREE.MeshPhysicalMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>',
      '#include <common>\nvarying vec3 vTamaPosition;').replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvTamaPosition = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>',
      '#include <common>\nvarying vec3 vTamaPosition;').replace('#include <color_fragment>', `
        #include <color_fragment>
        float edge = max(fwidth(vTamaPosition.y), 0.00002);
        float band = smoothstep(-0.022 - edge, -0.022 + edge, vTamaPosition.y)
          * (1.0 - smoothstep(-0.011 - edge, -0.011 + edge, vTamaPosition.y));
        float exterior = smoothstep(0.0285, 0.0295, length(vTamaPosition));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.92, 0.87), band * exterior);
      `);
  };
  material.customProgramCacheKey = () => 'kendama-tama-guide-band-v1';
}

/** Load the author's original meshes. Missing assets are fatal: no substitute shape. */
export async function loadAuthenticModel(ballMaterial: THREE.MeshPhysicalMaterial,
  onProgress: (percent: number) => void = () => undefined) {
  addTamaGuideBand(ballMaterial);
  const loader = new STLLoader();
  const ken = new THREE.Group();
  const tama = new THREE.Group();
  ken.name = 'JH authentic kendama — original assembled STL parts';
  tama.name = 'JH authentic tama — original assembled STL halves';
  const wood = new THREE.MeshPhysicalMaterial({
    color: 0xc99a62, roughness: 0.48, clearcoat: 0.16, clearcoatRoughness: 0.5,
  });
  const progress = SOURCE_FILES.map(() => 0);
  let failed = false;
  const sources = new Set<THREE.BufferGeometry>();
  const report = () => {
    if (!failed) onProgress(Math.floor(progress.reduce((sum, value) => sum + value, 0) / progress.length));
  };
  try {
    const loaded = await Promise.all(SOURCE_FILES.map(async (name, index) => {
      try {
        const geometry = await loader.loadAsync(`${import.meta.env?.BASE_URL ?? './'}models/authentic/${encodeURIComponent(name)}`,
          event => {
            if (event.lengthComputable) progress[index] = event.loaded / event.total * 100;
            report();
          });
        if (failed) {
          geometry.dispose();
          throw new Error('Model loading was cancelled.');
        }
        sources.add(geometry);
        progress[index] = 100;
        report();
        return { name, geometry };
      } catch {
        failed = true;
        throw new Error(`Could not download the model file ${name}. Check your connection and reload to retry.`);
      }
    }));
    for (const { name, geometry } of loaded) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      // Three's crease utility uses a fixed coordinate hash tolerance. Compute in
      // original millimeters, before scaling to meters, to avoid centimeter-wide
      // normal buckets and visible bands across these small objects.
      const shadedSource = toCreasedNormals(geometry, Math.PI * 35 / 180);
      try {
        const parts = assemblePart(name, shadedSource);
        for (const part of parts) {
          const mesh = new THREE.Mesh(part.geometry, part.part === 'ken' ? wood : ballMaterial);
          mesh.name = part.name;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          (part.part === 'ken' ? ken : tama).add(mesh);
        }
      } finally {
        if (shadedSource !== geometry) shadedSource.dispose();
      }
    }
    return { ken, tama };
  } catch (error) {
    failed = true;
    for (const group of [ken, tama]) {
      group.traverse(object => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
    }
    wood.dispose();
    throw error;
  } finally {
    for (const geometry of sources) geometry.dispose();
  }
}
