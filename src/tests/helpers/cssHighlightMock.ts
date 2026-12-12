import {vi} from 'vitest';

// * jsdom has Range but no CSS Custom Highlight API: a Set-based stand-in is enough to see what is registered.
// * Imported for its effect, before the modules that read `CSS.highlights`.
class HighlightMock extends Set<AbstractRange> {
  public priority = 0;
}

vi.stubGlobal('CSS', {highlights: new Map<string, HighlightMock>()});
vi.stubGlobal('Highlight', HighlightMock);
