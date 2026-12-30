import type {MessagesStorageKey} from '@appManagers/appMessagesManager';
import throttleWith from '@helpers/schedulers/throttleWith';
import type ChatBubbles from '@components/chat/bubbles';
import type ChatInput from '@components/chat/input';
import type Chat from '@components/chat/chat';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import Button from '@components/button';
import ButtonIcon from '@components/buttonIcon';
import CheckboxField from '@components/checkboxField';
import showDeleteMessagesPopup from '@components/popups/deleteMessages';
import {showSelectedMessagesReport} from '@components/popups/reportAd';
import SetTransition from '@components/singleTransition';
import getSelectionElementFromTarget from '@components/chat/getSelectionElementFromTarget';
import ListenerSetter from '@helpers/listenerSetter';
import showSendNowPopup from '@components/popups/sendNow';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {IS_MOBILE_SAFARI} from '@environment/userAgent';
import Modes from '@config/modes';
import I18n, {i18n, _i18n} from '@lib/langPack';
import findUpClassName from '@helpers/dom/findUpClassName';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import cancelEvent from '@helpers/dom/cancelEvent';
import {getAppWindow} from '@helpers/appWindow';
import cancelSelection from '@helpers/dom/cancelSelection';
import {isUnderHiddenSpoiler} from '@helpers/dom/linkPress';
import {RICH_BUTTON_LINK_CLASS} from '@components/wrappers/urlButtonAnchor';
import getSelectedText from '@helpers/dom/getSelectedText';
import replaceContent from '@helpers/dom/replaceContent';
import type AppSearchSuper from '@components/appSearchSuper';
import isInDOM from '@helpers/dom/isInDOM';
import {randomLong} from '@helpers/random';
import {attachClickEvent, AttachClickOptions} from '@helpers/dom/clickEvent';
import swallowNextClick from '@helpers/dom/swallowNextClick';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import EventListenerBase from '@helpers/eventListenerBase';
import safeAssign from '@helpers/object/safeAssign';
import {AppManagers, ReadingManagers} from '@lib/managers';
import {attachContextMenuListener} from '@helpers/dom/attachContextMenuListener';
import {Message} from '@layer';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {isTempId} from '@appManagers/utils/messages/isTempId';
import flatten from '@helpers/array/flatten';
import IS_STANDALONE from '@environment/standalone';
import {toastNew} from '@components/toast';
import confirmationPopup from '@components/confirmationPopup';
import {
  expandAlbumSelectionRange,
  isSameGroupedSelectionUnit,
  setAlbumItemsSelection
} from '@components/chat/selectionRange';
import {ChatType, showsWholeAlbums} from './chatType';
import ChatInputPlate from '@components/chat/controlPlate';
import {isWidgetTarget} from '@lib/widgetSandbox/gestures';
import isSameMessageSelectionGroup, {getMessageSelectionGroup} from '@components/chat/isSameMessageSelectionGroup';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {hotHostsBy} from '@helpers/hotModule';

const accumulateMapSet = <T extends {size: number}>(map: Map<any, T>) => {
  return [...map.values()].reduce((acc, v) => acc + v.size, 0);
};

export class AppSelection extends EventListenerBase<{
  toggle: (isSelecting: boolean) => void
}> {
  public selectedMids: Map<PeerId, Set<number>> = new Map();
  public isSelecting = false;
  private selectionRoles = new WeakMap<HTMLElement, {role: string, tabIndex: string | null}>();

  public selectedText: string | undefined;

  protected listenerSetter: ListenerSetter;
  public isScheduled: boolean;
  protected listenElement: HTMLElement;

  protected onToggleSelection: (forwards: boolean, animate: boolean) => void | Promise<void>;
  protected onUpdateContainer: (cantForward: boolean, cantDelete: boolean, cantSend: boolean) => void;
  protected onCancelSelection: () => void;
  protected toggleByElement?: (bubble: HTMLElement, selected?: boolean) => void;

  protected navigationType: NavigationItem['type'];

  protected getElementFromTarget: (target: HTMLElement) => HTMLElement;
  protected verifyTarget: (e: MouseEvent, target: HTMLElement) => boolean;
  protected verifyMouseMoveTarget: (e: MouseEvent, element: HTMLElement, selecting: boolean) => boolean;
  protected verifyTouchLongPress: (target: HTMLElement) => boolean;
  protected targetLookupClassName: string;
  protected lookupBetweenParentClassName: string;
  protected lookupBetweenElementsQuery: string;

  protected doNotAnimate: boolean | undefined;
  protected managers: ReadingManagers;
  protected dragThreshold = 0;

  protected onTouchLongPress: (event?: TouchEvent | MouseEvent) => boolean;

  constructor(options: {
    managers: ReadingManagers,
    getElementFromTarget: AppSelection['getElementFromTarget'],
    verifyTarget?: AppSelection['verifyTarget'],
    verifyMouseMoveTarget?: AppSelection['verifyMouseMoveTarget'],
    verifyTouchLongPress?: AppSelection['verifyTouchLongPress'],
    targetLookupClassName: string,
    lookupBetweenParentClassName: string,
    lookupBetweenElementsQuery: string,
    onTouchLongPress?: AppSelection['onTouchLongPress']
  }) {
    super(false);

    safeAssign(this, options);

    this.navigationType = 'multiselect-' + randomLong() as any;
  }

  public attachListeners(listenElement?: HTMLElement, listenerSetter?: ListenerSetter) {
    if(this.listenElement) {
      this.listenerSetter.removeAll();
    }

    this.listenElement = listenElement!;
    this.listenerSetter = listenerSetter!;

    if(!listenElement || !listenerSetter) {
      // * a window opened for the selection can outlive the chat: the end of the selection it brings then has nothing to redraw
      this.isSelecting = false;
      if(this.navigationType) {
        appNavigationController.removeByType(this.navigationType);
      }
      return;
    }

    if(IS_TOUCH_SUPPORTED) {
      listenerSetter.add(listenElement)('touchend', () => {
        if(!this.isSelecting) return;
        this.selectedText = getSelectedText();
      });

      attachContextMenuListener({
        element: listenElement,
        callback: (e) => {
          if(this.holdOn(e.target as HTMLElement, e)) cancelEvent(e);
        },
        listenerSetter
      });

      return;
    }

    listenerSetter.add(listenElement)('mousedown', this.onMouseDown);
  }

  /**
   * Text cannot be selected in `doc` until what is returned is called, or the listeners go with the chat. On the body:
   * the chat's input is transformed in channels.
   */
  private holdTextSelection(doc: Document, onRelease?: VoidFunction) {
    doc.body.classList.add('no-select');
    const release = () => {
      detach();
      doc.body.classList.remove('no-select');
      onRelease?.();
    };
    const detach = this.listenerSetter.addCleanup(release);
    return release;
  }

  /**
   * A widget can pass the hold to the bubble without a DOM event. It needs the release callback too:
   * this document sees the end of an ordinary touch, but not a finger lifted inside the widget's frame.
   */
  public holdOn(target: HTMLElement, event?: TouchEvent | MouseEvent): (() => void) | undefined {
    const listenElement = this.listenElement;
    if(
      !listenElement ||
      this.isSelecting ||
      target.closest('reaction-element') ||
      (this.verifyTouchLongPress && !this.verifyTouchLongPress(target))
    ) return;

    // * these two lines will fix instant text selection on iOS Safari
    const doc = listenElement.ownerDocument;
    const release = this.holdTextSelection(doc, () => {
      listenElement.removeEventListener('touchend', onTouchEnd, {capture: true});
      listenElement.removeEventListener('touchcancel', release, {capture: true});
      doc.removeEventListener('pointerup', onPointerEnd, {capture: true});
      doc.removeEventListener('pointercancel', onPointerEnd, {capture: true});
    });
    const onTouchEnd = (e: TouchEvent) => {
      cancelEvent(e);
      release();
    };
    // A finger's pointerup arrives before touchend. Keep the touchend listener in place to cancel touchend.
    const onPointerEnd = (e: PointerEvent) => {
      if(e.pointerType !== 'touch') release();
    };
    listenElement.addEventListener('touchend', onTouchEnd, {capture: true});
    listenElement.addEventListener('touchcancel', release, {capture: true});
    doc.addEventListener('pointerup', onPointerEnd, {capture: true});
    doc.addEventListener('pointercancel', onPointerEnd, {capture: true});

    if(IS_MOBILE_SAFARI && IS_STANDALONE) {
      listenElement.addEventListener('mousedown', cancelEvent, {once: true, capture: true});
    }

    cancelSelection();
    // A link menu needs the same touchend cancellation as selection, even while the menu is still opening.
    if(this.onTouchLongPress?.(event)) return release;
    const element = this.getElementFromTarget(target);
    if(element) {
      this.toggleByElement?.(element);
    }

    return release;
  }

  private onMouseDown = (e: MouseEvent) => {
    const element = findUpClassName(e.target, this.targetLookupClassName);
    if(e.button !== 0) {
      return;
    }

    if(this.verifyTarget && !this.verifyTarget(e, element)) {
      return;
    }

    // The drag-end `mouseup` and the post-drag click-swallow must land on whichever window the app is
    // in (the tab, or the Document PiP window) — otherwise a drag-select started in the PiP never ends
    // (mouseup fires on the PiP window, not the main document) and the selection sticks.
    const activeWindow = getAppWindow();
    const activeDocument = activeWindow.document;

    const {clientX: startX, clientY: startY} = e;
    const seen = new Map<string, HTMLElement>();
    let selecting: boolean;
    let firstTarget = this.selectDragRange ? this.getElementFromTarget(e.target as HTMLElement) : element;
    let lastTarget: HTMLElement;

    const processElement = (element: HTMLElement, checkBetween = true) => {
      const key = this.getKeyFromElement(element);
      if(key === undefined) return;

      if(!isInDOM(firstTarget)) {
        firstTarget = element;
      }

      if(seen.has(key)) {
        return;
      }

      const isSelected = this.isElementShouldBeSelected(element);
      if(selecting === undefined) {
        selecting = !isSelected;
      }

      seen.set(key, element);

      if((selecting && !isSelected) || (!selecting && isSelected)) {
        const seenLength = seen.size;
        if(this.toggleByElement && checkBetween) {
          if(seenLength < 2) {
            if(findUpAsChild(element, firstTarget)) {
              firstTarget = element;
            }
          }

          const elementsBetween = this.getElementsBetween(firstTarget, element);
          if(elementsBetween.length) {
            elementsBetween.forEach((element) => {
              processElement(element, false);
            });
          }
        }

        if(!this.length()) {
          if(seenLength === 2 && this.toggleByElement) {
            for(const element of seen.values()) {
              this.toggleByElement(element, selecting);
            }
          }
        } else if(this.toggleByElement) {
          this.toggleByElement(element, selecting);
        }
      }
    };

    let release: VoidFunction, travelled = !this.dragThreshold;
    const onMouseMove = (e: MouseEvent) => {
      if(!travelled) {
        if(Math.hypot(e.clientX - startX, e.clientY - startY) < this.dragThreshold) {
          return;
        }

        travelled = true;
      }

      const element = this.getElementFromTarget(e.target as HTMLElement);
      if(!element) {
        return;
      }

      if(this.verifyMouseMoveTarget && !this.verifyMouseMoveTarget(e, element, selecting)) {
        release?.();
        this.listenerSetter.removeManual(this.listenElement, 'mousemove', onMouseMove);
        this.listenerSetter.removeManual(activeDocument, 'mouseup', onMouseUp, documentListenerOptions);
        return;
      }

      if(!release) {
        cancelSelection();
        release = this.holdTextSelection(activeDocument);
      }

      if(!this.selectDragRange) {
        processElement(element);
        return;
      }

      if(element === lastTarget || this.getKeyFromElement(element) === undefined) return;
      if(!isInDOM(firstTarget) || this.getKeyFromElement(firstTarget) === undefined) {
        firstTarget = element;
        seen.clear();
      }

      const end = isSameGroupedSelectionUnit(firstTarget, element) ? firstTarget : element;
      if(end === lastTarget) return;
      lastTarget = end;
      selecting ??= !this.isElementShouldBeSelected(firstTarget);
      if(firstTarget !== end || this.length() || seen.size) {
        this.selectDragRange(firstTarget, end, selecting, seen);
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      release?.();

      if(lastTarget || seen.size) {
        // * the click that ends a drag has to be swallowed, or whoever listens for it acts on the
        // * element the press started on - and toggles back what the drag has just done
        swallowNextClick(activeWindow);
      }

      this.listenerSetter.removeManual(this.listenElement, 'mousemove', onMouseMove);

      cancelSelection();
    };

    const documentListenerOptions = {once: true};
    this.listenerSetter.add(this.listenElement)('mousemove', onMouseMove);
    this.listenerSetter.add(activeDocument)('mouseup', onMouseUp, documentListenerOptions);
  };

  protected selectDragRange?(first: HTMLElement, last: HTMLElement, selecting: boolean, changed: Map<string, HTMLElement>): void;

  protected getKeyFromElement(element: HTMLElement): string | undefined {
    const mid = element.dataset.mid ? +element.dataset.mid : 0;
    if(!mid || !element.dataset.peerId) {
      return undefined;
    }

    return makeFullMid(element.dataset.peerId.toPeerId(), mid);
  }

  protected getCheckboxName(element: HTMLElement) {
    return element.dataset.mid;
  }

  protected clearSelection() {
    this.selectedMids.clear();
  }

  protected getElementsBetween(first: HTMLElement, last: HTMLElement, isHigher?: boolean) {
    if(first === last) {
      return [];
    }

    if(isHigher === undefined) {
      const firstRect = first.getBoundingClientRect();
      const lastRect = last.getBoundingClientRect();
      const difference = (firstRect.top - lastRect.top) || (firstRect.left - lastRect.left) * (I18n.getIsRTL() ? -1 : 1);
      isHigher = difference < 0;
    }

    const parent = findUpClassName(first, this.lookupBetweenParentClassName);
    if(!parent) {
      return [];
    }

    const elements = Array.from(parent.querySelectorAll(this.lookupBetweenElementsQuery)) as HTMLElement[];
    const [higher, lower] = isHigher ? [first, last] : [last, first];
    let higherIndex = elements.indexOf(higher);
    let lowerIndex = elements.indexOf(lower);

    // a group of files is not in the list, only its items are: `slice` would take a -1 for the edge of the chat
    if(higherIndex === -1) higherIndex = elements.indexOf(elements.filter((element) => higher.contains(element)).pop()!);
    if(lowerIndex === -1) lowerIndex = elements.findIndex((element) => lower.contains(element));
    if(higherIndex === -1 || lowerIndex === -1) {
      return [];
    }

    return elements.slice(higherIndex + 1, lowerIndex);
  }

  protected isElementShouldBeSelected(element: HTMLElement) {
    const {peerId, mid} = element.dataset;
    return !!peerId && !!mid && this.isMidSelected(peerId.toPeerId(), +mid);
  }

  protected appendCheckbox(element: HTMLElement, checkboxField: CheckboxField) {
    element.prepend(checkboxField.label);
  }

  public toggleElementCheckbox(element: HTMLElement, show: boolean) {
    const checkboxInput = this.getCheckboxInputFromElement(element);
    if(show) {
      if(checkboxInput) {
        return false;
      }

      const checkboxField = new CheckboxField({
        name: this.getCheckboxName(element),
        round: true
      });
      checkboxField.input.setAttribute('aria-label', element.getAttribute('aria-label') || element.textContent || I18n.format('Message.Context.Select', true));
      if(Modes.a11y && element.getAttribute('role') === 'button') {
        this.selectionRoles.set(element, {role: 'button', tabIndex: element.getAttribute('tabindex')});
        element.setAttribute('role', 'group');
        element.removeAttribute('tabindex');
      }

      if(this.isSelecting) { // ! avoid breaking animation on start
        if(this.isElementShouldBeSelected(element)) {
          checkboxField.input.checked = true;
          element.classList.add('is-selected');
        }
      }

      this.appendCheckbox(element, checkboxField);
    } else if(checkboxInput) {
      checkboxInput.parentElement?.remove();
      const previous = this.selectionRoles.get(element);
      if(previous) {
        element.setAttribute('role', previous.role);
        if(previous.tabIndex !== null) element.setAttribute('tabindex', previous.tabIndex);
        this.selectionRoles.delete(element);
      }
      this.toggleElementSelected(element, false);
    }

    return true;
  }

  protected getCheckboxInputFromElement(element: HTMLElement): HTMLInputElement | undefined {
    const field = element.firstElementChild;
    const input = field?.firstElementChild;
    if(!field?.classList.contains('checkbox-field') || !input?.classList.contains('checkbox-field-input')) {
      return;
    }

    return input as HTMLInputElement;
  }

  /**
   * Swallows a click the selection acts on. One on the element's own checkbox is not prevented: the
   * browser has ticked the box before the click is dispatched, and puts it back once a prevented
   * click is over - over the mark the selection has set by then. So the tick is undone here and the
   * click keeps its default, which leaves the box to the selection
   */
  public cancelElementClick(e: Event, element: HTMLElement, cancel: (e: Event) => void = cancelEvent) {
    const input = element && this.getCheckboxInputFromElement(element);
    if(e.type !== 'click' || !input || e.target !== input) {
      cancel(e);
      return;
    }

    input.checked = !input.checked;
    e.stopPropagation();
  }

  protected async updateContainer(forceSelection = false) {
    const managers = bindManagersToSession(this.managers);
    const size = this.selectedMids.size;
    if(!size && !forceSelection) return;

    let cantForward = !size;
    let cantDelete = !size;
    let cantSend = !size;

    for(const [peerId, mids] of this.selectedMids) {
      const storageKey = this.getStorageKey(peerId);
      const r = await managers.appMessagesManager.cantForwardDeleteMids(storageKey, Array.from(mids));
      cantForward ||= r.cantForward;
      cantDelete ||= r.cantDelete;
      cantSend ||= r.cantSend;

      if(cantForward && cantDelete && cantSend) break;
    }

    this.onUpdateContainer?.(cantForward, cantDelete, cantSend);
  }

  private getStorageKey(peerId: PeerId): MessagesStorageKey {
    return `${peerId}_${this.isScheduled ? 'scheduled' : 'history'}`;
  }

  public getSelectedMids() {
    return flatten([...this.selectedMids.values()].map((set) => [...set])).sort((a, b) => a - b);
  }

  public getSelectedMessages(): Promise<(Message.message | Message.messageService)[]> {
    const selectedMessagesPromises: Promise<Message.message | Message.messageService | undefined>[] = [];
    this.selectedMids.forEach((mids, peerId) => {
      const storageKey = this.getStorageKey(peerId);
      const p = Array.from(mids).map((mid) => this.managers.appMessagesManager.getMessageFromStorage(storageKey, mid));
      selectedMessagesPromises.push(...p);
    });
    return Promise.all(selectedMessagesPromises).then((messages) => messages.filter((message): message is Message.message | Message.messageService => !!message));
  }

  public toggleSelection(toggleCheckboxes = true, forceSelection = false) {
    const wasSelecting = this.isSelecting;
    const size = this.length();
    this.isSelecting = !!size || forceSelection;

    if(wasSelecting === this.isSelecting) return false;

    this.dispatchEvent('toggle', this.isSelecting);

    if(!IS_TOUCH_SUPPORTED) {
      this.listenElement.classList.toggle('no-select', this.isSelecting);

      if(wasSelecting) {
        cancelSelection();
      }
    }/*  else {
      if(!wasSelecting) {
        bubblesContainer.classList.add('no-select');
        setTimeout(() => {
          cancelSelection();
          bubblesContainer.classList.remove('no-select');
          cancelSelection();
        }, 100);
      }
    } */

    blurActiveElement();

    const forwards = !!size || forceSelection;
    const toggleResult = this.onToggleSelection?.(forwards, !this.doNotAnimate);

    if(!IS_MOBILE_SAFARI) {
      if(forwards) {
        appNavigationController.pushItem({
          type: this.navigationType,
          onPop: () => {
            this.cancelSelection();
          }
        });
      } else {
        appNavigationController.removeByType(this.navigationType);
      }
    }

    if(forceSelection) {
      (toggleResult || Promise.resolve()).then(() => this.updateContainer(forceSelection));
    }

    return true;
  }

  public cancelSelection = (doNotAnimate?: boolean) => {
    if(doNotAnimate) this.doNotAnimate = true;
    this.onCancelSelection?.();
    this.clearSelection();
    this.toggleSelection();
    cancelSelection();
    if(doNotAnimate) this.doNotAnimate = undefined;
  };

  public cleanup() {
    this.doNotAnimate = true;
    this.clearSelection();
    this.toggleSelection(false);
    this.doNotAnimate = undefined;
  }

  protected updateElementSelection(element: HTMLElement, isSelected: boolean) {
    this.toggleElementCheckbox(element, true);
    const input = this.getCheckboxInputFromElement(element);
    if(input) input.checked = isSelected;

    this.toggleSelection();
    this.updateContainer();
    this.toggleElementSelected(element, isSelected);
  }

  /**
   * Marks an element as one of the selected ones, and fades that mark in and out. `SetTransition`
   * says so with `animating`/`forwards`/`backwards` ON THE ELEMENT ITSELF, so a list whose elements
   * already speak those classes - a chat row does, for its muted state and its badges - marks them
   * some other way instead of letting this replay what it finds.
   */
  protected toggleElementSelected(element: HTMLElement, isSelected: boolean) {
    SetTransition({
      element,
      className: 'is-selected',
      forwards: isSelected,
      duration: 200
    });
  }

  public isMidSelected(peerId: PeerId, mid: number) {
    const set = this.selectedMids.get(peerId);
    return !!set?.has(mid);
  }

  public length() {
    return accumulateMapSet(this.selectedMids);
  }

  public toggleMid(peerId: PeerId, mid: number, unselect?: boolean) {
    let set = this.selectedMids.get(peerId);
    if(unselect || (unselect === undefined && set?.has(mid))) {
      if(set) {
        set.delete(mid);

        if(!set.size) {
          this.selectedMids.delete(peerId);
        }
      }
    } else {
      if(!set) {
        set = new Set();
        this.selectedMids.set(peerId, set);
      }

      set.add(mid);
    }

    return true;
  }

  /**
   * ! Call this method only to handle deleted messages
   */
  public deleteSelectedMids(peerId: PeerId, mids: number[], batch?: boolean) {
    const set = this.selectedMids.get(peerId);
    if(!set) {
      return;
    }

    mids.forEach((mid) => {
      set.delete(mid);
    });

    if(!set.size) {
      this.selectedMids.delete(peerId);
    }

    const after = () => {
      this.updateContainer();
      this.toggleSelection();
    };

    if(!batch) after();
    return after;
  }
}

export class SearchSelection extends AppSelection {
  protected selectionContainer: HTMLElement | null;
  protected selectionCountEl: HTMLElement;
  public selectionForwardBtn: HTMLElement | null;
  public selectionDeleteBtn: HTMLElement | null;
  public selectionGotoBtn: HTMLElement;

  private isPrivate: boolean;

  // * plate-scoped: the tab's listenerSetter outlives every selection session,
  // * so plate button listeners must not accumulate there
  private containerListenerSetter: ListenerSetter | null;

  constructor(
    private searchSuper: AppSearchSuper,
    managers: ReadingManagers,
    listenerSetter: ListenerSetter
  ) {
    super({
      managers,
      verifyTarget: (e, target) => !!target && this.isSelecting,
      getElementFromTarget: (target) => findUpClassName(target, 'search-super-item'),
      targetLookupClassName: 'search-super-item',
      lookupBetweenParentClassName: 'tabs-tab',
      lookupBetweenElementsQuery: '.search-super-item'
    });

    this.isPrivate = !searchSuper.showSender;
    !IS_TOUCH_SUPPORTED && this.attachListeners(searchSuper.container, listenerSetter);
  }

  public toggleSelection(toggleCheckboxes = true, forceSelection = false) {
    const ret = super.toggleSelection(toggleCheckboxes, forceSelection);

    if(ret && toggleCheckboxes) {
      const elements = Array.from(this.searchSuper.tabsContainer.querySelectorAll('.search-super-item')) as HTMLElement[];
      elements.forEach((element) => {
        this.toggleElementCheckbox(element, this.isSelecting);
      });
    }

    return ret;
  }

  public toggleByElement = (element: HTMLElement, selected?: boolean) => {
    const {mid: rawMid, peerId: rawPeerId} = element.dataset;
    if(rawMid === undefined || rawPeerId === undefined) {
      return;
    }

    const mid = +rawMid;
    const peerId = rawPeerId.toPeerId();
    const isSelected = this.isMidSelected(peerId, mid);
    if(selected !== undefined && selected === isSelected) {
      return;
    }

    if(!this.toggleMid(peerId, mid)) {
      return;
    }

    this.updateElementSelection(element, this.isMidSelected(peerId, mid));
  };

  protected onUpdateContainer = (cantForward: boolean, cantDelete: boolean) => {
    const length = this.length();
    replaceContent(this.selectionCountEl, i18n('messages', [length]));
    this.selectionGotoBtn.classList.toggle('hide', length !== 1);
    this.selectionForwardBtn?.classList.toggle('hide', cantForward);
    this.selectionDeleteBtn && this.selectionDeleteBtn.classList.toggle('hide', cantDelete || this.getDeletePeerId() === undefined);
  };

  /**
   * The chat the selected messages are deleted in. A profile's Saved tab lists Saved Messages from it, whose ids are
   * not the profile chat's; the other tabs list the profile's chat, with the group a supergroup was made of, whose
   * ids deleteMessages splits off by itself. A selection outlives a switch of tabs, so it may hold both kinds: then
   * there is none
   */
  private getDeletePeerId() {
    let deletePeerId: PeerId | undefined;
    for(const peerId of this.selectedMids.keys()) {
      const chatPeerId = peerId === rootScope.myId ? peerId : this.searchSuper.searchContext.peerId;
      if(deletePeerId !== undefined && deletePeerId !== chatPeerId) {
        return;
      }

      deletePeerId = chatPeerId;
    }

    return deletePeerId;
  }

  protected onToggleSelection = (forwards: boolean, animate: boolean) => {
    SetTransition({
      element: this.searchSuper.navScrollableContainer,
      className: 'is-selecting',
      forwards,
      duration: animate ? 200 : 0,
      onTransitionEnd: () => {
        if(!this.isSelecting) {
          this.containerListenerSetter?.removeAll();
          this.containerListenerSetter = null;
          this.selectionContainer?.remove();
          this.selectionContainer =
            this.selectionForwardBtn =
            this.selectionDeleteBtn =
            null;
          this.selectedText = undefined;
        }
      }
    });

    SetTransition({
      element: this.searchSuper.container,
      className: 'is-selecting',
      forwards,
      duration: 200
    });

    if(this.isSelecting) {
      if(!this.selectionContainer) {
        const BASE_CLASS = 'search-super-selection';
        const selectionContainer = this.selectionContainer = document.createElement('div');
        selectionContainer.classList.add(BASE_CLASS + '-container');

        const containerListenerSetter = this.containerListenerSetter = new ListenerSetter();

        const btnCancel = ButtonIcon(`close ${BASE_CLASS}-cancel`, {noRipple: true, ariaLabel: 'Cancel'});
        attachClickEvent(btnCancel, () => this.cancelSelection(), {listenerSetter: containerListenerSetter, once: true});

        this.selectionCountEl = document.createElement('div');
        this.selectionCountEl.classList.add(BASE_CLASS + '-count');

        const attachClickOptions: AttachClickOptions = {listenerSetter: containerListenerSetter};

        this.selectionGotoBtn = ButtonIcon(`message ${BASE_CLASS}-goto`, {ariaLabel: 'Message.Context.Goto'});
        attachClickEvent(this.selectionGotoBtn, () => {
          const peerId = [...this.selectedMids.keys()][0];
          const mids = this.selectedMids.get(peerId);
          if(peerId === undefined || !mids) return;
          const mid = [...mids][0];
          this.cancelSelection();

          hotReloadGuard.appImManager.setInnerPeer({
            peerId,
            lastMsgId: mid,
            threadId: this.searchSuper.mediaTab.type === 'saved' ? this.searchSuper.searchContext.peerId : this.searchSuper.searchContext.threadId
          });
        }, attachClickOptions);

        const selectionForwardBtn = this.selectionForwardBtn = ButtonIcon(`forward ${BASE_CLASS}-forward`, {ariaLabel: 'Forward'});
        attachClickEvent(selectionForwardBtn, () => {
          const obj: {[fromPeerId: PeerId]: number[]} = {};
          for(const [fromPeerId, mids] of this.selectedMids) {
            obj[fromPeerId] = Array.from(mids).sort((a, b) => a - b);
          }

          hotReloadGuard.showForwardPopup(obj, () => {
            this.cancelSelection();
          });
        }, attachClickOptions);

        if(this.isPrivate) {
          const selectionDeleteBtn = this.selectionDeleteBtn = ButtonIcon(`delete danger ${BASE_CLASS}-delete`, {ariaLabel: 'Delete'});
          attachClickEvent(selectionDeleteBtn, () => {
            const peerId = this.getDeletePeerId();
            if(peerId === undefined) {
              return;
            }

            showDeleteMessagesPopup(
              peerId,
              this.getSelectedMids(),
              ChatType.Chat,
              () => {
                this.cancelSelection();
              }
            );
          }, attachClickOptions);
        }

        selectionContainer.append(...[
          btnCancel,
          this.selectionCountEl,
          this.selectionGotoBtn,
          selectionForwardBtn,
          this.selectionDeleteBtn
        ].filter((el): el is HTMLElement => !!el));

        const transitionElement = selectionContainer;
        transitionElement.style.opacity = '0';
        this.searchSuper.navScrollableContainer.append(transitionElement);

        void transitionElement.offsetLeft;
        transitionElement.style.opacity = '';
      }
    }
  };
}

export default class ChatSelection extends AppSelection {
  protected selectionInputWrapper: HTMLElement | null;
  protected selectionContainer: HTMLElement | null;
  protected selectionCountEl: HTMLElement | null;
  public selectionSendNowBtn: HTMLElement | null;
  public selectionForwardBtn: HTMLElement | null;
  public selectionDeleteBtn: HTMLElement | null;
  public selectionReportBtn: HTMLElement | null;

  private reportSelectionData: {option: Uint8Array, text?: string} | undefined;
  private selectionContainerForReport: boolean | undefined;

  // Plate listeners must be released when selection ends because the shared listener setter lives until peer change.
  private containerListenerSetter: ListenerSetter | null;

  private runBandJoins = throttleWith(queueMicrotask, () => this.updateBandJoins());

  public get isReportSelection() {
    return !!this.reportSelectionData;
  }

  private get deletePeerId(): PeerId | undefined {
    if(!this.chat.isOtherChatsSearch) {
      return this.chat.peerId;
    }

    return this.selectedMids.size === 1 ? this.selectedMids.keys().next().value : undefined;
  }

  constructor(
    private chat: Chat,
    private bubbles: ChatBubbles,
    private input: ChatInput,
    managers: AppManagers
  ) {
    super({
      managers,
      getElementFromTarget: getSelectionElementFromTarget,
      verifyTarget: (e, target) => {
        const bad = !this.selectedMids.size &&
          !(e.target as HTMLElement).classList.contains('bubble') &&
          !(e.target as HTMLElement).classList.contains('document-selection') &&
          target;

        return !bad;
      },
      verifyMouseMoveTarget: (e, element, selecting) => {
        const bad = e.target !== element &&
          !(e.target as HTMLElement).classList.contains('document-selection') &&
          selecting === undefined &&
          !this.selectedMids.size;
        return !bad;
      },
      verifyTouchLongPress: (target) => !this.chat.input.recording && !isWidgetTarget(target),
      targetLookupClassName: 'bubble',
      lookupBetweenParentClassName: 'bubbles-inner',
      lookupBetweenElementsQuery: '.bubble:not(.is-multiple-documents), .grouped-item',
      onTouchLongPress: (event) => {
        this.chat.bubbles.replySwipeHandler?.reset();
        if(!event) return false;

        const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]:is(.anchor-url, .mention, .anchor-hashtag, [href^="mailto:"])');
        if(!link || link.classList.contains(RICH_BUTTON_LINK_CLASS) ||
          link.closest('[data-hidden-links]') || isUnderHiddenSpoiler(link)) return false;

        return this.chat.contextMenu.onContextMenu(event, link) === true;
      }
    });
  }

  protected selectDragRange(first: HTMLElement, last: HTMLElement, selecting: boolean, changed: Map<string, HTMLElement>) {
    // Chat rows and the files inside them follow DOM order even in RTL. Reading their bounds here
    // would force layout after the previous move changed the checkboxes.
    const firstIsHigher = !!(first.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING);
    const range = new Set(expandAlbumSelectionRange({
      first,
      last,
      elements: [first, ...this.getElementsBetween(first, last, firstIsHigher), last],
      getGroupedItems: (bubble) => this.bubbles.getBubbleGroupedItems(bubble)
    }));

    // Only undo changes made by this drag. A message in the range may already have been selected.
    for(const [key, element] of changed) {
      if(!range.has(element)) {
        changed.delete(key);
        if(isInDOM(element)) this.toggleByElement(element, !selecting);
      }
    }

    for(const element of range) {
      const key = this.getKeyFromElement(element);
      if(key === undefined || changed.has(key) || this.isElementShouldBeSelected(element) === selecting) continue;
      this.toggleByElement(element, selecting);
      changed.set(key, element);
    }
  }

  public appendCheckbox(bubble: HTMLElement, checkboxField: CheckboxField) {
    checkboxField.label.classList.add('bubble-select-checkbox');

    if(bubble.classList.contains('document-container')) {
      bubble.querySelector('.document, .audio')?.append(checkboxField.label);
    } else {
      super.appendCheckbox(bubble, checkboxField);
    }
  }

  public enterReportSelection(data: ChatSelection['reportSelectionData']) {
    if(this.isSelecting) {
      this.cancelSelection(true);
    }

    this.reportSelectionData = data;
    // The old plate can survive a synchronous cancel and must be rebuilt for report mode.
    if(!this.toggleSelection(true, true)) {
      Promise.resolve(this.onToggleSelection(true, !this.doNotAnimate))
      .then(() => this.updateContainer(true));
    }
  }

  public cleanup() {
    this.reportSelectionData = undefined;
    super.cleanup();
  }

  protected async updateContainer(forceSelection = false) {
    if(this.isReportSelection) {
      this.onUpdateContainer(true, true, true);
      return;
    }

    return super.updateContainer(forceSelection);
  }

  public toggleSelection(toggleCheckboxes = true, forceSelection = false) {
    // * while choosing messages to report, the selection survives reaching zero
    // * selected — the mode ends only via cancel or a sent report
    const ret = super.toggleSelection(toggleCheckboxes, forceSelection || this.isReportSelection);

    if(ret && !this.isSelecting) {
      this.reportSelectionData = undefined;
      this.refreshSelectionGroup();
    }

    if(ret && toggleCheckboxes) {
      for(const bubble of this.renderedBubbles()) {
        this.toggleElementCheckbox(bubble, this.isSelecting);
      }
    }

    return ret;
  }

  /** Oldest first. Album items yield the same bubble more than once. */
  private *renderedBubbles() {
    for(const fullMid of this.bubbles.getRenderedHistory('asc')) {
      if(this.bubbles.skippedMids.has(fullMid)) {
        continue;
      }

      const bubble = this.bubbles.getBubble(fullMid);
      if(bubble) {
        yield bubble;
      }
    }
  }

  public toggleElementCheckbox(bubble: HTMLElement, show: boolean) {
    if(show && !this.canSelectBubble(bubble)) return false;

    const ret = super.toggleElementCheckbox(bubble, show);
    if(ret) {
      const isGrouped = bubble.classList.contains('is-grouped');
      if(isGrouped) {
        this.bubbles.getBubbleGroupedItems(bubble).forEach((item) => this.toggleElementCheckbox(item, show));
      }

      this.scheduleBandJoins();
    }

    return ret;
  }

  protected toggleElementSelected(element: HTMLElement, isSelected: boolean) {
    super.toggleElementSelected(element, isSelected);
    this.scheduleBandJoins();
  }

  /** `is-selected` persists during fade-out, so it cannot determine which selection bands still join. */
  private scheduleBandJoins() {
    if(!this.chat.isBubbleless) {
      return;
    }

    this.runBandJoins();
  }

  private updateBandJoins() {
    const isSelected = (bubble: HTMLElement) => this.isSelecting &&
      bubble.classList.contains('is-selected') &&
      !bubble.classList.contains('backwards');

    let previous: HTMLElement | undefined, previousSelected = false;
    for(const bubble of this.renderedBubbles()) {
      if(bubble === previous) {
        continue;
      }

      const selected = isSelected(bubble);
      const joins = !!(selected && previousSelected && previous &&
        previous.closest('.bubbles-date-group') === bubble.closest('.bubbles-date-group'));
      previous?.classList.toggle('is-band-joined-below', joins);
      bubble.classList.toggle('is-band-joined-above', joins);
      previous = bubble;
      previousSelected = selected;
    }

    previous?.classList.remove('is-band-joined-below');
  }

  public toggleByElement = (bubble: HTMLElement, selected?: boolean): void | Promise<void> => {
    if(!this.canSelectBubble(bubble)) return;

    const {mid: rawMid, peerId: rawPeerId} = bubble.dataset;
    if(rawMid === undefined || rawPeerId === undefined) return;
    const mid = +rawMid;
    const peerId = rawPeerId.toPeerId();

    const isGrouped = bubble.classList.contains('is-grouped');
    if(isGrouped) {
      if(selected !== undefined && setAlbumItemsSelection({
        album: bubble,
        selected,
        getGroupedItems: (album) => this.bubbles.getBubbleGroupedItems(album),
        setElementSelection: (element, selected) => this.toggleByElement(element, selected)
      })) {
        return;
      }

      if(!this.isGroupedBubbleSelected(bubble)) {
        const set = this.selectedMids.get(peerId);
        if(set) {
          const mids = this.getMidsFromGroupContainer(bubble);
          mids.forEach(({mid}) => set.delete(mid));
        }
      }

      this.bubbles.getBubbleGroupedItems(bubble).map((item) => this.toggleByElement(item));
      return;
    }

    const isSelected = this.isMidSelected(peerId, mid);
    if(selected !== undefined && selected === isSelected) {
      return;
    }

    if(!this.toggleMid(peerId, mid)) {
      return;
    }
    this.refreshSelectionGroup();

    const isGroupedItem = bubble.classList.contains('grouped-item');
    if(isGroupedItem) {
      const groupContainer = findUpClassName(bubble, 'bubble');
      const isGroupedSelected = this.isGroupedBubbleSelected(groupContainer);
      const isGroupedMidsSelected = this.isGroupedMidsSelected(groupContainer);

      const willChange = isGroupedMidsSelected || isGroupedSelected;
      if(willChange) {
        this.toggleWithheldParts(groupContainer, isGroupedMidsSelected);
        this.updateElementSelection(groupContainer, isGroupedMidsSelected);
      }
    } else {
      this.toggleWithheldParts(bubble, this.isMidSelected(peerId, mid));
    }

    this.updateElementSelection(bubble, this.isMidSelected(peerId, mid));
  };

  /** The parts of an album that are withheld have no element: they are selected with the whole of it, as in tdesktop */
  private toggleWithheldParts(bubble: HTMLElement, selected: boolean) {
    const shown = this.getMidsFromGroupContainer(bubble);
    const {peerId, mid} = shown[0];
    const groupedId = showsWholeAlbums(this.chat.type) && (this.chat.getMessageByPeer(peerId, mid) as Message.message)?.grouped_id;
    if(!groupedId) return;

    for(const mid of apiManagerProxy.getMidsByGroupedId(groupedId)) {
      if(!shown.some((item) => item.mid === mid)) this.toggleMid(peerId, mid, !selected);
    }
  }

  public isElementShouldBeSelected(element: HTMLElement) {
    const isGrouped = element.classList.contains('is-grouped');
    return super.isElementShouldBeSelected(element) && (!isGrouped || this.isGroupedMidsSelected(element));
  }

  protected isGroupedBubbleSelected(bubble: HTMLElement) {
    const groupedCheckboxInput = this.getCheckboxInputFromElement(bubble);
    return groupedCheckboxInput?.checked;
  }

  protected getMidsFromGroupContainer(groupContainer: HTMLElement) {
    const elements = this.chat.bubbles.getBubbleGroupedItems(groupContainer);
    if(!elements.length) {
      elements.push(groupContainer);
    }

    return elements.reduce<{mid: number, peerId: PeerId}[]>((acc, element) => {
      const {mid, peerId} = element.dataset;
      if(mid !== undefined && peerId !== undefined) {
        acc.push({mid: +mid, peerId: peerId.toPeerId()});
      }
      return acc;
    }, []);
  }

  protected isGroupedMidsSelected(groupContainer: HTMLElement) {
    const mids = this.getMidsFromGroupContainer(groupContainer);
    const selectedMids = mids.filter(({peerId, mid}) => this.isMidSelected(peerId, mid));
    return mids.length === selectedMids.length;
  }

  protected getCheckboxInputFromElement(bubble: HTMLElement): HTMLInputElement | undefined {
    return bubble.classList.contains('document-container') ?
      bubble.querySelector<HTMLInputElement>('.bubble-select-checkbox > .checkbox-field-input') || undefined :
      super.getCheckboxInputFromElement(bubble);
  }

  public canSelectBubble(bubble: HTMLElement) {
    return bubble &&
      // * a service message IS selectable (it can be deleted just like a regular one) — only the
      // * bubbles that stand for no message at all are not: date separators, and the admin log,
      // * which is a read-only view whose entries live outside the message storage
      !bubble.classList.contains('is-date') &&
      this.chat.type !== ChatType.Logs &&
      // * welcome messages are templates, not the chat's messages: there is nothing to forward, and
      // * the few there are get edited and deleted one by one from their menu
      this.chat.type !== ChatType.Welcome &&
      // A long press on a News widget would start an invisible selection.
      this.chat.type !== ChatType.News &&
      // * a report is about what someone posted, and a service message is not that — tdesktop
      // * rules them out of the choose-messages flow too (HistoryItem::suggestReport)
      !(this.isReportSelection && bubble.classList.contains('service')) &&
      !bubble.classList.contains('is-outgoing') &&
      // * a message with no id on the server yet, as a bot's answer still streamed in: whatever is done to the
      // * selection names messages to the server
      !(bubble.dataset.mid && isTempId(+bubble.dataset.mid)) &&
      !bubble.classList.contains('is-error') &&
      !bubble.classList.contains('bubble-first') &&
      !bubble.classList.contains('avoid-selection') &&
      isSameMessageSelectionGroup(
        this.selectedMids,
        bubble.classList.contains('is-ephemeral')
      );
  }

  public refreshSelectionGroup() {
    const isEphemeral = getMessageSelectionGroup(this.selectedMids);

    const groups = new Map<HTMLElement, boolean>();
    for(const bubble of this.renderedBubbles()) {
      const isCompatible = isEphemeral === undefined ||
        isEphemeral === bubble.classList.contains('is-ephemeral');
      bubble.classList.toggle('selection-group-incompatible', !isCompatible);
      if(this.isSelecting) {
        this.toggleElementCheckbox(bubble, isCompatible);
      }

      const group = findUpClassName(bubble, 'bubbles-group');
      if(group) {
        groups.set(group, !!groups.get(group) || isCompatible);
      }
    }

    for(const [group, hasCompatibleBubble] of groups) {
      group.classList.toggle('selection-group-incompatible', !hasCompatibleBubble);
    }
  }

  protected onToggleSelection = async(forwards: boolean, animate: boolean) => {
    if(forwards) this.chat.themeChooser?.close();
    await this.chat.input.center(animate);
    // * the end of a selection waits longer than the start of the next one, and would take its plate away
    if(forwards !== this.isSelecting) return;

    SetTransition({
      element: this.input.chatInput,
      className: 'is-selecting',
      forwards,
      duration: animate ? 200 : 0
    });

    SetTransition({
      element: this.listenElement,
      className: 'is-selecting',
      forwards,
      duration: animate ? 200 : 0,
      onTransitionEnd: () => {
        if(!this.isSelecting) {
          this.removeSelectionContainer();
          this.selectedText = undefined;
        }
      }
    });

    if(
      this.isSelecting &&
      this.selectionContainer &&
      this.selectionContainerForReport !== !!this.isReportSelection
    ) {
      this.removeSelectionContainer();
    }

    if(this.isSelecting && !this.selectionContainer) {
      this.selectionContainerForReport = !!this.isReportSelection;
      const selectionInputWrapper = this.selectionInputWrapper = document.createElement('div');
      selectionInputWrapper.classList.add('chat-input-wrapper', 'selection-wrapper');

      const containerListenerSetter = this.containerListenerSetter = new ListenerSetter();
      const attachClickOptions: AttachClickOptions = {listenerSetter: containerListenerSetter};

      const selectionCountEl = this.selectionCountEl = document.createElement('div');
      selectionCountEl.classList.add('selection-container-count');

      let selectionContainer: HTMLElement;
      if(this.isReportSelection) {
        const cancelBtn = ButtonIcon('close selection-container-close', {ariaLabel: 'Cancel'});
        attachClickEvent(cancelBtn, () => this.cancelSelection(), attachClickOptions);

        const selectionReportBtn = this.selectionReportBtn = Button('btn-primary btn-transparent text-bold chat-input-plate-button selection-container-report');
        selectionReportBtn.append(selectionCountEl);
        attachClickEvent(selectionReportBtn, () => {
          const mids = this.getSelectedMids();
          const data = this.reportSelectionData;
          if(!mids.length || !data) {
            return;
          }

          showSelectedMessagesReport(this.chat.peerId, mids, data.option, data.text, () => {
            this.cancelSelection();
          });
        }, attachClickOptions);

        selectionContainer = this.selectionContainer = ChatInputPlate({
          class: 'selection-container',
          left: cancelBtn,
          center: selectionReportBtn
        }) as HTMLElement;
      } else {
        const countButton = Button('btn-primary btn-transparent text-bold chat-input-plate-button');
        countButton.append(selectionCountEl);
        attachClickEvent(countButton, () => this.cancelSelection(), attachClickOptions);

        const selectionDeleteBtn = this.selectionDeleteBtn = ButtonIcon('delete danger selection-container-delete', {ariaLabel: 'Delete'});
        attachClickEvent(selectionDeleteBtn, () => {
          const peerId = this.deletePeerId;
          if(peerId === undefined) {
            return;
          }

          showDeleteMessagesPopup(
            peerId,
            this.getSelectedMids(),
            this.chat.type,
            () => {
              this.cancelSelection();
            }
          );
        }, attachClickOptions);

        let rightButton: HTMLElement;
        if(this.chat.type === ChatType.Scheduled) {
          const selectionSendNowBtn = this.selectionSendNowBtn = ButtonIcon('send2 selection-container-send', {ariaLabel: 'MessageScheduleSend'});
          rightButton = selectionSendNowBtn;
          attachClickEvent(selectionSendNowBtn, () => {
            const mids = this.selectedMids.get(this.chat.peerId);
            if(!mids) return;
            showSendNowPopup(this.chat.peerId, [...mids], () => {
              this.cancelSelection();
            });
          }, attachClickOptions);
        } else {
          const selectionForwardBtn = this.selectionForwardBtn = ButtonIcon('forward selection-container-forward', {ariaLabel: 'Forward'});
          rightButton = selectionForwardBtn;
          attachClickEvent(selectionForwardBtn, () => {
            const obj: {[fromPeerId: PeerId]: number[]} = {};
            for(const [fromPeerId, mids] of this.selectedMids) {
              obj[fromPeerId] = Array.from(mids).sort((a, b) => a - b);
            }

            hotReloadGuard.showForwardPopup(obj, () => {
              this.cancelSelection();
            });
          }, attachClickOptions);
        }

        selectionContainer = this.selectionContainer = ChatInputPlate({
          class: 'selection-container',
          left: selectionDeleteBtn,
          center: countButton,
          right: rightButton
        }) as HTMLElement;
      }

      selectionInputWrapper.style.opacity = '0';
      selectionInputWrapper.append(selectionContainer);
      this.input.inputContainer.append(selectionInputWrapper);

      void selectionInputWrapper.offsetLeft;
      selectionInputWrapper.style.opacity = '';
    }
  };

  protected onUpdateContainer = (cantForward: boolean, cantDelete: boolean, cantSend: boolean) => {
    if(!this.selectionCountEl) {
      return;
    }

    const length = this.length();
    if(this.selectionContainerForReport) {
      replaceContent(
        this.selectionCountEl,
        length ? i18n('Report2MessagesCount', [length]) : i18n('Chat.Menu.SelectMessages')
      );
    } else {
      replaceContent(this.selectionCountEl, i18n('messages', [length]));
    }

    this.selectionSendNowBtn?.toggleAttribute('disabled', cantSend);
    this.selectionForwardBtn?.toggleAttribute('disabled', cantForward);
    this.selectionDeleteBtn?.toggleAttribute('disabled', cantDelete || this.deletePeerId === undefined);
    this.selectionReportBtn?.toggleAttribute('disabled', !length);
  };

  private removeSelectionContainer() {
    this.containerListenerSetter?.removeAll();
    this.containerListenerSetter = null;
    this.selectionInputWrapper?.remove();
    this.selectionInputWrapper =
      this.selectionContainer =
      this.selectionCountEl =
      this.selectionSendNowBtn =
      this.selectionForwardBtn =
      this.selectionDeleteBtn =
      this.selectionReportBtn =
      null;
    this.selectionContainerForReport = undefined;
  }

  protected onCancelSelection = async() => {
    this.reportSelectionData = undefined;
  };
}

if(import.meta.hot) {
  import.meta.hot.accept();
  hotHostsBy(import.meta.hot, '.chat.active', ChatSelection, {own: true});
}
