/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {Message} from '@layer';
import type {MyMessage} from '@appManagers/appMessagesManager';
import rootScope from '@lib/rootScope';
import I18n from '@lib/langPack';
import sequentialDom from '@helpers/sequentialDom';
import {sampleKeyframes} from '@components/wallet/chatCard/motion';
import {hotListen} from '@helpers/hotModule';

export const RISE_DURATION = 800;
export const LIFT_DURATION = 800;
export const SHEEN_OVERRUN = 45;
const FRESH_FOR = 60e3;

const LIFT_AMOUNT = {rise: 1.2, grow: .1};
const LIFT_TEXT = {rise: .9, grow: .08};

const fresh: Map<string, number> = new Map();
const freshKey = (message: {peerId?: PeerId, mid?: number}) => message.peerId + '_' + message.mid;

hotListen(import.meta.hot, rootScope, 'history_multiappend', (message: MyMessage) => {
  if(message?._ !== 'messageService' || message.action?._ !== 'messageActionGramTransfer' || message.pFlags.out) {
    return;
  }

  const now = Date.now();
  fresh.forEach((at, key) => now - at > FRESH_FOR && fresh.delete(key));
  fresh.set(freshKey(message), now);
});

export function takeFreshTransfer(message: Message.messageService) {
  const key = freshKey(message);
  const at = fresh.get(key);
  fresh.delete(key);
  return at !== undefined && Date.now() - at <= FRESH_FOR;
}

export function riseAt(elapsed: number, height: number) {
  const t = elapsed / 1000;
  const spring = t < RISE_DURATION / 1000 ? 1 - Math.exp(-9 * t) * (Math.cos(13 * t) + 9 / 13 * Math.sin(13 * t)) : 1;
  const scale = .86 + .14 * spring;
  return {
    y: 70 * (1 - spring) + (1 - scale) * height / 2,
    scale,
    opacity: Math.min(1, t / .12)
  };
}

export function liftAt(elapsed: number) {
  const t = elapsed / 1000;
  return t > 0 && t < LIFT_DURATION / 1000 ? Math.sin(2 * Math.PI * 1.7 * t) * Math.exp(-t / .2) : 0;
}

const liftKeyframes: Map<typeof LIFT_AMOUNT, Keyframe[]> = new Map();
function getLiftKeyframes(kind: typeof LIFT_AMOUNT) {
  let keyframes = liftKeyframes.get(kind);
  if(!keyframes) {
    liftKeyframes.set(kind, keyframes = sampleKeyframes(LIFT_DURATION, (elapsed) => {
      const lift = liftAt(elapsed);
      return {transform: `translateY(${-kind.rise * lift}px) scale(${1 + kind.grow * lift})`};
    }));
  }

  return keyframes;
}

const segmenter = typeof Intl !== 'undefined' && (Intl as any).Segmenter ? new (Intl as any).Segmenter(undefined, {granularity: 'grapheme'}) : undefined;
function graphemes(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), (item: {segment: string}) => item.segment) : Array.from(text);
}

/** Wraps every visible character of `root` into a span of `glyphClass`; `restore` puts back the very same text nodes. */
function splitGlyphs(root: HTMLElement, glyphClass: string) {
  const texts: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for(let node = walker.nextNode(); node; node = walker.nextNode()) {
    texts.push(node as Text);
  }

  const glyphs: HTMLElement[] = [];
  const replaced: Array<[Text, ChildNode[]]> = [];
  for(const text of texts) {
    const nodes: ChildNode[] = [];
    for(const part of graphemes(text.data)) {
      if(/^\s+$/.test(part)) {
        const last = nodes[nodes.length - 1];
        if(last instanceof Text) last.data += part;
        else nodes.push(document.createTextNode(part));
        continue;
      }

      const span = document.createElement('span');
      span.className = glyphClass;
      span.textContent = part;
      glyphs.push(span);
      nodes.push(span);
    }

    if(!nodes.length) continue;
    text.replaceWith(...nodes);
    replaced.push([text, nodes]);
  }

  return {
    glyphs,
    restore: () => {
      for(const [text, nodes] of replaced) {
        const parent = nodes[0].parentNode;
        if(!parent) continue;
        parent.insertBefore(text, nodes[0]);
        nodes.forEach((node) => node.remove());
      }
    }
  };
}

export type LiftParts = {
  card: HTMLElement,
  amountGlyphs: HTMLElement[],
  amountTexts: HTMLElement[],
  texts: HTMLElement[],
  address?: HTMLElement,
  glyphClass: string,
  liftingClass: string,
  delay: number,
  sheenDuration: number
};

/**
 * `restore` puts the card's text back once the last glyph rests (`restoreAt`, ms after the call), or stops a lift
 * not yet started. The text is cut in a write phase and measured in the next read phase, so a card arriving with a
 * message forces no layout of the chat.
 */
export function liftCardGlyphs(parts: LiftParts) {
  const start = performance.now();
  const lastDelay = parts.delay + parts.sheenDuration;
  let splits: ReturnType<typeof splitGlyphs>[] = [], restored = false;

  sequentialDom.mutate(() => {
    if(restored || !parts.card.isConnected) return;
    const cut = (elements: HTMLElement[]) => elements.filter(Boolean).map((element) => splitGlyphs(element, parts.glyphClass));
    const amountSplit = cut(parts.amountTexts);
    const textSplit = cut(parts.texts);
    const addressSplit = cut(parts.address ? [parts.address] : []);
    splits = [...amountSplit, ...textSplit, ...addressSplit];

    const amount = new Set([...parts.amountGlyphs, ...amountSplit.flatMap((item) => item.glyphs)]);
    const address = new Set(addressSplit.flatMap((item) => item.glyphs));
    const glyphs = [...amount, ...textSplit.flatMap((item) => item.glyphs), ...address];

    let width: number, places: {glyph: HTMLElement, from: number, middle: number}[];
    const rtl = I18n.getIsRTL();
    sequentialDom.measure(() => {
      if(restored || !parts.card.isConnected) return;
      width = parts.card.offsetWidth;
      places = glyphs.map((glyph) => {
        const left = glyph.offsetLeft, glyphWidth = glyph.offsetWidth;
        const from = rtl ? width - left - glyphWidth : left;
        return {glyph, from, middle: from + glyphWidth / 2};
      });
    });

    sequentialDom.mutate(() => {
      if(restored || !places) return;
      parts.address?.classList.add(parts.liftingClass);
      const elapsed = performance.now() - start;
      for(const {glyph, from, middle} of places) {
        if(address.has(glyph)) {
          glyph.style.setProperty('--glyph-x', from + 'px');
        }

        const delay = Math.min(lastDelay, parts.delay + (middle + SHEEN_OVERRUN) / (width + 2 * SHEEN_OVERRUN) * parts.sheenDuration);
        glyph.animate(getLiftKeyframes(amount.has(glyph) ? LIFT_AMOUNT : LIFT_TEXT), {
          duration: LIFT_DURATION,
          delay: delay - elapsed,
          easing: 'linear'
        });
      }
    });
  });

  return {
    restoreAt: lastDelay + LIFT_DURATION,
    restore: () => {
      restored = true;
      splits.forEach((item) => item.restore());
      parts.address?.classList.remove(parts.liftingClass);
    }
  };
}
