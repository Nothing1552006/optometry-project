// src/gabor/calibration.test.ts
import { describe, expect, it } from "vitest";
import {
  cyclesPerPixel,
  defaultCalibration,
  degreesToPixels,
  pixelsPerCm,
  pixelsPerCycle,
  pixelsPerDegree,
  validateCalibration,
  type Calibration,
} from "./calibration";
import { DISPLAY } from "../config";

function cal(overrides: Partial<Calibration> = {}): Calibration {
  return { ...defaultCalibration(), ...overrides };
}

describe("Calibration defaults and validation", () => {
  it("defaultCalibration matches DISPLAY in config.ts", () => {
    expect(defaultCalibration()).toEqual({
      screenWidthCm: DISPLAY.defaultScreenWidthCm,
      screenWidthPx: DISPLAY.defaultScreenWidthPx,
      viewingDistanceCm: DISPLAY.defaultViewingDistanceCm,
    });
  });

  it("the default calibration is valid", () => {
    expect(() => validateCalibration(defaultCalibration())).not.toThrow();
  });

  it("rejects a bad screen width in cm", () => {
    expect(() => validateCalibration(cal({ screenWidthCm: 0 }))).toThrow();
    expect(() => validateCalibration(cal({ screenWidthCm: -5 }))).toThrow();
    expect(() =>
      validateCalibration(cal({ screenWidthCm: Number.NaN })),
    ).toThrow();
  });

  it("rejects a bad screen width in pixels", () => {
    expect(() => validateCalibration(cal({ screenWidthPx: 0 }))).toThrow();
    expect(() => validateCalibration(cal({ screenWidthPx: -1920 }))).toThrow();
    expect(() =>
      validateCalibration(cal({ screenWidthPx: Number.POSITIVE_INFINITY })),
    ).toThrow();
  });

  it("rejects a viewing distance outside the limits", () => {
    expect(() =>
      validateCalibration(
        cal({ viewingDistanceCm: DISPLAY.minViewingDistanceCm - 1 }),
      ),
    ).toThrow();
    expect(() =>
      validateCalibration(
        cal({ viewingDistanceCm: DISPLAY.maxViewingDistanceCm + 1 }),
      ),
    ).toThrow();
    expect(() =>
      validateCalibration(cal({ viewingDistanceCm: Number.NaN })),
    ).toThrow();
  });

  it("accepts a viewing distance exactly at the limits", () => {
    expect(() =>
      validateCalibration(
        cal({ viewingDistanceCm: DISPLAY.minViewingDistanceCm }),
      ),
    ).not.toThrow();
    expect(() =>
      validateCalibration(
        cal({ viewingDistanceCm: DISPLAY.maxViewingDistanceCm }),
      ),
    ).not.toThrow();
  });
});

describe("Pixels per cm and per degree", () => {
  it("pixelsPerCm is pixels divided by centimetres", () => {
    expect(pixelsPerCm(cal())).toBeCloseTo(1920 / 34, 10);
  });

  it("pixelsPerDegree follows 2 * d * tan(0.5 deg) * pixels per cm", () => {
    const c = cal();
    const expected =
      (1920 / 34) * 2 * 57 * Math.tan((0.5 * Math.PI) / 180);
    expect(pixelsPerDegree(c)).toBeCloseTo(expected, 10);
    // About 56.18 pixels per degree for the default setup.
    expect(pixelsPerDegree(c)).toBeCloseTo(56.18, 1);
  });

  it("at 57 cm one centimetre is almost exactly one degree", () => {
    // 100 pixels per cm at 57 cm gives just under 100 pixels per degree.
    const c = cal({
      screenWidthCm: 10,
      screenWidthPx: 1000,
      viewingDistanceCm: 57,
    });
    expect(pixelsPerDegree(c)).toBeCloseTo(99.49, 1);
  });

  it("pixels per degree grows in proportion to viewing distance", () => {
    const near = pixelsPerDegree(cal({ viewingDistanceCm: 57 }));
    const far = pixelsPerDegree(cal({ viewingDistanceCm: 114 }));
    expect(far / near).toBeCloseTo(2, 10);
  });

  it("pixels per degree grows in proportion to pixel density", () => {
    const low = pixelsPerDegree(cal({ screenWidthPx: 1920 }));
    const high = pixelsPerDegree(cal({ screenWidthPx: 3840 }));
    expect(high / low).toBeCloseTo(2, 10);
  });
});

describe("Degree, cycle and pixel conversions", () => {
  it("degreesToPixels multiplies degrees by pixels per degree", () => {
    const c = cal();
    expect(degreesToPixels(3, c)).toBeCloseTo(3 * pixelsPerDegree(c), 10);
    expect(degreesToPixels(3, c)).toBeCloseTo(168.54, 1);
  });

  it("degreesToPixels allows 0 and rejects negative or invalid input", () => {
    expect(degreesToPixels(0, cal())).toBe(0);
    expect(() => degreesToPixels(-1, cal())).toThrow();
    expect(() => degreesToPixels(Number.NaN, cal())).toThrow();
  });

  it("cyclesPerPixel times pixels per degree gives back the cpd", () => {
    const c = cal();
    for (const cpd of [1, 2, 4, 8]) {
      expect(cyclesPerPixel(cpd, c) * pixelsPerDegree(c)).toBeCloseTo(cpd, 10);
    }
  });

  it("cyclesPerPixel rejects zero, negative or invalid cpd", () => {
    expect(() => cyclesPerPixel(0, cal())).toThrow();
    expect(() => cyclesPerPixel(-2, cal())).toThrow();
    expect(() => cyclesPerPixel(Number.NaN, cal())).toThrow();
  });

  it("pixelsPerCycle at 8 cpd is about 7 pixels on the default setup", () => {
    expect(pixelsPerCycle(8, cal())).toBeCloseTo(7.02, 1);
    expect(pixelsPerCycle(1, cal())).toBeCloseTo(56.18, 1);
  });

  it("cpd times size in degrees equals the cycles across the patch", () => {
    const c = cal();
    const sizeDeg = 3;
    const cpd = 8;
    const cycles = cyclesPerPixel(cpd, c) * degreesToPixels(sizeDeg, c);
    expect(cycles).toBeCloseTo(cpd * sizeDeg, 10); // 24 cycles
  });
});