/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

// AudioWorkletGlobalScope, which TypeScript's DOM library does not describe: for the worklets' modules only
// (`*.worklet.ts`), nothing on the page has these.
declare class AudioWorkletProcessor {
  public readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
}

declare function registerProcessor(
  name: string,
  processor: new (options?: AudioWorkletNodeOptions) => AudioWorkletProcessor
): void;

declare const sampleRate: number;
