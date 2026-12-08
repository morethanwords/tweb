// * thanks https://github.com/dkaraush/particles for webgl version

import {IS_MOBILE} from '@environment/userAgent';
import callbackify from '@helpers/callbackify';
import callbackifyAll from '@helpers/callbackifyAll';
import clamp from '@helpers/number/clamp';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import ListenerSetter from '@helpers/listenerSetter';
import loseWebGLContext from '@helpers/canvas/loseWebGLContext';
import type {RestorableCanvas} from '@helpers/canvas/onCanvasRestored';

export type DotRendererConfig = {
  particlesCount: number,
  radius: number,
  seed: number,
  noiseScale: number,
  noiseSpeed: number,
  forceMult: number,
  velocityMult: number,
  dampingMult: number,
  maxVelocity: number,
  longevity: number,
  noiseMovement: number,
  timeScale: number,
  color: number
};

export type DotRendererShaderURLs = {
  vertex: string,
  fragment: string
};

// * a same-origin shader is a few KB; anything slower than this is a stalled request, not a slow one
const SHADER_FETCH_TIMEOUT = 15000;

export function getDefaultParticlesCount(width: number, height: number) {
  return clamp(width * height / (500 * 500) * 1000 * (IS_MOBILE ? 5 : 10), 500, 10000);
}

export function buildDotRendererConfig(width: number, height: number, dpr: number, config: Partial<DotRendererConfig> = {}): DotRendererConfig {
  return {
    particlesCount: getDefaultParticlesCount(width, height),
    radius: dpr * 1.6,
    seed: Math.random() * 10,
    noiseScale: 6,
    noiseSpeed: .6,
    forceMult: .6,
    velocityMult: 1.,
    dampingMult: .9999,
    maxVelocity: 6.,
    longevity: 1.4,
    noiseMovement: 4,
    timeScale: .65,
    color: 0xffffff,
    ...config
  };
}

export function drawClippingCircle(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  progress: number,
  coords: {x: number, y: number},
  maxDist: number,
  dpr: number,
  featherDivisor = 3.5
) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = 'white';
  ctx.shadowBlur = maxDist / featherDivisor * dpr * progress;
  ctx.shadowColor = 'white';
  ctx.beginPath();
  ctx.arc(coords.x, coords.y, maxDist * progress, 0, 2 * Math.PI);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
}

/**
 * The WebGL particles simulation, decoupled from the DOM — works both on the main
 * thread (HTMLCanvasElement) and inside a worker (OffscreenCanvas)
 */
export default class DotRendererCore {
  private static shaderTexts: {[url: string]: string | Promise<string>} = {};

  public canvas: RestorableCanvas;
  public inited: boolean;
  public lastDrawTime: number;
  public dpr: number;
  public config: DotRendererConfig;

  private context: WebGL2RenderingContext;
  private reset: boolean;
  private buffer: WebGLBuffer[];
  private bufferParticlesCount: number;
  private program: WebGLProgram;
  private timeHandle: WebGLUniformLocation;
  private deltaTimeHandle: WebGLUniformLocation;
  private sizeHandle: WebGLUniformLocation;
  private resetHandle: WebGLUniformLocation;
  private radiusHandle: WebGLUniformLocation;
  private seedHandle: WebGLUniformLocation;
  private noiseScaleHandle: WebGLUniformLocation;
  private noiseSpeedHandle: WebGLUniformLocation;
  private dampingMultHandle: WebGLUniformLocation;
  private velocityMultHandle: WebGLUniformLocation;
  private forceMultHandle: WebGLUniformLocation;
  private longevityHandle: WebGLUniformLocation;
  private maxVelocityHandle: WebGLUniformLocation;
  private noiseMovementHandle: WebGLUniformLocation;
  private colorHandle: WebGLUniformLocation;
  private time: number;
  private bufferIndex: number;
  private initPromise: MaybePromise<boolean>;
  // * told when the simulation is made again after a lost GPU, on a canvas of its own (`canvas`)
  public onRestored: () => void;
  // * shaders that came while the context was lost: made once it is back (the init settled without particles)
  private initOnRestore: boolean;
  private destroyed: boolean;
  private canvasListeners: ListenerSetter;

  constructor(canvas: RestorableCanvas, private shaderURLs: DotRendererShaderURLs) {
    this.time = 0;
    this.canvasListeners = new ListenerSetter();
    this.setCanvas(canvas);
  }

  private setCanvas(canvas: RestorableCanvas) {
    this.canvas = canvas;
    this.context = canvas.getContext('webgl2'/* , {preserveDrawingBuffer: true} */) as WebGL2RenderingContext;
    // * a lost GPU (a laptop put to sleep) takes the context with everything made in it, and the spoilers' particles
    // * would never show again: it is asked back only to learn when the GPU is there again
    this.canvasListeners.add(canvas)('webglcontextlost', this.onContextLost);
    this.canvasListeners.add(canvas)('webglcontextrestored', this.onContextRestored);
  }

  private onContextLost = (event: Event) => {
    event.preventDefault();
  };

  // * a context given back draws, but a 2D canvas drawing from it gets nothing (Chromium): everything is made again on a
  // * new canvas, which the owner draws from from now on. One still starting makes its program in the context there is
  // * once its shaders are here (compileShaders)
  private onContextRestored = () => {
    const {canvas, context, initOnRestore} = this;
    this.initOnRestore = false;
    this.canvasListeners.removeAll();
    loseWebGLContext(context);
    let fresh: RestorableCanvas;
    if(typeof(HTMLCanvasElement) !== 'undefined' && canvas instanceof HTMLCanvasElement) {
      fresh = document.createElement('canvas');
      fresh.width = canvas.width;
      fresh.height = canvas.height;
    } else {
      fresh = new OffscreenCanvas(canvas.width, canvas.height);
    }

    this.setCanvas(fresh);
    if(!this.inited && !initOnRestore) {
      // * one still loading its shaders makes its program in the new context (compileShaders): the owner is told then;
      // * a load that fails is the init's to answer
      if(this.initPromise instanceof Promise) {
        this.initPromise.then((inited) => inited && this.onRestored?.(), () => {});
      }

      return;
    }

    this.inited = false;
    this.initPromise = undefined;
    this.buffer = undefined;
    this.program = undefined;
    callbackify(this.init(), (inited) => inited && this.onRestored?.());
  };

  public resize(width: number, height: number, dpr: number, config: DotRendererConfig) {
    this.dpr = dpr;
    this.canvas.width = width * dpr;
    this.canvas.height = height * dpr;
    this.config = config;

    if(this.inited) {
      this.draw();
    }
  }

  private genBuffer() {
    if(this.buffer) {
      this.context.deleteBuffer(this.buffer[0]);
      this.context.deleteBuffer(this.buffer[1]);
    }

    this.buffer = [];
    for(let i = 0; i < 2; ++i) {
      this.buffer[i] = this.context.createBuffer();
      this.context.bindBuffer(this.context.ARRAY_BUFFER, this.buffer[i]);
      this.context.bufferData(this.context.ARRAY_BUFFER, (this.bufferParticlesCount = Math.ceil(this.config.particlesCount)) * 6 * 4, this.context.DYNAMIC_DRAW);
    }
  }

  private getShaderText(url: string) {
    // * the memoization below is keyed by url and never overwritten once set (`??=`), so a fetch
    // * that hangs or fails would be handed to every later attempt forever. Nothing downstream
    // * tolerates that: the spoiler worker only answers `*-inited` after `init()` resolves, and
    // * `wrapMediaSpoiler` awaits that answer — a single stalled request used to make every chat
    // * containing a spoiler impossible to open for the rest of the session. Bound the request and
    // * drop the entry on failure so the next spoiler retries instead of inheriting a dead promise.
    return DotRendererCore.shaderTexts[url] ??=
      fetch(url, {signal: AbortSignal.timeout(SHADER_FETCH_TIMEOUT)})
      .then((response) => response.text())
      .then((text) => DotRendererCore.shaderTexts[url] = text + '\n//' + Math.random())
      .catch((err) => {
        if(DotRendererCore.shaderTexts[url] instanceof Promise) {
          delete DotRendererCore.shaderTexts[url];
        }

        throw err;
      });
  }

  private compileShader(type: number, shaderText: string) {
    const gl = this.context;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, shaderText);
    gl.compileShader(shader);
    // * one lost meanwhile compiles nothing, and everything is made again once the GPU is back
    if(!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw 'compile shader error:\n' + gl.getShaderInfoLog(shader);
    }
    return shader;
  }

  // * in the context there is once the texts are here: a lost GPU may have replaced it while they loaded, with none at
  // * all (`undefined`) when WebGL was turned off for its resets; one lost then (`'lost'`) makes nothing till it is back
  private compileShaders() {
    return callbackifyAll([
      this.getShaderText(this.shaderURLs.vertex),
      this.getShaderText(this.shaderURLs.fragment)
    ], ([vertex, fragment]) => {
      const gl = this.context;
      // * none, or let go while the shaders loaded
      if(!gl || this.destroyed) return;
      if(gl.isContextLost()) return 'lost' as const;
      return [
        this.compileShader(gl.VERTEX_SHADER, vertex),
        this.compileShader(gl.FRAGMENT_SHADER, fragment)
      ] as const;
    });
  }

  public draw() {
    if(!this.inited) {
      return;
    }

    const gl = this.context;
    const config = this.config;
    const now = Date.now();
    const dt = Math.min((now - this.lastDrawTime) / 1_000, 1) * config.timeScale;
    this.lastDrawTime = now;

    this.time += dt;

    if(this.bufferParticlesCount < config.particlesCount) {
      this.genBuffer();
      this.reset = true;
    }

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.program);
    gl.uniform1f(this.resetHandle, this.reset ? 1 : 0);
    if(this.reset) {
      this.time = 0;
      this.reset = false;
    }
    gl.uniform1f(this.timeHandle, this.time);
    gl.uniform1f(this.deltaTimeHandle, dt);
    gl.uniform2f(this.sizeHandle, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.seedHandle, config.seed);
    gl.uniform1f(this.radiusHandle, config.radius);
    gl.uniform1f(this.noiseScaleHandle, config.noiseScale);
    gl.uniform1f(this.noiseSpeedHandle, config.noiseSpeed);
    gl.uniform1f(this.dampingMultHandle, config.dampingMult);
    gl.uniform1f(this.velocityMultHandle, config.velocityMult);
    gl.uniform1f(this.forceMultHandle, config.forceMult);
    gl.uniform1f(this.longevityHandle, config.longevity);
    gl.uniform1f(this.maxVelocityHandle, config.maxVelocity);
    gl.uniform1f(this.noiseMovementHandle, config.noiseMovement);
    gl.uniform3f(this.colorHandle,
      ((config.color >> 16) & 0xff) / 0xff,
      ((config.color >> 8) & 0xff) / 0xff,
      (config.color & 0xff) / 0xff
    );
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer[this.bufferIndex]);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 8);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 24, 16);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 24, 20);
    gl.enableVertexAttribArray(3);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.buffer[1 - this.bufferIndex]);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 8);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 24, 16);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 24, 20);
    gl.enableVertexAttribArray(3);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, config.particlesCount);
    gl.endTransformFeedback();
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);

    this.bufferIndex = 1 - this.bufferIndex;
  }

  private _init(vertexShader: WebGLShader, fragmentShader: WebGLShader) {
    this.genBuffer();

    const gl = this.context;

    const program = this.program = gl.createProgram();
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.transformFeedbackVaryings(program, ['outPosition', 'outVelocity', 'outTime', 'outDuration'], gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw 'program link error:\n' + gl.getProgramInfoLog(program);
    }
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);

    this.timeHandle = gl.getUniformLocation(program, 'time');
    this.deltaTimeHandle = gl.getUniformLocation(program, 'deltaTime');
    this.sizeHandle = gl.getUniformLocation(program, 'size');
    this.resetHandle = gl.getUniformLocation(program, 'reset');
    this.radiusHandle = gl.getUniformLocation(program, 'r');
    this.seedHandle = gl.getUniformLocation(program, 'seed');
    this.noiseScaleHandle = gl.getUniformLocation(program, 'noiseScale');
    this.noiseSpeedHandle = gl.getUniformLocation(program, 'noiseSpeed');
    this.dampingMultHandle = gl.getUniformLocation(program, 'dampingMult');
    this.velocityMultHandle = gl.getUniformLocation(program, 'velocityMult');
    this.forceMultHandle = gl.getUniformLocation(program, 'forceMult');
    this.longevityHandle = gl.getUniformLocation(program, 'longevity');
    this.maxVelocityHandle = gl.getUniformLocation(program, 'maxVelocity');
    this.noiseMovementHandle = gl.getUniformLocation(program, 'noiseMovement');
    this.colorHandle = gl.getUniformLocation(program, 'color');

    gl.clearColor(0, 0, 0, 0);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    this.bufferIndex = 0;
    this.reset = true;
    this.inited = true;
    this.lastDrawTime = Date.now();
  }

  public init() {
    if(this.initPromise !== undefined) {
      return this.initPromise;
    }

    // No WebGL 2 at all (a GPU on the blocklist, WebGL turned off): there are no particles to
    // simulate, and nothing to wait for. A spoiler keeps covering its media with the blurred
    // thumbnail under an empty dots canvas, and still reveals, just without particles.
    if(!this.context) {
      return this.initPromise = false;
    }

    const result = callbackify(this.compileShaders(), (shaders) => {
      if(!shaders) {
        return false;
      }

      // * no particles until the context is back (a browser may never give it), and then made there (onContextRestored)
      if(shaders === 'lost') {
        this.initOnRestore = true;
        return false;
      }

      this._init(...shaders);
      return true;
    });

    // a failed init must not be memoized either — otherwise the sim can never come up again and
    // every spoiler awaiting it stays unrendered for the rest of the session
    if(result instanceof Promise) {
      forgetFailedRequest(result, () => this.initPromise, () => this.initPromise = undefined);
    }

    return this.initPromise = result;
  }

  public destroy() {
    // * a draw asked for before (a lost GPU's redraw a frame away) finds nothing to draw with, nor an init still loading
    // * its shaders anything to make
    this.inited = this.initOnRestore = false;
    this.destroyed = true;
    this.canvasListeners.removeAll();
    // * none at all, as a GPU given back with WebGL turned off for its resets leaves it
    if(this.buffer) {
      this.context?.deleteBuffer(this.buffer[0]);
      this.context?.deleteBuffer(this.buffer[1]);
    }

    this.buffer = null;
    this.context?.deleteProgram(this.program);
    this.program = null;
  }
}
