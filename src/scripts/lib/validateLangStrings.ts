// The texts I18n.superFormatter would render wrong. It hands the arguments out in a fixed way: an explicit
// %N$ / unN slot takes argument N, a bare slot the next one after the highest explicit index, and a link
// with no address of its own takes the next one for its anchor before the slots in its label.
const SLOTS_AND_LINKS = /(\*\*|__)(.+?)\1|\[(.+?)\]\((.*?)\)|un(\d)|%(\d)\$(.)|%([ds@])/g;

export function walkLangArguments(input: string, takesAnchor: (target: string) => boolean, visit: (index: number, kind: string) => void) {
  const explicit = input.match(/%\d+(?=\$)|un\d+/g);
  let nextIndex = explicit?.length ? Math.max(...explicit.map((slot) => +slot.replace(/\D/g, ''))) : 0;
  const walk = (text: string) => {
    for(const [, , inner, label, target, unIndex, index, type, nextType] of text.matchAll(SLOTS_AND_LINKS)) {
      if(inner) walk(inner);
      else if(label !== undefined) {
        if(takesAnchor(target)) visit(nextIndex++, 'link');
        walk(label);
      } else if(unIndex) visit(+unIndex - 1, 's');
      else if(index) visit(+index - 1, type);
      else visit(nextIndex++, nextType);
    }
  };
  walk(input);
}

// * I18n.format picks the plural form from argument 1, so a counted text has to show its count there
function countsElsewhere(input: string) {
  const indexes: number[] = [];
  walkLangArguments(input, (target) => !target || target.startsWith('%'), (index, kind) => {
    if(kind === 'd') indexes.push(index);
  });
  return indexes.length && !indexes.includes(0);
}

// * a link whose address is a placeholder ("[x](%1$@)") gets no anchor: superFormatter takes the anchor from
// * the next bare argument, which the placeholder's own index has pushed past the one passed for it
function hasPlaceholderLink(input: string) {
  return /\]\(%/.test(input);
}

export function getInvalidLangKeys(strings: Record<string, unknown>) {
  return Object.entries(strings).filter(([, value]) => {
    if(typeof(value) === 'string') return hasPlaceholderLink(value);
    if(!value || typeof(value) !== 'object') return false;

    return Object.values(value).some((input) => {
      return typeof(input) === 'string' && (countsElsewhere(input) || hasPlaceholderLink(input));
    });
  }).map(([key]) => key);
}
