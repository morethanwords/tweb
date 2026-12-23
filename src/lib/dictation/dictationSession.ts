/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export type DictationSession = {
  stop(): void,
  // Abort suppresses all later callbacks, including onEnd.
  abort(): void,
  // A language switch replays all retained audio and marks updates with reset so consumers replace their existing text.
  setLanguage?(options: {modelId: string, languages: string[]}): void
};
