/**
 * The reference for the @media conversion test (`widgetSandboxCssIsolation.test.ts`): upstream widget-sandbox v0.6.3's
 * `mediaToContainer` and its `SIZE_FEATURE` pattern, copied as they are from
 * `packages/core/src/host/css-sanitizer.ts` at tag v0.6.3 (commit 7a2ec35). Do not edit it: it is what the vendored
 * converter must still convert. It passes a feature's text on to the browser, so its output is not evaluated here.
 */
const SIZE_FEATURE = /^\(\s*(?:(?:min-|max-)?(?:width|height|aspect-ratio)\s*:\s*[^()]+|orientation\s*:\s*(?:portrait|landscape)\s*|[^()]*\b(?:width|height)\b[^()]*[<>][^()]*)\)$/i;

export function referenceMediaToContainer(text: string): string | null {
  const out: string[] = [];
  for(let q of text.split(',')) {
    q = q.trim().replace(/^only\s+/i, '');
    if(!q) return null;
    const type = /^(screen|all)\b\s*(?:and\b)?\s*/i.exec(q);
    if(type) q = q.slice(type[0].length).trim();
    if(!q) { out.push('(min-width: 0px)'); continue; }
    const features = q.split(/\s+and\s+/i);
    for(const f of features) if(!SIZE_FEATURE.test(f.trim())) return null;
    out.push(features.map((f) => f.trim()).join(' and '));
  }
  return 'tw ' + out.join(' or ');
}

/**
 * v0.6.3's `rewriteMediaQuery` without its profile gate (the gate is unchanged in the vendored copy): the preferences of a
 * query answered by the client's environment, a feature that is true as `(min-width: 0px)`, one that is false as
 * `(min-width: 99999px)`. It never rewrote the Boolean `(prefers-color-scheme)`.
 */
export function referenceRewritePreferences(text: string, colorScheme: 'light' | 'dark', reducedMotion: boolean): string {
  return text
    .replace(/\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_, v: string) => (v.toLowerCase() === colorScheme ? '(min-width: 0px)' : '(min-width: 99999px)'))
    .replace(/\(\s*prefers-reduced-motion\s*(?::\s*(reduce|no-preference)\s*)?\)/gi, (_, v: string | undefined) =>
      ((v ?? 'reduce').toLowerCase() === 'reduce') === reducedMotion ? '(min-width: 0px)' : '(min-width: 99999px)');
}
