// * the contexts a shader or a program was made in, one per each, and those let go; `isLost` loses them all
export type FakeWebGLCounters = {shaders: unknown[], programs: unknown[], lost: unknown[], isLost?: boolean};

/**
 * A WebGL 2 context where every call succeeds - enough to make a `DotRendererCore` in it; it tells where shaders and
 * programs are made and when it is let go
 */
export function makeFakeWebGL2Context(counters: FakeWebGLCounters = {shaders: [], programs: [], lost: []}) {
  const context: object = new Proxy({}, {
    get: (_, property) => {
      if(typeof property !== 'string') return undefined;
      if(/^[A-Z0-9_]+$/.test(property)) return 1;
      if(property === 'getShaderParameter' || property === 'getProgramParameter') return () => true;
      if(property === 'isContextLost') return () => !!counters.isLost;
      if(property === 'createShader') return () => (counters.shaders.push(context), {});
      if(property === 'createProgram') return () => (counters.programs.push(context), {});
      if(property === 'getExtension') return () => ({loseContext: () => counters.lost.push(context)});
      return () => ({});
    }
  });

  return context;
}

/** A canvas of a worker's kind (an OffscreenCanvas: no `transferControlToOffscreen`) that dispatches its events */
export class FakeCanvas extends EventTarget {
  constructor(
    public width: number,
    public height: number,
    public context: object | null = makeFakeWebGL2Context()
  ) {
    super();
  }

  public getContext() {
    return this.context;
  }
}
