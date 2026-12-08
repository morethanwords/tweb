/**
 * Frees a WebGL context's GPU memory now rather than at collection. A canvas that got no context (no WebGL: a blocked
 * GPU, a headless browser) has nothing to free, and a cleanup that threw on it stopped halfway.
 */
export default function loseWebGLContext(gl: WebGLRenderingContext | WebGL2RenderingContext | null) {
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
}
