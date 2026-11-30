import {getOriginal, patchMethod, PatchTargetError} from '@/plugins/sdk/patch';

class Target {
  public log: string[] = [];
  public add(a: number, b: number) {
    this.log.push('original');
    return a + b;
  }

  private secret() {
    return 'core';
  }

  public callSecret() {
    return this.secret();
  }
}

describe('patchMethod', () => {
  let originalAdd: typeof Target.prototype.add;
  let originalSecret: () => string;
  beforeEach(() => {
    originalAdd = Target.prototype.add;
    originalSecret = (Target.prototype as any).secret;
  });
  afterEach(() => {
    Target.prototype.add = originalAdd;
    (Target.prototype as any).secret = originalSecret;
  });

  test('before/after wrap the original with the right `this`', () => {
    patchMethod<Target, [number, number], number>(Target.prototype, 'add', {
      before: (self) => void self.log.push('before'),
      after: (self, result) => {
        self.log.push('after');
        return result * 10;
      }
    });

    const t = new Target();
    expect(t.add(1, 2)).toBe(30);
    expect(t.log).toEqual(['before', 'original', 'after']);
  });

  test('before can replace arguments; after returning undefined keeps the result', () => {
    patchMethod<Target, [number, number], number>(Target.prototype, 'add', {
      before: (_, [a, b]) => [a * 2, b * 2],
      after: () => undefined
    });
    expect(new Target().add(1, 2)).toBe(6);
  });

  test('around takes over the call', () => {
    patchMethod<Target, [number, number], number>(Target.prototype, 'add', {
      around: (original, _, [a, b]) => original(a, b) + original(a, b)
    });
    const t = new Target();
    expect(t.add(1, 2)).toBe(6);
    expect(t.log).toEqual(['original', 'original']);
  });

  test('private methods can be patched by name', () => {
    patchMethod(Target.prototype, 'secret', {after: (_, r: string) => r + '+plugin'});
    expect(new Target().callSecret()).toBe('core+plugin');
  });

  test('a throwing before/after is isolated — core still runs and returns', () => {
    patchMethod(Target.prototype, 'add', {
      before: () => {
        throw new Error('before');
      },
      after: () => {
        throw new Error('after');
      }
    });
    expect(new Target().add(2, 3)).toBe(5);
  });

  test('a missing target throws PatchTargetError at install', () => {
    expect(() => patchMethod(Target.prototype, 'renamedUpstream', {})).toThrow(PatchTargetError);
  });

  test('unpatch restores the original', () => {
    const unpatch = patchMethod(Target.prototype, 'add', {after: () => 0});
    unpatch();
    expect(Target.prototype.add).toBe(originalAdd);
    expect(new Target().add(1, 1)).toBe(2);
  });

  test('unpatching a lower patch out of order keeps the upper one working', () => {
    const unpatchLower = patchMethod<Target, [number, number], number>(Target.prototype, 'add', {after: (_, r) => r + 100});
    patchMethod<Target, [number, number], number>(Target.prototype, 'add', {after: (_, r) => r * 2});

    expect(new Target().add(1, 1)).toBe(204);
    unpatchLower();
    expect(new Target().add(1, 1)).toBe(4);
    expect(getOriginal(Target.prototype.add)).toBe(originalAdd);
  });
});
