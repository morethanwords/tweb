import type SliderSuperTab from '@components/sliderTab';
import lastItem from '@helpers/array/lastItem';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import selectElementContents from '@helpers/dom/selectElementContents';
import overlayCounter from '@helpers/overlayCounter';

export default function focusNewChatField(tab: SliderSuperTab, input: HTMLElement, selectAll?: boolean) {
  tab.shown.then(() => {
    if(!overlayCounter.isOverlayActive && lastItem(tab.slider.getHistory()) === tab) {
      placeCaretAtEnd(input);
      if(selectAll && input.ownerDocument.activeElement === input) selectElementContents(input);
    }
  });
}
