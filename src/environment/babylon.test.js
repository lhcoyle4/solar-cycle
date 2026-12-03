// Engine-level tests: build the environment into a headless Babylon
// NullEngine scene (no WebGL needed) and check the public contract.
import { describe, it, expect } from 'vitest';
import { NullEngine, Scene } from '@babylonjs/core';
import { configureScene, createDefaultCamera, createRendererAdapter, readDrawCalls } from '../core/renderer.js';
import environment, { buildScene } from './index.js';
import { createCore } from '../core/index.js';

function makeScene() {
  const engine = new NullEngine();
  const scene = configureScene(new Scene(engine));
  const camera = createDefaultCamera(scene);
  return { engine, scene, camera };
}

describe('environment on Babylon (NullEngine)', () => {
  it('builds sky, sun, hemi light, fog and a shadow-receiving ground', () => {
    const { scene } = makeScene();
    const built = buildScene(scene);
    expect(scene.getMeshByName('skyBox')).toBeTruthy();
    expect(scene.getMeshByName('ground').receiveShadows).toBe(true);
    expect(scene.getLightByName('sun')).toBe(built.sunLight);
    expect(scene.fogMode).toBe(Scene.FOGMODE_EXP2);
    expect(scene.useRightHandedSystem).toBe(true);
  });

  it('setTimeOfDay drives sun direction and intensity', () => {
    const { scene } = makeScene();
    const built = buildScene(scene);
    const noon = built.setTimeOfDay(12);
    const noonIntensity = built.sunLight.intensity;
    expect(built.sunLight.direction.y).toBeLessThan(0); // light points down at noon
    const night = built.setTimeOfDay(0);
    expect(night.dayFactor).toBe(0);
    expect(noon.dayFactor).toBe(1);
    expect(built.sunLight.intensity).toBeLessThan(noonIntensity);
  });

  it('renders through the renderer adapter and reports draw calls', () => {
    const { engine, scene, camera } = makeScene();
    buildScene(scene).setTimeOfDay(12);
    const renderer = createRendererAdapter(engine);
    renderer.render(scene, camera);
    expect(readDrawCalls(renderer)).toBeGreaterThanOrEqual(0);
    expect(scene.activeCamera).toBe(camera);
  });

  it('registers as a core module and emits environment:ready', () => {
    const { scene, camera } = makeScene();
    const core = createCore('test');
    core.attachRenderer({ scene, camera, renderer: {} });
    let ready = false;
    core.events.on('environment:ready', () => (ready = true));
    core.registerModule(environment);
    expect(ready).toBe(true);
    expect(core.isModuleHealthy('environment')).toBe(true);
  });
});
