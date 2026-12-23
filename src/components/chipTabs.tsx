import {createContext, createEffect, JSX, on, onCleanup, onMount, Ref, useContext} from 'solid-js';

import styles from '@components/chipTabs.module.scss';
import classNames from '@helpers/string/classNames';
import findUpClassName from '@helpers/dom/findUpClassName';
import {createAppWindowFrameScheduler, getAppWindow} from '@helpers/appWindow';
import {observeResize} from '@components/resizeObserver';
import getVisibleRect from '@helpers/dom/getVisibleRect';
import Scrollable from '@components/scrollable2';
import fastSmoothScroll from '@helpers/fastSmoothScroll';
import {cancelAnimationByKey} from '@helpers/animation';
import createContextMenu from '@helpers/dom/createContextMenu';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {handleTabKeyDown} from '@helpers/dom/tabList';
import Modes from '@config/modes';
import I18n from '@lib/langPack';
import filterAsync from '../helpers/array/filterAsync';
import verifyMenuItem from '@helpers/verifyMenuItem';

interface ChipTabsContextValue {
  value: string,
  onClick: (value: string) => void
}

const ChipTabsContext = createContext<ChipTabsContextValue>(null);

export function ChipTab(props: {
  class?: string
  children: JSX.Element
  value: string
}) {
  const ctx = useContext(ChipTabsContext);
  const selected = () => ctx.value === props.value;
  return (
    <div
      class={classNames(styles.chip, selected() && styles.active, props.class)}
      onClick={() => ctx.onClick(props.value)}
      data-value={props.value}
      role="tab"
      aria-selected={selected()}
      tabindex={Modes.a11y ? (selected() ? 0 : -1) : undefined}
    >
      {props.children}
    </div>
  )
}

export function ChipTabs(props: {
  class?: string
  value: string,
  view: 'surface' | 'secondary' | 'primary',
  onChange: (value: string) => boolean | void,
  contextMenuButtons?: (itemId: string) => MaybePromise<ButtonMenuItemOptionsVerifiable[]>,
  children: JSX.Element
  ref?: Ref<HTMLDivElement>
  scrollableRef?: (el: HTMLDivElement) => void
  center?: boolean
  needIntersectionObserver?: boolean
}) {
  let scrollable!: HTMLDivElement;
  let chosenRef!: HTMLDivElement;

  function updateChosen(categoryEl: HTMLElement, categoryRect: DOMRect, reveal = true) {
    // * read with the chip's place, before the mark is written: its new width can change how far the strip scrolls
    const scrollableRect = scrollable.getBoundingClientRect();
    const {scrollLeft} = scrollable;
    chosenRef.style.width = `${categoryRect.width}px`;
    chosenRef.style.left = `${categoryRect.left - scrollableRect.left + scrollLeft}px`;
    if(!reveal) {
      return;
    }

    const visibleRect = getVisibleRect(categoryEl, scrollable, false, categoryRect, undefined, true);
    if(!visibleRect || visibleRect.overflow.horizontal) {
      fastSmoothScroll({
        element: categoryEl,
        container: scrollable,
        position: 'center',
        axis: 'x',
        // * the scroll animates in frames of the tab: in Document PiP, whose tab under it sleeps, it would wait for the
        // * tab and play there, late, whatever was chosen since. There the strip goes to the chip at once
        forceDuration: getAppWindow() === window ? undefined : 0
      });
    } else {
      // * the chip chosen now is in view: a scroll to one chosen before, still on its way, is called off - it may be
      // * waiting for the tab under Document PiP, and would scroll the strip after it once the app is back there
      cancelAnimationByKey(scrollable);
    }
  }

  // * the chip just pressed: the mark goes to it in the next frame, before the value its owner keeps comes back (if it
  // * does). A value that comes after the press, before that frame, is the one the mark goes to
  let pressedValue: string;
  function handleClick(value: string) {
    const result = props.onChange(value);
    if(result === false) return;
    pressedValue = value;
    scheduleUpdate(true);
  }

  let updatedOnce = false
  function updateCurrent(reveal?: boolean) {
    const value = pressedValue ?? props.value;
    pressedValue = undefined;
    const categoryEl = scrollable.querySelector(`[data-value="${value}"]`);
    if(categoryEl) {
      const rect = categoryEl.getBoundingClientRect();
      if(rect.width === 0 && rect.height === 0) return;
      updateChosen(categoryEl as HTMLElement, rect, reveal);
    }
    if(!updatedOnce) {
      chosenRef.classList.add(styles.animate);
      updatedOnce = true;
    }
  }

  const scheduleUpdate = createAppWindowFrameScheduler(updateCurrent);
  onCleanup(scheduleUpdate.cancel);

  createEffect(on(() => props.value, () => {
    pressedValue = undefined;
    scheduleUpdate(true);
  }));

  const followChosen = () => scheduleUpdate(false);
  createEffect(on(() => I18n.isRTL(), followChosen, {defer: true}));

  onMount(() => {
    const unobserveChips = new Map<Node, () => void>();
    const observeChip = (node: Node) => {
      // Observe chips only, since the mark animates its own width and would trigger a measurement every frame.
      if(node instanceof HTMLElement && node.dataset.value !== undefined && !unobserveChips.has(node)) {
        unobserveChips.set(node, observeResize(node, followChosen));
      }
    };
    const unobserveChip = (node: Node) => {
      unobserveChips.get(node)?.();
      unobserveChips.delete(node);
    };

    const getOrder = () => Array.from(scrollable.children, (node) => (node as HTMLElement).dataset.value ?? '').join('\n');
    let order = getOrder();

    Array.from(scrollable.children).forEach(observeChip);
    const observer = new MutationObserver((records) => {
      records.forEach((record) => {
        record.addedNodes.forEach(observeChip);
        record.removedNodes.forEach(unobserveChip);
      });
      const nextOrder = getOrder();
      scheduleUpdate(nextOrder !== order);
      order = nextOrder;
    });
    observer.observe(scrollable, {childList: true});
    onCleanup(() => {
      observer.disconnect();
      unobserveChips.forEach((unobserve) => unobserve());
    });
  });

  if(props.needIntersectionObserver) {
    onMount(() => {
      const observer = new IntersectionObserver((mutations) => {
        mutations.forEach((mutation) => {
          if(mutation.isIntersecting) {
            updateCurrent();
            observer.disconnect();
          }
        });
      }, {
        threshold: 1
      });

      observer.observe(scrollable.parentElement);

      onCleanup(() => observer.disconnect());
    })
  }

  if(props.contextMenuButtons) {
    let chosenElement: HTMLElement;
    onMount(() => {
      createContextMenu({
        listenTo: scrollable,
        findElement: (event) => findUpClassName(event.target as HTMLElement, styles.chip),
        onOpen: (event, target) => {
          chosenElement = target;
        },
        buttons: [],
        filterButtons: async() => {
          const buttons = await props.contextMenuButtons(chosenElement.dataset.value)
          return filterAsync(buttons, verifyMenuItem)
        }
      })
    })
  }

  return (
    <ChipTabsContext.Provider
      value={{
        get value() {
          return props.value;
        },
        onClick: handleClick
      }}
    >
      <div
        class={classNames(
          props.class,
          styles.container,
          styles[props.view],
          props.view === 'primary' && styles.primary,
          props.center && styles.center
        )}
        ref={props.ref}
        role="tablist"
        onKeyDown={handleTabKeyDown}
      >
        <Scrollable
          axis="x"
          ref={(el) => {
            scrollable = el;
            props.scrollableRef?.(el);
          }}
          tabIndex={null}
        >
          <div class={styles.chosen} ref={chosenRef} aria-hidden="true" />
          {props.children}
        </Scrollable>
      </div>
    </ChipTabsContext.Provider>
  )
}
