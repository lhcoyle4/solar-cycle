// Pure, engine-free math for the environment module (unit-testable in node).

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const euclideanModulo = (n, m) => ((n % m) + m) % m;
export const degToRad = (d) => (d * Math.PI) / 180;

/** Elevation in degrees for a given hour-of-day (0-24), zenith at noon. */
export function sunElevationDeg(hours) {
  const h = euclideanModulo(hours, 24);
  // Linear ramp: midnight (0/24) -> -30deg, noon (12) -> 80deg.
  const t = 1 - Math.abs(12 - h) / 12; // 0 at midnight, 1 at noon
  return lerp(-30, 80, t);
}

/**
 * Unit vector towards the sun (+Y up, right-handed), same spherical
 * convention as before the engine swap (phi from +Y, theta around Y from +Z).
 */
export function sunDirection(elevationDeg, azimuthDeg) {
  const phi = degToRad(90 - elevationDeg);
  const theta = degToRad(azimuthDeg);
  return {
    x: Math.sin(phi) * Math.sin(theta),
    y: Math.cos(phi),
    z: Math.sin(phi) * Math.cos(theta),
  };
}

/** 0 (night) .. 1 (full day) lighting factor from sun elevation. */
export function dayFactor(elevationDeg) {
  return clamp((elevationDeg + 10) / 90, 0, 1);
}

/**
 * Deterministic RGBA bytes for the procedural ground albedo texture
 * (seeded LCG, no Math.random()).
 */
export function groundTextureData(size = 256, seed = 1337) {
  const data = new Uint8Array(size * size * 4);
  let s = seed >>> 0;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < size * size; i++) {
    const v = 110 + Math.floor(rand() * 40);
    data[i * 4 + 0] = v;
    data[i * 4 + 1] = Math.floor(v * 0.94);
    data[i * 4 + 2] = Math.floor(v * 0.8);
    data[i * 4 + 3] = 255;
  }
  return data;
}
