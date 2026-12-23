import type SidebarSlider from '@components/slider';
import type SliderSuperTab from '@components/sliderTab';

export type BroughtTab<T extends SliderSuperTab = SliderSuperTab> = {tab: T, shown: Promise<boolean | void>};

/** Brings back the topmost screen of the slider that `matches` (`shown` is false when a tab over it refused to close), else opens what `create` makes. */
export default function bringTabForward<T extends SliderSuperTab>(
  slider: SidebarSlider,
  matches: (tab: SliderSuperTab) => boolean,
  create: () => BroughtTab<T>
): BroughtTab<T> {
  const history = slider.getHistory();
  for(let i = history.length - 1; i >= 0; --i) {
    const tab = history[i];
    if(typeof tab !== 'number' && matches(tab)) {
      return {tab: tab as T, shown: slider.closeTabsUntilTab(tab)};
    }
  }

  return create();
}
