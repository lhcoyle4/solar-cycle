// Time-of-day palette: every colour/intensity the environment drives, as a
// pure function of sun + moon elevation. Keyframes are interpolated with
// smoothstep weights, so the look is continuous through sunrise/sunset
// (no pop at elevation 0). Sky colours are *display* (sRGB) values because
// the sky shader writes straight to the framebuffer; light colours are
// linear multipliers for Babylon lights.

import { clamp, lerp, smoothstep, dayFactor, nightFactor } from './sun.js';

// Keyframes by sun elevation (degrees). Values chosen for a dusty,
// dying-earth palette: ochre-tinted day horizon, deep amber golden hour,
// cobalt twilight, and a navy (never black) night.
export const SKY_KEYS = [
  { el: -90, zenith: [0.012, 0.018, 0.045], horizonSun: [0.05, 0.065, 0.11], horizonAway: [0.045, 0.06, 0.1] },
  { el: -18, zenith: [0.012, 0.018, 0.045], horizonSun: [0.05, 0.065, 0.11], horizonAway: [0.045, 0.06, 0.1] },
  { el: -10, zenith: [0.03, 0.045, 0.11], horizonSun: [0.17, 0.14, 0.22], horizonAway: [0.08, 0.09, 0.16] },
  { el: -4, zenith: [0.08, 0.12, 0.26], horizonSun: [0.55, 0.32, 0.26], horizonAway: [0.2, 0.2, 0.3] },
  { el: 0, zenith: [0.16, 0.25, 0.45], horizonSun: [0.95, 0.5, 0.25], horizonAway: [0.42, 0.4, 0.46] },
  { el: 6, zenith: [0.22, 0.36, 0.6], horizonSun: [0.97, 0.68, 0.4], horizonAway: [0.6, 0.58, 0.58] },
  { el: 18, zenith: [0.22, 0.4, 0.68], horizonSun: [0.86, 0.78, 0.64], horizonAway: [0.7, 0.7, 0.68] },
  { el: 40, zenith: [0.2, 0.38, 0.68], horizonSun: [0.8, 0.79, 0.74], horizonAway: [0.72, 0.73, 0.72] },
  { el: 90, zenith: [0.18, 0.36, 0.68], horizonSun: [0.78, 0.79, 0.76], horizonAway: [0.72, 0.74, 0.74] },
];

const SUN_COLOR_KEYS = [
  { el: -4, c: [1.0, 0.32, 0.12] },
  { el: 0, c: [1.0, 0.42, 0.18] },
  { el: 5, c: [1.0, 0.6, 0.34] },
  { el: 15, c: [1.0, 0.82, 0.62] },
  { el: 35, c: [1.0, 0.95, 0.88] },
  { el: 90, c: [1.0, 0.97, 0.93] },
];

const mixArr = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));

/** Interpolate a keyframe list on `el` with smoothstep easing between keys. */
export function sampleKeys(keys, el, field) {
  if (el <= keys[0].el) return keys[0][field].slice();
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (el <= b.el) {
      const t = smoothstep(a.el, b.el, el);
      return mixArr(a[field], b[field], t);
    }
  }
  return keys[keys.length - 1][field].slice();
}

/**
 * Full environment palette for a sun/moon elevation pair.
 * @returns {object} sky colours (display), light colours (linear) and scalars
 */
export function environmentPalette(sunEl, moonEl) {
  const day = dayFactor(sunEl);
  const night = nightFactor(sunEl);
  const zenith = sampleKeys(SKY_KEYS, sunEl, 'zenith');
  const horizonSun = sampleKeys(SKY_KEYS, sunEl, 'horizonSun');
  const horizonAway = sampleKeys(SKY_KEYS, sunEl, 'horizonAway');
  // Fog sits between the two horizon colours, biased to the away side.
  const fog = mixArr(horizonAway, horizonSun, 0.3);

  const sunColor = sampleKeys(SUN_COLOR_KEYS, sunEl, 'c');
  // Sun light: ramps in over -3..+12 degrees, full at ~35.
  const sunVis = smoothstep(-3, 4, sunEl);
  const sunIntensity = sunVis * lerp(1.1, 3.0, smoothstep(2, 40, sunEl));

  // Moon: cool, low; only meaningful once the sun's glow is gone.
  const moonUp = smoothstep(-2, 12, moonEl);
  const moonIntensity = 0.4 * moonUp * night;
  const moonColor = [0.62, 0.72, 1.0];

  // Hemispheric (sky) fill — keeps the ground legible at night.
  const hemiSky = mixArr([0.32, 0.4, 0.62], mixArr(zenith, horizonAway, 0.5), clamp(day * 1.3, 0, 1));
  const hemiGround = mixArr([0.06, 0.06, 0.08], [0.3, 0.25, 0.19], day);
  const hemiIntensity = lerp(0.28, 0.75, day);

  // Exposure: open up at night (eye adaptation), neutral by day.
  const exposure = lerp(1.6, 1.0, smoothstep(-14, 8, sunEl));
  const environmentIntensity = lerp(0.25, 0.7, day);

  // Sky-shader extras.
  const sunGlow = lerp(0.0, 1.0, smoothstep(-10, -1, sunEl)) * lerp(1.0, 0.55, smoothstep(10, 50, sunEl));
  const sunGlowColor = mixArr(sunColor, [1.0, 0.92, 0.8], smoothstep(10, 40, sunEl)).map((c, i) =>
    c * [1.0, 0.85, 0.7][i]
  );
  const sunDisc = mixArr([1.0, 0.66, 0.4], [1.0, 0.97, 0.9], smoothstep(0, 20, sunEl));
  const cloudLit = mixArr(
    mixArr([0.16, 0.18, 0.26], [1.0, 0.62, 0.42], smoothstep(-8, 0, sunEl)),
    [0.97, 0.95, 0.92],
    smoothstep(4, 25, sunEl)
  );
  const cloudShade = mixArr(
    mixArr([0.03, 0.04, 0.07], [0.36, 0.3, 0.36], smoothstep(-8, 0, sunEl)),
    [0.6, 0.62, 0.66],
    smoothstep(4, 25, sunEl)
  );

  return {
    day,
    night,
    zenith,
    horizonSun,
    horizonAway,
    fog,
    sunColor,
    sunIntensity,
    moonColor,
    moonIntensity,
    moonUp,
    hemiSky,
    hemiGround,
    hemiIntensity,
    exposure,
    environmentIntensity,
    sunGlow,
    sunGlowColor,
    sunDisc,
    cloudLit,
    cloudShade,
    starAmount: night,
  };
}
