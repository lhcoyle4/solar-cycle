// core — the only module allowed to own the shared world data model.
// Every other module receives this API via init(core) and communicates
// only through it. See ARCHITECTURE.md "Shared world data model".

import { EventBus } from './eventBus.js';
import { World } from './ecs.js';
import { RngRegistry } from './rng.js';

const FIXED_TIMESTEP = 1 / 60; // seconds — gameplay ticks at a fixed rate

export function createCore(worldSeed = 'solar-cycle-dev') {
  const events = new EventBus();
  const world = new World();
  const rngRegistry = new RngRegistry(worldSeed);

  const modules = new Map(); // id -> module
  const disabledModules = new Set();

  /** Run fn, and on throw, disable the named module and emit module:error instead of crashing. */
  function isolate(moduleId, fn) {
    if (disabledModules.has(moduleId)) return;
    try {
      fn();
    } catch (error) {
      disabledModules.add(moduleId);
       
      console.error(`[core] module "${moduleId}" failed, disabling it`, error);
      events.emit('module:error', { id: moduleId, error: String(error?.stack || error) });
    }
  }

  const core = {
    events,
    world,
    rng: (streamName) => rngRegistry.stream(streamName),
    worldSeed,
    scene: null,
    camera: null,
    renderer: null,
    timeOfDay: 12,

    /** Attach the renderer/scene/camera triple (see core/renderer.js) so modules can add to core.scene. */
    attachRenderer(renderContext) {
      this.scene = renderContext.scene;
      this.camera = renderContext.camera;
      this.renderer = renderContext.renderer;
    },

    /**
     * Set the world time of day (hours, wrapped to [0, 24)). This is the
     * single source of truth for time of day (core.world.clock is elapsed
     * in-game seconds, not time of day). Emits `environment:timeOfDay` {hours}.
     * Modules must react to that event rather than poking each other.
     */
    setTimeOfDay(hours) {
      const h = ((Number(hours) % 24) + 24) % 24;
      if (!Number.isFinite(h)) throw new Error(`setTimeOfDay: invalid hours ${hours}`);
      this.timeOfDay = h;
      events.emit('environment:timeOfDay', { hours: h });
    },

    /** Read the world time of day in hours [0, 24). */
    getTimeOfDay() {
      return this.timeOfDay;
    },

    registerModule(module) {
      if (!module || typeof module.id !== 'string') {
        throw new Error('registerModule: module must have a string id');
      }
      modules.set(module.id, module);
      isolate(module.id, () => module.init?.(core));
    },

    getModule(id) {
      return modules.get(id);
    },

    listModules() {
      return [...modules.keys()];
    },

    isModuleHealthy(id) {
      return modules.has(id) && !disabledModules.has(id);
    },

    /** Advance all healthy modules + ECS systems by dt seconds (fixed timestep). */
    tick(dt) {
      world.tick(dt);
      for (const [id, module] of modules) {
        isolate(id, () => module.update?.(world, dt));
      }
    },

    fixedTimestep: FIXED_TIMESTEP,
  };

  return core;
}
