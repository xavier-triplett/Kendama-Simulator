import * as THREE from 'three';
import { loadAuthenticModel } from './authentic-model';
import { FLOOR_SIZE, FLOOR_Y, type KendamaPhysics } from './physics';
import { GripCamera, PLAY_ZOOM } from './grip-camera';
import { CORD_RADIUS, ROPE_RINGS } from './rope-visual';

const ROPE_SIDES = 5;

/** Rendering owns no gameplay state: all transforms come from the physics world. */
export class KendamaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  private readonly scene = new THREE.Scene();
  private readonly view = new GripCamera(PLAY_ZOOM);
  private readonly ken = new THREE.Group();
  private readonly ball = new THREE.Group();
  private readonly keyLight = new THREE.DirectionalLight(0xfff3e2, 3.0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly inputPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly ropeGeometry = new THREE.BufferGeometry();
  private readonly ropePositions = new Float32Array(ROPE_RINGS * ROPE_SIDES * 3);
  private readonly ropeCourse = Array.from({ length: ROPE_RINGS }, () => new THREE.Vector3());
  private readonly ballMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xc42d28, roughness: 0.32, metalness: 0, clearcoat: 0.4, clearcoatRoughness: 0.26,
  });
  private readonly tangent = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly binormal = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 0, 1);
  contextLost = false;
  onResize: () => void = () => undefined;
  private resolutionQuery: MediaQueryList | null = null;
  private readonly resolutionChanged = () => { this.watchResolution(); this.resize(); };
  private readonly contextLostHandler = (event: Event) => { event.preventDefault(); this.contextLost = true; };
  private readonly contextRestoredHandler = () => { this.contextLost = false; };

  private watchResolution(): void {
    this.resolutionQuery?.removeEventListener('change', this.resolutionChanged);
    this.resolutionQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.resolutionQuery.addEventListener('change', this.resolutionChanged);
  }

  constructor(private readonly container: HTMLElement) {
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      throw new Error('This browser or device does not support WebGL. Try another browser or enable hardware acceleration.');
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.renderer.domElement.setAttribute('aria-label', 'Interactive kendama physics simulation');
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextlost', this.contextLostHandler);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.contextRestoredHandler);
    this.scene.background = new THREE.Color(0xbfc3c7);
    this.scene.fog = new THREE.Fog(0xbfc3c7, 3.6, 8);
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.01, 20);

    this.scene.add(new THREE.HemisphereLight(0xf4f7ff, 0x77716b, 1.75));
    const key = this.keyLight;
    key.position.set(-1.6, 3.5, 1.8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -1.2;
    key.shadow.camera.right = 1.2;
    key.shadow.camera.top = 1.2;
    key.shadow.camera.bottom = -1.2;
    key.shadow.camera.near = 0.1;
    key.shadow.camera.far = 7;
    key.shadow.normalBias = 0.0004;
    key.shadow.bias = -0.00005;
    key.shadow.radius = 3;
    key.target.position.set(0, 0.25, 0);
    this.scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xe8efff, 0.6);
    fill.position.set(2, 1, -1);
    this.scene.add(fill);

    const floorMaterial = new THREE.MeshStandardMaterial({ color: 0xbfc0c2, roughness: 1 });
    // Grid lines live on the receiving surface, so shadows cross them naturally.
    floorMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <common>',
        '#include <common>\nvarying vec2 vFloorGrid;').replace('#include <begin_vertex>',
        '#include <begin_vertex>\nvFloorGrid = position.xy;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
        #include <common>
        varying vec2 vFloorGrid;
        float floorGridLine(vec2 point, float spacing) {
          vec2 grid = point / spacing;
          vec2 edge = abs(fract(grid - 0.5) - 0.5) / max(fwidth(grid), vec2(0.0001));
          return 1.0 - min(min(edge.x, edge.y), 1.0);
        }
      `).replace('#include <color_fragment>', `
        #include <color_fragment>
        float floorDistance = length(vec2(vFloorGrid.x, -vFloorGrid.y) - cameraPosition.xz);
        float minorLine = floorGridLine(vFloorGrid, 0.1) * (1.0 - smoothstep(1.5, 4.0, floorDistance));
        float majorLine = floorGridLine(vFloorGrid, 0.5) * (1.0 - smoothstep(3.0, 7.0, floorDistance));
        diffuseColor.rgb *= 1.0 - max(minorLine * 0.14, majorLine * 0.30);
      `);
    };
    floorMaterial.customProgramCacheKey = () => 'kendama-floor-grid-v1';
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR_SIZE, FLOOR_SIZE), floorMaterial);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.buildRope();
    this.scene.add(this.ken, this.ball);
    this.resize();
    this.watchResolution();
  }

  static async create(container: HTMLElement, onProgress?: (percent: number) => void): Promise<KendamaScene> {
    const scene = new KendamaScene(container);
    try {
      const model = await loadAuthenticModel(scene.ballMaterial, onProgress);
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
    for (let i = 0; i < ROPE_RINGS - 1; i++) {
      for (let j = 0; j < ROPE_SIDES; j++) {
        const a = i * ROPE_SIDES + j;
        const b = i * ROPE_SIDES + (j + 1) % ROPE_SIDES;
        indices.push(a, b, a + ROPE_SIDES, b, b + ROPE_SIDES, a + ROPE_SIDES);
      }
    }
    this.ropeGeometry.setAttribute('position', new THREE.BufferAttribute(this.ropePositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.ropeGeometry.setIndex(indices);
    const rope = new THREE.Mesh(this.ropeGeometry, new THREE.MeshStandardMaterial({ color: 0x202124, roughness: 0.95 }));
    rope.frustumCulled = false;
    rope.castShadow = true;
    this.scene.add(rope);
  }

  resetCamera(): void {
    this.view.reset();
  }

  setBallColor(color: string | number): void { this.ballMaterial.color.set(color); }

  private updateRope() {
    const ropePoints = this.ropeCourse;
    for (let i = 0; i < ROPE_RINGS; i++) {
      this.tangent.subVectors(ropePoints[Math.min(i + 1, ROPE_RINGS - 1)], ropePoints[Math.max(i - 1, 0)]).normalize();
      // Transport the cross section along the tube so passing through the
      // reference axis cannot flip adjacent rings and pinch the string.
      if (i === 0) this.normal.crossVectors(this.tangent, this.up);
      else this.normal.addScaledVector(this.tangent, -this.normal.dot(this.tangent));
      if (this.normal.lengthSq() < 1e-8) {
        this.normal.set(1, 0, 0);
        if (Math.abs(this.tangent.x) > 0.9) this.normal.set(0, 1, 0);
        this.normal.cross(this.tangent);
      }
      this.normal.normalize();
      this.binormal.crossVectors(this.tangent, this.normal).normalize();
      for (let j = 0; j < ROPE_SIDES; j++) {
        const angle = j / ROPE_SIDES * Math.PI * 2;
        const n = Math.cos(angle) * CORD_RADIUS;
        const bn = Math.sin(angle) * CORD_RADIUS;
        const offset = (i * ROPE_SIDES + j) * 3;
        this.ropePositions[offset] = ropePoints[i].x + this.normal.x * n + this.binormal.x * bn;
        this.ropePositions[offset + 1] = ropePoints[i].y + this.normal.y * n + this.binormal.y * bn;
        this.ropePositions[offset + 2] = ropePoints[i].z + this.normal.z * n + this.binormal.z * bn;
      }
    }
    this.ropeGeometry.attributes.position.needsUpdate = true;
    this.ropeGeometry.computeVertexNormals();
  }

  adjustZoom(step: number): void {
    this.view.adjustZoom(this.camera, step);
    this.view.follow(this.camera, this.ken.position, 0);
    this.onResize();
  }

  resize(): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.view.resize(this.camera, width, height);
    this.renderer.setSize(width, height, false);
    this.onResize();
  }

  pointerToWorld(clientX: number, clientY: number, depth = 0): THREE.Vector3 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2((clientX - rect.left) / Math.max(rect.width, 1) * 2 - 1,
      -(clientY - rect.top) / Math.max(rect.height, 1) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    this.inputPlane.constant = -depth;
    const result = new THREE.Vector3(this.ken.position.x, this.ken.position.y, depth);
    return this.raycaster.ray.intersectPlane(this.inputPlane, result) ?? result;
  }

  render(physics: KendamaPhysics, alpha: number, deltaSeconds: number): void {
    if (this.contextLost) return;
    const pose = physics.sample(alpha);
    const { kenPosition, kenRotation, ballPosition, ballRotation } = pose;
    physics.cord.sample(physics, pose, alpha, this.ropeCourse);
    this.ken.position.copy(kenPosition);
    this.ken.quaternion.copy(kenRotation);
    this.ball.position.copy(ballPosition);
    this.ball.quaternion.copy(ballRotation);
    // Keep the shadow volume with the toy as the player travels across the floor.
    this.keyLight.position.set(kenPosition.x - 1.6, kenPosition.y + 3.05, kenPosition.z + 1.8);
    this.keyLight.target.position.set(kenPosition.x, kenPosition.y - 0.2, kenPosition.z);
    this.updateRope();
    this.view.follow(this.camera, this.ken.position, deltaSeconds);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.resolutionQuery?.removeEventListener('change', this.resolutionChanged);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.contextLostHandler);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.contextRestoredHandler);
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
