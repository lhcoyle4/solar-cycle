// Pure, engine-free math for the environment module (unit-testable in node).
//
// World axes (right-handed, +Y up): north = -Z, east = +X, south = +Z,
// west = -X. Azimuth is measured in degrees clockwise from north
// (0 = N, 90 = E, 180 = S, 270 = W), the usual compass convention.

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const euclideanModulo = (n, m) => ((n % m) + m) % m;
export const degToRad = (d) => (d * Math.PI) / 180;
export const radToDeg = (r) => (r * 180) / Math.PI;
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Default site: mid-latitude wasteland at an equinox, so sunrise ~06:00 E, sunset ~18:00 W. */
export const DEFAULT_LATITUDE_DEG = 35;
export const DEFAULT_DECLINATION_DEG = 0;

/**
 * Real solar position for a local solar time.
 * @param {number} hours local solar time (wrapped to [0,24))
 * @param {number} latDeg observer latitude (+N)
 * @param {number} declDeg solar declination (0 = equinox)
 * @returns {{elevationDeg:number, azimuthDeg:number}} azimuth clockwise from north
 */
export function solarPosition(hours, latDeg = DEFAULT_LATITUDE_DEG, declDeg = DEFAULT_DECLINATION_DEG) {
  const h = euclideanModulo(hours, 24);
  const H = degToRad(15 * (h - 12)); // hour angle, negative in the morning
  const lat = degToRad(latDeg);
  const dec = degToRad(declDeg);
  const sinEl = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(H);
  const el = Math.asin(clamp(sinEl, -1, 1));
  // Azimuth from north, clockwise (east = 90).
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(lat) - Math.sin(lat) * Math.cos(H));
  return { elevationDeg: radToDeg(el), azimuthDeg: euclideanModulo(radToDeg(az), 360) };
}

/** Sun elevation in degrees for a given hour-of-day (0-24). */
export function sunElevationDeg(hours) {
  return solarPosition(hours).elevationDeg;
}

/** Sun azimuth in degrees (clockwise from north) for a given hour-of-day. */
export function sunAzimuthDeg(hours) {
  return solarPosition(hours).azimuthDeg;
}

/**
 * Moon position: a near-full moon trailing the anti-sun by ~40 min of hour
 * angle and sitting a few degrees south of the celestial equator, so it
 * rises in the east around dusk and is high in the south near midnight.
 */
export function moonPosition(hours, latDeg = DEFAULT_LATITUDE_DEG) {
  return solarPosition(hours + 11.3, latDeg, -6);
}

/**
 * Unit vector towards a body at (elevation, azimuth) in world space:
 * north = -Z, east = +X, up = +Y.
 */
export function sunDirection(elevationDeg, azimuthDeg) {
  const el = degToRad(elevationDeg);
  const az = degToRad(azimuthDeg);
  return {
    x: Math.cos(el) * Math.sin(az),
    y: Math.sin(el),
    z: -Math.cos(el) * Math.cos(az),
  };
}

/** 0 (night) .. 1 (full day) lighting factor from sun elevation; smooth, no pop at 0. */
export function dayFactor(elevationDeg) {
  return smoothstep(-8, 30, elevationDeg);
}

/** 0..1 "how much night" — stars/moon visibility; fades during nautical twilight. */
export function nightFactor(sunElevationDegValue) {
  return 1 - smoothstep(-12, -1, sunElevationDegValue);
}

// --- Tone-mapping helpers (mirror Babylon's ACES-fitted + gamma 2.2 path) ---

const ACES_IN = [
  [0.59719, 0.35458, 0.04823],
  [0.076, 0.90834, 0.01566],
  [0.0284, 0.13383, 0.83777],
];
const ACES_OUT = [
  [1.60475, -0.53108, -0.07367],
  [-0.10208, 1.10813, -0.00605],
  [-0.00327, -0.07276, 1.07602],
];
const mul3 = (m, v) => [
  m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
  m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
  m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
];
const rrt = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);

/** Linear scene radiance -> displayed sRGB-ish [0,1] (Babylon ACES + pow 1/2.2). */
export function toneMapACES(rgb, exposure = 1) {
  const a = mul3(ACES_IN, rgb.map((c) => c * exposure)).map(rrt);
  return mul3(ACES_OUT, a).map((c) => Math.pow(clamp(c, 0, 1), 1 / 2.2));
}

/**
 * Inverse of toneMapACES: the linear (pre-tonemap) colour that displays as
 * `srgb`. Used so the scene fog (applied before tone mapping in PBR) lands
 * on exactly the sky's horizon colour (the sky shader writes display values).
 */
export function inverseToneMapACES(srgb, exposure = 1) {
  const target = srgb.map((c) => clamp(c, 0.002, 0.97));
  // Newton iterations in log-space with a finite-difference Jacobian.
  let x = target.map((c) => Math.log((Math.pow(c, 2.2) * 1.5 + 0.02) / exposure));
  const f = (lx) => toneMapACES(lx.map(Math.exp), exposure).map((v, i) => v - target[i]);
  for (let it = 0; it < 30; it++) {
    const r = f(x);
    if (Math.max(...r.map(Math.abs)) < 1e-6) break;
    const J = [0, 1, 2].map(() => [0, 0, 0]);
    const eps = 1e-4;
    for (let j = 0; j < 3; j++) {
      const xp = x.slice();
      xp[j] += eps;
      const rp = f(xp);
      for (let i = 0; i < 3; i++) J[i][j] = (rp[i] - r[i]) / eps;
    }
    const step = solve3(J, r);
    if (!step) break;
    x = x.map((v, i) => v - clamp(step[i], -2, 2));
  }
  return x.map(Math.exp);
}

function solve3(m, b) {
  const det = (a) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) -
    a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) +
    a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const d = det(m);
  if (Math.abs(d) < 1e-12) return null;
  return [0, 1, 2].map((k) => det(m.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)))) / d);
}

/** Relative luminance of an sRGB-ish triple (Rec.709 weights, display space). */
export function luma(rgb) {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}
