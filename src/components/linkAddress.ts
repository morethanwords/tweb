import styles from '@components/linkAddress.module.scss';
import cutWithEllipsis from '@helpers/string/cutWithEllipsis';

// * a login in front of the host can pass for a host itself (`https://telegram.org:…@example.com`): enough of it to be
// * seen as one, never so much that it pushes the host out of the window
const MAX_LOGIN_LENGTH = 64;
// DNS names are limited to 253 characters. Preserve the suffix when truncating an overlong host because it identifies the site.
const MAX_HOST_LENGTH = 253;
// * what follows the host. An address is one unbroken word, and laying out a word of hundreds of thousands of
// * characters blocks the tab for tens of seconds
const MAX_TAIL_LENGTH = 1024;

// * what does not parse is written in printable ASCII all the same: no character of it may reorder or hide the rest
function toPrintable(text: string) {
  return text.replace(/[^\x21-\x7e]/gu, (char) => {
    try {
      return encodeURIComponent(char);
    } catch(err) {
      return '%EF%BF%BD';
    }
  });
}

export default function wrapLinkAddress(url: string, tailLength = MAX_TAIL_LENGTH) {
  const element = document.createElement('span');
  element.classList.add(styles.address);
  element.dir = 'ltr';

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch(err) {}

  // * the address up to its host as `href` serializes it, out of the parts: the rest is not always the parts' own (a bare
  // * `?` or `#` at the end is in `href`, while `search` and `hash` are empty)
  const scheme = parsed ? parsed.protocol + '//' : '';
  const login = parsed?.username || parsed?.password ? parsed.username + (parsed.password ? ':' + parsed.password : '') : '';
  const head = parsed?.host && scheme + (login && login + '@') + parsed.host;
  if(!head || !parsed.href.startsWith(head)) {
    element.textContent = cutWithEllipsis(toPrintable(parsed?.href ?? url), tailLength);
    return element;
  }

  const host = document.createElement('b');
  host.textContent = parsed.host.length > MAX_HOST_LENGTH ? '…' + parsed.host.slice(-MAX_HOST_LENGTH) : parsed.host;
  element.append(
    scheme + (login && cutWithEllipsis(login, MAX_LOGIN_LENGTH) + '@'),
    host,
    cutWithEllipsis(parsed.href.slice(head.length), tailLength)
  );
  return element;
}
