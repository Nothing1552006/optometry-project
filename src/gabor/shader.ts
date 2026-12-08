// src/gabor/shader.ts
// WebGL Gabor patch renderer. No React here: GaborCanvas.tsx will wrap it.
//
// UNITS
// - All pixel values are in DRAWING BUFFER pixels (canvas.width/height, not
//   CSS pixels). GaborCanvas converts using devicePixelRatio.
// - Origin of centerXPx / centerYPx is the top-left corner of the canvas.
// - orientationDeg is the angle of the STRIPES, counter-clockwise from
//   horizontal: 0 = horizontal stripes, 90 = vertical stripes, 45 = stripes
//   running like "/", 135 = stripes running like "\".
//
// LUMINANCE MODEL
// - backgroundLuminance is LINEAR luminance as a fraction of the screen's
//   maximum (0.5 = half of max light), not a pixel value.
// - contrast is Michelson contrast around that mean:
//     L = bg * (1 + contrast * grating * envelope)
//   so bg * (1 + contrast) must not exceed 1.
// - The shader then converts linear luminance to the pixel value the screen
//   needs: pixel = L ^ (1 / gamma).

export interface GaborParams {
  /** Patch centre, drawing-buffer pixels, origin top-left. */
  centerXPx: number;
  centerYPx: number;
  /** Grating frequency in cycles per pixel (see cyclesPerPixel()). */
  cyclesPerPixel: number;
  /** Stripe angle in degrees (see the convention above). */
  orientationDeg: number;
  /** Grating phase in degrees. */
  phaseDeg: number;
  /** Michelson contrast, 0..1. */
  contrast: number;
  /** Gaussian envelope sigma in pixels. */
  sigmaPx: number;
  /** Mean linear luminance, 0..1 (exclusive of 0). */
  backgroundLuminance: number;
  /** Display gamma, normally 2.2. */
  gamma: number;
}

/** Convert linear luminance (0..1) to the pixel value (0..1) to display. */
export function linearToPixel(linear: number, gamma: number): number {
  if (!Number.isFinite(gamma) || gamma <= 0) {
    throw new Error("linearToPixel: gamma must be a number above 0");
  }
  const clamped = Math.min(1, Math.max(0, linear));
  return Math.pow(clamped, 1 / gamma);
}

/** Throws a clear error if any Gabor parameter is unusable. */
export function validateGaborParams(p: GaborParams): void {
  const fail = (msg: string): never => {
    throw new Error(`Invalid GaborParams: ${msg}`);
  };
  const finite = (v: number): boolean => Number.isFinite(v);

  if (!finite(p.centerXPx) || !finite(p.centerYPx)) {
    fail("centre must be finite numbers");
  }
  if (!finite(p.cyclesPerPixel) || p.cyclesPerPixel <= 0) {
    fail("cyclesPerPixel must be a number above 0");
  }
  if (!finite(p.orientationDeg)) fail("orientationDeg must be a number");
  if (!finite(p.phaseDeg)) fail("phaseDeg must be a number");
  if (!finite(p.contrast) || p.contrast < 0 || p.contrast > 1) {
    fail("contrast must be between 0 and 1");
  }
  if (!finite(p.sigmaPx) || p.sigmaPx <= 0) {
    fail("sigmaPx must be a number above 0");
  }
  if (
    !finite(p.backgroundLuminance) ||
    p.backgroundLuminance <= 0 ||
    p.backgroundLuminance > 1
  ) {
    fail("backgroundLuminance must be above 0 and at most 1");
  }
  if (!finite(p.gamma) || p.gamma <= 0) {
    fail("gamma must be a number above 0");
  }
  if (p.backgroundLuminance * (1 + p.contrast) > 1 + 1e-9) {
    fail("backgroundLuminance * (1 + contrast) exceeds 1, so peaks would clip");
  }
}

const VERTEX_SOURCE = `
attribute vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const FRAGMENT_SOURCE = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uResolution;
uniform vec2 uCenter;
uniform float uCyclesPerPixel;
uniform float uOrientation;
uniform float uPhase;
uniform float uContrast;
uniform float uSigma;
uniform float uBackground;
uniform float uGamma;

const float TWO_PI = 6.28318530718;

void main() {
  // Pixel position relative to the patch centre, y pointing down.
  vec2 p = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y) - uCenter;

  // Luminance varies along the normal to the stripes.
  vec2 n = vec2(sin(uOrientation), cos(uOrientation));
  float grating = sin(TWO_PI * uCyclesPerPixel * dot(p, n) + uPhase);

  float envelope = exp(-dot(p, p) / (2.0 * uSigma * uSigma));

  // Linear luminance, then gamma-correct to a pixel value.
  float lum = uBackground * (1.0 + uContrast * grating * envelope);
  lum = clamp(lum, 0.0, 1.0);
  float v = pow(lum, 1.0 / uGamma);

  gl_FragColor = vec4(vec3(v), 1.0);
}
`;

const UNIFORM_NAMES = [
  "uResolution",
  "uCenter",
  "uCyclesPerPixel",
  "uOrientation",
  "uPhase",
  "uContrast",
  "uSigma",
  "uBackground",
  "uGamma",
] as const;

type UniformName = (typeof UNIFORM_NAMES)[number];

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (shader === null) throw new Error("WebGL: could not create a shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    const log = gl.getShaderInfoLog(shader) ?? "no log";
    gl.deleteShader(shader);
    throw new Error(`WebGL: shader compile failed: ${log}`);
  }
  return shader;
}

export class GaborRenderer {
  private readonly gl: WebGLRenderingContext;
  private readonly program: WebGLProgram;
  private readonly buffer: WebGLBuffer;
  private readonly uniforms: Record<UniformName, WebGLUniformLocation>;

  /** Throws if WebGL is not available or the shader fails to build. */
  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
    if (gl === null) {
      throw new Error("WebGL is not available in this browser");
    }
    this.gl = gl;

    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SOURCE);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SOURCE);
    const program = gl.createProgram();
    if (program === null) throw new Error("WebGL: could not create a program");
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
      const log = gl.getProgramInfoLog(program) ?? "no log";
      gl.deleteProgram(program);
      throw new Error(`WebGL: program link failed: ${log}`);
    }
    this.program = program;

    // One oversized triangle that covers the whole canvas.
    const buffer = gl.createBuffer();
    if (buffer === null) throw new Error("WebGL: could not create a buffer");
    this.buffer = buffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );

    gl.useProgram(program);
    const position = gl.getAttribLocation(program, "aPosition");
    if (position < 0) throw new Error("WebGL: attribute aPosition not found");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    const found: Partial<Record<UniformName, WebGLUniformLocation>> = {};
    for (const name of UNIFORM_NAMES) {
      const location = gl.getUniformLocation(program, name);
      if (location === null) {
        throw new Error(`WebGL: uniform ${name} not found`);
      }
      found[name] = location;
    }
    this.uniforms = found as Record<UniformName, WebGLUniformLocation>;
  }

  /** True if the browser has taken the WebGL context away. */
  get isContextLost(): boolean {
    return this.gl.isContextLost();
  }

  /** Draw one Gabor patch over the whole canvas. */
  draw(params: GaborParams): void {
    validateGaborParams(params);
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error("WebGL context was lost");

    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const u = this.uniforms;

    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.uniform2f(u.uResolution, width, height);
    gl.uniform2f(u.uCenter, params.centerXPx, params.centerYPx);
    gl.uniform1f(u.uCyclesPerPixel, params.cyclesPerPixel);
    gl.uniform1f(u.uOrientation, (params.orientationDeg * Math.PI) / 180);
    gl.uniform1f(u.uPhase, (params.phaseDeg * Math.PI) / 180);
    gl.uniform1f(u.uContrast, params.contrast);
    gl.uniform1f(u.uSigma, params.sigmaPx);
    gl.uniform1f(u.uBackground, params.backgroundLuminance);
    gl.uniform1f(u.uGamma, params.gamma);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Fill the canvas with the plain background (no patch). */
  clear(backgroundLuminance: number, gamma: number): void {
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error("WebGL context was lost");
    const v = linearToPixel(backgroundLuminance, gamma);
    gl.clearColor(v, v, v, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /** Free GPU resources. Call when the component unmounts. */
  dispose(): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    gl.deleteBuffer(this.buffer);
    gl.deleteProgram(this.program);
  }
}