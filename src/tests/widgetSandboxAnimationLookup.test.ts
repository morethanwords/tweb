// first: the renderer reads the timeline and getAnimations as it is imported
import {animationCalls, timeline} from '@/tests/helpers/widgetSandboxTimeline';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {animationLookup} from 'widget-sandbox/renderer/core';
import {ID, renderWidget, resetRendererTest} from '@/tests/helpers/widgetSandboxRenderer';

// The paint count's lookup of a starting animation (renderer/core.ts animationLookup, UPSTREAM.md item 20): in Chromium
// the first two starts of a frame ask their elements, the frame's other starts look themselves up in one reading of all
// of the widget's animations, and nothing is kept from one frame to the next; elsewhere every start asks.
const K = 2;

/** A widget of `elements` elements with an animation each, and the lookup of its starts. */
function widget(elements: number) {
  let frame: number | null = 0;
  const els = Array.from({length: elements}, () => document.createElement('i'));
  const animation = (target: Element, pseudoElement: string = null) => ({effect: {target, pseudoElement}}) as unknown as Animation;
  const of = new Map<Element, Animation[]>(els.map((el) => [el, [animation(el)]]));
  const calls = {ask: 0, read: 0};
  const lookup = animationLookup(
    () => frame,
    (el) => {
      calls.ask++;
      return of.get(el) ?? [];
    },
    () => {
      calls.read++;
      return [...of.values()].flat();
    },
    K
  );
  /** The calls finding the animations of `starts`, all in a frame of their own, made. */
  const frameOf = (starts: Element[]) => {
    frame++;
    const before = {...calls};
    for(const el of starts) lookup.find(el, false);
    return {ask: calls.ask - before.ask, read: calls.read - before.read};
  };
  return {els, of, animation, lookup, calls, frameOf, setFrame: (time: number | null) => frame = time};
}

describe('the paint count\'s lookup of a starting animation (renderer/core.ts animationLookup)', () => {
  it('finds each element\'s own animations, asked or read, a pseudo-element\'s with its element', () => {
    const w = widget(50);
    const before = document.createElement('i');
    w.els.push(before);
    w.of.set(before, [w.animation(before, '::before')]);
    w.setFrame(1);
    for(const el of w.els) expect(w.lookup.find(el, false)).toEqual(w.of.get(el));
    expect(w.calls).toEqual({ask: K, read: 1});
  });

  it(`a frame of up to ${K} starts asks their elements and reads nothing`, () => {
    const w = widget(100);
    for(let starts = 1; starts <= K; starts++) expect(w.frameOf(w.els.slice(0, starts))).toEqual({ask: starts, read: 0});
  });

  it(`a frame of a thousand starts asks ${K} and reads once, frame after frame`, () => {
    const w = widget(1000);
    for(let i = 0; i < 3; i++) expect(w.frameOf(w.els)).toEqual({ask: K, read: 1});
  });

  it('keeps no reading past forget(), which the renderer calls for what the widget changes, and counts the asks again', () => {
    const w = widget(30);
    w.setFrame(9);
    for(const el of w.els.slice(0, K + 2)) w.lookup.find(el, false);
    expect(w.calls).toEqual({ask: K, read: 1});
    // the widget's ops take an element's animation off between two starts of the frame
    w.of.set(w.els[K + 2], []);
    w.lookup.forget();
    expect(w.lookup.find(w.els[K + 2], false)).toEqual([]);
    expect(w.calls).toEqual({ask: K + 1, read: 1});
  });

  it('keeps a reading for the task that read it only', async() => {
    const w = widget(20);
    w.setFrame(7);
    for(const el of w.els) w.lookup.find(el, false);
    expect(w.calls.read).toBe(1);
    // an animation added in a later task of the same frame's time
    await new Promise((resolve) => setTimeout(resolve));
    const added = w.animation(w.els[K + 1]);
    w.of.get(w.els[K + 1]).push(added);
    for(const el of w.els) w.lookup.find(el, false);
    expect(w.calls.read).toBe(2);
    expect(w.lookup.find(w.els[K + 1], false)).toContain(added);
  });

  it('without a frame time (no document timeline) asks every element, as before', () => {
    const w = widget(100);
    w.setFrame(null);
    for(const el of w.els) w.lookup.find(el, false);
    expect(w.calls).toEqual({ask: 100, read: 0});
  });
});

describe('the renderer\'s lookup of a starting animation (renderer/core.ts)', () => {
  afterEach(resetRendererTest);

  /** A widget of `count` elements in Chromium, or not, a start of an animation on one, and the getAnimations() calls so far. */
  const startsOf = (count: number, chromium = true) => {
    if(chromium) {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36');
      vi.spyOn(navigator, 'vendor', 'get').mockReturnValue('Google Inc.');
    }
    const {renderer, ops, body} = renderWidget();
    for(let id = 10; id < 10 + count; id++) ops({op: 'el', id, tag: 'i', attrs: []}, {op: 'ins', parent: ID.body, id, before: null});
    const els = Array.from(body.querySelectorAll('i'));
    const start = (el: Element) => el.dispatchEvent(new Event('animationstart', {bubbles: true, composed: true}));
    const calls = () => ({own: animationCalls.own, subtree: animationCalls.subtree});
    return {renderer, els, start, calls};
  };

  it('answers no start from what it read before the widget\'s ops, which the engine in the page applies between two starts', () => {
    const {renderer, els, start, calls} = startsOf(K + 3);
    timeline.time = 5000;
    const before = calls();
    for(const el of els.slice(0, K + 2)) start(el);
    expect(calls()).toEqual({own: before.own + K, subtree: before.subtree + 1});
    renderer.onMessage({type: 'ops', ops: [{op: 'attr', id: 10, name: 'class', value: 'still'}]});
    start(els[K + 2]);
    expect(calls()).toEqual({own: before.own + K + 1, subtree: before.subtree + 1});
  });

  it('keeps what it read across what changes none of the widget\'s animations', () => {
    const {renderer, els, start, calls} = startsOf(K + 3);
    timeline.time = 6000;
    const before = calls();
    for(const el of els.slice(0, K + 2)) start(el);
    renderer.onMessage({type: 'listen', types: ['animationstart'], since: 0});
    start(els[K + 2]);
    expect(calls()).toEqual({own: before.own + K, subtree: before.subtree + 1});
  });

  it('elsewhere asks every element, where an element\'s own animations are the cheap call and all of them the dear one', () => {
    const {els, start, calls} = startsOf(K + 30, false);
    timeline.time = 7000;
    const before = calls();
    for(const el of els) start(el);
    expect(calls()).toEqual({own: before.own + K + 30, subtree: before.subtree});
  });
});
