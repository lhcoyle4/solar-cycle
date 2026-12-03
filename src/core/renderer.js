// Renderer bootstrap — part of core's job per ARCHITECTURE.md ("scene
// graph root"). Creates the Engine/Scene/Camera triple (Babylon.js) that
// every module renders into (via core.scene) or, for showcase mode, an
// isolated instance of the same triple.
//
// Public API is unchanged from the Three.js era: createRenderContext()
// returns { renderer, scene, camera, clock, resize, dispose } and callers
// still do `ctx.renderer.render(ctx.scene, ctx.camera)`. `renderer` is a
// thin adapter around a Babylon Engine (exposed as `renderer.engine`).

import {
  Engine,
  Scene,
  UniversalCamera,
  Vector3,
  Color4,
  ImageProcessingConfiguration,
  SceneInstrumentation,
} from '@babylonjs/core';

/** Simple seconds clock (replacement for THREE.Clock). */
export function createClock(now = () => performance.now()) {
  const start = now();
  let last = start;
  return {
    getDelta() {
      const t = now();
      const d = (t - last) / 1000;
      last = t;
      return d;
    },
    getElapsedTime() {
      return (now() - start) / 1000;
    },
  };
}

/**
 * Wrap a Babylon engine in the renderer shape the rest of the code base uses.
 * @param {import('@babylonjs/core').AbstractEngine} engine
 */
export function createRendererAdapter(engine) {
  const instrumentations = new WeakMap();
  const adapter = {
    engine,
    domElement: engine.getRenderingCanvas?.() ?? null,
    info: { render: { calls: 0 } },
    /** Render one frame of `scene` from `camera` (defaults to scene.activeCamera). */
    render(scene, camera) {
      let inst = instrumentations.get(scene);
      if (!inst) {
        inst = new SceneInstrumentation(scene);
        inst.captureFrameTime = false;
        instrumentations.set(scene, inst);
      }
      if (camera && scene.activeCamera !== camera) scene.activeCamera = camera;
      scene.render();
      adapter.info.render.calls = inst.drawCallsCounter.current;
    },
    setSize(w, h) {
      engine.setSize(w, h);
    },
    dispose() {
      engine.dispose();
    },
  };
  return adapter;
}

/** Configure a scene with the project's conventions: metres, +Y up, right-handed, ACES. */
export function configureScene(scene) {
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0, 0, 0, 1);
  const ip = scene.imageProcessingConfiguration;
  ip.toneMappingEnabled = true;
  ip.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  ip.exposure = 1.0;
  return scene;
}

/** Default gameplay-ish camera used by the boot scene and showcases. */
export function createDefaultCamera(scene) {
  const camera = new UniversalCamera('mainCamera', new Vector3(0, 3.5, 14), scene);
  camera.fov = (55 * Math.PI) / 180; // vertical fov, same as before
  camera.minZ = 0.1;
  camera.maxZ = 20000;
  camera.setTarget(new Vector3(0, 1.8, -60));
  scene.activeCamera = camera;
  return camera;
}

/**
 * @param {HTMLElement} container element to mount the <canvas> into
 */
export function createRenderContext(container) {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  container.appendChild(canvas);

  const engine = new Engine(canvas, true, {
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true, // screenshots from the verification tool
    stencil: true,
  }, false);
  engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));

  const renderer = createRendererAdapter(engine);
  const scene = configureScene(new Scene(engine));
  const camera = createDefaultCamera(scene);
  const clock = createClock();

  function resize() {
    engine.resize();
  }
  resize();
  window.addEventListener('resize', resize);

  function dispose() {
    window.removeEventListener('resize', resize);
    scene.dispose();
    renderer.dispose();
    canvas.remove();
  }

  return { renderer, scene, camera, clock, resize, dispose };
}

/** Draw calls of the last rendered frame, for the verification tool / perf budget. */
export function readDrawCalls(renderer) {
  return renderer?.info?.render?.calls ?? 0;
}
