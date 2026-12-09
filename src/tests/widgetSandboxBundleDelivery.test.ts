// @vitest-environment node
import {readFileSync} from 'fs';
import {createRequire} from 'module';
import {resolve} from 'path';
import {describe, expect, it} from 'vitest';

// The sandbox bundle (~700 KB of linkedom and parse5) is imported by the workers that evaluate it, not by the page
// (Web A 3.2): the page never carries it for the `worker` transport and never posts it.
const require = createRequire(import.meta.url);
const {default: widgetSandboxPlugin, widgetSandboxBundlesPlugin} = require('../../scripts/widget-sandbox-plugin.mjs');

const root = resolve(__dirname, '../..');
const host = (file: string) => readFileSync(`${root}/src/vendor/widget-sandbox/src/host/${file}`, 'utf8');
const STATIC_IMPORT = /^import [^\n]*['"]virtual:sandbox-bundle['"]/m;
const LAZY_IMPORT = /import\(\s*['"]virtual:sandbox-bundle['"]\s*\)/;

describe('the sandbox bundle\'s virtual module', () => {
  const bundles = widgetSandboxBundlesPlugin(root);

  it('is resolved by a plugin of its own, which the page\'s plugins hold too', () => {
    expect(bundles.resolveId('virtual:sandbox-bundle')).toBe('\0virtual:sandbox-bundle');
    expect(bundles.resolveId('./something-else')).toBeUndefined();
    expect(widgetSandboxPlugin(root).map((plugin: {name: string}) => plugin.name)).toContain(bundles.name);
  });

  it('is built for a worker\'s build by that plugin: the shim as a string', async() => {
    const watched: string[] = [];
    const out = await bundles.load.call({addWatchFile: (file: string) => watched.push(file)}, '\0virtual:sandbox-bundle');
    expect(out).toMatch(/^export default "/);
    expect(out).toContain('__twDispatch');
    expect(watched.length).toBeGreaterThan(0);
  }, 60_000);

  it('is in the build\'s worker plugins beside the QuickJS resolver', () => {
    const config = readFileSync(`${root}/vite.config.ts`, 'utf8');
    expect(config).toMatch(/worker: \{[\s\S]*?plugins: \(\) => \[widgetSandboxQuickjsPlugin\(rootDir\), widgetSandboxBundlesPlugin\(rootDir\)[,\]]/);
  });
});

describe('who imports the bundle', () => {
  it('the workers do, themselves', () => {
    expect(host('worker.ts')).toMatch(STATIC_IMPORT);
    expect(host('snapshot-worker.ts')).toMatch(STATIC_IMPORT);
    expect(host('engine-worker.ts')).toMatch(LAZY_IMPORT);
  });

  it('the page\'s modules do not, but for the fallbacks that run the engine in the page', () => {
    for(const file of ['widget-host.ts', 'engine-client.ts', 'worker-pool.ts', 'inline-engine.ts']) {
      expect(host(file), file).not.toMatch(STATIC_IMPORT);
    }

    // the `frame` transport hands it to its frame; `inline` takes the snapshot in the page when no worker starts
    expect(host('widget-host.ts')).toMatch(LAZY_IMPORT);
    expect(host('inline-engine.ts')).toMatch(LAZY_IMPORT);
    expect(host('engine-client.ts')).not.toMatch(LAZY_IMPORT);
    expect(host('worker-pool.ts')).not.toMatch(LAZY_IMPORT);
  });

  it('no message to a worker carries it, but the frame\'s', () => {
    const protocol = readFileSync(`${root}/src/vendor/widget-sandbox/src/shared/protocol.ts`, 'utf8');
    expect(protocol).not.toMatch(/type: 'boot'; sandboxBundle/);
    expect(host('engine-client.ts')).not.toContain('sandboxBundle');
    expect(host('worker-pool.ts')).not.toContain('sandboxBundle');
    expect(host('widget-host.ts').match(/sandboxBundle/g)?.length).toBe(2); // the frame's `init` only
    expect(host('snapshot-worker.ts')).not.toMatch(/e\.data/);
  });
});
