// Procedural sky dome shader: time-of-day gradient, sun disc + shaped glow,
// golden-hour horizon band, deterministic starfield, moon disc, and a
// noise cloud layer — all in one draw call. Writes display-space colour
// (no tone mapping), and fades to the scene fog colour at the horizon so
// the ground dissolves into the sky with no visible edge.

export const SKY_SHADER_NAME = 'solarSky';

export const skyVertexShader = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vDir;
void main(void) {
  vDir = position;
  gl_Position = viewProjection * world * vec4(position, 1.0);
}
`;

export const skyFragmentShader = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 sunDir;
uniform vec3 moonDir;
uniform vec3 zenithColor;
uniform vec3 horizonSun;
uniform vec3 horizonAway;
uniform vec3 fogColor;
uniform vec3 sunGlowColor;
uniform vec3 sunDiscColor;
uniform vec3 moonColor;
uniform vec3 cloudLit;
uniform vec3 cloudShade;
uniform float sunGlow;
uniform float starAmount;
uniform float moonAmount;
uniform float cloudCover;
uniform float seed;

float hash13(vec3 p) {
  p = fract(p * 0.1031 + seed * 0.0173);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031 + seed * 0.0131);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}

void main(void) {
  vec3 d = normalize(vDir);
  float h = d.y;
  float hp = max(h, 0.0);
  vec2 dh = normalize(d.xz + vec2(1e-5));
  vec2 sh = normalize(sunDir.xz + vec2(1e-5));
  float toward = dot(dh, sh) * 0.5 + 0.5;

  vec3 horizon = mix(horizonAway, horizonSun, toward * toward);
  vec3 col = mix(horizon, zenithColor, pow(hp, 0.42));

  // Sun glow: a tight core plus a soft, saturated aureole (not a white blob).
  float cs = max(dot(d, sunDir), 0.0);
  float glow = pow(cs, 10.0) * 0.22 + pow(cs, 90.0) * 0.35 + pow(cs, 900.0) * 0.5;
  col += sunGlowColor * glow * sunGlow;
  // Golden-hour band hugging the horizon on the sun side.
  col += sunGlowColor * exp(-hp * 10.0) * pow(toward, 5.0) * sunGlow * 0.18;

  // Stars: one candidate per 3D cell on a 220-cell shell; ~1.3% lit.
  if (starAmount > 0.001) {
    vec3 sp = d * 220.0;
    vec3 cell = floor(sp);
    vec3 f = fract(sp) - 0.5;
    vec3 off = vec3(hash13(cell + 1.7), hash13(cell + 3.1), hash13(cell + 5.3)) - 0.5;
    float r = hash13(cell);
    float lit = step(0.987, r);
    float star = lit * smoothstep(0.3, 0.0, length(f - off * 0.5));
    float mag = 0.35 + 0.65 * pow(hash13(cell + 9.9), 3.0);
    vec3 tint = mix(vec3(1.0, 0.85, 0.7), vec3(0.75, 0.85, 1.0), hash13(cell + 4.4));
    col += tint * star * mag * starAmount * smoothstep(0.02, 0.3, h) * 1.4;
  }

  // Moon disc (exaggerated ~1.6 deg) with mottled maria and a faint halo.
  float cm = clamp(dot(d, moonDir), -1.0, 1.0);
  float angM = acos(cm);
  float disc = smoothstep(0.0145, 0.0125, angM);
  float maria = vnoise((d.xy - moonDir.xy) * 900.0 + d.z * 300.0);
  vec3 moonSurf = moonColor * (0.78 + 0.28 * maria);
  col += moonColor * pow(max(cm, 0.0), 600.0) * 0.12 * moonAmount;
  col = mix(col, moonSurf, disc * moonAmount * smoothstep(-0.01, 0.02, h));

  // Sun disc (exaggerated ~1.2 deg) — sits under the cloud layer.
  float angS = acos(clamp(dot(d, sunDir), -1.0, 1.0));
  float sdisc = smoothstep(0.0105, 0.0085, angS) * smoothstep(-0.1, 0.0, sunDir.y);
  col = mix(col, sunDiscColor, sdisc);

  // Cloud layer: planar projection of fbm onto a high deck.
  if (h > 0.0 && cloudCover > 0.0) {
    vec2 cp = d.xz / (h + 0.1) * 1.1 + vec2(seed * 0.37, seed * 0.11);
    float n = fbm(cp * 1.25 + vec2(fbm(cp * 0.5) * 1.4));
    float c = smoothstep(1.0 - cloudCover, 1.0 - cloudCover + 0.28, n);
    c *= smoothstep(0.0, 0.16, h);
    float lightness = clamp(0.3 + 0.7 * pow(cs, 2.0) + (n - 0.55) * 0.9, 0.0, 1.0);
    vec3 cc = mix(cloudShade, cloudLit, lightness);
    col = mix(col, cc, c * 0.85);
  }

  // Horizon: fade to the exact fog colour so the ground edge vanishes.
  col = mix(col, fogColor, smoothstep(0.05, -0.005, h));

  // Dither to hide 8-bit banding in the gradients.
  col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

export const SKY_UNIFORMS = [
  'world',
  'viewProjection',
  'sunDir',
  'moonDir',
  'zenithColor',
  'horizonSun',
  'horizonAway',
  'fogColor',
  'sunGlowColor',
  'sunDiscColor',
  'moonColor',
  'cloudLit',
  'cloudShade',
  'sunGlow',
  'starAmount',
  'moonAmount',
  'cloudCover',
  'seed',
];
