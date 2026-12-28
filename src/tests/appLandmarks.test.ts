// @vitest-environment ./src/tests/domEnv.ts
/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {attachSkipToContent, attachTurnOnA11y, setLandmarkLabels} from '@helpers/dom/appLandmarks';
import overlayCounter from '@helpers/overlayCounter';
import '@/tests/helpers/a11yLayer';

const restart = vi.hoisted(() => ({confirm: vi.fn(), apply: vi.fn()}));
vi.mock('@components/a11yRestart', () => ({default: restart.confirm, restartWithA11y: restart.apply}));

function build() {
  document.body.innerHTML = `
    <button type="button" class="sr-only sr-only-focusable" id="turn-on-a11y" hidden></button>
    <a class="sr-only sr-only-focusable" href="#column-center" id="skip-to-content" hidden></a>
    <div id="column-left" role="navigation"></div>
    <div id="column-center" role="main" tabindex="-1"></div>
    <div id="column-right" role="complementary"></div>
  `;

  return {
    turnOn: document.getElementById('turn-on-a11y') as HTMLButtonElement,
    link: document.getElementById('skip-to-content') as HTMLAnchorElement,
    left: document.getElementById('column-left')!,
    center: document.getElementById('column-center')!,
    right: document.getElementById('column-right')!
  };
}

describe('app landmarks', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    location.hash = '';
  });

  it('gives the skip link a localized name instead of hardcoded English', () => {
    const {link, center} = build();
    expect(link.textContent).toBe('');

    attachSkipToContent(link, center);

    expect(link.textContent.length).toBeGreaterThan(0);
  });

  it('stays hidden until it is named, so no empty link sits in the tab order', () => {
    const {link, center} = build();
    expect(link.hidden).toBe(true);

    attachSkipToContent(link, center);

    expect(link.hidden).toBe(false);
  });

  it('moves focus to the main column and does not touch the hash', () => {
    const {link, center} = build();
    attachSkipToContent(link, center);

    const event = new MouseEvent('click', {bubbles: true, cancelable: true});
    link.dispatchEvent(event);

    expect(document.activeElement).toBe(center);
    expect(event.defaultPrevented).toBe(true);
    expect(location.hash).toBe('');
  });

  it('keeps the href so it stays a real link for assistive technology', () => {
    const {link} = build();
    expect(link.getAttribute('href')).toBe('#column-center');
  });

  it('shows the button that turns the layer on once it is named', () => {
    const {turnOn} = build();
    attachTurnOnA11y(turnOn);

    expect(turnOn.textContent.length).toBeGreaterThan(0);
    expect(turnOn.hidden).toBe(false);
  });

  it('is out of reach while a popup is up: Enter on it would confirm the popup', () => {
    const {turnOn} = build();
    attachTurnOnA11y(turnOn);

    overlayCounter.isOverlayActive = true;
    expect(turnOn.inert).toBe(true);
    overlayCounter.isOverlayActive = false;
    expect(turnOn.inert).toBe(false);
  });

  it.each([
    {answer: 'agreed to', confirm: () => Promise.resolve(), applied: [[true]]},
    {answer: 'cancelled', confirm: () => Promise.reject(), applied: []}
  ])('asks before the restart that turns the layer on: $answer', async({confirm, applied}) => {
    restart.confirm.mockReset().mockImplementation(confirm);
    restart.apply.mockReset();
    const {turnOn} = build();
    attachTurnOnA11y(turnOn);

    // what Enter, Space and a screen reader make of a button, with no mousedown before it
    turnOn.click();
    await vi.waitFor(() => expect(restart.confirm).toHaveBeenCalledWith(true, turnOn));
    await Promise.resolve();

    expect(restart.apply.mock.calls).toEqual(applied);
  });

  it('names the navigation and complementary landmarks', () => {
    const {left, right} = build();
    expect(left.hasAttribute('aria-label')).toBe(false);

    setLandmarkLabels(left, right);

    expect(left.getAttribute('aria-label')!.length).toBeGreaterThan(0);
    expect(right.getAttribute('aria-label')!.length).toBeGreaterThan(0);
    expect(left.getAttribute('aria-label')).not.toBe(right.getAttribute('aria-label'));
  });
});
