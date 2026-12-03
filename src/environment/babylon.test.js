// Engine-level tests: build the environment into a headless Babylon
// NullEngine scene (no WebGL needed) and check the public contract.
import { describe, it, expect } from 'vitest';
import { NullEngine, Scene, UniversalCamera, Vector3 } from '@babylonjs/core';
import { configureScene, createDefaultCamera, createRendererAdapter, readDrawCalls } from '../core/renderer.js';
import environment, { buildScene, frameSky } from './index.js';
import { buildRockField } from './props.js';
import { createCore } from '../core/index.js';

function makeScene() {
  const engine = new NullEngine();
  const scene = configureScene(new Scene(engine));
  const camera = createDefaultCamera(scene);
  return { engine, scene, camera };
}

const opts = { textureSize: 32 };

describe('environment on Babylon (NullEngine)', () => {
  it('builds sky dome, sun, moon, hemi light, fog, IBL and a shadow-receiving ground', () => {
    const { scene } = makeScene();
    const built = buildScene(scene, opts);
    expect(scene.getMeshByName('skyDome')).toBeTruthy();
    expect(scene.getMeshByName('ground').receiveShadows).toBe(true);
    expect(scene.getLightByName('sun')).toBe(built.sunLight);
    expect(scene.getLightByName('moon')).toBe(built.moonLight);
    expect(scene.fogMode).toBe(Scene.FOGMODE_EXP2);
    expect(scene.environmentTexture).toBe(built.probe.cubeTexture);
    expect(built.groundMaterial.bumpTexture).toBeTruthy();
    expect(built.groundMaterial.metallicTexture).toBeTruthy();
  });

  it('creates no shadow generator until something casts', () => {
    const { scene } = makeScene();
    const built = buildScene(scene, opts);
    expect(built.shadowGenerator).toBeNull();
    expect(built.sunLight.getShadowGenerator()).toBeFalsy();
    const rocks = buildRockField(scene, createCore('t').rng('environment:rocks'), 4);
    built.addShadowCaster(rocks.meshes[0]);
    expect(built.shadowGenerator).toBeTruthy();
    expect(built.sunLight.getShadowGenerator()).toBe(built.shadowGenerator);
  });

  it('setTimeOfDay: dawn east, dusk west, noon high, night moonlit', () => {
    const { scene } = makeScene();
    const built = buildScene(scene, opts);
    built.setTimeOfDay(7);
    const dawnDir = built.sunLight.direction.clone();
    built.setTimeOfDay(17);
    const duskDir = built.sunLight.direction.clone();
    // Light travels *from* the sun: from the east at dawn means -X direction.
    expect(dawnDir.x).toBeLessThan(-0.3);
    expect(duskDir.x).toBeGreaterThan(0.3);

    const noon = built.setTimeOfDay(12);
    const noonIntensity = built.sunLight.intensity;
    expect(noon.elevationDeg).toBeCloseTo(55, 1);
    expect(built.sunLight.direction.y).toBeLessThan(-0.7);
    expect(built.moonLight.isEnabled()).toBe(false);

    const night = built.setTimeOfDay(0);
    expect(night.dayFactor).toBe(0);
    expect(night.nightFactor).toBe(1);
    expect(built.sunLight.isEnabled()).toBe(false);
    expect(built.moonLight.isEnabled()).toBe(true);
    expect(built.moonLight.intensity).toBeGreaterThan(0.2);
    expect(built.moonLight.intensity).toBeLessThan(1);
    expect(built.hemi.intensity).toBeGreaterThan(0.2);
    expect(noonIntensity).toBeGreaterThan(2);
    expect(scene.imageProcessingConfiguration.exposure).toBeGreaterThan(1.4);
  });

  it('fog colour tracks the sky (warm at sunset, dark blue at night)', () => {
    const { scene } = makeScene();
    const built = buildScene(scene, opts);
    built.setTimeOfDay(12);
    const day = scene.fogColor.clone();
    built.setTimeOfDay(23.5);
    const night = scene.fogColor.clone();
    expect(night.b).toBeGreaterThan(night.r);
    expect(day.g).toBeGreaterThan(night.g * 3);
  });

  it('is deterministic for a given rng seed', () => {
    const a = buildScene(makeScene().scene, { ...opts, rng: createCore('s1').rng });
    const b = buildScene(makeScene().scene, { ...opts, rng: createCore('s1').rng });
    const c = buildScene(makeScene().scene, { ...opts, rng: createCore('s2').rng });
    const seed = (x) => x.skyMaterial._floats.seed;
    expect(seed(a)).toBe(seed(b));
    expect(seed(a)).not.toBe(seed(c));
  });

  it('dispose releases every mesh, material, texture and light and restores the scene', () => {
    const { scene } = makeScene();
    const meshes0 = scene.meshes.length;
    const mats0 = scene.materials.length;
    const ours = () => scene.textures.filter((t) => !String(t.name).includes('EnvironmentBRDF')).length; // BRDF LUT is Babylon's shared per-scene cache
    const tex0 = ours();
    const lights0 = scene.lights.length;
    const built = buildScene(scene, opts);
    const rocks = buildRockField(scene, createCore('t').rng('environment:rocks'), 4);
    for (const m of rocks.meshes) {
      built.own(m);
      built.addShadowCaster(m);
    }
    for (const m of rocks.materials) built.own(m);
    built.setTimeOfDay(19);
    expect(scene.meshes.length).toBeGreaterThan(meshes0);
    built.dispose();
    expect(scene.meshes.length).toBe(meshes0);
    expect(scene.materials.length).toBe(mats0);
    expect(ours()).toBe(tex0);
    expect(scene.lights.length).toBe(lights0);
    expect(scene.environmentTexture).toBeFalsy();
    expect(scene.imageProcessingConfiguration.exposure).toBe(1);
  });

  it('renders through the renderer adapter and reports draw calls', () => {
    const { engine, scene, camera } = makeScene();
    buildScene(scene, opts).setTimeOfDay(12);
    const renderer = createRendererAdapter(engine);
    renderer.render(scene, camera);
    expect(readDrawCalls(renderer)).toBeGreaterThanOrEqual(0);
    expect(scene.activeCamera).toBe(camera);
  });

  it('frameSky keeps a low sun inside the vertical field of view', () => {
    const { scene } = makeScene();
    const cam = new UniversalCamera('c', new Vector3(0, 2, 0), scene);
    const f = frameSky(cam, { elevationDeg: 0, azimuthDeg: 90, moonElevationDeg: -30, moonAzimuthDeg: 270 });
    expect(Math.abs(f.yawDeg - 90)).toBeLessThan(30);
    expect(f.pitchDeg).toBeLessThan(27);
    const n = frameSky(cam, { elevationDeg: -40, azimuthDeg: 0, moonElevationDeg: 20, moonAzimuthDeg: 120 });
    expect(Math.abs(n.yawDeg - 120)).toBeLessThan(30);
    expect(Math.abs(n.pitchDeg - 20)).toBeLessThan(25);
  });
});

describe('environment module contract', () => {
  function bootCore() {
    const { scene, camera } = makeScene();
    const core = createCore('test');
    core.attachRenderer({ scene, camera, renderer: {} });
    return { core, scene };
  }

  it('registers as a core module and emits environment:ready', () => {
    const { core } = bootCore();
    let ready = false;
    core.events.on('environment:ready', () => (ready = true));
    core.registerModule(environment);
    expect(ready).toBe(true);
    expect(core.isModuleHealthy('environment')).toBe(true);
    environment.dispose();
  });

  it('reacts to environment:timeOfDay from core.setTimeOfDay and emits environment:changed', () => {
    const { core } = bootCore();
    core.registerModule(environment);
    const seen = [];
    core.events.on('environment:changed', (e) => seen.push(e));
    core.setTimeOfDay(18);
    expect(seen.length).toBe(1);
    expect(seen[0].azimuthDeg).toBeCloseTo(270, 0);
    expect(environment._state.last.hours).toBe(18);
    environment.dispose();
    core.setTimeOfDay(6); // unsubscribed: no more events
    expect(seen.length).toBe(1);
  });

  it('dispose leaves the shared scene as it found it', () => {
    const { core, scene } = bootCore();
    const meshes0 = scene.meshes.length;
    const lights0 = scene.lights.length;
    core.registerModule(environment);
    environment.dispose();
    expect(scene.meshes.length).toBe(meshes0);
    expect(scene.lights.length).toBe(lights0);
    expect(environment._state).toBeNull();
  });
});
