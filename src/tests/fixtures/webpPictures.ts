/*
 * WebP pictures for the browser's tests and the popup sandbox: a still one (a sticker) and an animation of two frames
 * of a browser's encoder, which its own decoder plays as one. Their addresses, for a page to fetch them by.
 */
import stillUrl from '@/tests/fixtures/ephemeralBot/media/sticker.webp?url';
import animationUrl from '@/tests/fixtures/animation.webp?url';

export const WEBP_PICTURE_URLS = {still: stillUrl, animation: animationUrl};
