/*
 * Originally from:
 * https://github.com/evgeny-nadymov/telegram-react
 * Copyright (C) 2018 Evgeny Nadymov
 * https://github.com/evgeny-nadymov/telegram-react/blob/master/LICENSE
 */

// Telegram returns signed sources, webrtc uses unsigned ones internally.
export function toTelegramSource(source: number) {
  return source << 0;
}

export function fromTelegramSource(source: number) {
  return source >>> 0;
}

// `fromTelegramSource` for values from a Telegram row, `normalizeSsrc` when keying or looking up an SSRC map.
export const normalizeSsrc = fromTelegramSource;
