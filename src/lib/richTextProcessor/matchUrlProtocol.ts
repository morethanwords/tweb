const SKIP_PROTOCOLS: Set<string> = new Set([
  'javascript:'
]);
export default function matchUrlProtocol(text: string) {
  if(!text) {
    return null;
  }

  try {
    const protocol = new URL(text).protocol;
    if(SKIP_PROTOCOLS.has(protocol)) {
      return null;
    }

    return protocol;
  } catch(err) {
    return null;
  }
}

// reads the protocol off the TEXT as the url parser does: tabs and newlines dropped, leading C0/space skipped
const STRIPPED_REG_EXP = /[\t\n\r]/g;
const PROTOCOL_REG_EXP = /^[\x00-\x20]*([a-z][a-z\d+\-.]*):/i;
function matchUrlProtocolText(text: string) {
  const match = text?.replace(STRIPPED_REG_EXP, '').match(PROTOCOL_REG_EXP);
  return match && match[1].toLowerCase() + ':';
}

// no protocol means https, and `javascript:` never stays navigable; any other spelled protocol is kept even if the parser rejects it (prefixing would build `https://https://…`)
export function normalizeUrlProtocol(url: string) {
  const protocol = matchUrlProtocolText(url);
  return protocol && !SKIP_PROTOCOLS.has(protocol) ? url : 'https://' + url;
}

export function isWebPageUrl(url: URL) {
  return url.protocol === 'https:' || url.protocol === 'http:';
}

/** `allow-same-origin` is added for another site's page only: an origin of "null" (`javascript:`, `data:`) or the app's own page would lift its own sandbox with scripts allowed. */
export function addSameOriginForForeignPage(sandbox: string, href: string) {
  try {
    const url = new URL(href, location.href);
    if(isWebPageUrl(url) && url.origin !== location.origin) {
      return sandbox + ' allow-same-origin';
    }
  } catch(err) {}

  return sandbox;
}
