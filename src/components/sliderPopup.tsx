import {createSignal, onCleanup} from 'solid-js';
import PopupElement, {createPopup, usePopupController} from '@components/popups/indexTsx';
import SidebarSlider, {SidebarSliderOptions, SliderSuperTab, trackTabsDestruction} from '@components/slider';
import appNavigationController, {type NavigationItem} from '@components/appNavigationController';
import type {ReadingManagers} from '@lib/managers';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import pause from '@helpers/schedulers/pause';
import {observeResize} from '@components/resizeObserver';
import styles from '@components/sliderPopup.module.scss';

let titleIdSeed = 0;

class PopupSlider extends SidebarSlider {
  private type: NavigationItem['type'];
  private detached = false;

  constructor(options: SidebarSliderOptions & {managers: ReadingManagers}) {
    super(options);
    this.managers = options.managers;
    this.type = options.navigationType;
  }

  /**
   * Leaves the navigation as its popup starts to go. Its tabs close once the popup has: by then a
   * popup of the kind opened meanwhile may have pushed its own items, and a tab closing takes the
   * latest of the type, so closing ours afterwards would take that popup's.
   */
  public detachNavigation() {
    for(let i = this.getHistory().length; i > 0; --i) {
      appNavigationController.removeByType(this.type, true);
    }

    this.detached = true;
  }

  protected pushNavigationItem(tab?: SliderSuperTab) {
    // An initializing tab can finish after its popup closes. It must not add an entry to the navigation it left.
    if(this.detached) return;
    super.pushNavigationItem(tab);
  }

  protected onCloseTab(id: Parameters<SidebarSlider['closeTab']>[0], animate?: boolean, isNavigation?: boolean) {
    super.onCloseTab(id, animate, isNavigation || this.detached);
  }
}

export default function showSliderPopup(options: {
  managers: ReadingManagers,
  navigationType: NavigationItem['type'],
  hidden?: boolean,
  onClose?: () => void,
  fitContent?: boolean
}) {
  const [shown, setShown] = createSignal(!options.hidden);
  const managers = bindManagersToSession(options.managers);

  const element = document.createElement('div');
  element.classList.add(styles.slider);
  const sliderEl = document.createElement('div');
  sliderEl.classList.add('sidebar-slider', 'tabs-container');
  element.append(sliderEl);

  const slider = new PopupSlider({
    navigationType: options.navigationType,
    sidebarEl: element,
    managers
  });

  const nameByTopTab = () => {
    const history = slider.getHistory();
    const tab = history[history.length - 1];
    const container = element.closest('.popup-container');
    if(!(tab instanceof SliderSuperTab) || !container) return;
    tab.title.id ||= 'slider-popup-title-' + ++titleIdSeed;
    container.setAttribute('aria-labelledby', tab.title.id);
  };

  let unobserveFit: (() => void) | undefined;
  const fitTopTab = () => {
    unobserveFit?.();
    unobserveFit = undefined;
    const history = slider.getHistory();
    const tab = history[history.length - 1];
    if(!(tab instanceof SliderSuperTab)) return;
    const content = tab.scrollable.container;
    unobserveFit = observeResize(tab.scrollable.firstElementChild ?? content, () => {
      const style = getComputedStyle(content);
      let height = tab.header.offsetHeight + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      for(const child of Array.from(content.children) as HTMLElement[]) {
        const childStyle = getComputedStyle(child);
        height += child.offsetHeight + parseFloat(childStyle.marginTop) + parseFloat(childStyle.marginBottom);
      }

      element.closest<HTMLElement>('.popup')?.style.setProperty('--slider-popup-fit-height', height + 'px');
    });
  };

  slider.onTabsCountChange = () => {
    if(slider.hasTabsInNavigation()) {
      // The count changes before the slider pushes the tab into history.
      queueMicrotask(() => {
        nameByTopTab();
        if(options.fitContent) fitTopTab();
      });
      return;
    }

    unobserveFit?.();

    setShown(false);
  };

  let closed = false, wasShown = !options.hidden;
  let dispose: (() => void) | undefined;
  createPopup(() => {
    dispose = usePopupController()?.dispose;
    // a hot update opens the popup again with no close before it
    if(import.meta.hot) onCleanup(() => {
      if(closed) return;
      closed = true;
      slider.detachNavigation();
      options.onClose?.();
      slider.closeAllTabs();
    });

    return (
      <PopupElement
        class={styles.popup}
        managers={managers}
        closable
        show={shown()}
        onClose={() => {
          closed = true;
          slider.detachNavigation();
          options.onClose?.();
        }}
        onCloseAfterTimeout={() => {
          trackTabsDestruction(pause(200).then(() => {
            slider.closeAllTabs();
          }));
        }}
      >
        <PopupElement.Body>{element}</PopupElement.Body>
      </PopupElement>
    );
  });

  return {
    slider,
    show: () => {
      if(closed) {
        slider.closeAllTabs();
        return;
      }

      wasShown = true;
      setShown(true);
    },
    close: () => {
      if(closed) return;
      closed = true;
      if(wasShown) {
        setShown(false);
        return;
      }

      options.onClose?.();
      slider.closeAllTabs();
      dispose?.();
    }
  };
}
