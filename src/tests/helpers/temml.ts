import {createRequire} from 'node:module';
import type {Temml} from '@helpers/math/loadTemml';

// The Node build carries the same patch as the script the app loads (patches/temml.patch), so formulas are typeset by
// real Temml. The app loads its copy through a <script> tag jsdom cannot fetch, and `loadTemml` is the seam:
// `vi.mock('@helpers/math/loadTemml', async() => ({default: (await import('@/tests/helpers/temml')).loadRealTemml}));`
const require = createRequire(import.meta.url);
export const temml: Temml & {renderToString(source: string, options?: object): string} = require('temml/dist/temml.cjs');
export const loadRealTemml = () => Promise.resolve(temml);

/**
 * jsdom gives MathML elements no `style`, which Temml writes to while building the DOM: a bag on `Element` for the
 * suite. HTML elements keep their own, so it reaches only the MathML ones.
 */
export function useMathMLStyle() {
  beforeAll(() => {
    Object.defineProperty(Element.prototype, 'style', {
      configurable: true,
      get() {
        return this.__style ??= {};
      }
    });
  });
  afterAll(() => {
    delete (Element.prototype as any).style;
  });
}

export const thousandNodes = '\\def\\x{{' + 'a'.repeat(100) + '}}' + '\\x'.repeat(10);

// Typesetting schedules a frame to refill its allowance. Draw that frame before relying on a full budget.
export {tabFrame as freshFrame} from '@/tests/helpers/animationFrames';
