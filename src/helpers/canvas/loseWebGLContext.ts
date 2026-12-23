/** Frees a WebGL context's GPU memory now; a canvas with no context (blocked GPU) is skipped instead of thrown on. */
export default function loseWebGLContext(gl: WebGLRenderingContext | WebGL2RenderingContext | null) {
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
}
