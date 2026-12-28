import {Accessor, createEffect, createSignal, JSX, Setter} from 'solid-js';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import createSubmenuTrigger, {CreateSubmenuArgs} from '@components/createSubmenuTrigger';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import confirmationPopup, {PopupConfirmationOptions} from '@components/confirmationPopup';
import DialogsSelectionHeader from '@components/dialogsSelectionHeader';
import type CheckboxField from '@components/checkboxField';
import {AppSelection} from '@components/chat/selection';
import SetTransition from '@components/singleTransition';
import {DRAG_SLACK, PINNED_DIALOG_CLASS_NAME, REORDERABLE_LIST_CLASS_NAME} from '@components/dialogsPinnedReorder';
import Modes from '@config/modes';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import contextMenuController from '@helpers/contextMenuController';
import findUpClassName from '@helpers/dom/findUpClassName';
import setAriaDisabled from '@helpers/dom/setAriaDisabled';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import {mountSolidComponent} from '@helpers/solid/wrapSolidComponent';
import pause from '@helpers/schedulers/pause';
import {dispatchHeavyAnimationEvent} from '@hooks/useHeavyAnimationCheck';
import ListenerSetter from '@helpers/listenerSetter';
import safeAssign from '@helpers/object/safeAssign';
import liteMode from '@helpers/liteMode';
import {I18n, LangPackKey} from '@lib/langPack';
import {ReadingManagers} from '@lib/managers';
import {hotHost} from '@helpers/hotModule';

export const DIALOG_ROW_CLASS_NAME = 'chatlist-chat';

const CHECKBOX_CLASS_NAME = 'dialog-select-checkbox';

/** Class of a row wearing the checkbox; reading it off the checkbox would cost every row a `:has()` */
const HAS_CHECKBOX_CLASS_NAME = 'has-select-checkbox';

const LEAVING_CLASS_NAME = 'is-leaving-selection';

/** Worn by the list only while the mode turns on or off: a row scrolling into view while it is on must come up as it is. */
const ROWS_ANIMATING_CLASS_NAME = 'is-selection-animating';

const PLATE_FADE_TIME = 200;

/** `--transition-standard-in-time`, which the rows' styles animate with */
const ROWS_ANIMATION_TIME = 300;

function moveListClass(className: string, previous: HTMLElement | undefined, list: HTMLElement | undefined) {
  if(previous && previous !== list) {
    previous.classList.remove(className);
  }

  list?.classList.add(className);
  return list;
}

export type DialogsSelectionMenuItem<Action extends string> = {
  action: Action,
  direction: boolean,
  icon: Icon,
  text: LangPackKey,
  danger?: boolean,
  /** Opens what `createSubmenu` makes in place of performing the action */
  submenu?: boolean
};

export const MENU_ITEM_READ: DialogsSelectionMenuItem<'read'> = {action: 'read', direction: true, icon: 'readchats', text: 'MarkAsRead'};
export const MENU_ITEMS_PIN: DialogsSelectionMenuItem<'pin'>[] = [
  {action: 'pin', direction: true, icon: 'pin', text: 'ChatList.Context.Pin'},
  {action: 'pin', direction: false, icon: 'unpin', text: 'ChatList.Context.Unpin'}
];
export const MENU_ITEMS_MUTE: DialogsSelectionMenuItem<'mute'>[] = [
  {action: 'mute', direction: true, icon: 'mute', text: 'ChatList.Context.Mute'},
  {action: 'mute', direction: false, icon: 'unmute', text: 'ChatList.Context.Unmute'}
];
export const MENU_ITEM_DELETE: DialogsSelectionMenuItem<'delete'> = {action: 'delete', direction: true, icon: 'delete', text: 'Delete', danger: true};

export type DialogsSelectionList = {
  list: HTMLElement,
  getSortedItems: () => {id: any}[]
};

export type DialogsSelectionActionsOf<Action extends string> = Partial<Record<Action, boolean>>;

export type DialogsSelectionBaseOptions = {
  managers: ReadingManagers,
  getHeader: () => HTMLElement,
  getFilterId?: () => number,
  getSortedList: () => DialogsSelectionList,
  getDialogKey: (element: HTMLElement) => number,
  listContainer: HTMLElement
};

export abstract class DialogsSelectionBase<Action extends string = string> extends AppSelection {
  protected getHeader: () => HTMLElement;
  protected getFilterId: () => number;
  protected getSortedList: () => DialogsSelectionList;
  private getDialogKey: (element: HTMLElement) => number;

  protected selectedKeys: Set<number> = new Set();
  protected actions: DialogsSelectionActionsOf<Action> = {};

  protected abstract countLangKey: LangPackKey;

  /** A list reorderable throughout leaves this alone, or the mode takes its grip away on the way out. */
  protected reorderInSelection = false;

  protected compactPlate = false;

  private header?: HTMLElement;
  private inertHeader?: HTMLElement;
  private plate?: HTMLElement;
  private plateMenu?: HTMLElement;
  private disposePlate?: () => void;
  private plateListenerSetter?: ListenerSetter;
  private count?: Accessor<number>;
  private setCount?: Setter<number>;
  private reorderableList?: HTMLElement;
  private animatingList?: HTMLElement;
  private animatingTimeout?: number;
  private leavingRows: Map<HTMLElement, number> = new Map();
  private middlewareHelper: MiddlewareHelper = getMiddleware();

  constructor(options: DialogsSelectionBaseOptions) {
    super({
      managers: options.managers,
      getElementFromTarget: (target) => findUpClassName(target, DIALOG_ROW_CLASS_NAME),
      // the press on a pinned row belongs to the reorder
      verifyTarget: (e, target) => this.isSelecting &&
        this.canSelect(target) &&
        !target.classList.contains(PINNED_DIALOG_CLASS_NAME),
      targetLookupClassName: DIALOG_ROW_CLASS_NAME,
      lookupBetweenParentClassName: 'chatlist',
      lookupBetweenElementsQuery: '.' + DIALOG_ROW_CLASS_NAME
    });

    safeAssign(this, options);

    this.dragThreshold = DRAG_SLACK;

    if(!IS_TOUCH_SUPPORTED) {
      this.attachListeners(options.listContainer, new ListenerSetter());
    }
  }

  public abstract canSelect(element: HTMLElement): boolean;

  protected isRowOfList(element: HTMLElement) {
    const list = this.getSortedList()?.list;
    return !!element && !!list && element.parentElement === list;
  }

  protected abstract getMenuItems(): DialogsSelectionMenuItem<Action>[];

  protected abstract updateActions(): Promise<void>;

  /** @returns `false` when the selection is to stay: the action was called off, or is carried on by something that ends it itself */
  protected abstract perform(action: Action, direction: boolean): MaybePromise<boolean | void>;

  protected createSubmenu?(action: Action, args: CreateSubmenuArgs): MaybePromise<HTMLElement>;

  protected onMenuClose() {}

  private async performFromMenu(action: Action) {
    if(!this.length()) {
      return;
    }

    const direction = this.actions[action];
    if(direction === undefined) {
      return;
    }

    if(await this.perform(action, direction) !== false) {
      this.cancelSelection();
    }
  }

  protected async confirmDeletion(options: Omit<PopupConfirmationOptions, 'button'>): Promise<boolean[] | undefined> {
    try {
      const checked: unknown = await confirmationPopup({...options, button: {langKey: 'Delete', isDanger: true}});
      return Array.isArray(checked) ? (checked as boolean[]) : [];
    } catch{
      return undefined;
    }
  }

  public length() {
    return this.selectedKeys.size;
  }

  protected clearSelection() {
    this.selectedKeys.clear();
  }

  protected getKeyFromElement(element: HTMLElement) {
    return this.canSelect(element) ? '' + this.getDialogKey(element) : undefined;
  }

  protected getCheckboxName(element: HTMLElement) {
    return '' + this.getDialogKey(element);
  }

  protected isElementShouldBeSelected(element: HTMLElement) {
    return this.selectedKeys.has(this.getDialogKey(element));
  }

  public toggleByElement = (element: HTMLElement, selected?: boolean) => {
    if(!this.canSelect(element)) {
      return;
    }

    const key = this.getDialogKey(element);

    const isSelected = this.selectedKeys.has(key);
    if(selected !== undefined && selected === isSelected) {
      return;
    }

    if(isSelected) {
      this.selectedKeys.delete(key);
    } else {
      this.selectedKeys.add(key);
    }

    this.updateElementSelection(element, !isSelected);
  };

  /** For a dialog gone from the list: there is no row left to untick it with */
  public deselectKey(key: number) {
    if(!this.selectedKeys.delete(key)) {
      return;
    }

    this.toggleSelection();
    this.updateContainer();
  }

  // the row's own `animating`/`forwards`/`backwards` drive its transitions: mark it with the class alone
  protected toggleElementSelected(element: HTMLElement, isSelected: boolean) {
    element.classList.toggle('is-selected', isSelected);
  }

  protected appendCheckbox(element: HTMLElement, checkboxField: CheckboxField) {
    checkboxField.label.classList.add(CHECKBOX_CLASS_NAME);
    super.appendCheckbox(element, checkboxField);
  }

  public applyToElement(element: HTMLElement, animate = true) {
    const leaving = this.leavingRows.get(element);
    if(leaving !== undefined) {
      clearTimeout(leaving);
      this.leavingRows.delete(element);
      element.classList.remove(LEAVING_CLASS_NAME);
    }

    if(this.isSelecting && this.canSelect(element)) {
      this.toggleElementCheckbox(element, true);
      element.classList.add(HAS_CHECKBOX_CLASS_NAME);
      return;
    }

    if(!animate || !this.animatesRows() || !element.classList.contains(HAS_CHECKBOX_CLASS_NAME)) {
      element.classList.remove(HAS_CHECKBOX_CLASS_NAME);
      this.toggleElementCheckbox(element, false);
      return;
    }

    element.classList.add(LEAVING_CLASS_NAME);
    this.leavingRows.set(element, window.setTimeout(() => {
      this.leavingRows.delete(element);
      element.classList.remove(HAS_CHECKBOX_CLASS_NAME, LEAVING_CLASS_NAME);
      this.toggleElementCheckbox(element, false);
    }, ROWS_ANIMATION_TIME));
  }

  public toggleSelection(toggleCheckboxes = true, forceSelection = false) {
    const ret = super.toggleSelection(toggleCheckboxes, forceSelection);

    if(ret && toggleCheckboxes) {
      const list = this.getSortedList()?.list;
      (Array.from(list?.children || []) as HTMLElement[]).forEach((element) => {
        this.applyToElement(element);
      });
    }

    return ret;
  }

  private animatesRows() {
    return !this.doNotAnimate && liteMode.isAvailable('animations');
  }

  protected onToggleSelection = (forwards: boolean) => {
    this.toggleReorderable(forwards);

    const animate = this.animatesRows();
    if(animate) {
      this.markRowsAnimating();

      dispatchHeavyAnimationEvent(pause(ROWS_ANIMATION_TIME), ROWS_ANIMATION_TIME);
    }

    if(forwards) {
      this.header = this.getHeader();
      this.createPlate();
      if(Modes.a11y && this.header && !this.header.inert) {
        this.header.inert = true;
        this.inertHeader = this.header;
      }
    } else {
      if(this.plateMenu) {
        contextMenuController.closeIfOpenedFrom(this.plateMenu);
      }
      if(this.inertHeader) {
        this.inertHeader.inert = false;
        this.inertHeader = undefined;
      }
    }

    if(!this.plate) {
      return;
    }

    SetTransition({
      element: this.plate,
      className: 'is-visible',
      forwards,
      duration: animate ? PLATE_FADE_TIME : 0,
      onTransitionEnd: forwards ? undefined : () => {
        if(this.isSelecting) {
          return;
        }

        this.removePlate();
      }
    });
  };

  private removePlate() {
    this.plateListenerSetter?.removeAll();
    this.plate?.remove();
    this.disposePlate?.();
    this.plate = this.plateMenu = this.disposePlate = this.plateListenerSetter = undefined;
  }

  // the virtual list mounts rows as it scrolls: those must come up with the mode already on
  private markRowsAnimating() {
    const list = this.getSortedList()?.list;
    if(!list) {
      return;
    }

    clearTimeout(this.animatingTimeout);
    this.animatingList = moveListClass(ROWS_ANIMATING_CLASS_NAME, this.animatingList, list);
    this.animatingTimeout = window.setTimeout(() => {
      this.animatingTimeout = undefined;
      this.animatingList = undefined;
      list.classList.remove(ROWS_ANIMATING_CLASS_NAME);
    }, ROWS_ANIMATION_TIME);
  }

  private toggleReorderable(reorderable: boolean) {
    if(!this.reorderInSelection) {
      return;
    }

    const list = reorderable ? this.getSortedList()?.list : undefined;
    this.reorderableList = moveListClass(REORDERABLE_LIST_CLASS_NAME, this.reorderableList, list);
  }

  private createPlate() {
    if(this.plate) {
      return;
    }

    const listenerSetter = this.plateListenerSetter = new ListenerSetter();

    const items = this.getMenuItems();
    const buttons = items.map(({action, direction, icon, text, danger, submenu}): ButtonMenuItemOptionsVerifiable => {
      const verify = () => !!this.length() && this.actions[action] === direction;
      return submenu ? createSubmenuTrigger({
        options: {icon, text, verify},
        createSubmenu: (args) => this.createSubmenu!(action, args)
      }) : {
        icon,
        text,
        danger,
        onClick: () => this.performFromMenu(action),
        verify
      };
    });
    const menu = this.plateMenu = items.length === 1 ? undefined : ButtonMenuToggle({
      buttonOptions: {noRipple: true},
      listenerSetter,
      direction: 'bottom-left',
      canOpen: () => !!this.length(),
      // asked right before the menu is built, so `verify` answers off a fresh answer
      onOpenBefore: () => this.updateActions(),
      onOpen: () => buttons.forEach((button) => button.onOpen?.()),
      onClose: () => {
        // a submenu still being made is called off with the menu
        buttons.forEach((button) => button.onClose?.());
        this.onMenuClose();
      },
      buttons
    });
    menu?.classList.add('sidebar-header-right');

    const mounted = mountSolidComponent((middleware) => {
      const [count, setCount] = createSignal(this.length());
      this.count = count;
      this.setCount = setCount;
      middleware.onClean(() => {
        this.count = this.setCount = undefined;
      });

      const isDisabled = () => !count();
      if(menu) {
        createEffect(() => {
          const disabled = isDisabled();
          menu.classList.toggle('btn-disabled', disabled);
          if(menu instanceof HTMLButtonElement) menu.disabled = disabled;
          else setAriaDisabled(menu, disabled);
        });
      }

      return DialogsSelectionHeader({
        countLangKey: this.countLangKey,
        compact: this.compactPlate,
        get count() {
          return count();
        },
        onCancel: () => this.cancelSelection(),
        actions: menu || this.renderActionButton(items[0], isDisabled)
      });
    }, this.middlewareHelper.get());

    this.plate = mounted.element;
    this.disposePlate = mounted.dispose;
    this.header?.after(this.plate);
    if(import.meta.hot) hotHost(import.meta.hot, this.plate, {rerender: () => {
      this.removePlate();
      if(!this.isSelecting) return;
      this.createPlate();
      this.plate!.classList.add('is-visible', 'forwards');
    }});

    // reflow, so the bar is first seen transparent and the fade has something to start from
    void this.plate.offsetWidth;
  }

  private renderActionButton({action, icon, text}: DialogsSelectionMenuItem<Action>, isDisabled: Accessor<boolean>): JSX.Element {
    return ButtonIconTsx({
      class: 'sidebar-header-right',
      icon,
      noRipple: true,
      get disabled() {
        return isDisabled();
      },
      'aria-label': I18n.format(text, true),
      onClick: async() => {
        if(!this.length()) return;
        await this.updateActions();
        this.performFromMenu(action);
      }
    });
  }

  protected async updateContainer(forceSelection = false) {
    const count = this.length();
    if(!count && !forceSelection) {
      return;
    }

    this.setCount?.(count);
  }

  /** Topmost first: every pin goes to the top. */
  protected getOrderedKeys() {
    const items = this.getSortedList()?.getSortedItems() || [];
    const positions = new Map(items.map((item, idx) => [item.id, idx]));
    return Array.from(this.selectedKeys)
    .sort((a, b) => (positions.get(a) ?? Infinity) - (positions.get(b) ?? Infinity));
  }
}
