import { registry, messagesAtom } from "../i18n/runtime.ts";
import type { AssetFile, AssetSample } from "@rofoundry/contracts";
import {
  Box3,
  DirectionalLight,
  GridHelper,
  Group,
  HemisphereLight,
  Light,
  Line,
  LoadingManager,
  Mesh,
  MeshLambertMaterial,
  MeshPhongMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Points,
  Scene,
  ShadowMaterial,
  Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export function frameModel(model: Group, generator: AssetSample["generator"]) {
  const blenderMaterials = new Set<MeshLambertMaterial | MeshPhongMaterial>();
  const box = new Box3().setFromObject(model, true);
  const center = box.getCenter(new Vector3());
  let radius = 0;
  let triangles = 0;
  const point = new Vector3();
  model.traverse((node) => {
    if (node instanceof Light) node.visible = false;
    if (!(node instanceof Mesh)) return;
    if (generator === "blender") {
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (material instanceof MeshPhongMaterial || material instanceof MeshLambertMaterial) {
          blenderMaterials.add(material);
        }
      }
    }
    node.castShadow = true;
    const positions = node.geometry.getAttribute("position");
    if (!positions) return;
    triangles += Math.floor((node.geometry.index?.count ?? positions.count) / 3);
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(node.matrixWorld);
      radius = Math.max(radius, point.distanceToSquared(center));
    }
  });
  if (!triangles || !Number.isFinite(radius) || !radius)
    throw new Error(registry.get(messagesAtom).assets.geometry);
  // Blender writes linear diffuse colors. FBXLoader decodes them as sRGB.
  for (const material of blenderMaterials) material.color.convertLinearToSRGB();
  const root = new Group();
  const scale = 1 / Math.sqrt(radius);
  root.scale.setScalar(scale);
  root.position.copy(center).multiplyScalar(-scale);
  root.add(model);
  return { root, triangles, floor: (box.min.y - center.y) * scale };
}

export async function parseModel(
  mime: AssetFile["mime"],
  bytes: ArrayBuffer,
  manager: LoadingManager,
) {
  if (mime === "model/fbx") return new FBXLoader(manager).parse(bytes, "");
  if (mime === "model/gltf-binary")
    return (await new GLTFLoader(manager).parseAsync(bytes, "")).scene;
  throw new Error(registry.get(messagesAtom).assets.unsupported);
}

function release(scene: Scene) {
  scene.traverse((node) => {
    if (node instanceof DirectionalLight) node.dispose();
    if (!(node instanceof Mesh || node instanceof Line || node instanceof Points)) return;
    node.geometry.dispose();
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value instanceof Texture) {
          if (value.image instanceof ImageBitmap) value.image.close();
          value.dispose();
        }
      }
      material.dispose();
    }
  });
}

export async function mountModel(
  canvas: HTMLCanvasElement,
  file: AssetFile,
  generator: AssetSample["generator"],
  signal: AbortSignal,
) {
  const manager = new LoadingManager();
  const blobs = new Set<string>();
  manager.setURLModifier((url) => {
    if (url.startsWith("blob:")) {
      blobs.add(url);
      return url;
    }
    return url.startsWith("data:image/") ? url : "data:,";
  });
  const scene = new Scene();
  let renderer: WebGLRenderer | undefined;
  let controls: OrbitControls | undefined;
  let observer: ResizeObserver | undefined;
  function dispose() {
    manager.onLoad = () => {};
    observer?.disconnect();
    controls?.dispose();
    release(scene);
    renderer?.dispose();
    renderer?.forceContextLoss();
    for (const url of blobs) URL.revokeObjectURL(url);
  }

  try {
    const model = await parseModel(file.mime, Uint8Array.fromBase64(file.data).buffer, manager);
    scene.add(model);
    signal.throwIfAborted();
    const { root, triangles, floor } = frameModel(model, generator);
    scene.add(root);
    const key = new DirectionalLight(0xfff0de, 2.2);
    key.position.set(-3, 5, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.normalBias = 0.008;
    const rim = new DirectionalLight(0xbad8ff, 2);
    rim.position.set(3, 3, -4);
    const ground = new Mesh(new PlaneGeometry(10, 10), new ShadowMaterial({ opacity: 0.28 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = floor - 0.005;
    ground.receiveShadow = true;
    const grid = new GridHelper(10, 40, 0x8294b0, 0x8294b0);
    grid.material.transparent = true;
    grid.material.opacity = 0.1;
    grid.position.y = floor;
    scene.add(new HemisphereLight(0xffffff, 0xadc2ef, 1.65), key, rim, ground, grid);

    const view = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer = view;
    view.shadowMap.enabled = true;
    view.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 30);
    camera.position.set(3, 2, 5);
    const orbit = new OrbitControls(camera, canvas);
    controls = orbit;
    orbit.enablePan = false;
    orbit.minZoom = 0.5;
    orbit.maxZoom = 6;
    orbit.rotateSpeed = 0.65;
    orbit.saveState();
    function draw() {
      if (signal.aborted) return;
      grid.visible = camera.position.y > floor;
      view.render(scene, camera);
    }
    function resize() {
      const { clientWidth: w, clientHeight: h } = canvas;
      if (!w || !h) return;
      const unit = 1.15 / Math.min(w, h);
      camera.left = -w * unit;
      camera.right = w * unit;
      camera.top = h * unit;
      camera.bottom = -h * unit;
      camera.updateProjectionMatrix();
      view.setSize(w, h, false);
      draw();
    }
    resize();
    observer = new ResizeObserver(resize);
    observer.observe(canvas);
    orbit.addEventListener("change", draw);
    manager.onLoad = draw;
    signal.addEventListener("abort", dispose, { once: true });
    return { triangles, orbit };
  } catch (error) {
    dispose();
    throw error;
  }
}
