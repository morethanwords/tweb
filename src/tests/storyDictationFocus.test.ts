import '@/tests/mocks/chatInputIntegrationUi';
import createStoryDictationFocus, {isStoryHeldByReply} from '@components/stories/dictationFocus';
import ComposerDictation from '@components/chat/dictation';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import Modes from '@config/modes';
import {leaveWindows, moveAppWith, tabAndWindow} from '@/tests/helpers/appWindowFrame';

function setup() {
  let focused = false;
  const cancelDictation = vi.fn();
  let dictating = false;
  const stopDictation = vi.fn(() => dictating);
  const focus = createStoryDictationFocus({
    isFocused: () => focused,
    setFocused: (value) => {
      const was = focused;
      focused = value;
      if(!was && value) focus.onFocusSet();
      if(was && !value) focus.onFocusCleared();
    },
    cancelDictation,
    stopDictation,
    onClick: () => {
      if(!focused) return;
      focused = false;
      focus.onFocusCleared();
    }
  });
  return {focus, cancelDictation, stopDictation, setDictating: (on: boolean) => dictating = on, isFocused: () => focused, dismiss: () => {
    focused = false;
    focus.onFocusCleared();
  }};
}

test('dismissing the focus while dictating or preparing cancels the dictation', () => {
  const host = setup();
  host.focus.onDictationChange(true);
  expect(host.isFocused()).toBe(true);
  host.dismiss();
  expect(host.cancelDictation).toHaveBeenCalledTimes(1);
  host.focus.onDictationChange(false);
  expect(host.cancelDictation).toHaveBeenCalledTimes(1);
  expect(host.isFocused()).toBe(false);
});

test('the dictation\'s own release does not cancel anything', () => {
  const host = setup();
  host.focus.onDictationChange(true);
  host.focus.onDictationChange(false);
  expect(host.isFocused()).toBe(false);
  expect(host.cancelDictation).not.toHaveBeenCalled();
  host.focus.onDictationChange(true);
  host.dismiss();
  expect(host.cancelDictation).toHaveBeenCalledTimes(1);
});

test('a field the person took keeps its focus when the dictation ends', () => {
  const host = setup();
  host.focus.onDictationChange(true);
  host.focus.onFocusTaken();
  host.focus.onDictationChange(false);
  expect(host.isFocused()).toBe(true);
  expect(host.cancelDictation).not.toHaveBeenCalled();
});

test('the dictation gives the caret back to a reply it alone focused without focusing it: the story plays on as it ends', () => {
  const host = setup();
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat: {type: ChatType.Stories},
    freezedFocused: true,
    isFocusHeldByDictation: host.focus.isHeldByDictation
  });
  host.focus.onDictationChange(true);
  expect(input.mayDictationFocusField()).toBe(false);
  host.focus.onFocusTaken();
  expect(input.mayDictationFocusField()).toBe(true);
  host.focus.onDictationChange(false);
  expect(host.isFocused()).toBe(true);
});

describe('Escape over a dictation started from an unfocused reply', () => {
  afterEach(() => {
    Modes.a11y = false;
  });

  test('with the keyboard layer it is the dictation\'s Stop while it is under way: nothing cancelled, the focus kept for its end', () => {
    Modes.a11y = true;
    const host = setup();
    host.setDictating(true);
    host.focus.onDictationChange(true);
    expect(host.focus.onEscape()).toBe(true);
    expect(host.stopDictation).toHaveBeenCalledTimes(1);
    expect(host.cancelDictation).not.toHaveBeenCalled();
    expect(host.isFocused()).toBe(true);
    host.setDictating(false);
    host.focus.onDictationChange(false);
    expect(host.isFocused()).toBe(false);
    expect(host.cancelDictation).not.toHaveBeenCalled();
  });

  test('nothing under way: Escape is the focus\'s again', () => {
    Modes.a11y = true;
    const host = setup();
    expect(host.focus.onEscape()).toBe(false);
  });

  test('the dictation finishing its last words after Stop: Escape is the focus\'s, the real Stop having nothing to do', () => {
    Modes.a11y = true;
    const stop = vi.fn(), cancel = vi.fn();
    const dictation = Object.assign(Object.create(ComposerDictation.prototype), {state: 'stopping', stop, cancel});
    Object.defineProperty(dictation, 'isActive', {value: true});
    const input = Object.assign(Object.create(ChatInput.prototype), {dictation});
    expect(input.pressDictationStop()).toBe(false);
    dictation.state = 'listening';
    expect(input.pressDictationStop()).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  });

  test('without the keyboard layer Escape stays the focus\'s, as before', () => {
    const host = setup();
    host.setDictating(true);
    host.focus.onDictationChange(true);
    expect(host.focus.onEscape()).toBe(false);
    expect(host.stopDictation).not.toHaveBeenCalled();
  });
});

test('a dictation started in another window of the app (Document PiP) is dismissed by a click in the tab once the app is back there', () => {
  onTestFinished(leaveWindows);
  const {windows, node} = tabAndWindow('other');
  moveAppWith(node, windows.other);
  const host = setup();
  host.focus.onDictationChange(true);
  moveAppWith(node, windows.tab);
  windows.other.document.body.click();
  expect(host.cancelDictation).not.toHaveBeenCalled();
  windows.tab.document.body.click();
  expect(host.cancelDictation).toHaveBeenCalledOnce();
  expect(host.isFocused()).toBe(false);
  host.focus.onDictationChange(true);
  host.focus.dispose();
  windows.tab.document.body.click();
  expect(host.cancelDictation).toHaveBeenCalledOnce();
});

test('a reply held focused (by a dictation, the page keeping the keyboard): the viewer\'s Space leaves the story paused', () => {
  const story = document.createElement('div');
  const chatInput = document.createElement('div');
  chatInput.classList.add('chat-input');
  story.append(chatInput);
  expect(isStoryHeldByReply(story)).toBe(false);
  chatInput.classList.add('is-focused');
  expect(isStoryHeldByReply(story)).toBe(true);
});
