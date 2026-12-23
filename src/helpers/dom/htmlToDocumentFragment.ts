/** `html` parsed into a fragment of `doc` as it is - an inert document's for markup whose scripts and pictures must not run */
export function parseHtmlFragment(html: string, doc: Document = document) {
  const template = doc.createElement('template');
  template.innerHTML = html;
  return template.content;
}

export default function htmlToDocumentFragment(html: string | DocumentFragment) {
  if(html instanceof DocumentFragment) return html;
  return parseHtmlFragment(html.trim()); // Never return a text node of whitespace as the result
}
