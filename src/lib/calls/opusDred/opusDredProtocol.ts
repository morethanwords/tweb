import type {OpusDredAssets} from '@lib/calls/opusDred/opusDredAssets';
import type {OpusDredReport, OpusDredSendUpdate, OpusDredSetup} from '@lib/calls/opusDred/opusDredStages';

/**
 * What the host tells opusDred.worker.ts: `load` the library as it starts
 * (it answers `ready` or `failed`), then a call's `setup`.
 */
export type OpusDredWorkerRequest =
  | {type: 'load', assets: OpusDredAssets}
  | {type: 'setup', setup: OpusDredSetup}
  | {type: 'update', update: OpusDredSendUpdate}
  | {type: 'report', id: number};

export type OpusDredWorkerResponse =
  | {type: 'ready'}
  | {type: 'failed', message: string}
  | {type: 'report', id: number, report: OpusDredReport};

/** The options of a frame transform the worker serves. */
export type OpusDredTransformOptions = {
  opusDred: true,
  direction: 'send' | 'recv'
};
