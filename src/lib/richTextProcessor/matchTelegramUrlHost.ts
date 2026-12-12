import {T_ME_PREFIXES} from '@appManagers/constants';

const TELEGRAM_LINK_HOSTS = ['t.me', 'telegram.me'];
export const TELESCOPE_LINK_HOST = 'telesco.pe';

/** Decided on the PARSED url: raw text would also trust `t.me.evil.com`, `t.me@evil.com` and `telesco.pe/…` in another host's path. Userinfo is refused. Returns the matched host plus the labels in front of it (`durov.t.me` → `durov`), or undefined */
export function matchUrlHost(url: URL, hosts: string[]) {
  if(!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return;
  }

  const hostname = url.hostname.toLowerCase();
  // the host itself before a parent listed ahead of it (`translations.telegram.org` is not a subdomain of `telegram.org`)
  const host = hosts.find((host) => hostname === host) ??
    hosts.find((host) => hostname.endsWith('.' + host));
  if(!host) {
    return;
  }

  return {host, subdomain: hostname === host ? '' : hostname.slice(0, -host.length - 1)};
}

/** The RETURNED OBJECT is the verdict: `prefix` stays undefined on a plain `t.me/durov`, so `match?.prefix` would treat it as external. */
export default function matchTelegramUrlHost(url: URL): {prefix?: string} | undefined {
  const match = matchUrlHost(url, TELEGRAM_LINK_HOSTS);
  if(!match) {
    return;
  }

  // Reserved prefixes such as web.t.me and k.t.me name clients and must be stripped before resolving a username.
  const prefixLabels = match.subdomain ? match.subdomain.split('.') : [];
  while(prefixLabels.length && T_ME_PREFIXES.has(prefixLabels[prefixLabels.length - 1])) {
    prefixLabels.pop();
  }

  const prefix = prefixLabels.join('.');
  return {prefix: prefix || undefined};
}
