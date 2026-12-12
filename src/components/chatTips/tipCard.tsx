import {Accessor, createContext, Index, JSX, onCleanup, Show, useContext} from 'solid-js';

import {attachPickerGrid} from '@helpers/dom/attachListNavigation';
import classNames from '@helpers/string/classNames';
import type {AppSidebarLeft} from '@components/sidebarLeft';
import type {SliderSuperTabConstructable} from '@components/sliderTab';

import {IconTsx} from '@components/iconTsx';
import A11yButton from '@components/a11yButton';

import styles from '@components/chatTips/chatTips.module.scss';

const TipSlotContext = createContext<{ready: () => void, titleId: string, isVisible?: Accessor<boolean>}>();

export const TipSlotProvider = TipSlotContext.Provider;

export const useTipReady = () => useContext(TipSlotContext)?.ready ?? (() => {});

export const useTipVisibility = () => useContext(TipSlotContext)?.isVisible ?? (() => true);

export function openSettingsTab(appSidebarLeft: AppSidebarLeft, tab: SliderSuperTabConstructable) {
  const existing = appSidebarLeft.getTab(tab);
  if(existing) {
    appSidebarLeft.closeTabsUntilTab(existing);
    return;
  }

  appSidebarLeft.createTab(tab).open();
}

export type TipCardButton = {
  icon: Icon,
  text: JSX.Element,
  selected: boolean,
  onClick: (e: MouseEvent) => void
};

export default function TipCard(props: {
  title: JSX.Element,
  buttons: TipCardButton[],
  contentTitle?: JSX.Element,
  children: JSX.Element,
  description: JSX.Element
}) {
  const slot = useContext(TipSlotContext);
  return (
    <div class={styles.card}>
      <div id={slot?.titleId} class={styles.cardTitle}>{props.title}</div>
      {/* One choice out of a few, so one tab stop: Tab enters on the chosen button, the arrows move
          between them, Enter / Space picks — the same as the theme strip, and without applying
          on every arrow press, which here would switch the theme. A toolbar from three controls
          up, a plain group below that (the Chats filters hide the empty ones). */}
      <div
        class={styles.buttons}
        role={props.buttons.length > 2 ? 'toolbar' : 'group'}
        aria-labelledby={slot?.titleId}
        ref={(el) => onCleanup(attachPickerGrid(el, `.${styles.button}`))}
      >
        {/* `Index`, not `For`: the cards rebuild the whole array whenever the selection moves, and
            `For` would key those fresh objects by reference and recreate every button — killing
            the ripple of the one just clicked. By position the element stays and only updates.
            Toggle buttons: `aria-pressed` says which one is on. Native buttons only with the
            keyboard layer — they take the focus on click. */}
        <Index each={props.buttons}>{(button) => (
          <A11yButton
            ripple
            class={classNames(styles.button, button().selected && styles.buttonSelected)}
            aria-pressed={button().selected}
            onClick={(e: MouseEvent) => button().onClick(e)}
          >
            <IconTsx icon={button().icon} class={styles.buttonIcon} />
            <span class={styles.buttonText}>{button().text}</span>
          </A11yButton>
        )}</Index>
      </div>
      <div class={styles.content}>
        <Show when={props.contentTitle}>
          <div class={styles.contentTitle}>{props.contentTitle}</div>
        </Show>
        {props.children}
      </div>
      <div class={styles.description}>{props.description}</div>
    </div>
  );
}
