import * as THREE from 'three';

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
    this.camera.position.set(0.8, 0.65, 2.4);
    this.camera.lookAt(0, 0.40, 0);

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

    this.buildKen();
    this.buildBall();
    this.buildRope();
    this.scene.add(this.ken, this.ball);
    this.resize();
  }

  private buildKen(): void {
    const grain = this.woodTexture();
    const wood = new THREE.MeshPhysicalMaterial({
      color: 0xe0be8e, roughness: 0.48, map: grain,
      clearcoat: 0.15, clearcoatRoughness: 0.55,
    });
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.ken.add(mesh);
      return mesh;
    };

    // Two continuous turned parts follow the authentic kendama silhouette.
    // Coordinates below are [radius, axial position], in meters.
    // This shaft includes a hollow downward-facing base cup and the spike.
    const handle: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      handle.push([0.016 * t, -0.072 - 0.008 * t * t]);
    }
    handle.push(
      [0.0167, -0.080], [0.0182, -0.080], [0.0188, -0.0796],
      [0.0190, -0.0790], [0.0190, -0.0745],
      [0.0189, -0.0730], [0.0185, -0.071],
      [0.0180, -0.069], [0.0171, -0.066],
      [0.0158, -0.062], [0.0142, -0.057],
      [0.0128, -0.051], [0.0115, -0.044],
      [0.0103, -0.036], [0.0094, -0.029], [0.0090, -0.025],
      [0.0090, -0.021], [0.0093, -0.017], [0.0100, -0.012],
      [0.0111, -0.007], [0.0123, -0.002],
      [0.0130, 0.001], [0.0135, 0.003], [0.0135, 0.005],
      [0.0131, 0.006], [0.0114, 0.007], [0.0110, 0.009],
      [0.0110, 0.025], [0.0106, 0.033],
      [0.0093, 0.0365], [0.0085, 0.038],
      [0.0079, 0.042], [0.0069, 0.048],
      [0.0056, 0.055], [0.0042, 0.062], [0.0028, 0.069],
      [0.0015, 0.076], [0.0006, 0.0795], [0, 0.080],
    );
    add(new THREE.LatheGeometry(handle.map(([radius, axial]) => new THREE.Vector2(radius, axial)), 96), wood);

    // Sarado: one hourglass crosspiece, with cups opening outward along -X/+X.
    // The big cup's 8 mm cavity runs from its rim at x=-.044 to floor x=-.036.
    const sarado: [number, number][] = [];
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      sarado.push([0.022 * t, -0.036 - 0.008 * t * t]);
    }
    sarado.push(
      [0.0227, -0.044], [0.0234, -0.0439], [0.0239, -0.0434],
      [0.0240, -0.0428], [0.0240, -0.0405],
      [0.0238, -0.0397], [0.0233, -0.0393],
      [0.0233, -0.0388], [0.0235, -0.0383],
      [0.0232, -0.0375], [0.0226, -0.0360],
      [0.0216, -0.0335], [0.0201, -0.0305],
      [0.0185, -0.0275], [0.0167, -0.0240],
      [0.0148, -0.0200], [0.0130, -0.0155],
      [0.0115, -0.011], [0.0105, -0.006], [0.0100, 0],
      [0.0104, 0.005], [0.0113, 0.010],
      [0.0127, 0.015], [0.0144, 0.0195],
      [0.0162, 0.0235], [0.0178, 0.0270],
      [0.0190, 0.0300], [0.0200, 0.0330],
      [0.0205, 0.0345], [0.0207, 0.0353],
      [0.0205, 0.0358], [0.0205, 0.0363],
      [0.0209, 0.0367], [0.0210, 0.0375],
      [0.0210, 0.0398], [0.0208, 0.0405],
      [0.0203, 0.0409], [0.0196, 0.041], [0.0190, 0.041],
    );
    for (let i = 17; i >= 0; i--) {
      const t = i / 18;
      sarado.push([0.019 * t, 0.033 + 0.008 * t * t]);
    }
    const crosspiece = add(new THREE.LatheGeometry(sarado.map(([radius, axial]) => new THREE.Vector2(radius, axial)), 96), wood);
    crosspiece.rotation.z = -Math.PI / 2;
    crosspiece.position.y = 0.025;

    // A dark string exit and a tiny cord knot make the attachment legible.
    const exit = add(new THREE.CircleGeometry(0.0018, 20), new THREE.MeshStandardMaterial({ color: 0x55402c, roughness: 0.9 }));
    exit.position.set(0.010, 0.025, 0.0114);
  }

  private buildBall(): void {
    const holeAngle = Math.acos(-Math.sqrt(1 - (0.009 / 0.03) ** 2));
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.03, 64, 40, 0, Math.PI * 2, 0, holeAngle), this.ballMaterial);
    sphere.castShadow = true;
    sphere.receiveShadow = true;
    this.ball.add(sphere);
    // Exposed maple bevel leads into a deep dark tunnel, rather than a painted dot.
    const bevelProfile = [
      new THREE.Vector2(0.0064, -0.0230),
      new THREE.Vector2(0.0066, -0.0250),
      new THREE.Vector2(0.0071, -0.0268),
      new THREE.Vector2(0.0080, -0.0280),
      new THREE.Vector2(0.0090, -Math.sqrt(0.03 ** 2 - 0.009 ** 2)),
    ];
    const bevel = new THREE.Mesh(new THREE.LatheGeometry(bevelProfile, 64), new THREE.MeshStandardMaterial({
      color: 0xd0aa77, roughness: 0.62, side: THREE.DoubleSide,
    }));
    this.ball.add(bevel);
    const tunnel = new THREE.Mesh(new THREE.CylinderGeometry(0.0064, 0.0064, 0.013, 40, 1, true), new THREE.MeshStandardMaterial({
      color: 0x503020, roughness: 1, side: THREE.BackSide,
    }));
    tunnel.position.y = -0.0165;
    this.ball.add(tunnel);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(0.0064, 32), new THREE.MeshStandardMaterial({ color: 0x22130e, roughness: 1, side: THREE.DoubleSide }));
    hole.rotation.x = Math.PI / 2;
    hole.position.y = -0.010;
    this.ball.add(hole);
    const knot = new THREE.Mesh(new THREE.SphereGeometry(0.0019, 12, 8), new THREE.MeshStandardMaterial({ color: 0xd7c5a8, roughness: 1 }));
    knot.position.y = 0.0305;
    this.ball.add(knot);
  }

  private woodTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#f6e7cb';
    context.fillRect(0, 0, 256, 512);
    // Deterministic, gentle longitudinal grain, with no image downloads.
    for (let i = 0; i < 220; i++) {
      const seed = Math.sin(i * 71.37) * 43758.5453;
      const random = seed - Math.floor(seed);
      context.strokeStyle = `rgba(118, 77, 38, ${0.02 + random * 0.095})`;
      context.lineWidth = 0.4 + random * 0.9;
      context.beginPath();
      for (let y = 0; y <= 512; y += 8) {
        const x = (i / 220) * 256 + Math.sin(y * 0.012 + i * 0.08) * (1.5 + random * 2.2);
        if (y === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.stroke();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 4;
    return texture;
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
    this.anchorKen.set(0.010, 0.025, 0.008).applyQuaternion(this.ken.quaternion).add(this.ken.position);
    this.anchorBall.set(0, 0.03, 0).applyQuaternion(this.ball.quaternion).add(this.ball.position);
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
    const halfHeight = Math.max(0.55, 0.40 / (width / height));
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
