import { describe, it, expect } from 'vitest';
import {
  solarPosition,
  sunElevationDeg,
  sunAzimuthDeg,
  moonPosition,
  sunDirection,
  dayFactor,
  nightFactor,
  toneMapACES,
  inverseToneMapACES,
  luma,
} from './sun.js';
import { environmentPalette, sampleKeys, SKY_KEYS } from './palette.js';
import { generateGroundMaps, makeFbm, makeVoronoi, groundTextureBytes, makeMacroField } from './groundTexture.js';
import { rockLayout } from './props.js';
import { mulberry32 } from '../core/rng.js';

describe('solarPosition (35N, equinox)', () => {
  it('rises in the east near 06:00 and sets in the west near 18:00', () => {
    expect(Math.abs(sunElevationDeg(6))).toBeLessThan(0.5);
    expect(Math.abs(sunElevationDeg(18))).toBeLessThan(0.5);
    expect(sunAzimuthDeg(6)).toBeCloseTo(90, 0);
    expect(sunAzimuthDeg(18)).toBeCloseTo(270, 0);
  });
  it('culminates due south at noon at 90 - latitude', () => {
    const p = solarPosition(12);
    expect(p.elevationDeg).toBeCloseTo(55, 3);
    expect(p.azimuthDeg).toBeCloseTo(180, 3);
  });
  it('is below the horizon at midnight', () => {
    expect(sunElevationDeg(0)).toBeCloseTo(-55, 3);
  });
  it('dawn and dusk have the same elevation but mirrored azimuth', () => {
    expect(sunElevationDeg(7)).toBeCloseTo(sunElevationDeg(17));
    expect(sunAzimuthDeg(7)).toBeLessThan(180);
    expect(sunAzimuthDeg(17)).toBeGreaterThan(180);
    expect(sunAzimuthDeg(7) + sunAzimuthDeg(17)).toBeCloseTo(360);
  });
  it('wraps hours outside 0-24', () => {
    expect(sunElevationDeg(36)).toBeCloseTo(sunElevationDeg(12));
    expect(sunAzimuthDeg(-6)).toBeCloseTo(sunAzimuthDeg(18));
  });
  it('elevation is continuous through the day (no jumps)', () => {
    let prev = sunElevationDeg(0);
    for (let h = 0.05; h <= 24; h += 0.05) {
      const e = sunElevationDeg(h);
      expect(Math.abs(e - prev)).toBeLessThan(1);
      prev = e;
    }
  });
});

describe('moonPosition', () => {
  it('is up at night and down at noon', () => {
    expect(moonPosition(0).elevationDeg).toBeGreaterThan(30);
    expect(moonPosition(23).elevationDeg).toBeGreaterThan(20);
    expect(moonPosition(12).elevationDeg).toBeLessThan(0);
  });
});

describe('sunDirection', () => {
  it('is a unit vector, up at elevation 90', () => {
    const d = sunDirection(90, 175);
    expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1);
    expect(d.y).toBeCloseTo(1);
  });
  it('maps compass azimuth to world axes (N=-Z, E=+X, S=+Z)', () => {
    expect(sunDirection(0, 0).z).toBeCloseTo(-1);
    expect(sunDirection(0, 90).x).toBeCloseTo(1);
    expect(sunDirection(0, 180).z).toBeCloseTo(1);
    expect(sunDirection(0, 270).x).toBeCloseTo(-1);
  });
  it('is below the horizon for negative elevation', () => {
    expect(sunDirection(-10, 175).y).toBeLessThan(0);
  });
});

describe('day/night factors', () => {
  it('dayFactor clamps and is smooth through 0 elevation', () => {
    expect(dayFactor(-30)).toBe(0);
    expect(dayFactor(60)).toBe(1);
    expect(Math.abs(dayFactor(0.1) - dayFactor(-0.1))).toBeLessThan(0.01);
  });
  it('nightFactor is 1 deep at night and 0 by day', () => {
    expect(nightFactor(-30)).toBe(1);
    expect(nightFactor(10)).toBe(0);
  });
});

describe('tone mapping helpers', () => {
  it('toneMapACES maps 0 to 0 and is monotonic', () => {
    expect(toneMapACES([0, 0, 0])[1]).toBeLessThan(0.02);
    expect(toneMapACES([0.5, 0.5, 0.5])[1]).toBeGreaterThan(toneMapACES([0.2, 0.2, 0.2])[1]);
  });
  it('inverseToneMapACES round-trips display colours', () => {
    for (const exp of [1, 1.9]) {
      for (const c of [[0.72, 0.73, 0.72], [0.05, 0.065, 0.11], [0.95, 0.5, 0.25]]) {
        const back = toneMapACES(inverseToneMapACES(c, exp), exp);
        back.forEach((v, i) => expect(v).toBeCloseTo(c[i], 2));
      }
    }
  });
});

describe('environmentPalette', () => {
  it('sampleKeys interpolates between keys and clamps at the ends', () => {
    expect(sampleKeys(SKY_KEYS, -200, 'zenith')).toEqual(SKY_KEYS[0].zenith);
    expect(sampleKeys(SKY_KEYS, 200, 'zenith')).toEqual(SKY_KEYS.at(-1).zenith);
  });
  it('is continuous across sunrise (no pop at elevation 0)', () => {
    const fields = ['zenith', 'horizonSun', 'horizonAway', 'fog', 'sunColor', 'hemiSky'];
    for (let el = -20; el < 20; el += 0.25) {
      const a = environmentPalette(el, 30);
      const b = environmentPalette(el + 0.25, 30);
      for (const f of fields) a[f].forEach((v, i) => expect(Math.abs(v - b[f][i])).toBeLessThan(0.06));
      expect(Math.abs(a.sunIntensity - b.sunIntensity)).toBeLessThan(0.15);
      expect(Math.abs(a.exposure - b.exposure)).toBeLessThan(0.05);
    }
  });
  it('low sun is warm, high sun is near-neutral', () => {
    const low = environmentPalette(2, -30).sunColor;
    const high = environmentPalette(55, -30).sunColor;
    expect(low[0] - low[2]).toBeGreaterThan(0.5);
    expect(high[0] - high[2]).toBeLessThan(0.15);
  });
  it('night sky is blue-dark but never black, with stars and a moon light', () => {
    const p = environmentPalette(-40, 40);
    expect(luma(p.zenith)).toBeGreaterThan(0.005);
    expect(p.zenith[2]).toBeGreaterThan(p.zenith[0]);
    expect(p.starAmount).toBe(1);
    expect(p.moonIntensity).toBeGreaterThan(0.2);
    expect(p.sunIntensity).toBe(0);
    expect(p.exposure).toBeGreaterThan(1.4);
  });
  it('fog sits between the two horizon colours', () => {
    const p = environmentPalette(30, -30);
    p.fog.forEach((v, i) => {
      expect(v).toBeGreaterThanOrEqual(Math.min(p.horizonSun[i], p.horizonAway[i]) - 1e-9);
      expect(v).toBeLessThanOrEqual(Math.max(p.horizonSun[i], p.horizonAway[i]) + 1e-9);
    });
  });
});

describe('ground maps', () => {
  it('are deterministic per seed and differ across seeds', () => {
    const a = generateGroundMaps(mulberry32(1), 32);
    const b = generateGroundMaps(mulberry32(1), 32);
    const c = generateGroundMaps(mulberry32(2), 32);
    expect(a.albedo).toEqual(b.albedo);
    expect(a.normal).toEqual(b.normal);
    expect(a.albedo).not.toEqual(c.albedo);
    expect(a.albedo.length).toBe(32 * 32 * 4);
  });
  it('albedo is opaque, earthy and has macro+micro variation', () => {
    const { albedo } = generateGroundMaps(mulberry32(7), 64);
    let min = 255;
    let max = 0;
    for (let i = 0; i < albedo.length; i += 4) {
      expect(albedo[i + 3]).toBe(255);
      expect(albedo[i]).toBeGreaterThanOrEqual(albedo[i + 2]); // warm: R >= B
      min = Math.min(min, albedo[i]);
      max = Math.max(max, albedo[i]);
    }
    expect(max - min).toBeGreaterThan(40);
  });
  it('normal map is unit-ish and points up on average', () => {
    const { normal } = generateGroundMaps(mulberry32(3), 32);
    let zSum = 0;
    for (let i = 0; i < normal.length; i += 4) {
      const n = [0, 1, 2].map((k) => normal[i + k] / 127.5 - 1);
      expect(Math.hypot(...n)).toBeGreaterThan(0.95);
      expect(Math.hypot(...n)).toBeLessThan(1.05);
      zSum += n[2];
    }
    expect(zSum / (normal.length / 4)).toBeGreaterThan(0.7);
  });
  it('roughness varies but stays rough (dry earth)', () => {
    const { orm } = generateGroundMaps(mulberry32(5), 32);
    let lo = 1;
    let hi = 0;
    for (let i = 0; i < orm.length; i += 4) {
      lo = Math.min(lo, orm[i + 1] / 255);
      hi = Math.max(hi, orm[i + 1] / 255);
      expect(orm[i + 2]).toBe(0);
    }
    expect(lo).toBeGreaterThanOrEqual(0.74);
    expect(hi - lo).toBeGreaterThan(0.03);
  });
  it('fbm and voronoi are tileable (period 1)', () => {
    const f = makeFbm(mulberry32(9), 4, 3);
    const v = makeVoronoi(mulberry32(9), 5);
    expect(f(0.25, 0.3)).toBeCloseTo(f(1.25, 1.3), 6);
    expect(v(0.1, 0.9).f1).toBeCloseTo(v(1.1, -0.1).f1, 6);
  });
  it('macro field is deterministic and bounded', () => {
    const m1 = makeMacroField(mulberry32(4));
    const m2 = makeMacroField(mulberry32(4));
    expect(m1(123, -456)).toEqual(m2(123, -456));
    for (const [x, z] of [[0, 0], [700, 10], [-1500, 1500]]) m1(x, z).forEach((k) => expect(k).toBeGreaterThan(0.6));
  });
  it('reports a texture budget', () => {
    expect(groundTextureBytes(512)).toBeLessThan(5 * 1024 * 1024);
  });
});

describe('rockLayout', () => {
  it('is deterministic and keeps rocks off the camera spot', () => {
    const a = rockLayout(mulberry32(11));
    expect(a).toEqual(rockLayout(mulberry32(11)));
    for (const r of a) expect(Math.hypot(r.x, r.z)).toBeGreaterThan(8);
    expect(a.some((r) => r.monolith)).toBe(true);
  });
});
