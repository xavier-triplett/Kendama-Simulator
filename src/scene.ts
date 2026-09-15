import * as THREE from 'three';
import { loadAuthenticModel } from './authentic-model';
import { KEN_ANCHOR, BALL_ANCHOR } from './physics';

type Position = { x: number; y: number; z: number };
type Rotation = Position & { w: number };
const ROPE_LENGTH = 0.4;
const ROPE_SEGMENTS = 48;
const ROPE_SIDES = 5;

/** Rendering owns no gameplay state: all transforms come from the physics world. */
export class KendamaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.OrthographicCamera;
  private readonly scene = new THREE.Scene();
  private readonly ken = new THREE.Group();
  private readonly ball = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly inputPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly ropeGeometry = new THREE.BufferGeometry();
  private readonly ropePositions = new Float32Array((ROPE_SEGMENTS + 1) * ROPE_SIDES * 3);
  private readonly ropePoints = Array.from({ length: ROPE_SEGMENTS + 1 }, () => new THREE.Vector3());
  private readonly ballMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xb8392e, roughness: 0.25, metalness: 0, clearcoat: 0.65, clearcoatRoughness: 0.22,
  });
  private lastCatch: 'cup' | 'spike' | null = null;
  private catchTime = -100;
  private readonly anchorKen = new THREE.Vector3();
  private readonly anchorBall = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly binormal = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 0, 1);

  constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.setAttribute('aria-label', 'Interactive kendama physics simulation');
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color(0xe8e6df);
    this.scene.fog = new THREE.Fog(0xe8e6df, 3.6, 8);
    this.camera = new THREE.OrthographicCamera(-1, 1, 0.55, -0.55, 0.01, 15);
    this.camera.position.set(0, 0.45, 2.4);
    this.camera.lookAt(0, 0.45, 0);

    this.scene.add(new THREE.HemisphereLight(0xf9fbff, 0x8b7963, 2.1));
    const key = new THREE.DirectionalLight(0xfff2df, 3.5);
    key.position.set(-1.5, 3, 2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -1.7;
    key.shadow.camera.right = 1.7;
    key.shadow.camera.top = 1.7;
    key.shadow.camera.bottom = -1.7;
    key.shadow.camera.near = 0.1;
    key.shadow.camera.far = 7;
    key.shadow.normalBias = 0.001;
    key.shadow.bias = -0.00005;
    key.shadow.radius = 3;
    key.target.position.set(0, 0.25, 0);
    this.scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xe8efff, 0.8);
    fill.position.set(2, 1, -1);
    this.scene.add(fill);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(100, 100), new THREE.MeshStandardMaterial({
      color: 0xe5e1d7, roughness: 1,
    }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.32;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.buildRope();
    this.scene.add(this.ken, this.ball);
    this.resize();
  }

  static async create(container: HTMLElement): Promise<KendamaScene> {
    const scene = new KendamaScene(container);
    try {
      const model = await loadAuthenticModel(scene.ballMaterial);
      scene.ken.add(model.ken);
      scene.ball.add(model.tama);
      return scene;
    } catch (error) {
      scene.dispose();
      throw error;
    }
  }

  private buildRope(): void {
    const indices: number[] = [];
    for (let i = 0; i < ROPE_SEGMENTS; i++) {
      for (let j = 0; j < ROPE_SIDES; j++) {
        const a = i * ROPE_SIDES + j;
        const b = i * ROPE_SIDES + (j + 1) % ROPE_SIDES;
        indices.push(a, b, a + ROPE_SIDES, b, b + ROPE_SIDES, a + ROPE_SIDES);
      }
    }
    this.ropeGeometry.setAttribute('position', new THREE.BufferAttribute(this.ropePositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.ropeGeometry.setIndex(indices);
    const rope = new THREE.Mesh(this.ropeGeometry, new THREE.MeshStandardMaterial({ color: 0xc5b08a, roughness: 1 }));
    rope.frustumCulled = false;
    rope.castShadow = true;
    this.scene.add(rope);
  }

  private updateRope(): void {
    this.anchorKen.copy(KEN_ANCHOR).applyQuaternion(this.ken.quaternion).add(this.ken.position);
    this.anchorBall.copy(BALL_ANCHOR).applyQuaternion(this.ball.quaternion).add(this.ball.position);
    const a = this.anchorKen;
    const b = this.anchorBall;
    const distance = a.distanceTo(b);
    // Approximate a slack hanging rope with a length-preserving parabolic curve.
    // Slight sideways sag avoids a degenerate folded line when the ends are vertically aligned.
    const side = Math.max(0, 1 - Math.abs(a.x - b.x) / 0.06) * 0.2;
    const sample = (sag: number, write: boolean): number => {
      let length = 0;
      let px = a.x, py = a.y, pz = a.z;
      for (let i = 0; i <= ROPE_SEGMENTS; i++) {
        const t = i / ROPE_SEGMENTS;
        const arc = 4 * t * (1 - t) * sag;
        const x = a.x + (b.x - a.x) * t + arc * side;
        const y = a.y + (b.y - a.y) * t - arc;
        const z = a.z + (b.z - a.z) * t;
        if (i > 0) length += Math.hypot(x - px, y - py, z - pz);
        if (write) this.ropePoints[i].set(x, y, z);
        px = x; py = y; pz = z;
      }
      return length;
    };
    let low = 0, high = ROPE_LENGTH / 2;
    if (distance < ROPE_LENGTH) {
      for (let i = 0; i < 12; i++) {
        const mid = (low + high) / 2;
        if (sample(mid, false) < ROPE_LENGTH) low = mid;
        else high = mid;
      }
    } else high = 0;
    sample((low + high) / 2, true);
    for (let i = 0; i <= ROPE_SEGMENTS; i++) {
      this.tangent.subVectors(this.ropePoints[Math.min(i + 1, ROPE_SEGMENTS)], this.ropePoints[Math.max(i - 1, 0)]).normalize();
      this.normal.crossVectors(this.tangent, this.up).normalize();
      if (this.normal.lengthSq() < 0.01) this.normal.set(1, 0, 0);
      this.binormal.crossVectors(this.tangent, this.normal).normalize();
      for (let j = 0; j < ROPE_SIDES; j++) {
        const angle = j / ROPE_SIDES * Math.PI * 2;
        const n = Math.cos(angle) * 0.00075;
        const bn = Math.sin(angle) * 0.00075;
        const offset = (i * ROPE_SIDES + j) * 3;
        this.ropePositions[offset] = this.ropePoints[i].x + this.normal.x * n + this.binormal.x * bn;
        this.ropePositions[offset + 1] = this.ropePoints[i].y + this.normal.y * n + this.binormal.y * bn;
        this.ropePositions[offset + 2] = this.ropePoints[i].z + this.normal.z * n + this.binormal.z * bn;
      }
    }
    this.ropeGeometry.attributes.position.needsUpdate = true;
    this.ropeGeometry.computeVertexNormals();
  }

  resize(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const halfHeight = Math.max(0.60, 0.40 / (width / height));
    this.camera.left = -halfHeight * width / height;
    this.camera.right = halfHeight * width / height;
    this.camera.top = halfHeight;
    this.camera.bottom = -halfHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  pointerToWorld(clientX: number, clientY: number): THREE.Vector3 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    const result = new THREE.Vector3();
    this.raycaster.ray.intersectPlane(this.inputPlane, result);
    return result;
  }

  render(kenPosition: Position, kenRotation: Rotation, ballPosition: Position, ballRotation: Rotation, alphaTime: number, catchKind: 'cup' | 'spike' | null): void {
    this.ken.position.copy(kenPosition);
    this.ken.quaternion.copy(kenRotation);
    this.ball.position.copy(ballPosition);
    this.ball.quaternion.copy(ballRotation);
    if (catchKind && catchKind !== this.lastCatch) this.catchTime = alphaTime;
    this.lastCatch = catchKind;
    const flash = Math.max(0, 1 - (alphaTime - this.catchTime) / 0.6);
    this.ballMaterial.emissive.setHex(0xffa35b);
    this.ballMaterial.emissiveIntensity = flash * 0.35;
    this.updateRope();
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        geometries.add(object.geometry);
        const group = Array.isArray(object.material) ? object.material : [object.material];
        group.forEach((material) => materials.add(material));
      }
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => {
      if (material instanceof THREE.MeshStandardMaterial) material.map?.dispose();
      material.dispose();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
