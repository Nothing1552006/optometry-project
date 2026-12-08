// src/gabor/calibration.ts
// Screen calibration math. Pure functions: no DOM, no WebGL.
//
// Spatial frequency is in cycles per degree (cpd) and patch size is in degrees
// of visual angle, so both depend on how many pixels fit in one degree on THIS
// screen at THIS viewing distance. Everything here comes from three numbers
// the researcher measures.
//
// Pixel units: screenWidthPx must be in the same units that the stimulus is
// drawn in. GaborCanvas will handle the browser's devicePixelRatio, so the
// calibration screen only has to be consistent with it.

import { DISPLAY } from "../config";

export interface Calibration {
  /** Physical width of the visible screen area, in cm. */
  screenWidthCm: number;
  /** Width of the screen in pixels. */
  screenWidthPx: number;
  /** Eye-to-screen distance, in cm. */
  viewingDistanceCm: number;
}

/** Starting values for the calibration form, from DISPLAY in config.ts. */
export function defaultCalibration(): Calibration {
  return {
    screenWidthCm: DISPLAY.defaultScreenWidthCm,
    screenWidthPx: DISPLAY.defaultScreenWidthPx,
    viewingDistanceCm: DISPLAY.defaultViewingDistanceCm,
  };
}

/** Throws a clear error if any calibration number is unusable. */
export function validateCalibration(cal: Calibration): void {
  const fail = (msg: string): never => {
    throw new Error(`Invalid calibration: ${msg}`);
  };
  if (!Number.isFinite(cal.screenWidthCm) || cal.screenWidthCm <= 0) {
    fail("screen width (cm) must be a number above 0");
  }
  if (!Number.isFinite(cal.screenWidthPx) || cal.screenWidthPx <= 0) {
    fail("screen width (pixels) must be a number above 0");
  }
  if (
    !Number.isFinite(cal.viewingDistanceCm) ||
    cal.viewingDistanceCm < DISPLAY.minViewingDistanceCm ||
    cal.viewingDistanceCm > DISPLAY.maxViewingDistanceCm
  ) {
    fail(
      `viewing distance must be between ${DISPLAY.minViewingDistanceCm} and ` +
        `${DISPLAY.maxViewingDistanceCm} cm`,
    );
  }
}

/** Pixels in one centimetre of screen. */
export function pixelsPerCm(cal: Calibration): number {
  validateCalibration(cal);
  return cal.screenWidthPx / cal.screenWidthCm;
}

/**
 * Pixels in one degree of visual angle, measured at the centre of the screen.
 * One degree spans 2 * distance * tan(0.5 degrees) centimetres.
 */
export function pixelsPerDegree(cal: Calibration): number {
  const cmPerDegree =
    2 * cal.viewingDistanceCm * Math.tan((0.5 * Math.PI) / 180);
  return pixelsPerCm(cal) * cmPerDegree;
}

/**
 * Size in pixels for a size given in degrees. Uses the same linear scale as
 * spatial frequency, so (cycles per degree x size in degrees) is exactly the
 * number of cycles drawn across the patch.
 */
export function degreesToPixels(degrees: number, cal: Calibration): number {
  if (!Number.isFinite(degrees) || degrees < 0) {
    throw new Error("degreesToPixels: degrees must be a number >= 0");
  }
  return degrees * pixelsPerDegree(cal);
}

/** Grating frequency in cycles per pixel, as the shader needs it. */
export function cyclesPerPixel(cpd: number, cal: Calibration): number {
  if (!Number.isFinite(cpd) || cpd <= 0) {
    throw new Error("cyclesPerPixel: cpd must be a number above 0");
  }
  return cpd / pixelsPerDegree(cal);
}

/**
 * Pixels in one full cycle of the grating. Few pixels per cycle means a
 * coarse, badly rendered grating, so the app will check this at calibration.
 */
export function pixelsPerCycle(cpd: number, cal: Calibration): number {
  return 1 / cyclesPerPixel(cpd, cal);
}