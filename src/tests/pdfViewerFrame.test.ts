// @vitest-environment ./src/tests/domEnv.ts
import {readFileSync} from 'node:fs';
import {parseAst, transformWithOxc} from 'vite';
import getPdfJailHtml from '@components/pdfViewer/jail';
import {transformForHot} from '../../scripts/hot-module-transform.mjs';
import {IMAGE_LEFT_OUT_WARNING, IMAGE_UNDECODED_WARNING} from '@components/pdfViewer/assets';

const FRAME = 'src/components/pdfViewer/frame.ts';

describe('PDF viewer frame code', () => {
  test('lowered for the build, the module is the function and nothing else', async() => {
    const {code} = await transformWithOxc(readFileSync(FRAME, 'utf8'), FRAME, {lang: 'ts', target: 'es2020'});
    expect(parseAst(code).body.map((node) => node.type)).toEqual(['ExportDefaultDeclaration']);
  });

  test('uses no import() and no import.meta, which the dev server rewrites through its own helpers', () => {
    const source = readFileSync(FRAME, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(source).not.toMatch(/\bimport\s*\(|\bimport\.meta\b/);
  });

  test('the dev server adds nothing to the function, an edit of it reloads the page', async() => {
    const {code} = await transformWithOxc(readFileSync(FRAME, 'utf8'), FRAME, {lang: 'ts'});
    const served: string = transformForHot(readFileSync(FRAME, 'utf8'), code, {lang: 'ts', accepts: true})!;
    expect(served.startsWith(code)).toBe(true);
    expect(served.slice(code.length)).toContain('import.meta.hot.accept(() => __hotReload(');
  });

  test('the inline script is the only one the frame lets run, by its hash', async() => {
    const jail = new DOMParser().parseFromString(await getPdfJailHtml('Report "Q3" & <more>.pdf', '0f1e2d3c'), 'text/html');
    expect(jail.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')).toBe(`frame-src 'none'`);

    const frame = jail.querySelector('iframe');
    expect(frame).not.toBeNull();
    expect(frame!.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame!.getAttribute('title')).toBe('Report "Q3" & <more>.pdf');

    const srcdoc = frame!.getAttribute('srcdoc');
    expect(srcdoc).not.toBeNull();
    const inner = new DOMParser().parseFromString(srcdoc!, 'text/html');
    const csp = inner.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content');
    const script = inner.querySelector('script')!.textContent;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(script));
    expect(csp).toContain(`script-src 'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}' blob:`);
    expect(csp).toContain(`default-src 'none'`);
    expect(csp).not.toContain(`'unsafe-eval'`);

    expect(inner.querySelector('meta[name="viewer-token"]')?.getAttribute('content')).toBe('0f1e2d3c');
    expect(script).not.toContain('0f1e2d3c');
  });

  test('pdf.js still warns of an image it leaves out in the words the worker listens for', () => {
    const worker = readFileSync('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs', 'utf8');
    expect(worker).toContain(IMAGE_LEFT_OUT_WARNING);
    expect(worker).toContain(IMAGE_UNDECODED_WARNING + ' image ');
    expect(worker).toContain(IMAGE_UNDECODED_WARNING + ' inline image');
    expect(worker).toMatch(/console\.warn\(`Warning: \$\{/);
  });

  test('pdf.js still keeps a pending search where the frame forgets it on close', () => {
    const viewer = readFileSync('node_modules/pdfjs-dist/legacy/web/pdf_viewer.mjs', 'utf8');
    expect(viewer).toContain('this._firstPageCapability.promise.then(');
    expect(viewer).toContain('if (this._resumePageIdx) {');
    expect(viewer).toContain('this._dirtyMatch = true;');
    expect(viewer).toContain('  get selected() {');
    expect(viewer).toContain('if (!this._scrollMatches || !element) {');
  });

  test('the app\'s own policy, which both frames hold too, lets the viewer run', () => {
    const match = readFileSync('index.html', 'utf8').match(/http-equiv="Content-Security-Policy" content="([^"]*)"/);
    expect(match).not.toBeNull();
    const csp = match![1];
    const directives = new Map(csp.split(';').map((directive) => {
      const [name, ...values] = directive.trim().split(/\s+/);
      return [name, values];
    }));

    for(const name of ['default-src', 'script-src', 'script-src-elem', 'worker-src', 'child-src']) {
      expect(directives.has(name), name).toBe(false);
    }
    expect(directives.get('style-src')).toContain(`'unsafe-inline'`);
  });
});
