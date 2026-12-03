// environment — sky, sun/moon, weather, time-of-day, fog/atmosphere.
// Babylon.js version: Preetham-style analytic sky (SkyMaterial from
// @babylonjs/materials) + a shadow-casting sun directional light driven by
// a single time-of-day parameter, exp² fog for atmospheric depth, and a
// PBR ground with a deterministic procedural albedo.
//
// See ARCHITECTURE.md for the module contract (init/update/showcase/dispose)
// and the events this module emits.

import {
  MeshBuilder,
  DirectionalLight,
  HemisphericLight,
  ShadowGenerator,
  PBRMaterial,
  RawTexture,
  Texture,
  Vector3,
  Color3,
  Color4,
  Scene,
} from '@babylonjs/core';
import { SkyMaterial } from '@babylonjs/materials/sky/skyMaterial.js';
import { createRenderContext, readDrawCalls } from '../core/renderer.js';
import { sunElevationDeg, sunDirection, dayFactor, lerp, groundTextureData } from './sun.js';

export { sunElevationDeg, sunDirection, dayFactor, groundTextureData } from './sun.js';

const hex = (h) => Color3.FromHexString(h);

/** Builds the sky dome, sun light, fog and a lit ground plane into `scene`. */
export function buildScene(scene) {
  const skyMat = new SkyMaterial('skyMaterial', scene);
  skyMat.backFaceCulling = false;
  skyMat.turbidity = 8;
  skyMat.rayleigh = 2;
  skyMat.mieCoefficient = 0.006;
  skyMat.mieDirectionalG = 0.8;
  skyMat.luminance = 1;
  skyMat.useSunPosition = true;
  const sky = MeshBuilder.CreateBox('skyBox', { size: 10000, sideOrientation: 2 }, scene);
  sky.material = skyMat;
  sky.infiniteDistance = true;
  sky.applyFog = false;
  sky.isPickable = false;

  const sunLight = new DirectionalLight('sun', new Vector3(0, -1, 0), scene);
  sunLight.position = new Vector3(0, 80, 0);
  sunLight.shadowMinZ = 1;
  sunLight.shadowMaxZ = 200;
  sunLight.autoUpdateExtends = false;
  sunLight.orthoLeft = -40;
  sunLight.orthoRight = 40;
  sunLight.orthoTop = 40;
  sunLight.orthoBottom = -40;

  const shadowGenerator = new ShadowGenerator(2048, sunLight);
  shadowGenerator.usePercentageCloserFiltering = true;
  shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
  shadowGenerator.bias = 0.0005;

  const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene);
  hemi.diffuse = hex('#9db4c9');
  hemi.groundColor = hex('#1a1712');
  hemi.specular = Color3.Black();

  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.006;
  scene.fogColor = hex('#8fa3c9');

  const ground = MeshBuilder.CreateGround('ground', { width: 200, height: 200, subdivisions: 64 }, scene);
  const groundMat = new PBRMaterial('groundMat', scene);
  groundMat.albedoColor = hex('#6e6452').toLinearSpace();
  groundMat.roughness = 0.92;
  groundMat.metallic = 0.02;
  groundMat.albedoTexture = proceduralGroundTexture(scene);
  ground.material = groundMat;
  ground.receiveShadows = true;

  const sunVec = new Vector3();
  const sunColor = new Color3();

  function setTimeOfDay(hours) {
    const elevationDeg = sunElevationDeg(hours);
    const azimuthDeg = 175;
    const d = sunDirection(elevationDeg, azimuthDeg);
    sunVec.set(d.x, d.y, d.z);
    skyMat.sunPosition = sunVec.scale(100);

    sunLight.direction = sunVec.negate();
    sunLight.position = sunVec.scale(80);

    const df = dayFactor(elevationDeg);
    sunLight.intensity = lerp(0.05, 4.2, df);
    hemi.intensity = lerp(0.35, 0.85, df);
    // Moonlit night: cool hemispheric fill instead of pure black.
    hemi.diffuse = Color3.Lerp(hex('#3a4a6e'), hex('#9db4c9'), df);
    // Preetham sky is black once the sun is well below the horizon; hand
    // over to a deep night-blue clear colour instead.
    sky.isVisible = elevationDeg > -8;
    scene.clearColor = Color4.FromColor3(hex('#070a14'), 1);
    Color3.HSVtoRGBToRef(0.09 * 360, 0.6 * (1 - df * 0.5), lerp(0.55, 1.0, df), sunColor);
    sunLight.diffuse = sunColor.clone();
    // Fog follows the sky: bright blue-grey by day, near-black blue at night.
    scene.fogColor = Color3.Lerp(hex('#070a14'), hex('#8fa3c9'), df);

    return { elevationDeg, azimuthDeg, dayFactor: df };
  }

  return { sky, skyMaterial: skyMat, sunLight, shadowGenerator, hemi, ground, setTimeOfDay };
}

/** Deterministic procedural ground albedo (generated in code — no external asset). */
function proceduralGroundTexture(scene, size = 256) {
  const tex = RawTexture.CreateRGBATexture(
    groundTextureData(size),
    size,
    size,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE
  );
  tex.wrapU = tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = tex.vScale = 20;
  tex.gammaSpace = true;
  return tex;
}

const environment = {
  id: 'environment',
  _state: null,

  init(core) {
    if (!core.scene) {
      throw new Error('environment.init requires core.scene (renderer must be attached first)');
    }
    const built = buildScene(core.scene);
    this._state = built;
    built.setTimeOfDay(core.timeOfDay ?? 12);
    core.events.emit('environment:ready', { module: 'environment' });
  },

  update(_world, _dt) {
    // Time-of-day is externally driven (see main.js) for the bootstrap
    // scaffold; a full day/night cycle tick lives in simulation/ later.
  },

  /** Stages this module's own isolated scene: sky + sun + ground only. */
  showcase(mountEl, opts = {}) {
    const ctx = createRenderContext(mountEl);
    const built = buildScene(ctx.scene);
    built.setTimeOfDay(opts.timeOfDay ?? 12);

    ctx.renderer.engine.runRenderLoop(() => {
      ctx.renderer.render(ctx.scene, ctx.camera);
      window.__SOLAR_DEBUG__ = { ...(window.__SOLAR_DEBUG__ || {}), drawCalls: readDrawCalls(ctx.renderer) };
    });

    return {
      ...ctx,
      ...built,
      dispose() {
        ctx.renderer.engine.stopRenderLoop();
        ctx.dispose();
      },
    };
  },

  dispose() {
    this._state = null;
  },
};

export default environment;
