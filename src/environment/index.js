// environment — sky, sun/moon, time-of-day, fog/atmosphere, ground backdrop.
//
// Babylon.js implementation:
//   * a single-draw-call procedural sky dome (ShaderMaterial): gradient,
//     shaped sun glow, golden-hour band, seeded starfield, moon disc, clouds;
//   * real solar geometry (35 N, equinox): sunrise ~06:00 east, noon south,
//     sunset ~18:00 west, plus a moon that rises at dusk;
//   * sun + moon DirectionalLights and a hemispheric fill whose colours and
//     intensities come from a continuous elevation-keyed palette;
//   * exp2 fog whose colour is the inverse-tone-mapped sky horizon colour,
//     so the 3 km ground dissolves into the sky (no world edge);
//   * a low-res reflection probe of the sky as scene.environmentTexture (IBL);
//   * a PBR ground with seeded albedo/normal/roughness maps + macro vertex
//     colour variation.
//
// Contract: see ARCHITECTURE.md and ./README.md. Consumes
// `environment:timeOfDay` {hours}; emits `environment:ready` and
// `environment:changed`.

import {
  MeshBuilder,
  Mesh,
  DirectionalLight,
  HemisphericLight,
  ShadowGenerator,
  PBRMaterial,
  ShaderMaterial,
  Effect,
  RawTexture,
  Texture,
  ReflectionProbe,
  RenderTargetTexture,
  Vector3,
  Color3,
  Color4,
  Scene,
  VertexBuffer,
} from '@babylonjs/core';
import { createRenderContext, readDrawCalls, applyCameraPreset } from '../core/renderer.js';
import { createCore } from '../core/index.js';
import {
  solarPosition,
  moonPosition,
  sunDirection,
  dayFactor,
  inverseToneMapACES,
  degToRad,
  clamp,
} from './sun.js';
import { environmentPalette } from './palette.js';
import { generateGroundMaps, makeMacroField, groundTextureBytes } from './groundTexture.js';
import { SKY_SHADER_NAME, skyVertexShader, skyFragmentShader, SKY_UNIFORMS } from './skyShader.js';
import { buildRockField } from './props.js';

export {
  sunElevationDeg,
  sunAzimuthDeg,
  solarPosition,
  moonPosition,
  sunDirection,
  dayFactor,
  nightFactor,
} from './sun.js';
export { environmentPalette } from './palette.js';
export { generateGroundMaps } from './groundTexture.js';

export const GROUND_SIZE_M = 3000;
export const GROUND_TILE_M = 14;
export const FOG_DENSITY = 0.0042;

const c3 = (a) => new Color3(a[0], a[1], a[2]);
const v3 = (d) => new Vector3(d.x, d.y, d.z);

Effect.ShadersStore[`${SKY_SHADER_NAME}VertexShader`] = skyVertexShader;
Effect.ShadersStore[`${SKY_SHADER_NAME}FragmentShader`] = skyFragmentShader;

/**
 * Build the environment into `scene`.
 * @param {import('@babylonjs/core').Scene} scene
 * @param {object} [opts]
 * @param {(name:string) => () => number} [opts.rng] seeded stream factory (core.rng)
 * @param {number} [opts.textureSize=512] ground map edge in texels
 * @param {boolean} [opts.ibl=true] create the sky reflection probe
 * @param {number} [opts.cloudCover=0.42] 0..1
 */
export function buildScene(scene, opts = {}) {
  const rngFor = opts.rng ?? createCore('environment-default').rng;
  const textureSize = opts.textureSize ?? 512;
  const owned = []; // everything we create, disposed in reverse order
  const own = (o) => (owned.push(o), o);

  const saved = {
    fogMode: scene.fogMode,
    fogDensity: scene.fogDensity,
    fogColor: scene.fogColor.clone(),
    clearColor: scene.clearColor.clone(),
    environmentTexture: scene.environmentTexture,
    environmentIntensity: scene.environmentIntensity,
    exposure: scene.imageProcessingConfiguration.exposure,
  };

  // --- Sky dome --------------------------------------------------------------
  const skyRng = rngFor('environment:sky');
  const skySeed = Math.floor(skyRng() * 1000) + skyRng();
  const skyMat = own(
    new ShaderMaterial(
      'skyMaterial',
      scene,
      { vertex: SKY_SHADER_NAME, fragment: SKY_SHADER_NAME },
      { attributes: ['position'], uniforms: SKY_UNIFORMS }
    )
  );
  skyMat.backFaceCulling = false;
  skyMat.setFloat('seed', skySeed);
  skyMat.setFloat('cloudCover', opts.cloudCover ?? 0.42);
  const sky = own(MeshBuilder.CreateSphere('skyDome', { diameter: 9000, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene));
  sky.material = skyMat;
  sky.infiniteDistance = true;
  sky.applyFog = false;
  sky.isPickable = false;

  // --- Lights ---------------------------------------------------------------
  const sunLight = own(new DirectionalLight('sun', new Vector3(0, -1, 0), scene));
  sunLight.position = new Vector3(0, 80, 0);
  sunLight.shadowMinZ = 1;
  sunLight.shadowMaxZ = 260;
  sunLight.autoUpdateExtends = false;
  sunLight.orthoLeft = -70;
  sunLight.orthoRight = 70;
  sunLight.orthoTop = 70;
  sunLight.orthoBottom = -70;
  sunLight.specular = new Color3(0.4, 0.4, 0.4);

  const moonLight = own(new DirectionalLight('moon', new Vector3(0, -1, 0), scene));
  moonLight.specular = new Color3(0.15, 0.17, 0.22);

  const hemi = own(new HemisphericLight('hemi', new Vector3(0, 1, 0), scene));
  hemi.specular = Color3.Black();

  // Shadow generator is created lazily on the first caster, so a scene with
  // nothing to cast pays no shadow pass.
  let shadowGenerator = null;
  function addShadowCaster(mesh) {
    if (!shadowGenerator) {
      shadowGenerator = own(new ShadowGenerator(opts.shadowMapSize ?? 1024, sunLight));
      shadowGenerator.usePercentageCloserFiltering = true;
      shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
      shadowGenerator.bias = 0.0008;
      shadowGenerator.normalBias = 0.02;
      state.shadowGenerator = shadowGenerator;
    }
    shadowGenerator.addShadowCaster(mesh);
    return shadowGenerator;
  }

  // --- Fog ------------------------------------------------------------------
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = FOG_DENSITY;

  // --- Ground ---------------------------------------------------------------
  const maps = generateGroundMaps(rngFor('environment:ground'), textureSize);
  const mkTex = (name, data, gamma) => {
    const t = own(
      RawTexture.CreateRGBATexture(data, maps.size, maps.size, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE)
    );
    t.name = name;
    t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
    t.uScale = t.vScale = GROUND_SIZE_M / GROUND_TILE_M;
    t.gammaSpace = gamma;
    t.anisotropicFilteringLevel = 4;
    return t;
  };
  const albedoTex = mkTex('groundAlbedo', maps.albedo, true);
  const normalTex = mkTex('groundNormal', maps.normal, false);
  const ormTex = mkTex('groundORM', maps.orm, false);

  const ground = own(
    MeshBuilder.CreateGround('ground', { width: GROUND_SIZE_M, height: GROUND_SIZE_M, subdivisions: 150 }, scene)
  );
  const macro = makeMacroField(rngFor('environment:groundMacro'));
  const pos = ground.getVerticesData(VertexBuffer.PositionKind);
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let i = 0; i < pos.length / 3; i++) {
    const m = macro(pos[i * 3], pos[i * 3 + 2]);
    colors[i * 4] = m[0];
    colors[i * 4 + 1] = m[1];
    colors[i * 4 + 2] = m[2];
    colors[i * 4 + 3] = 1;
  }
  ground.setVerticesData(VertexBuffer.ColorKind, colors);
  ground.useVertexColors = true;
  ground.hasVertexAlpha = false;

  const groundMat = own(new PBRMaterial('groundMat', scene));
  groundMat.albedoTexture = albedoTex;
  groundMat.bumpTexture = normalTex;
  groundMat.bumpTexture.level = 1.0;
  groundMat.invertNormalMapX = false;
  groundMat.invertNormalMapY = false;
  groundMat.metallicTexture = ormTex;
  groundMat.useRoughnessFromMetallicTextureGreen = true;
  groundMat.useMetallnessFromMetallicTextureBlue = true;
  groundMat.useAmbientOcclusionFromMetallicTextureRed = true;
  groundMat.metallic = 1.0; // multiplied by texture B (= 0)
  groundMat.roughness = 1.0; // multiplied by texture G
  groundMat.environmentIntensity = 1;
  ground.material = groundMat;
  ground.receiveShadows = true;
  ground.isPickable = true;

  // --- IBL: low-res probe of the sky only, re-rendered on time change -------
  let probe = null;
  if (opts.ibl !== false) {
    probe = own(new ReflectionProbe('envProbe', 64, scene, true, false, false));
    probe.renderList.push(sky);
    probe.refreshRate = RenderTargetTexture.REFRESHRATE_RENDER_ONCE;
    probe.cubeTexture.gammaSpace = true;
    scene.environmentTexture = probe.cubeTexture;
  }

  // --- Time of day ----------------------------------------------------------
  const sunVec = new Vector3();
  const moonVec = new Vector3();

  function setTimeOfDay(hours) {
    const sun = solarPosition(hours);
    const moon = moonPosition(hours);
    const p = environmentPalette(sun.elevationDeg, moon.elevationDeg);
    sunVec.copyFrom(v3(sunDirection(sun.elevationDeg, sun.azimuthDeg)));
    moonVec.copyFrom(v3(sunDirection(moon.elevationDeg, moon.azimuthDeg)));

    // Sun light never shines from below the horizon: clamp its direction.
    const sunLightDir = v3(sunDirection(Math.max(sun.elevationDeg, 3), sun.azimuthDeg));
    sunLight.direction = sunLightDir.negate();
    sunLight.position = sunLightDir.scale(140);
    sunLight.diffuse = c3(p.sunColor);
    sunLight.intensity = p.sunIntensity;
    sunLight.setEnabled(p.sunIntensity > 0.001);
    if (shadowGenerator) {
      // Long low-sun shadows fade with the light.
      shadowGenerator.setDarkness(clamp(1 - p.sunIntensity * 0.35, 0.25, 1));
    }

    const moonLightDir = v3(sunDirection(Math.max(moon.elevationDeg, 5), moon.azimuthDeg));
    moonLight.direction = moonLightDir.negate();
    moonLight.diffuse = c3(p.moonColor);
    moonLight.intensity = p.moonIntensity;
    moonLight.setEnabled(p.moonIntensity > 0.001);

    hemi.diffuse = c3(p.hemiSky);
    hemi.groundColor = c3(p.hemiGround);
    hemi.intensity = p.hemiIntensity;

    scene.imageProcessingConfiguration.exposure = p.exposure;
    scene.environmentIntensity = p.environmentIntensity;
    const fogLin = inverseToneMapACES(p.fog, p.exposure);
    // PBR linearises scene.fogColor (pow 2.2) before mixing, so hand it the
    // gamma-encoded version of the pre-tonemap radiance we want.
    const g = 1 / 2.2;
    scene.fogColor.set(Math.pow(fogLin[0], g), Math.pow(fogLin[1], g), Math.pow(fogLin[2], g));
    scene.clearColor = new Color4(p.fog[0], p.fog[1], p.fog[2], 1);

    skyMat.setVector3('sunDir', sunVec);
    skyMat.setVector3('moonDir', moonVec);
    skyMat.setColor3('zenithColor', c3(p.zenith));
    skyMat.setColor3('horizonSun', c3(p.horizonSun));
    skyMat.setColor3('horizonAway', c3(p.horizonAway));
    skyMat.setColor3('fogColor', c3(p.fog));
    skyMat.setColor3('sunGlowColor', c3(p.sunGlowColor));
    skyMat.setColor3('sunDiscColor', c3(p.sunDisc));
    skyMat.setColor3('moonColor', c3([0.86, 0.88, 0.92]));
    skyMat.setColor3('cloudLit', c3(p.cloudLit));
    skyMat.setColor3('cloudShade', c3(p.cloudShade));
    skyMat.setFloat('sunGlow', p.sunGlow);
    skyMat.setFloat('starAmount', p.starAmount);
    skyMat.setFloat('moonAmount', clamp(0.25 + p.night, 0, 1));

    probe?.cubeTexture.resetRefreshCounter();

    const info = {
      hours,
      elevationDeg: sun.elevationDeg,
      azimuthDeg: sun.azimuthDeg,
      moonElevationDeg: moon.elevationDeg,
      moonAzimuthDeg: moon.azimuthDeg,
      dayFactor: dayFactor(sun.elevationDeg),
      nightFactor: p.night,
    };
    state.last = info;
    return info;
  }

  function dispose() {
    for (let i = owned.length - 1; i >= 0; i--) {
      try {
        owned[i].dispose();
      } catch {
        /* already disposed with the scene */
      }
    }
    owned.length = 0;
    scene.fogMode = saved.fogMode;
    scene.fogDensity = saved.fogDensity;
    scene.fogColor = saved.fogColor;
    scene.clearColor = saved.clearColor;
    scene.environmentTexture = saved.environmentTexture;
    scene.environmentIntensity = saved.environmentIntensity;
    scene.imageProcessingConfiguration.exposure = saved.exposure;
  }

  const state = {
    sky,
    skyMaterial: skyMat,
    sunLight,
    moonLight,
    hemi,
    ground,
    groundMaterial: groundMat,
    probe,
    shadowGenerator,
    textureBytes: groundTextureBytes(maps.size),
    owned,
    own,
    addShadowCaster,
    setTimeOfDay,
    dispose,
    last: null,
  };
  return state;
}

/** Point `camera` (at its position) so the sun — or the moon at night — sits well inside the frame. */
export function frameSky(camera, info) {
  const sunUp = info.elevationDeg > -5;
  const el = sunUp ? info.elevationDeg : info.moonElevationDeg;
  const az = sunUp ? info.azimuthDeg : info.moonAzimuthDeg;
  let yaw;
  let pitch;
  if (!sunUp && el > 0 && el < 70) {
    // Moon: tilt up enough to keep the disc in frame.
    yaw = az - 12;
    pitch = clamp(el - 22, 5, 24);
  } else if (el > 38 || el < -2) {
    // Body too high (or below horizon): look across the light, side-lit.
    yaw = az + 125;
    pitch = 4;
  } else {
    yaw = az + 14; // body slightly left of centre
    pitch = clamp(5 + el * 0.55, 5, 22);
  }
  const dir = v3(sunDirection(pitch, yaw));
  camera.setTarget(camera.position.add(dir.scale(100)));
  return { yawDeg: yaw, pitchDeg: pitch };
}

const environment = {
  id: 'environment',
  _state: null,
  _unsubs: [],

  init(core) {
    if (!core.scene) {
      throw new Error('environment.init requires core.scene (renderer must be attached first)');
    }
    const built = buildScene(core.scene, { rng: core.rng });
    this._state = built;
    const apply = (hours) => {
      const info = built.setTimeOfDay(hours);
      core.events.emit('environment:changed', info);
    };
    this._unsubs.push(core.events.on('environment:timeOfDay', ({ hours }) => apply(hours)));
    apply(core.getTimeOfDay ? core.getTimeOfDay() : core.timeOfDay ?? 12);
    core.events.emit('environment:ready', { module: 'environment' });
  },

  update(_world, _dt) {
    // Time of day is pushed through the `environment:timeOfDay` event.
  },

  /** Stages the module's own scene: sky, sun/moon, fog, ground and a few rock silhouettes. */
  showcase(mountEl, opts = {}) {
    const ctx = createRenderContext(mountEl);
    const core = createCore(opts.seed ?? 'solar-cycle-showcase');
    const built = buildScene(ctx.scene, { rng: core.rng, shadowMapSize: 2048 });
    const rocks = buildRockField(ctx.scene, core.rng('environment:rocks'));
    for (const m of rocks.meshes) {
      built.own(m);
      built.addShadowCaster(m);
      m.receiveShadows = true;
    }
    for (const m of rocks.materials) built.own(m);
    const info = built.setTimeOfDay(opts.timeOfDay ?? 12);

    ctx.camera.position.set(0, 2.2, 0);
    ctx.camera.fov = degToRad(60);
    if (opts.cameraPreset) applyCameraPreset(ctx.camera, opts.cameraPreset);
    else frameSky(ctx.camera, info);

    ctx.renderer.engine.runRenderLoop(() => {
      ctx.renderer.render(ctx.scene, ctx.camera);
    });

    return {
      ...ctx,
      ...built,
      rocks,
      getDrawCalls: () => readDrawCalls(ctx.renderer),
      dispose() {
        ctx.renderer.engine.stopRenderLoop();
        built.dispose();
        ctx.dispose();
      },
    };
  },

  dispose() {
    for (const off of this._unsubs) off();
    this._unsubs = [];
    this._state?.dispose();
    this._state = null;
  },
};

export default environment;
