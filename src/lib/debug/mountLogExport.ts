// Not in logsBuffer (a leaf in every worker bundle): exportLogs imports apiManagerProxy, and even behind a dynamic import Rollup keeps it in the worker graph — "Circular worker imports detected"

import {MOUNT_CLASS_TO} from '@config/debug';

if(MOUNT_CLASS_TO) {
  MOUNT_CLASS_TO.downloadLogs = (filename?: string) => import('./exportLogs').then((m) => m.downloadLogs(filename));
  MOUNT_CLASS_TO.collectLogs = () => import('./exportLogs').then((m) => m.collectLogs());
}
