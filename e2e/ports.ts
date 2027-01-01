import {createHash} from 'crypto';
import {realpathSync} from 'fs';
import {resolve} from 'path';

/*
 * A block of ports per checkout, counted from its path so the runner and its workers (which load the config again)
 * agree, and another checkout's server is never found on ours. 21000-32699: clear of the previews (9001-9020), 8080,
 * cloudflared's metrics (20241-20245) and the system's ephemeral ports (32768 on).
 */
const FIRST = 21_000;
const BLOCKS = 1_170;
const SLOTS = 10;
const SERVERS = ['default', 'editor', 'popups', 'popupsModules', 'focus', 'a11y', 'widgetCanary', 'workers', 'sim', 'langshots'] as const;

const checkout = realpathSync(resolve(__dirname, '..'));
const block = parseInt(createHash('sha1').update(checkout).digest('hex').slice(0, 8), 16) % BLOCKS;

export default function e2ePort(server: typeof SERVERS[number]) {
  return FIRST + block * SLOTS + SERVERS.indexOf(server);
}
