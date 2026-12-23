import I18n, {joinElementsWith} from '@lib/langPack';

/** Each part is isolated in its own direction; the line states the layout's direction itself, as a `dir="auto"` row made of nothing but isolates would fall back to LTR. */
export function joinSessionParts(parts: (string | {ltr: string} | undefined)[], separator: string) {
  return (
    <span dir={I18n.isRTL() ? 'rtl' : 'ltr'}>
      {joinElementsWith(parts.filter((part) => typeof(part) === 'string' ? part : part?.ltr).map((part) => {
        const isLtr = typeof(part) !== 'string';
        const text = isLtr ? part.ltr : part;
        return <span dir={isLtr ? 'ltr' : 'auto'}>{text}</span>;
      }), separator)}
    </span>
  );
}
