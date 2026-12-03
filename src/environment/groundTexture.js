// Deterministic procedural ground maps (pure JS, no engine): dry cracked
// earth with dust drifts and scattered pebbles. Produces a tileable
// albedo, a tangent-space normal map and a roughness/metal map, all from a
// seeded rng (core.rng('environment:ground')) — no Math.random().

import { clamp, lerp, smoothstep } from './sun.js';

/** Build a periodic hashed lattice (size period x period) from an rng. */
function makeLattice(rng, period) {
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  return g;
}

/** Tileable value noise sampler over [0,1)^2 with integer frequency. */
function periodicNoise(lattice, period) {
  return (u, v) => {
    const x = u * period;
    const y = v * period;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const fx = x - xi;
    const fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const x0 = ((xi % period) + period) % period;
    const y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const a = lattice[y0 * period + x0];
    const b = lattice[y0 * period + x1];
    const c = lattice[y1 * period + x0];
    const d = lattice[y1 * period + x1];
    return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
  };
}

/** Tileable multi-octave fbm built from independent lattices (octave freq doubles). */
export function makeFbm(rng, baseFreq, octaves) {
  const layers = [];
  for (let o = 0; o < octaves; o++) {
    const p = baseFreq << o;
    layers.push(periodicNoise(makeLattice(rng, p), p));
  }
  return (u, v) => {
    let s = 0;
    let a = 0.5;
    let norm = 0;
    for (const n of layers) {
      s += a * n(u, v);
      norm += a;
      a *= 0.5;
    }
    return s / norm;
  };
}

/** Tileable Voronoi returning {f1, f2} distances (in cell units). */
export function makeVoronoi(rng, cells) {
  const pts = new Float32Array(cells * cells * 2);
  for (let i = 0; i < cells * cells; i++) {
    pts[i * 2] = 0.15 + 0.7 * rng();
    pts[i * 2 + 1] = 0.15 + 0.7 * rng();
  }
  return (u, v) => {
    const x = u * cells;
    const y = v * cells;
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let f1 = 9;
    let f2 = 9;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const cx = xi + i;
        const cy = yi + j;
        const wx = ((cx % cells) + cells) % cells;
        const wy = ((cy % cells) + cells) % cells;
        const k = (wy * cells + wx) * 2;
        const dx = cx + pts[k] - x;
        const dy = cy + pts[k + 1] - y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < f1) {
          f2 = f1;
          f1 = d;
        } else if (d < f2) f2 = d;
      }
    }
    return { f1, f2 };
  };
}

/**
 * Generate the ground maps.
 * @param {() => number} rng seeded [0,1) generator
 * @param {number} size texture edge in texels (power of two)
 * @returns {{size:number, height:Float32Array, albedo:Uint8Array, normal:Uint8Array, orm:Uint8Array}}
 */
export function generateGroundMaps(rng, size = 256) {
  const macro = makeFbm(rng, 2, 4);
  const detail = makeFbm(rng, 16, 4);
  const crackWarp = makeFbm(rng, 4, 3);
  const cracksBig = makeVoronoi(rng, 6);
  const cracksSmall = makeVoronoi(rng, 14);
  const pebbles = makeVoronoi(rng, 22);
  const pebbleMask = makeFbm(rng, 4, 2);
  const tint = makeFbm(rng, 3, 3);

  const n = size * size;
  const height = new Float32Array(n);
  const albedo = new Uint8Array(n * 4);
  const normal = new Uint8Array(n * 4);
  const orm = new Uint8Array(n * 4);
  const rough = new Float32Array(n);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const i = y * size + x;
      const w = (crackWarp(u, v) - 0.5) * 0.06;
      const big = cracksBig(u + w, v - w);
      const small = cracksSmall(u - w, v + w);
      // Crack lines where F2-F1 is small (cell borders).
      const crackA = 1 - smoothstep(0.0, 0.07, big.f2 - big.f1);
      const crackB = (1 - smoothstep(0.0, 0.05, small.f2 - small.f1)) * 0.6;
      const m = macro(u, v);
      const dust = smoothstep(0.45, 0.75, m); // dust drifts fill cracks
      const crack = Math.max(crackA, crackB) * (1 - dust * 0.85);
      // Plate doming: cracked plates curl up slightly towards their edges.
      const plate = smoothstep(0.0, 0.5, big.f1) * 0.15;
      const peb = pebbles(u, v);
      const pebOn = smoothstep(0.55, 0.7, pebbleMask(u, v)) * (1 - smoothstep(0.18, 0.3, peb.f1));
      const d = detail(u, v);
      height[i] = 0.5 + plate * 0.4 + (d - 0.5) * 0.35 - crack * 0.55 + pebOn * 0.12 + dust * 0.08;

      // Albedo: ochre/grey earth, darker in cracks, paler dust, grey pebbles.
      const t = tint(u, v);
      let r = lerp(0.42, 0.52, t);
      let g = lerp(0.36, 0.43, t);
      let b = lerp(0.29, 0.33, t);
      const shade = lerp(0.82, 1.12, d) * lerp(0.9, 1.05, m);
      r *= shade;
      g *= shade;
      b *= shade;
      r = lerp(r, 0.6, dust * 0.5);
      g = lerp(g, 0.54, dust * 0.5);
      b = lerp(b, 0.45, dust * 0.5);
      const cr = 1 - crack * 0.7;
      r *= cr;
      g *= cr;
      b *= cr;
      r = lerp(r, 0.36 * lerp(0.8, 1.2, d), pebOn * 0.8);
      g = lerp(g, 0.31 * lerp(0.8, 1.2, d), pebOn * 0.8);
      b = lerp(b, 0.26 * lerp(0.8, 1.2, d), pebOn * 0.8);
      albedo[i * 4] = Math.round(clamp(r, 0, 1) * 255);
      albedo[i * 4 + 1] = Math.round(clamp(g, 0, 1) * 255);
      albedo[i * 4 + 2] = Math.round(clamp(b, 0, 1) * 255);
      albedo[i * 4 + 3] = 255;
      rough[i] = clamp(lerp(0.88, 0.97, dust) - pebOn * 0.08 - (1 - d) * 0.05, 0.75, 1);
    }
  }

  // Normal map from the (tileable) height field.
  const strength = Math.max(0.5, (6 * size) / 512);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const hl = height[y * size + ((x - 1 + size) % size)];
      const hr = height[y * size + ((x + 1) % size)];
      const hd = height[((y - 1 + size) % size) * size + x];
      const hu = height[((y + 1) % size) * size + x];
      let nx = (hl - hr) * strength;
      let ny = (hd - hu) * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      normal[i * 4] = Math.round((nx * 0.5 + 0.5) * 255);
      normal[i * 4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normal[i * 4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normal[i * 4 + 3] = 255;
      // ORM: R = AO (cracks occlude), G = roughness, B = metallic.
      const ao = clamp(0.55 + (height[i] - 0.2) * 0.9, 0.35, 1);
      orm[i * 4] = Math.round(ao * 255);
      orm[i * 4 + 1] = Math.round(rough[i] * 255);
      orm[i * 4 + 2] = 0;
      orm[i * 4 + 3] = 255;
    }
  }

  return { size, height, albedo, normal, orm };
}

/** Bytes of GPU memory for the three RGBA8 maps with a full mip chain. */
export function groundTextureBytes(size) {
  return Math.round(size * size * 4 * 3 * (4 / 3));
}

/**
 * Macro (kilometre-scale) brightness/tint variation for a world position,
 * used as vertex colours on the big ground mesh to break up tiling.
 */
export function makeMacroField(rng) {
  const a = makeFbm(rng, 4, 4);
  const b = makeFbm(rng, 8, 3);
  const span = 600; // metres per period
  return (x, z) => {
    const u = x / span;
    const v = z / span;
    const m = a(u, v);
    const f = b(u * 1.7, v * 1.7);
    const k = lerp(0.7, 1.2, m) * lerp(0.88, 1.08, f);
    return [k * lerp(1.02, 0.96, f), k, k * lerp(0.95, 1.04, m)];
  };
}
