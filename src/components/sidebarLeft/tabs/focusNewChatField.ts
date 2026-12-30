import type SliderSuperTab from '@components/sliderTab';
import lastItem from '@helpers/array/lastItem';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import overlayCounter from '@helpers/overlayCounter';

export default function focusNewChatField(tab: SliderSuperTab, input: HTMLElement) {
  tab.shown.then(() => {
    if(!overlayCounter.isOverlayActive && lastItem(tab.slider.getHistory()) === tab) {
      placeCaretAtEnd(input);
    }
  });
}
