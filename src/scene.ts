import * as THREE from 'three';
import { loadAuthenticModel } from './authentic-model';
import { KEN_ANCHOR, BALL_ANCHOR, ROPE_LENGTH, BALL_RADIUS, FLOOR_SIZE, FLOOR_Y } from './physics';
import { RopeVisual, type KenContact } from './rope-visual';

type Position = { x: number; y: number; z: number };
type Rotation = Position & { w: number };
const ROPE_SEGMENTS = 24;
// A slack string hangs in curves, so each link of its chain is drawn as several
// rings of a smooth curve through the chain's points.
const ROPE_RINGS_PER_LINK = 4;
const ROPE_RINGS = ROPE_SEGMENTS * ROPE_RINGS_PER_LINK + 1;
const ROPE_SIDES = 5;

/** Rendering owns no gameplay state: all transforms come from the physics world. */
export class KendamaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  private readonly scene = new THREE.Scene();
  private readonly cameraTarget = new THREE.Vector3(0, 0.28, 0);
  private readonly cameraDirection = new THREE.Vector3(0, 0.95, 1.45).normalize();
  private readonly cameraUp = new THREE.Vector3(0, 1.45, -0.95).normalize();
  private readonly kenBounds: THREE.Vector3[] = [];
  private readonly framePoints = Array.from({ length: 16 }, () => new THREE.Vector3());
  private readonly desiredCameraTarget = new THREE.Vector3();
  private readonly cameraOffset = new THREE.Vector3();
  private cameraDistance = 1.05;
  private frameTop = 1;
  private frameBottom = 1;
  private cameraFramed = false;
  private cameraPointer: number | null = null;
  private readonly holdCamera = (event: PointerEvent) => {
    if (this.cameraPointer === null) this.cameraPointer = event.pointerId;
  };
  private readonly releaseCamera = (event: PointerEvent) => {
    if (event.pointerId === this.cameraPointer) this.cameraPointer = null;
  };
  private readonly releaseCameraOnBlur = () => { this.cameraPointer = null; };
  private readonly ken = new THREE.Group();
  private readonly ball = new THREE.Group();
  private readonly keyLight = new THREE.DirectionalLight(0xfff3e2, 3.0);
  private readonly raycaster = new THREE.Raycaster();
  private readonly inputPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  private readonly ropeGeometry = new THREE.BufferGeometry();
  private readonly ropePositions = new Float32Array(ROPE_RINGS * ROPE_SIDES * 3);
  private readonly rope = new RopeVisual(ROPE_LENGTH);
  private readonly ropeCurve = new THREE.CatmullRomCurve3(this.rope.points, false, 'centripetal');
  private readonly ropeCourse = Array.from({ length: ROPE_RINGS }, () => new THREE.Vector3());
  private readonly ballMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xc42d28, roughness: 0.32, metalness: 0, clearcoat: 0.4, clearcoatRoughness: 0.26,
  });
  private readonly anchorKen = new THREE.Vector3();
  private readonly anchorBall = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly binormal = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 0, 1);
  private readonly kenInverse = new THREE.Quaternion();
  // Set once the physics can say where the ken's wood is; the string is drawn straight until then.
  private kenContact: KenContact | undefined;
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
    // Keep the projection fixed from the first pointer sample through release.
    container.addEventListener('gotpointercapture', this.holdCamera);
    container.addEventListener('lostpointercapture', this.releaseCamera);
    window.addEventListener('pointerup', this.releaseCamera);
    window.addEventListener('pointercancel', this.releaseCamera);
    window.addEventListener('blur', this.releaseCameraOnBlur);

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
      const bounds = new THREE.Box3().setFromObject(model.ken);
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
          for (const z of [bounds.min.z, bounds.max.z]) scene.kenBounds.push(new THREE.Vector3(x, y, z));
        }
      }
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

  resetRope(): void {
    this.rope.reset();
    this.cameraPointer = null;
    this.cameraFramed = false;
  }

  setBallColor(color: string | number): void { this.ballMaterial.color.set(color); }

  /** Keep the drawn string off the ken. `clearWood` moves a point, given in the ken's frame, out of its wood. */
  setStringObstacle(clearWood: (point: THREE.Vector3) => void): void {
    this.kenContact = {
      bends: [],
      loaded: false,
      clear: point => {
        point.sub(this.ken.position).applyQuaternion(this.kenInverse);
        clearWood(point);
        point.applyQuaternion(this.ken.quaternion).add(this.ken.position);
      },
    };
  }

  private updateRope(deltaSeconds: number): void {
    this.anchorKen.copy(KEN_ANCHOR).applyQuaternion(this.ken.quaternion).add(this.ken.position);
    this.anchorBall.copy(BALL_ANCHOR).applyQuaternion(this.ball.quaternion).add(this.ball.position);
    this.kenInverse.copy(this.ken.quaternion).invert();
    const chain = this.rope.update(this.anchorKen, this.anchorBall, deltaSeconds, this.ball.position, BALL_RADIUS,
      this.kenContact);
    const ropePoints = this.ropeCourse;
    for (let ring = 0; ring < ROPE_RINGS; ring++) {
      // A string at full stretch turns sharply where it bends over wood, so it
      // is drawn link by link. A slack one is drawn as a curve through the chain.
      if (this.rope.atFullStretch) {
        const link = Math.min(ROPE_SEGMENTS - 1, Math.floor(ring / ROPE_RINGS_PER_LINK));
        ropePoints[ring].lerpVectors(chain[link], chain[link + 1], ring / ROPE_RINGS_PER_LINK - link);
      } else {
        this.ropeCurve.getPoint(ring / (ROPE_RINGS - 1), ropePoints[ring]);
      }
    }
    for (let i = 0; i < ROPE_RINGS; i++) {
      this.tangent.subVectors(ropePoints[Math.min(i + 1, ROPE_RINGS - 1)], ropePoints[Math.max(i - 1, 0)]).normalize();
      this.normal.crossVectors(this.tangent, this.up).normalize();
      if (this.normal.lengthSq() < 0.01) this.normal.set(1, 0, 0);
      this.binormal.crossVectors(this.tangent, this.normal).normalize();
      for (let j = 0; j < ROPE_SIDES; j++) {
        const angle = j / ROPE_SIDES * Math.PI * 2;
        const n = Math.cos(angle) * 0.00075;
        const bn = Math.sin(angle) * 0.00075;
        const offset = (i * ROPE_SIDES + j) * 3;
        this.ropePositions[offset] = ropePoints[i].x + this.normal.x * n + this.binormal.x * bn;
        this.ropePositions[offset + 1] = ropePoints[i].y + this.normal.y * n + this.binormal.y * bn;
        this.ropePositions[offset + 2] = ropePoints[i].z + this.normal.z * n + this.binormal.z * bn;
      }
    }
    this.ropeGeometry.attributes.position.needsUpdate = true;
    this.ropeGeometry.computeVertexNormals();
  }

  private frameCamera(deltaSeconds: number): void {
    if (this.cameraPointer !== null || this.kenBounds.length !== 8) return;
    for (let i = 0; i < 8; i++) {
      this.framePoints[i].copy(this.kenBounds[i]).applyQuaternion(this.ken.quaternion).add(this.ken.position);
      // A sphere's framing must not wobble as its orientation changes.
      this.framePoints[i + 8].set(i & 4 ? BALL_RADIUS : -BALL_RADIUS,
        i & 2 ? BALL_RADIUS : -BALL_RADIUS, i & 1 ? BALL_RADIUS : -BALL_RADIUS).add(this.ball.position);
    }
    const count = this.framePoints.length + this.rope.points.length;
    const pointAt = (index: number) => index < this.framePoints.length
      ? this.framePoints[index] : this.rope.points[index - this.framePoints.length];
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.1);
    const tangent = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    // A dead zone lets the hand move against a stable background. Once it
    // leaves that region, the camera follows only the excess distance.
    const focus = this.desiredCameraTarget.copy(this.ken.position).addScaledVector(this.cameraUp, -0.12);
    if (!this.cameraFramed) this.cameraTarget.copy(focus);
    else {
      const halfHeight = this.cameraDistance * tangent;
      const horizontalLimit = halfHeight * this.camera.aspect * 0.22;
      const verticalLimit = halfHeight * 0.18;
      const depthLimit = 0.1;
      this.cameraOffset.copy(focus).sub(this.cameraTarget);
      const horizontal = this.cameraOffset.x;
      const vertical = this.cameraOffset.dot(this.cameraUp);
      const depth = this.cameraOffset.dot(this.cameraDirection);
      this.desiredCameraTarget.copy(this.cameraTarget);
      if (Math.abs(horizontal) > horizontalLimit) {
        this.desiredCameraTarget.x += horizontal - Math.sign(horizontal) * horizontalLimit;
      }
      if (Math.abs(vertical) > verticalLimit) {
        this.desiredCameraTarget.addScaledVector(this.cameraUp,
          vertical - Math.sign(vertical) * verticalLimit);
      }
      if (Math.abs(depth) > depthLimit) {
        this.desiredCameraTarget.addScaledVector(this.cameraDirection, depth - Math.sign(depth) * depthLimit);
      }
      this.cameraTarget.lerp(this.desiredCameraTarget, 1 - Math.exp(-3 * dt));
    }

    let distance = Math.max(0.68 / (2 * tangent), 0.24 / (2 * tangent * this.camera.aspect));
    const centerY = this.cameraTarget.dot(this.cameraUp);
    const centerDepth = this.cameraTarget.dot(this.cameraDirection);
    // Include the entire toy around the ken-led center. The extra margin
    // gives the smooth outward zoom time to respond to a toss.
    for (let i = 0; i < count; i++) {
      const point = pointAt(i);
      const depth = point.dot(this.cameraDirection) - centerDepth;
      const y = point.dot(this.cameraUp) - centerY;
      const verticalRoom = y >= 0 ? this.frameTop : this.frameBottom;
      distance = Math.max(distance,
        depth + (Math.abs(y) + 0.075) / (tangent * verticalRoom),
        depth + (Math.abs(point.x - this.cameraTarget.x) + 0.075) / (tangent * this.camera.aspect));
    }
    // Reframe after resets and resizes, then keep a constant visual scale
    // throughout the trick so identical pointer deltas remain predictable.
    if (!this.cameraFramed) this.cameraDistance = distance;
    this.cameraFramed = true;
    this.positionCamera();
  }

  private positionCamera(): void {
    this.camera.position.copy(this.cameraDirection).multiplyScalar(this.cameraDistance).add(this.cameraTarget);
    this.camera.lookAt(this.cameraTarget);
    this.camera.updateMatrixWorld();
  }

  resize(): void {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    // Leave the header and compact controls clear on narrow screens.
    this.frameTop = width < 600 ? Math.max(0.2, 1 - 2 * 145 / height) : 1;
    this.frameBottom = width < 600 ? Math.max(0.2, 1 - 2 * 130 / height) : 1;
    this.camera.updateProjectionMatrix();
    this.cameraFramed = false;
    this.positionCamera();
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

  render(kenPosition: Position, kenRotation: Rotation, ballPosition: Position, ballRotation: Rotation, deltaSeconds = 1 / 60,
    stringBends: readonly THREE.Vector3[] = [], stringLoaded = false): void {
    if (this.contextLost) return;
    if (this.kenContact) {
      this.kenContact.bends = stringBends;
      this.kenContact.loaded = stringLoaded;
    }
    this.ken.position.copy(kenPosition);
    this.ken.quaternion.copy(kenRotation);
    this.ball.position.copy(ballPosition);
    this.ball.quaternion.copy(ballRotation);
    // Keep the shadow volume with the toy as the player travels across the floor.
    this.keyLight.position.set(kenPosition.x - 1.6, kenPosition.y + 3.05, kenPosition.z + 1.8);
    this.keyLight.target.position.set(kenPosition.x, kenPosition.y - 0.2, kenPosition.z);
    this.updateRope(deltaSeconds);
    this.frameCamera(deltaSeconds);
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.resolutionQuery?.removeEventListener('change', this.resolutionChanged);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.contextLostHandler);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.contextRestoredHandler);
    this.container.removeEventListener('gotpointercapture', this.holdCamera);
    this.container.removeEventListener('lostpointercapture', this.releaseCamera);
    window.removeEventListener('pointerup', this.releaseCamera);
    window.removeEventListener('pointercancel', this.releaseCamera);
    window.removeEventListener('blur', this.releaseCameraOnBlur);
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
