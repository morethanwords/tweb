import {observeResize} from '@components/resizeObserver';
import createAppWindowIntersectionObserver from '@helpers/dom/createAppWindowIntersectionObserver';
import {createAppWindowFrameScheduler} from '@helpers/appWindow';
import {createProgram, getWebGL2Context, loseContext, uniformLocations, type UniformMap} from '@components/wallet/visual/gl';

export type GlowSurface = {
  canvas: HTMLCanvasElement,
  gl: WebGL2RenderingContext,
  uniforms: UniformMap,
  interior: boolean,
  width: number,
  height: number,
  scale: number,
  field: {left: number, top: number, width: number, height: number}
};

export type GlowCanvasesOptions = {
  fragment: string,
  margin: number,
  onLayout: (surface: GlowSurface) => void,
  onFrame: (surfaces: GlowSurface[]) => void,
  continuous: boolean
};

const VERTEX = `#version 300 es
in vec2 position;
void main() {
  gl_Position = vec4(position, 0., 1.);
}`;

export default class GlowCanvases {
  public readonly exterior: HTMLCanvasElement;
  public readonly interior: HTMLCanvasElement;
  public surfaces: GlowSurface[] = [];
  private frames: ReturnType<typeof createAppWindowFrameScheduler>;
  private drawing = false;
  private seen = true;
  private unobserve: () => void;
  private visibility: ReturnType<typeof createAppWindowIntersectionObserver>;

  /** throws when the shader cannot be had (no WebGL2, or one drawn in software): the light is drawn the plain way then */
  constructor(private field: HTMLElement, private options: GlowCanvasesOptions) {
    try {
      this.exterior = this.make(false);
      this.interior = this.make(true);
    } catch(err) {
      this.destroy();
      throw err;
    }

    this.layout();
    this.unobserve = observeResize(field, this.onResize);
    this.visibility = createAppWindowIntersectionObserver((entries) => {
      this.seen = entries[entries.length - 1].isIntersecting;
      this.update();
    });
    this.visibility.observe(field);
    this.update();
  }

  private make(interior: boolean) {
    const {field} = this;
    const canvas = document.createElement('canvas');
    const margin = interior ? 0 : this.options.margin;
    Object.assign(canvas.style, {
      position: 'absolute',
      left: -margin + 'px',
      top: -margin + 'px',
      width: `calc(100% + ${margin * 2}px)`,
      height: `calc(100% + ${margin * 2}px)`,
      pointerEvents: 'none',
      zIndex: interior ? '' : '-1',
      color: 'var(--primary-color)'
    });
    const gl = getWebGL2Context(canvas, {premultipliedAlpha: true, alpha: true, antialias: false});
    let program: WebGLProgram;
    try {
      // * drawn by the processor, every frame of it would be the page's main thread's own: the plain light then
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer: string = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '';
      if(/swiftshader|llvmpipe|softpipe|software/i.test(renderer)) throw new Error('WebGL is drawn in software');
      program = createProgram(gl, VERTEX, this.options.fragment);
    } catch(err) {
      loseContext(gl);
      throw err;
    }

    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    // * the glass is under what the field holds, painted before it (its rows let it through), the glow under the field
    if(interior) field.prepend(canvas);
    else field.append(canvas);

    this.surfaces.push({
      canvas,
      gl,
      uniforms: uniformLocations(gl, program),
      interior,
      width: 0,
      height: 0,
      scale: 1,
      field: {left: 0, top: 0, width: 0, height: 0}
    });
    return canvas;
  }

  private layout() {
    const fieldRect = this.field.getBoundingClientRect();
    const rects = this.surfaces.map(({canvas}) => canvas.getBoundingClientRect());
    // * of the window it is in (a Document PiP on another display has a scale of its own)
    const scale = this.field.ownerDocument.defaultView?.devicePixelRatio || 1;
    this.surfaces.forEach((surface, index) => {
      const {canvas, gl} = surface;
      const rect = rects[index];
      const width = Math.round(rect.width * scale), height = Math.round(rect.height * scale);
      if(canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        gl.viewport(0, 0, width, height);
      }

      surface.width = width / scale;
      surface.height = height / scale;
      surface.scale = scale;
      surface.field = {left: fieldRect.left - rect.left, top: fieldRect.top - rect.top, width: fieldRect.width, height: fieldRect.height};
      this.options.onLayout(surface);
    });
  }

  // * a canvas given another size is cleared: drawn again before the frame is painted
  private onResize = () => {
    this.layout();
    this.render();
  };

  public render() {
    this.options.onFrame(this.surfaces);
    for(const {gl} of this.surfaces) gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  private draw = () => {
    this.render();
    if(this.drawing) this.frames();
  };

  public setContinuous(continuous: boolean) {
    this.options.continuous = continuous;
    this.update();
  }

  private update() {
    const drawing = this.seen && this.options.continuous && !!this.surfaces.length;
    if(this.drawing === drawing) return;
    this.drawing = drawing;
    if(drawing) {
      this.frames = createAppWindowFrameScheduler(this.draw);
      this.draw();
    } else {
      this.frames.cancel();
      this.frames = undefined;
    }
  }

  public destroy() {
    this.options.continuous = false;
    this.update();
    this.visibility?.disconnect();
    this.visibility = undefined;
    this.unobserve?.();
    this.unobserve = undefined;
    for(const {canvas, gl} of this.surfaces) {
      loseContext(gl);
      canvas.remove();
    }
    this.surfaces = [];
  }
}
