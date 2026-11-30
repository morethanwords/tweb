import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import whichChild from '@helpers/dom/whichChild';
import createListGlide from '@helpers/dom/createListGlide';
import findUpClassName from '@helpers/dom/findUpClassName';
import replaceContent from '@helpers/dom/replaceContent';
import {fastRaf} from '@helpers/schedulers';
import SortedList, {SortedElementBase} from '@helpers/sortedList';
import {AppDialogsManager} from '@lib/appDialogsManager';
import {DialogDom, DialogElementSize, DIALOG_AVATAR_SIZES} from '@components/dialogElement';
import {GROUP_CALL_PARTICIPANT_MUTED_STATE, getColorByMutedState, getGroupCallParticipantMutedState} from '.';
import GroupCallParticipantMutedIcon from '@components/groupCall/participantMutedIcon';
import GroupCallAvatarBlobs from '@components/groupCall/avatarBlobs';
import GroupCallParticipantStatusElement from '@components/groupCall/participantStatus';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import type {GroupCallPendingInvite} from '@lib/calls/pendingInvites';
import type {GroupCallParticipant} from '@layer';
import type LazyLoadQueue from '@components/lazyLoadQueue';
import {MiddlewareHelper, getMiddleware} from '@helpers/middleware';
import liteMode from '@helpers/liteMode';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {i18n} from '@lib/langPack';
import Icon from '@components/icon';
import {getPendingInviteSortIndex, getPendingInviteStatusLangKey} from '@components/groupCall/pendingInvites';

interface SortedParticipant extends SortedElementBase<PeerId> {
  dom: DialogDom,
  middlewareHelper: MiddlewareHelper,
  // * a participant's row: their microphone and what they are doing
  mutedIcon?: GroupCallParticipantMutedIcon,
  status?: GroupCallParticipantStatusElement,
  blobs?: GroupCallAvatarBlobs,
  // * an invitation's row (tdesktop's Invited / Calling): a still icon and its status, nothing to act on
  pending?: {
    icon: HTMLElement,
    status: HTMLElement,
    shown?: boolean
  }
}

type PendingRow = {invite: GroupCallPendingInvite, order: number};

export default class GroupCallParticipantsList extends SortedList<SortedParticipant> {
  public list: HTMLUListElement;

  protected lazyLoadQueue: LazyLoadQueue;
  protected avatarSize: DialogElementSize = 'abitbigger';
  protected rippleEnabled = true;
  protected autonomous = true;
  protected createChatListOptions: Parameters<AppDialogsManager['createChatList']>[0] = {/* new: true,  */dialogSize: 72};
  private liveElements = new Set<SortedParticipant>();
  // rows slide to their new places, as the chat list's do
  private glide: ReturnType<typeof createListGlide>;
  private destroyed = false;
  private generation = 0;
  private participants = new Map<PeerId, GroupCallParticipant>();
  // * the invitations the instance reported last, but for whoever got a participant's row since
  private pendingInvites = new Map<PeerId, PendingRow>();
  // * what the instance reported last, to show again for whoever leaves
  private lastInvites: readonly GroupCallPendingInvite[] = [];

  constructor(private instance: GroupCallInstance) {
    super({
      getIndex: async(element) => {
        if(element.pending) {
          // * one gone from the list keeps where it was until its row goes
          const row = this.pendingInvites.get(element.id);
          return row ? getPendingInviteSortIndex(row.order) : element.index;
        }

        return (await this.getParticipant(element.id)).date;
      },
      onDelete: (element) => {
        this.glide.mutate(() => element.dom.listEl.remove());
        this.onElementDestroy(element);
      },
      onUpdate: async(element) => {
        if(element.pending) {
          this.updatePendingRow(element);
          return;
        }

        const generation = this.generation;
        try {
          const participant = await this.getParticipant(element.id);
          if(this.destroyed || this.generation !== generation || this.get(element.id) !== element) return;

          const speaking = this.instance.isSpeaking(element.id);
          const state = getGroupCallParticipantMutedState(participant, speaking);
          // On the e2e chain but absent from the SFU roster: has the call key,
          // isn't connected to the media. See conferenceMembership.ts.
          const withAccess = this.instance.isMemberWithAccess(element.id);

          element.dom.listEl.classList.toggle('is-with-access', withAccess);
          element.mutedIcon.setState(state);
          element.status.setState(state, participant, withAccess);
          this.updateBlobs(element, speaking, state);
        } catch(err) {
          if(!this.destroyed && this.generation === generation && this.get(element.id) === element) {
            console.error('group call participant row update failed', err);
          }
        }
      },
      onSort: (element, idx) => {
        const {listEl} = element.dom;
        const prevPos = listEl.parentElement === this.list ? whichChild(listEl) : -1;
        if(prevPos !== idx) {
          this.glide.mutate(() => positionElementByIndex(listEl, this.list, idx, prevPos));
        }
      },
      onElementCreate: (base) => {
        const middlewareHelper = getMiddleware();
        const {dom} = hotReloadGuard.appDialogsManager.addDialogNew({
          peerId: base.id,
          container: false,
          avatarSize: this.avatarSize,
          autonomous: this.autonomous,
          meAsSaved: false,
          rippleEnabled: this.rippleEnabled,
          accountNumber: this.instance.accountNumber,
          wrapOptions: {
            lazyLoadQueue: this.lazyLoadQueue,
            middleware: middlewareHelper.get()
          }
        });

        const className = 'group-call-participant';
        dom.listEl.classList.add(className);
        (base as SortedParticipant).middlewareHelper = middlewareHelper;
        (base as SortedParticipant).dom = dom;
        this.liveElements.add(base as SortedParticipant);

        if(this.isPendingInvite(base.id)) {
          const status = document.createElement('span');
          status.classList.add('group-call-participant-status-container', 'is-pending');
          replaceContent(dom.lastMessageSpan, status);
          dom.listEl.classList.add('is-pending');
          (base as SortedParticipant).pending = {icon: undefined, status};
          return base as SortedParticipant;
        }

        const mutedIcon = new GroupCallParticipantMutedIcon(true);
        const status = new GroupCallParticipantStatusElement(['presentation', 'video']);
        replaceContent(dom.lastMessageSpan, status.container);
        dom.listEl.append(mutedIcon.container);
        (base as SortedParticipant).mutedIcon = mutedIcon;
        (base as SortedParticipant).status = status;

        /* instance.getParticipantByPeerId(base.id).then((participant) => {
          const mutedState = getGroupCallParticipantMutedState(participant);

          mutedIcon.setState(mutedState);
          status.setState(mutedState, participant);
        }); */

        return base as SortedParticipant;
      },
      updateElementWith: fastRaf
    });

    this.list = hotReloadGuard.appDialogsManager.createChatList(this.createChatListOptions);
    this.glide = createListGlide(this.list, {
      movingClassName: 'is-moving',
      liftedClassName: 'is-lifted',
      getViewport: () => findUpClassName(this.list, 'scrollable')
    });
  }

  /** The participant a row shows from now on, handed in with its update. */
  public setParticipant(peerId: PeerId, participant: GroupCallParticipant) {
    this.participants.set(peerId, participant);
    // * a participant now: whatever the invitation said is over
    this.pendingInvites.delete(peerId);
  }

  /**
   * The membership goes at once, only the row's DOM waits for its frame: an invitation made in
   * between is not turned away for someone who has left. And whoever left may have one to show.
   */
  public delete(peerId: PeerId, noScheduler?: boolean) {
    const wasPending = this.isPendingRow(peerId);
    const deleted = super.delete(peerId, noScheduler);
    if(deleted && !wasPending) {
      this.participants.delete(peerId);
      if(!this.destroyed && this.lastInvites.some((invite) => invite.peerId === peerId)) {
        this.setPendingInvites(this.lastInvites).catch((err) => console.error('group call pending invite rows failed', err));
      }
    }

    return deleted;
  }

  private isPendingInvite(peerId: PeerId) {
    return this.pendingInvites.has(peerId) && !this.participants.has(peerId);
  }

  /** The row is an invitation's, not a participant's */
  public isPendingRow(peerId: PeerId) {
    return !!this.get(peerId)?.pending;
  }

  /**
   * Show the invitations the instance has (getPendingInvites): a row each, after everyone in the call,
   * in the order they were made. Nobody with a participant's row gets one, and a row whose invitation
   * is gone goes. Resolves once the new rows are in place.
   */
  public setPendingInvites(invites: readonly GroupCallPendingInvite[]): Promise<void> {
    if(this.destroyed) return Promise.resolve();
    this.lastInvites = invites;
    const previous = this.pendingInvites;
    const next = new Map<PeerId, PendingRow>();
    invites.forEach((invite) => {
      const {peerId} = invite;
      const element = this.get(peerId);
      if(next.has(peerId) || this.participants.has(peerId) || (element && !element.pending)) return;
      next.set(peerId, {invite, order: next.size});
    });
    this.pendingInvites = next;

    previous.forEach((_, peerId) => {
      if(!next.has(peerId) && this.isPendingRow(peerId)) this.delete(peerId);
    });

    const placed: MaybePromise<void>[] = [];
    next.forEach((row, peerId) => {
      if(!this.has(peerId)) {
        placed.push(this.add(peerId));
        return;
      }

      const was = previous.get(peerId);
      if(!was || was.order !== row.order || was.invite.calling !== row.invite.calling) {
        placed.push(this.update(peerId));
      }
    });

    return Promise.all(placed).then(() => {});
  }

  private updatePendingRow(element: SortedParticipant) {
    const row = this.pendingInvites.get(element.id);
    if(!row || this.destroyed) return;
    const {pending} = element;
    const {calling} = row.invite;
    if(pending.shown === calling) return;
    pending.shown = calling;

    const className = 'group-call-participant-pending-icon';
    const icon = Icon(calling ? 'phone' : 'adduser', className);
    icon.setAttribute('aria-hidden', 'true');
    if(pending.icon) pending.icon.replaceWith(icon);
    else element.dom.listEl.append(icon);
    pending.icon = icon;
    pending.status.replaceChildren(i18n(getPendingInviteStatusLangKey(row.invite)));
  }

  // Reading a row's participant from the instance copies the whole roster out of the worker: a
  // speaking change, which comes several times a second, re-renders the row from the one it has.
  private getParticipant(peerId: PeerId) {
    return this.participants.get(peerId) ?? this.instance.getParticipantRow(peerId);
  }

  /** Rows come and go without sliding until the returned callback: the list's first fill. */
  public blockGlide() {
    return this.glide.block();
  }

  // Speaking changes only a row's icon colour and status line: re-render it
  // without re-sorting the list.
  public refreshState(peerId: PeerId) {
    const element = this.get(peerId);
    if(element && !this.destroyed) {
      this.onUpdate(element);
    }
  }

  // Someone muted for us still speaks: their waves go red, as on macOS.
  private updateBlobs(element: SortedParticipant, speaking: boolean, state: GROUP_CALL_PARTICIPANT_MUTED_STATE) {
    const states = GROUP_CALL_PARTICIPANT_MUTED_STATE;
    const shown = speaking && (state === states.SPEAKING || state === states.MUTED_FOR_ME);
    let {blobs} = element;
    if(!blobs) {
      // * nor any canvas for waves that would not show
      if(!shown || !liteMode.isAvailable('motion')) {
        return;
      }

      // made on the first word and dropped with the last wave: most rows never need a canvas
      const avatar = element.dom.avatarEl.node;
      const created = blobs = element.blobs = new GroupCallAvatarBlobs({
        avatar,
        radius: DIALOG_AVATAR_SIZES[this.avatarSize] / 2,
        readLevel: () => this.instance.getAudioLevel(element.id),
        onGone: () => {
          if(element.blobs === created) {
            element.blobs = undefined;
            created.destroy();
            created.canvas.remove();
          }
        }
      });
      avatar.before(blobs.canvas);
    }

    if(shown) {
      blobs.setColor(getColorByMutedState(state));
    }

    blobs.setHidden(!shown);
  }

  public destroy() {
    if(this.destroyed) return;
    this.destroyed = true;
    ++this.generation;
    const elements = Array.from(this.liveElements);
    super.clear();
    elements.forEach((element) => {
      element.dom.listEl.remove();
      this.onElementDestroy(element);
    });
  }

  protected onElementDestroy(element: SortedParticipant) {
    if(!this.liveElements.delete(element)) return;
    element.mutedIcon?.destroy();
    element.blobs?.destroy();
    element.middlewareHelper.destroy();
  }
}
