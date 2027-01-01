// @vitest-environment ./src/tests/domEnv.ts
import {template as devTemplate} from '@vendor/solid/web/dist/dev.js';
import {template as prodTemplate} from '@vendor/solid/web/dist/web.js';

// A local patch of the vendored build (src/scripts/build_solid.js), which an update of Solid can lose
it.each([
  ['the development build', devTemplate],
  ['the production build', prodTemplate]
])('%s clones a template into the page\'s document, where a loaded image can be put without loading again', (_, template) => {
  expect(template('<div><span></span></div>', false, false, false)().ownerDocument).toBe(document);
  expect(template('<svg><path></path></svg>', false, true, false)().ownerDocument).toBe(document);
});
