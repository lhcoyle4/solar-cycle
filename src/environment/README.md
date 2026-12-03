# environment

Sky, sun and moon, time of day, fog and atmosphere, plus the backdrop ground
plane. Everything is procedural: no external assets, and all randomness
comes from seeded `core.rng` streams.

## Public API

```js
import environment, { buildScene, frameSky } from './environment/index.js';
```

| Export | Description |
|---|---|
| `default` | Module object `{ id: 'environment', init(core), update(world, dt), showcase(mountEl, opts), dispose() }` |
| `buildScene(scene, opts?)` | Builds the environment into any Babylon `Scene`. Returns `{ sky, skyMaterial, sunLight, moonLight, hemi, ground, groundMaterial, probe, shadowGenerator, textureBytes, setTimeOfDay(hours), addShadowCaster(mesh), own(disposable), dispose() }`. Options: `rng` (stream factory, normally `core.rng`), `textureSize` (default 512), `ibl` (default true), `cloudCover` (0..1, default 0.42), `shadowMapSize` (default 1024). |
| `frameSky(camera, info)` | Aims a camera so the sun (or the moon at night) stays in frame. `info` is the value `setTimeOfDay` returns. |
| `solarPosition(h, lat?, decl?)`, `moonPosition(h)`, `sunDirection(el, az)`, `sunElevationDeg(h)`, `sunAzimuthDeg(h)`, `dayFactor(el)`, `nightFactor(el)` | Pure solar math (`sun.js`). Azimuth is in compass degrees, clockwise from north. World axes: N = -Z, E = +X, S = +Z, up = +Y. |
| `environmentPalette(sunEl, moonEl)` | Pure, continuous time-of-day palette (`palette.js`). |
| `generateGroundMaps(rng, size)` | Pure, deterministic albedo, normal and ORM byte arrays (`groundTexture.js`). |

### Time-of-day model

The site is at 35°N at an equinox (declination 0°). The sun rises at about
06:00 in the east (azimuth 90°), crosses due south at 12:00 at 55°
elevation, and sets at about 18:00 in the west (270°). The moon is near
full and trails the anti-sun, so it rises around dusk and stands high in the
south near midnight. Every colour and intensity is interpolated with
smoothstep weights on sun elevation, so nothing pops at sunrise or sunset.

Rendering:

- **Sky dome:** a `ShaderMaterial` in one draw call. It draws the gradient,
  the shaped sun glow and the golden-hour horizon band, the seeded starfield
  (`environment:sky` stream), the moon disc, and an fbm cloud deck. It fades
  to the fog colour at the horizon.
- **Fog:** exp2 at density 0.0042. The fog colour is the sky horizon colour
  inverse-tone-mapped through Babylon's ACES and gamma path, so the 3 km
  ground meets the sky with no seam.
- **IBL:** a 64² `ReflectionProbe` of the sky dome becomes
  `scene.environmentTexture`. It re-renders once whenever the time changes.
  `scene.environmentIntensity` and the image-processing `exposure` follow
  the time of day (exposure 1.0 by day, up to 1.6 at night).

## Events

| Direction | Event | Payload |
|---|---|---|
| consumes | `environment:timeOfDay` (emitted by `core.setTimeOfDay`) | `{ hours }` |
| emits | `environment:ready` | `{ module: 'environment' }` |
| emits | `environment:changed` (after each time-of-day application) | `{ hours, elevationDeg, azimuthDeg, moonElevationDeg, moonAzimuthDeg, dayFactor, nightFactor }` |

`init` applies `core.getTimeOfDay()` straight away. Nothing outside the
module should reach into `_state`.

## Showcase

`?scene=environment&tod=<h>[&camera=<preset>]`

`showcase(mountEl, { timeOfDay, cameraPreset, seed })` stages the full
environment with a seeded field of 18 rock outcrops and monoliths. They are
merged into one mesh and are the shadow casters. Without a `cameraPreset`,
the camera stands at eye height and frames the sun, or the moon at night,
using `frameSky`. The returned instance exposes `getDrawCalls()`, which
`main.js` polls into `window.__SOLAR_DEBUG__`. The module never writes that
global itself.

Draw calls: 2 in the composed boot (sky + ground) and 4 in the showcase
(sky, ground, rocks, rock shadow pass). The probe renders the sky only when
the time changes.

## Shadows

The `ShadowGenerator` is created lazily by the first `addShadowCaster(mesh)`.
A scene with no casters pays for no shadow pass.

## Texture memory budget

| Texture | Size | Format | Bytes (with mips) |
|---|---|---|---|
| Ground albedo | 512² | RGBA8 | ~1.4 MB |
| Ground normal | 512² | RGBA8 | ~1.4 MB |
| Ground ORM (AO/rough/metal) | 512² | RGBA8 | ~1.4 MB |
| Sky IBL probe | 6 × 64² | RGBA8 | ~0.13 MB |
| Shadow map (showcase only) | 2048² | depth | ~16 MB |

The module's own textures total about 4.3 MB. The shadow map is extra and
exists only in the showcase or once a caster is registered.

## Dispose

`dispose()` removes the event subscription and disposes every mesh,
material, texture, light, probe and shadow generator the module created. It
then restores the scene's fog, clear colour, environment texture, environment
intensity and exposure. The only thing left behind is Babylon's shared
per-scene BRDF lookup texture, which the engine owns.
