import type {OpusDredAssets} from '@lib/calls/opusDred/opusDredAssets';
import type {OpusDredReport, OpusDredSendUpdate, OpusDredSetup} from '@lib/calls/opusDred/opusDredStages';

export type OpusDredWorkerRequest =
  | {type: 'load', assets: OpusDredAssets}
  | {type: 'setup', setup: OpusDredSetup}
  | {type: 'update', update: OpusDredSendUpdate}
  | {type: 'report', id: number};

export type OpusDredWorkerResponse =
  | {type: 'ready'}
  | {type: 'failed', message: string}
  | {type: 'report', id: number, report: OpusDredReport};

export type OpusDredTransformOptions = {
  opusDred: true,
  direction: 'send' | 'recv'
};
