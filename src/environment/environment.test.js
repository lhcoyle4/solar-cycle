import { describe, it, expect } from 'vitest';
import { sunElevationDeg, sunDirection, dayFactor, groundTextureData } from './sun.js';

describe('sunElevationDeg', () => {
  it('is highest at noon', () => {
    const noon = sunElevationDeg(12);
    expect(noon).toBeCloseTo(80);
    expect(sunElevationDeg(9)).toBeLessThan(noon);
    expect(sunElevationDeg(15)).toBeLessThan(noon);
  });

  it('is lowest at midnight', () => {
    expect(sunElevationDeg(0)).toBeCloseTo(-30);
    expect(sunElevationDeg(24)).toBeCloseTo(-30);
  });

  it('is symmetric around noon', () => {
    expect(sunElevationDeg(9)).toBeCloseTo(sunElevationDeg(15));
    expect(sunElevationDeg(6)).toBeCloseTo(sunElevationDeg(18));
  });

  it('wraps hours outside 0-24', () => {
    expect(sunElevationDeg(12)).toBeCloseTo(sunElevationDeg(36));
    expect(sunElevationDeg(-6)).toBeCloseTo(sunElevationDeg(18));
  });
});

describe('sunDirection', () => {
  it('is a unit vector pointing up at elevation 90', () => {
    const d = sunDirection(90, 175);
    expect(Math.hypot(d.x, d.y, d.z)).toBeCloseTo(1);
    expect(d.y).toBeCloseTo(1);
  });
  it('is below the horizon for negative elevation', () => {
    expect(sunDirection(-10, 175).y).toBeLessThan(0);
  });
  it('points along +Z at azimuth 0 on the horizon', () => {
    const d = sunDirection(0, 0);
    expect(d.z).toBeCloseTo(1);
    expect(d.x).toBeCloseTo(0);
  });
});

describe('dayFactor', () => {
  it('clamps to [0,1]', () => {
    expect(dayFactor(-30)).toBe(0);
    expect(dayFactor(80)).toBe(1);
    expect(dayFactor(35)).toBeCloseTo(0.5);
  });
});

describe('groundTextureData', () => {
  it('is deterministic for a seed and differs across seeds', () => {
    const a = groundTextureData(16, 1);
    const b = groundTextureData(16, 1);
    const c = groundTextureData(16, 2);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.length).toBe(16 * 16 * 4);
  });
  it('is opaque and in the earthy value range', () => {
    const d = groundTextureData(8);
    for (let i = 0; i < d.length; i += 4) {
      expect(d[i + 3]).toBe(255);
      expect(d[i]).toBeGreaterThanOrEqual(110);
      expect(d[i]).toBeLessThan(150);
    }
  });
});
