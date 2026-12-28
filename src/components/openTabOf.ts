import type SidebarSlider from '@components/slider';
import type SliderSuperTab from '@components/sliderTab';
import type {SliderSuperTabConstructable} from '@components/sliderTab';
import bringTabForward from '@components/bringTabForward';

/** The tab of a certain person or chat: the one left open over another chat edits that other one, so it gives way */
export default function openTabOf<Id extends PeerId | ChatId>(
  slider: SidebarSlider,
  constructor: SliderSuperTabConstructable<SliderSuperTab & {payload: Id, init(id: Id): MaybePromise<void>}>,
  id: Id
) {
  const opened = slider.getTab(constructor);
  return bringTabForward(slider, (tab) => tab instanceof constructor && tab.payload === id, () => {
    const tab = slider.createTab(constructor);
    // * once the new one is there: with no tabs left the column would close
    const shown = tab.open(id).then(() => {
      if(opened) slider.closeTabIfOpen(opened);
    });
    return {tab, shown};
  }).shown;
}
