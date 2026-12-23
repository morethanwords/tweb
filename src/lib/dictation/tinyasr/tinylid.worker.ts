/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {createLidHost, type EngineToLid} from '@lib/dictation/tinyasr/lidHost';

/** tinylid in a thread of its own, so its checks never hold up the recognition. Nothing here may touch the dev server's hot updates. */

const handle = createLidHost((message) => (self as unknown as Worker).postMessage(message));
self.addEventListener('message', (event: MessageEvent<EngineToLid>) => handle(event.data));
