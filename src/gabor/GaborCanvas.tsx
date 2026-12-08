// src/gabor/GaborCanvas.tsx
// Frame-timed Gabor presentation. The component has no trial logic: a page
// calls the methods on the ref to measure the refresh rate and present stimuli.
//
// UNITS
// - calibration.screenWidthPx must be in CSS pixels (window.screen.width).
//   This component multiplies by devicePixelRatio itself when it draws, so the
//   stimulus is the right size on scaled or high-density screens.
// - onsetTimeMs and offsetTimeMs use the same clock as performance.now() and
//   KeyboardEvent.timeStamp, so: response time = event.timeStamp - onsetTimeMs.
//
// POSITION
// - eccentricityDeg  : horizontal offset from the centre. Positive = right.
// - eccentricityYDeg : vertical offset from the centre.   Positive = up.
//   The fixation cross always stays in the centre.
//
// TIMING
// - Durations are counted in display frames, never with setTimeout. The
//   frame length comes from measureRefreshRate(), which must run once before
//   the first present().
// - onsetTimeMs is the timestamp of the frame in which the patch was drawn.
//   The patch reaches the screen at the next refresh, a constant offset
//   of up to one frame.

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { DISPLAY, PRESENTATION, STIMULUS } from "../config";
import {
  cyclesPerPixel,
  degreesToPixels,
  pixelsPerCycle,
  pixelsPerDegree,
  validateCalibration,
  type Calibration,
} from "./calibration";
import {
  GaborRenderer,
  linearToPixel,
  validateGaborParams,
  type GaborParams,
} from "./shader";

export interface GaborCanvasProps {
  calibration: Calibration;
  className?: string;
  style?: CSSProperties;
  /** Called if the browser takes the WebGL context away. Reload the page. */
  onContextLost?: () => void;
}

export interface RefreshEstimate {
  /** Median time between two animation frames, in ms. */
  frameMs: number;
  hz: number;
  /** Number of frame intervals the median was taken over. */
  framesMeasured: number;
}

export interface PresentSpec {
  orientationDeg: number;
  spatialFrequencyCpd: number;
  /** Michelson contrast, 0..1. */
  contrast: number;
  /** sizeDeg, eccentricityDeg, phaseDeg and durationMs default to STIMULUS
   *  in config.ts. */
  sizeDeg?: number;
  /** Horizontal offset in degrees. Positive = right, negative = left. */
  eccentricityDeg?: number;
  /** Vertical offset in degrees. Positive = up, negative = down.
   *  Default 0 (no vertical offset). */
  eccentricityYDeg?: number;
  phaseDeg?: number;
  durationMs?: number;
}

export interface PresentOptions {
  /** Show the fixation cross first (length: PRESENTATION in config.ts).
   *  Default true. */
  withFixation?: boolean;
}

export interface PresentationResult {
  // The values that were actually used (for the trial log).
  orientationDeg: number;
  spatialFrequencyCpd: number;
  contrast: number;
  sizeDeg: number;
  eccentricityDeg: number;
  eccentricityYDeg: number;
  phaseDeg: number;
  requestedDurationMs: number;
  // Timing.
  stimulusFrames: number;
  measuredDurationMs: number;
  /** measuredDurationMs minus requestedDurationMs. */
  durationErrorMs: number;
  fixationFrames: number;
  measuredFixationMs: number;
  onsetTimeMs: number;
  offsetTimeMs: number;
  frameMs: number;
  // Geometry.
  devicePixelRatio: number;
  /** Pixels per degree in CSS pixels. */
  pixelsPerDegree: number;
  /** Pixels in one grating cycle, in drawing-buffer pixels. */
  pixelsPerCycleBuffer: number;
  /** Human-readable problems. Empty when everything was within limits. */
  warnings: string[];
}

export interface GaborCanvasHandle {
  /** Measure the screen refresh rate. Call once before present(). */
  measureRefreshRate(): Promise<RefreshEstimate>;
  getRefreshEstimate(): RefreshEstimate | null;
  /** Show the fixation cross on the plain background. */
  showFixation(): void;
  /** Show the plain background only. */
  clear(): void;
  /** Fixation (optional), then the patch, then the plain background.
   *  Resolves when the patch has gone. Rejects if cancelled, if the page is
   *  hidden, or if the parameters are invalid. */
  present(
    spec: PresentSpec,
    options?: PresentOptions,
  ): Promise<PresentationResult>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

interface FrameRun {
  promise: Promise<void>;
  cancel: () => void;
}

/**
 * Calls step(timestamp, tick) on every animation frame, starting with tick 0,
 * until step returns false. Rejects if step throws, if cancel() is called, or
 * if the page becomes hidden (the browser stops animation frames then).
 */
function runFrames(step: (ts: number, tick: number) => boolean): FrameRun {
  let rafId = 0;
  let tick = 0;
  let settled = false;
  let abort: (error: Error) => void = () => undefined;

  const promise = new Promise<void>((resolve, reject) => {
    const onVisibility = (): void => {
      if (document.hidden) {
        finish(new Error("The page was hidden during the presentation"));
      }
    };

    const finish = (error: Error | null): void => {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibility);
      if (error === null) resolve();
      else reject(error);
    };
    abort = finish;

    const onFrame = (ts: number): void => {
      if (settled) return;
      try {
        const more = step(ts, tick);
        tick += 1;
        if (more) rafId = requestAnimationFrame(onFrame);
        else finish(null);
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    };

    if (document.hidden) {
      finish(new Error("The page is hidden, so frames cannot be timed"));
    } else {
      document.addEventListener("visibilitychange", onVisibility);
      rafId = requestAnimationFrame(onFrame);
    }
  });

  return { promise, cancel: () => abort(new Error("Presentation cancelled")) };
}

function setFixationVisible(el: HTMLDivElement | null, visible: boolean): void {
  if (el !== null) el.style.display = visible ? "block" : "none";
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const GaborCanvas = forwardRef<GaborCanvasHandle, GaborCanvasProps>(
  function GaborCanvas({ calibration, className, style, onContextLost }, ref) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const fixationRef = useRef<HTMLDivElement>(null);
    const rendererRef = useRef<GaborRenderer | null>(null);
    const refreshRef = useRef<RefreshEstimate | null>(null);
    const activeRef = useRef<FrameRun | null>(null);
    const calibrationRef = useRef<Calibration>(calibration);
    const onContextLostRef = useRef<(() => void) | undefined>(onContextLost);
    const [webglError, setWebglError] = useState<string | null>(null);

    // Keep the latest props available to the methods below.
    useEffect(() => {
      calibrationRef.current = calibration;
      onContextLostRef.current = onContextLost;
    });

    // Create the renderer, keep the drawing buffer matched to the canvas size.
    useEffect(() => {
      const canvas = canvasRef.current;
      if (canvas === null) return;

      const sizeBuffer = (): void => {
        const dpr = window.devicePixelRatio || 1;
        const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
        const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
      };
      sizeBuffer();

      let renderer: GaborRenderer;
      try {
        renderer = new GaborRenderer(canvas);
      } catch (error) {
        setWebglError(
          error instanceof Error ? error.message : "WebGL failed to start",
        );
        return;
      }
      rendererRef.current = renderer;

      const paintBackground = (): void => {
        if (!renderer.isContextLost) {
          renderer.clear(STIMULUS.backgroundLuminance, STIMULUS.gamma);
        }
      };
      paintBackground();

      // Resizing clears the canvas, so repaint the background afterwards.
      const observer = new ResizeObserver(() => {
        sizeBuffer();
        paintBackground();
      });
      observer.observe(canvas);

      const onLost = (event: Event): void => {
        event.preventDefault();
        onContextLostRef.current?.();
      };
      canvas.addEventListener("webglcontextlost", onLost);

      return () => {
        activeRef.current?.cancel();
        observer.disconnect();
        canvas.removeEventListener("webglcontextlost", onLost);
        renderer.dispose();
        rendererRef.current = null;
      };
    }, []);

    useImperativeHandle(
      ref,
      (): GaborCanvasHandle => ({
        getRefreshEstimate: () => refreshRef.current,

        async measureRefreshRate(): Promise<RefreshEstimate> {
          if (activeRef.current !== null) {
            throw new Error("GaborCanvas: another run is in progress");
          }
          const wanted = DISPLAY.refreshEstimateFrames;
          const stamps: number[] = [];
          const run = runFrames((ts) => {
            stamps.push(ts);
            return stamps.length < wanted + 1;
          });
          activeRef.current = run;
          try {
            await run.promise;
          } finally {
            activeRef.current = null;
          }

          const deltas: number[] = [];
          for (let i = 1; i < stamps.length; i++) {
            deltas.push(stamps[i] - stamps[i - 1]);
          }
          const frameMs = median(deltas);
          if (!Number.isFinite(frameMs) || frameMs <= 0) {
            throw new Error("GaborCanvas: could not measure the refresh rate");
          }
          const estimate: RefreshEstimate = {
            frameMs,
            hz: 1000 / frameMs,
            framesMeasured: deltas.length,
          };
          refreshRef.current = estimate;
          return estimate;
        },

        showFixation(): void {
          const renderer = rendererRef.current;
          if (renderer === null) throw new Error("GaborCanvas: WebGL is not ready");
          if (activeRef.current !== null) {
            throw new Error("GaborCanvas: a presentation is in progress");
          }
          renderer.clear(STIMULUS.backgroundLuminance, STIMULUS.gamma);
          setFixationVisible(fixationRef.current, true);
        },

        clear(): void {
          const renderer = rendererRef.current;
          if (renderer === null) throw new Error("GaborCanvas: WebGL is not ready");
          if (activeRef.current !== null) {
            throw new Error("GaborCanvas: a presentation is in progress");
          }
          setFixationVisible(fixationRef.current, false);
          renderer.clear(STIMULUS.backgroundLuminance, STIMULUS.gamma);
        },

        async present(
          spec: PresentSpec,
          options?: PresentOptions,
        ): Promise<PresentationResult> {
          const renderer = rendererRef.current;
          const canvas = canvasRef.current;
          if (renderer === null || canvas === null) {
            throw new Error("GaborCanvas: WebGL is not ready");
          }
          if (activeRef.current !== null) {
            throw new Error("GaborCanvas: a presentation is already running");
          }
          const estimate = refreshRef.current;
          if (estimate === null) {
            throw new Error(
              "GaborCanvas: call measureRefreshRate() before present()",
            );
          }
          const cal = calibrationRef.current;
          validateCalibration(cal);

          const sizeDeg = spec.sizeDeg ?? STIMULUS.sizeDeg;
          const eccentricityDeg = spec.eccentricityDeg ?? STIMULUS.eccentricityDeg;
          const eccentricityYDeg = spec.eccentricityYDeg ?? 0;
          const phaseDeg = spec.phaseDeg ?? STIMULUS.phaseDeg;
          const durationMs = spec.durationMs ?? STIMULUS.durationMs;
          if (!Number.isFinite(durationMs) || durationMs <= 0) {
            throw new Error("GaborCanvas: durationMs must be a number above 0");
          }
          if (!Number.isFinite(sizeDeg) || sizeDeg <= 0) {
            throw new Error("GaborCanvas: sizeDeg must be a number above 0");
          }
          if (!Number.isFinite(eccentricityDeg)) {
            throw new Error("GaborCanvas: eccentricityDeg must be a number");
          }
          if (!Number.isFinite(eccentricityYDeg)) {
            throw new Error("GaborCanvas: eccentricityYDeg must be a number");
          }

          // Geometry in drawing-buffer pixels.
          const dpr = window.devicePixelRatio || 1;
          const ppd = pixelsPerDegree(cal);
          const ppdBuffer = ppd * dpr;
          const params: GaborParams = {
            centerXPx: canvas.width / 2 + eccentricityDeg * ppdBuffer,
            // Canvas y points down, so "up" means a smaller y.
            centerYPx: canvas.height / 2 - eccentricityYDeg * ppdBuffer,
            cyclesPerPixel:
              cyclesPerPixel(spec.spatialFrequencyCpd, cal) / dpr,
            orientationDeg: spec.orientationDeg,
            phaseDeg,
            contrast: spec.contrast,
            sigmaPx: sizeDeg * STIMULUS.envelopeSigmaFraction * ppdBuffer,
            backgroundLuminance: STIMULUS.backgroundLuminance,
            gamma: STIMULUS.gamma,
          };
          validateGaborParams(params);

          const warnings: string[] = [];
          const ppcBuffer = pixelsPerCycle(spec.spatialFrequencyCpd, cal) * dpr;
          if (ppcBuffer < DISPLAY.minPixelsPerCycle) {
            warnings.push(
              `Grating has only ${ppcBuffer.toFixed(1)} pixels per cycle ` +
                `(minimum ${DISPLAY.minPixelsPerCycle}): it will look coarse`,
            );
          }
          const radiusBuffer = (sizeDeg * ppdBuffer) / 2;
          if (
            Math.abs(params.centerXPx - canvas.width / 2) + radiusBuffer >
              canvas.width / 2 ||
            Math.abs(params.centerYPx - canvas.height / 2) + radiusBuffer >
              canvas.height / 2
          ) {
            warnings.push("The patch does not fit inside the canvas");
          }

          // Frame plan. The patch is drawn on tick `drawTick` and removed on
          // tick `clearTick`, so it stays up for exactly stimulusFrames
          // refreshes.
          const frameMs = estimate.frameMs;
          const stimulusFrames = Math.max(1, Math.round(durationMs / frameMs));
          const withFixation = options?.withFixation ?? true;
          const fixationFrames = withFixation
            ? Math.round(PRESENTATION.fixationDurationMs / frameMs)
            : 0;
          const drawTick = fixationFrames;
          const clearTick = fixationFrames + stimulusFrames;

          const fixationEl = fixationRef.current;
          let fixationStartTs = Number.NaN;
          let onsetTs = Number.NaN;
          let offsetTs = Number.NaN;

          const run = runFrames((ts, tick) => {
            if (tick === 0) {
              fixationStartTs = ts;
              if (fixationFrames > 0) setFixationVisible(fixationEl, true);
            }
            if (tick === drawTick) {
              // The fixation cross stays visible while the patch is shown,
              // because the patch is now off-centre and the child must keep
              // looking at the centre.
              renderer.draw(params);
              onsetTs = ts;
              return true;
            }
            if (tick === clearTick) {
              renderer.clear(STIMULUS.backgroundLuminance, STIMULUS.gamma);
              offsetTs = ts;
              return false;
            }
            return true;
          });
          activeRef.current = run;
          try {
            await run.promise;
          } finally {
            activeRef.current = null;
            setFixationVisible(fixationEl, false);
          }

          const measuredDurationMs = offsetTs - onsetTs;
          const durationErrorMs = measuredDurationMs - durationMs;
          const framesMeasured = Math.round(measuredDurationMs / frameMs);
          if (framesMeasured !== stimulusFrames) {
            warnings.push(
              `Planned ${stimulusFrames} frames but measured about ` +
                `${framesMeasured}: a frame was probably dropped`,
            );
          }
          if (Math.abs(durationErrorMs) > DISPLAY.maxDurationErrorMs) {
            warnings.push(
              `Duration was ${measuredDurationMs.toFixed(1)} ms, requested ` +
                `${durationMs} ms (limit ${DISPLAY.maxDurationErrorMs} ms)`,
            );
          }

          return {
            orientationDeg: spec.orientationDeg,
            spatialFrequencyCpd: spec.spatialFrequencyCpd,
            contrast: spec.contrast,
            sizeDeg,
            eccentricityDeg,
            eccentricityYDeg,
            phaseDeg,
            requestedDurationMs: durationMs,
            stimulusFrames,
            measuredDurationMs,
            durationErrorMs,
            fixationFrames,
            measuredFixationMs:
              fixationFrames > 0 ? onsetTs - fixationStartTs : 0,
            onsetTimeMs: onsetTs,
            offsetTimeMs: offsetTs,
            frameMs,
            devicePixelRatio: dpr,
            pixelsPerDegree: ppd,
            pixelsPerCycleBuffer: ppcBuffer,
            warnings,
          };
        },
      }),
      [],
    );

    // Page background = the same linear grey the patch is drawn on.
    const greyValue = Math.round(
      linearToPixel(STIMULUS.backgroundLuminance, STIMULUS.gamma) * 255,
    );
    const pageBackground = `rgb(${greyValue}, ${greyValue}, ${greyValue})`;

    // Fixation size in CSS pixels. An invalid calibration shows no cross here;
    // present() reports the calibration problem itself.
    let fixationPx = 0;
    try {
      fixationPx = degreesToPixels(PRESENTATION.fixationSizeDeg, calibration);
    } catch {
      fixationPx = 0;
    }

    return (
      <div
        className={className}
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
          overflow: "hidden",
          background: pageBackground,
          ...style,
        }}
      >
        <canvas
          ref={canvasRef}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            display: "block",
          }}
        />
        <div
          ref={fixationRef}
          aria-hidden="true"
          style={{
            position: "absolute",
            left: "50%",
            top: "50%",
            transform: "translate(-50%, -50%)",
            display: "none",
            fontSize: `${fixationPx}px`,
            lineHeight: 1,
            fontFamily: "sans-serif",
            color: "#000",
            userSelect: "none",
            pointerEvents: "none",
          }}
        >
          +
        </div>
        {webglError !== null && (
          <div
            role="alert"
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "1rem",
              textAlign: "center",
              color: "#000",
              fontFamily: "sans-serif",
            }}
          >
            {webglError}
          </div>
        )}
      </div>
    );
  },
);