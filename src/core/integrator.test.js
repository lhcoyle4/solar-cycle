import { describe, it, expect } from 'vitest';
import { NullEngine, Scene, UniversalCamera, Vector3 } from '@babylonjs/core';
import { createCore } from './index.js';
import {
  createRendererAdapter,
  configureScene,
  CAMERA_PRESETS,
  applyCameraPreset,
} from './renderer.js';

describe('core time of day', () => {
  it('setTimeOfDay wraps, stores and emits environment:timeOfDay', () => {
    const core = createCore('t');
    const seen = [];
    core.events.on('environment:timeOfDay', (e) => seen.push(e.hours));
    core.setTimeOfDay(25.5);
    expect(core.getTimeOfDay()).toBeCloseTo(1.5);
    core.setTimeOfDay(-1);
    expect(core.getTimeOfDay()).toBeCloseTo(23);
    expect(seen).toEqual([1.5, 23]);
  });

  it('rejects non-numeric hours', () => {
    const core = createCore('t');
    expect(() => core.setTimeOfDay('noon')).toThrow();
  });
});

describe('renderer adapter instrumentation lifecycle', () => {
  it('creates one instrumentation per scene and releases it with the scene', () => {
    const engine = new NullEngine();
    const adapter = createRendererAdapter(engine);
    const scene = configureScene(new Scene(engine));
    const cam = new UniversalCamera('c', new Vector3(0, 1, 5), scene);
    adapter.render(scene, cam);
    adapter.render(scene, cam);
    expect(adapter.instrumentationCount).toBe(1);
    scene.dispose();
    expect(adapter.instrumentationCount).toBe(0);
    adapter.dispose();
  });

  it('adapter.dispose releases instrumentations of live scenes', () => {
    const engine = new NullEngine();
    const adapter = createRendererAdapter(engine);
    const scene = configureScene(new Scene(engine));
    adapter.render(scene, new UniversalCamera('c', new Vector3(0, 1, 5), scene));
    adapter.dispose();
    expect(adapter.instrumentationCount).toBe(0);
  });
});

describe('camera presets', () => {
  it('applies a known preset and rejects unknown ones', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const cam = new UniversalCamera('c', new Vector3(0, 0, 0), scene);
    expect(applyCameraPreset(cam, 'iso')).toBe(true);
    expect(cam.position.asArray()).toEqual(CAMERA_PRESETS.iso.position);
    expect(applyCameraPreset(cam, 'nope')).toBe(false);
    scene.dispose();
    engine.dispose();
  });
});
