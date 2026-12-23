export type FakeWebGLCounters = {shaders: unknown[], programs: unknown[], lost: unknown[], isLost?: boolean};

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
