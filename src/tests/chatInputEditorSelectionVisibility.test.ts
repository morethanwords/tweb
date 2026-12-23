import getVerticalVisibilityAdjustment from '@helpers/dom/getVerticalVisibilityAdjustment';
import {getChatInputTextViewport} from '@components/chat/inputEditor/selectionVisibility';

describe('chat input editor selection visibility', () => {
  const viewport = {top: 56, bottom: 244};

  test('scrolls a caret hidden under the top toolbar into the visible area', () => {
    expect(getVerticalVisibilityAdjustment({top: 40, bottom: 58}, viewport)).toBe(-16);
  });

  test('scrolls a caret hidden under the bottom toolbar into the visible area', () => {
    expect(getVerticalVisibilityAdjustment({top: 240, bottom: 260}, viewport)).toBe(16);
  });

  test('does not move a selection that is already visible', () => {
    expect(getVerticalVisibilityAdjustment({top: 100, bottom: 118}, viewport)).toBe(0);
  });

  test('aligns the leading edge when a selected block is taller than the viewport', () => {
    expect(getVerticalVisibilityAdjustment({top: 30, bottom: 300}, viewport)).toBe(-26);
  });

  test('aligns the leading edge of a tall block that starts inside the viewport', () => {
    expect(getVerticalVisibilityAdjustment({top: 100, bottom: 310}, viewport)).toBe(44);
  });

  describe('where the field\'s text is seen', () => {
    function mount(expanded: boolean) {
      const wrapper = document.createElement('div');
      wrapper.className = 'new-message-wrapper' + (expanded ? ' is-expanded' : '');
      const top = document.createElement('div');
      top.className = 'message-input-editor-toolbar-top';
      const bottom = document.createElement('div');
      bottom.className = 'message-input-editor-toolbar-bottom';
      const scroller = document.createElement('div');
      scroller.style.padding = '8px 0';
      wrapper.append(top, scroller, bottom);
      document.body.append(wrapper);
      onTestFinished(() => wrapper.remove());
      scroller.getBoundingClientRect = () => new DOMRect(0, 0, 300, 300);
      top.getBoundingClientRect = () => new DOMRect(0, 0, 300, 56);
      bottom.getBoundingClientRect = () => new DOMRect(0, 244, 300, 56);
      return scroller;
    }

    test('in the expanded composer, between its toolbars', () => {
      expect(getChatInputTextViewport(mount(true))).toEqual({top: 56, bottom: 244});
    });

    test('elsewhere, inside the field\'s padding', () => {
      expect(getChatInputTextViewport(mount(false))).toEqual({top: 8, bottom: 292});
    });
  });
});
