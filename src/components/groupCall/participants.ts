import {GROUP_CALL_POPUP_KIND} from '.';
import {getOverlayRoot} from '@helpers/appWindow';
import createContextMenu from '@helpers/dom/createContextMenu';
import findUpClassName from '@helpers/dom/findUpClassName';
import {addFullScreenListener, isFullScreen} from '@helpers/dom/fullScreen';
import ListenerSetter from '@helpers/listenerSetter';
import safeAssign from '@helpers/object/safeAssign';
import positionMenu from '@helpers/positionMenu';
import ScrollableLoader from '@helpers/scrollableLoader';
import {GroupCallParticipant} from '@layer';
import {AppManagers} from '@lib/managers';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import type {GroupCallPendingInvite} from '@lib/calls/pendingInvites';
import rootScope from '@lib/rootScope';
import {
  ButtonMenuItemOptionsVerifiable
} from '@components/buttonMenu';
import confirmationPopup from '@components/confirmationPopup';
import PeerTitle from '@components/peerTitle';
import PopupElement from '@components/popups/indexTsx';
import Scrollable from '@components/scrollable';
import GroupCallParticipantsList from '@components/groupCall/participantsList';
import createGroupCallParticipantsSection, {GroupCallParticipantsActions} from '@components/groupCall/participantsSection';
import {getMiddleware} from '@helpers/middleware';
import type GroupCallVideoGrid from '@components/groupCall/videoGrid';
import type {GroupCallVideoTileType} from '@components/groupCall/videoTile';
import {toastNew} from '@components/toast';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {showCallAccount} from '@lib/calls/callAccount';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {Accessor} from 'solid-js';

export class GroupCallParticipantContextMenu {
  private buttons: ButtonMenuItemOptionsVerifiable[];
  private chatId: ChatId;
  private targetPeerId: PeerId;
  private participant: GroupCallParticipant;
  // * the row is an invitation's: nobody in the call to act on, only the invitation itself
  private pendingInvite: GroupCallPendingInvite;
  private instance: GroupCallInstance;
  private videoGrid: GroupCallVideoGrid;
  private canManageCall: boolean;
  private canRemove: boolean;
  // * which items the menu last put up shows, and what it was opened on (a row, or a video tile)
  private shownItems: string;
  private openedOn: HTMLElement;
  private managers: AppManagers;
  private listenerSetter = new ListenerSetter();
  private contextMenus: ReturnType<typeof createContextMenu>[];
  private destroyed = false;
  private openGeneration = 0;
  private removeParentCleanup: () => void;

  /**
   * tdesktop's members context menu (calls_group_members.cpp, createRowContextMenu), opened on a
   * row of the list and on a video tile alike.
   */
  constructor(options: {
    listenerSetter: ListenerSetter,
    onContextElement: HTMLElement | HTMLElement[],
    managers: AppManagers,
    instance: GroupCallInstance,
    videoGrid?: GroupCallVideoGrid
  }) {
    // * what a participant's row offers; an invitation's has only its profile and the invitation's own
    const isParticipant = () => !this.pendingInvite;
    const isSelf = () => isParticipant() && !!this.participant.pFlags.self;
    // muted by an admin, as opposed to by themselves
    const isForceMuted = () => !!this.participant.pFlags.muted && !this.participant.pFlags.can_self_unmute;
    const isMutedForMe = () => !!this.participant.pFlags.muted_by_you;
    const getTile = (type: GroupCallVideoTileType) => this.videoGrid?.getPeerTiles(this.targetPeerId)?.get(type);
    // a lone video has nothing to be pinned over
    const canPin = (type: GroupCallVideoTileType, pinned: boolean) => {
      const tile = isParticipant() && getTile(type);
      return !!tile && this.videoGrid.count > 1 && (this.videoGrid.pinnedTile === tile) === pinned;
    };
    // * as the item says, if it still applies: an update that moved the pin (their screen pinned over their camera)
    // * leaves the menu up until it has read them again. A pinned video lets go whatever else is left in the grid
    const setPinned = (type: GroupCallVideoTileType, pin: boolean) => {
      if(pin ? !canPin(type, false) : !getTile(type) || this.videoGrid.pinnedTile !== getTile(type)) return;
      if(pin) this.instance.pinSource(getTile(type).source);
      else this.instance.unpinAll();
    };

    this.buttons = [{
      // * a conference's invitation: tdesktop's stop ringing and cancel invite (calls_group_members.cpp:1491)
      icon: 'close',
      text: 'VoiceChat.StopCalling',
      verify: () => !!this.pendingInvite?.canStopCalling,
      onClick: () => this.cancelInvite(false)
    }, {
      icon: 'delete',
      className: 'danger',
      text: 'VoiceChat.DiscardInvite',
      verify: () => !!this.pendingInvite?.canDiscard,
      onClick: () => this.cancelInvite(true)
    }, {
      icon: 'pin',
      text: 'VoiceChat.PinVideo',
      verify: () => canPin('video', false),
      onClick: () => setPinned('video', true)
    }, {
      icon: 'unpin',
      text: 'VoiceChat.UnpinVideo',
      verify: () => canPin('video', true),
      onClick: () => setPinned('video', false)
    }, {
      icon: 'pin',
      text: 'VoiceChat.PinScreencast',
      verify: () => canPin('presentation', false),
      onClick: () => setPinned('presentation', true)
    }, {
      icon: 'unpin',
      text: 'VoiceChat.UnpinScreencast',
      verify: () => canPin('presentation', true),
      onClick: () => setPinned('presentation', false)
    }, {
      // whichever applies first: an admin lets the muted speak, anyone can undo their own mute,
      // an admin mutes for everyone, anyone else for themselves
      icon: 'user_allow_speak',
      text: 'VoiceChat.UnmutePeer',
      verify: () => isParticipant() && !isSelf() && this.canManageCall && isForceMuted(),
      onClick: () => this.toggleParticipantMuted(false)
    }, {
      icon: 'gc_microphone',
      text: 'VoiceChat.UnmuteForMe',
      verify: () => isParticipant() && !isSelf() && !(this.canManageCall && isForceMuted()) && isMutedForMe(),
      onClick: () => this.toggleParticipantMuted(false)
    }, {
      icon: 'gc_microphoneoff',
      text: 'VoiceChat.MutePeer',
      verify: () => isParticipant() && !isSelf() && this.canManageCall && !isForceMuted() && !isMutedForMe(),
      onClick: () => this.toggleParticipantMuted(true)
    }, {
      icon: 'gc_microphoneoff',
      text: 'VoiceChat.MuteForMe',
      verify: () => isParticipant() && !isSelf() && !this.canManageCall && !isMutedForMe(),
      onClick: () => this.toggleParticipantMuted(true)
    }, {
      icon: 'hand',
      text: 'VoiceChat.CancelSpeakRequest',
      verify: () => isSelf() && this.participant.raise_hand_rating !== undefined,
      onClick: () => this.cancelRaiseHand()
    }, {
      icon: 'user',
      text: 'VoiceChat.OpenProfile',
      verify: () => !isSelf(),
      onClick: () => this.openPeer(true)
    }, {
      icon: 'message',
      text: 'SendMessage',
      verify: () => !isSelf() && this.targetPeerId.isUser(),
      onClick: () => this.openPeer(false)
    }, {
      icon: 'deleteuser',
      className: 'danger',
      text: 'VoiceChat.RemovePeer',
      verify: () => isParticipant() && !isSelf() && this.canRemove,
      onClick: () => {
        void this.removeParticipant();
      }
    }];

    // * the items the menu shows, chosen as createContextMenu chose them: an update of its participant that changes
    // * none of them - a roster poll saves every row again, a speaker's activity comes often - leaves the menu open
    const getShownItems = () => this.buttons.map((button) => !!button.verify()).join();
    // * a menu opened on a video tile goes with the tile: their video turned off, they are still in the call
    const isOpenerGone = () => {
      const opener = this.openedOn;
      if(!opener?.classList.contains('group-call-video-tile')) return false;
      const tiles = this.videoGrid?.getPeerTiles(this.targetPeerId);
      return !tiles || ![...tiles.values()].some((tile) => tile.element === opener);
    };

    const {listenerSetter} = this;
    this.removeParentCleanup = options.listenerSetter.addCleanup(() => this.destroy());
    this.managers = options.managers;
    this.instance = options.instance;
    this.videoGrid = options.videoGrid;
    this.chatId = this.instance.chatId;

    const elements = Array.isArray(options.onContextElement) ? options.onContextElement : [options.onContextElement];
    this.contextMenus = elements.map((listenTo) => createContextMenu({
      buttons: this.buttons,
      listenTo,
      listenerSetter,
      // a row of the list, or a video tile: both carry the participant's peer id
      findElement: (e) => findUpClassName(e.target, 'group-call-participant') || findUpClassName(e.target, 'group-call-video-tile'),
      resolveAppendTo: () => isFullScreen() ?
        PopupElement.getPopups(GROUP_CALL_POPUP_KIND)[0]?.container ?? getOverlayRoot() :
        getOverlayRoot(),
      onOpen: async(_e, target) => {
        const generation = ++this.openGeneration;
        // * what an earlier opening read: not what this one will show
        this.participant = undefined;
        const peerId = target.dataset.peerId.toPeerId();
        this.pendingInvite = undefined;
        // * an invitation's row: no participant to read, the instance has the invitation
        const pendingInvite = this.getPendingInvite(peerId);
        if(pendingInvite) {
          this.targetPeerId = peerId;
          this.pendingInvite = pendingInvite;
          this.canManageCall = this.canRemove = false;
          return;
        }

        // A chain-only member has no SFU participant behind them, so every
        // action here (mute, mute-for-me, kick) would address a row the server
        // doesn't know about. tdesktop keeps these rows inert too
        // (calls_group_members_row.cpp:747).
        if(this.instance.isMemberWithAccess(peerId)) {
          return false;
        }
        this.targetPeerId = peerId;

        const participant = await this.instance.getParticipantByPeerId(peerId);
        if(!this.isOpeningCurrent(generation)) return false;
        if(!participant) return false;

        if(!await this.readRights(peerId, generation)) return false;
        this.targetPeerId = peerId;
        this.participant = participant;
        this.shownItems = getShownItems();
        this.openedOn = target;
      },
      onElementReady: (element) => {
        element.classList.add('group-call-participant-menu', 'night');
      },
      position: (e, element) => {
        positionMenu('touches' in e ? e.touches[0] : e, element, 'right');
      },
      reopenOnTrigger: true,
      cancelOnOpenFalse: true
    }));

    listenerSetter.add(rootScope)('group_call_participant', ({groupCallId, participant}) => {
      if(this.instance.id !== groupCallId || this.targetPeerId !== getPeerId(participant.peer)) {
        return;
      }

      // * one still on its way to open goes, as before - what it is to show is not known yet - and so does one of a
      // * participant gone. With none up there is nothing to look at
      const shown = this.contextMenus.some((contextMenu) => contextMenu.isOpen);
      if(!shown || !this.participant || participant.pFlags.left) {
        this.closeContextMenu();
        return;
      }

      this.participant = participant;
      const generation = this.openGeneration;
      // * with what one may do to them read again, as an update that closed the menu used to have it read on the next
      // * opening - and so once the update's other listeners are done: the video grid makes or takes away the
      // * participant's tiles, which the pin items follow, in its own
      this.readRights(this.targetPeerId, generation).then((current) => {
        if(current && (getShownItems() !== this.shownItems || isOpenerGone())) {
          this.closeContextMenu();
        }
      }, () => {
        // * what one may do to them is not known now: the menu goes, as it did on any update
        if(this.isOpeningCurrent(generation)) this.closeContextMenu();
      });
    });

    // * the invitation the menu is for has changed (stopped ringing, gone, or they are in the call)
    listenerSetter.add(this.instance)('pendingInvites', () => {
      const shown = this.pendingInvite;
      if(!shown) return;
      const current = this.getPendingInvite(this.targetPeerId);
      if(
        !current ||
        current.canStopCalling !== shown.canStopCalling ||
        current.canDiscard !== shown.canDiscard
      ) {
        this.closeContextMenu();
      }
    });

    listenerSetter.add(this.instance)('membersWithAccess', ({current}) => {
      if(this.targetPeerId !== undefined && current.includes(this.targetPeerId)) {
        this.closeContextMenu();
      }
    });

    addFullScreenListener(document.body, () => {
      this.closeContextMenu();
    }, listenerSetter);
  }

  private getPendingInvite(peerId: PeerId) {
    return this.instance.getPendingInvites().find((invite) => invite.peerId === peerId);
  }

  private cancelInvite(discard: boolean) {
    const peerId = this.targetPeerId;
    const {instance} = this;
    const promise = discard ? instance.discardInvite(peerId) : instance.stopCallingInvite(peerId);
    return promise.catch((err) => {
      if(this.destroyed) return;
      console.error('cancel group call invite failed', err);
      toastNew({langPackKey: 'Error.AnError'});
    });
  }

  private isConferenceCreator() {
    const {groupCall} = this.instance;
    return groupCall?._ === 'groupCall' && !!groupCall.pFlags.creator;
  }

  /** A conference has no chat behind it: there its creator runs the call (tdesktop canManage). */
  private async canManage() {
    if(this.instance.e2e) {
      return this.isConferenceCreator();
    }

    return this.managers.appChatsManager.hasRights(this.chatId, 'manage_call');
  }

  private async canRemoveParticipant(peerId: PeerId) {
    if(this.instance.e2e) {
      return peerId.isUser() && this.isConferenceCreator();
    }

    // the chat speaking as itself is not someone to remove from it
    return peerId !== this.chatId.toPeerId(true) && this.managers.appChatsManager.hasRights(this.chatId, 'ban_users');
  }

  private closeContextMenu() {
    ++this.openGeneration;
    this.contextMenus.forEach((contextMenu) => contextMenu.close());
  }

  /**
   * Their profile, or the chat with them - on the call's account; the call carries on behind its plate
   * either way.
   */
  private async openPeer(profile: boolean) {
    const peerId = this.targetPeerId;
    PopupElement.getPopups(GROUP_CALL_POPUP_KIND)[0]?.hide();

    if(!await showCallAccount(this.instance.accountNumber)) {
      return;
    }

    const opened = hotReloadGuard.appImManager.setInnerPeer({peerId});
    if(profile) {
      void Promise.resolve(opened).then(() => {
        hotReloadGuard.appSidebarRight.toggleSidebar(true);
      }).catch((err) => {
        console.error('open group call participant profile failed', err);
      });
    }
  }

  private cancelRaiseHand() {
    return this.instance.changeRaiseHand(false).catch((err) => {
      if(this.destroyed) return;
      console.error('lower group call hand failed', err);
      toastNew({langPackKey: 'Error.AnError'});
    });
  }

  private toggleParticipantMuted = (muted: boolean) => {
    return this.instance.editParticipant(this.participant, {
      muted
    }).catch((err) => {
      if(this.destroyed) return;
      console.error('edit group call participant failed', err);
      toastNew({langPackKey: 'Error.AnError'});
    });
  };

  private async removeParticipant(): Promise<void> {
    const managers = bindManagersToSession(this.managers);
    const {chatId, instance} = this;
    const peerId = this.targetPeerId;
    const generation = this.openGeneration;
    const isConference = !!instance.e2e;
    let isBroadcast: boolean;
    try {
      isBroadcast = !isConference && await managers.appChatsManager.isBroadcast(chatId);
    } catch(err) {
      if(this.isOpeningCurrent(generation)) {
        console.error('load remove-participant confirmation failed', err);
        toastNew({langPackKey: 'Error.AnError'});
      }
      return;
    }
    if(!this.isOpeningCurrent(generation)) return;

    try {
      const {accountNumber} = instance;
      await confirmationPopup({
        peerId,
        accountNumber,
        title: new PeerTitle({peerId, accountNumber}).element,
        descriptionLangKey: isConference ?
          'VoiceChat.RemovePeer.Confirm.Call' :
          (isBroadcast ? 'VoiceChat.RemovePeer.Confirm.Channel' : 'VoiceChat.RemovePeer.Confirm'),
        descriptionLangArgs: [new PeerTitle({peerId, accountNumber}).element],
        button: {
          langKey: 'VoiceChat.RemovePeer.Confirm.OK',
          isDanger: true
        }
      });
    } catch(err) {
      // Rejection is the confirmation popup's ordinary cancel path.
      return;
    }

    try {
      if(isConference) {
        await instance.kickConferenceParticipant(peerId);
      } else {
        await managers.appChatsManager.kickFromChat(chatId, peerId);
      }
    } catch(err) {
      if(this.destroyed) return;
      console.error('remove group call participant failed', err);
      toastNew({langPackKey: 'Error.AnError'});
    }
  }

  // * whether the menu's opening `generation` still stands: nothing opened since, nothing destroyed
  private isOpeningCurrent(generation: number) {
    return !this.destroyed && this.openGeneration === generation;
  }

  // * what one may do to the participant, read for the menu while its opening `generation` stands; whether it did
  private async readRights(peerId: PeerId, generation: number) {
    const [canManageCall, canRemove] = await Promise.all([this.canManage(), this.canRemoveParticipant(peerId)]);
    if(!this.isOpeningCurrent(generation)) return false;
    this.canManageCall = canManageCall;
    this.canRemove = canRemove;
    return true;
  }

  public destroy() {
    if(this.destroyed) return;
    this.destroyed = true;
    ++this.openGeneration;
    this.contextMenus.forEach((contextMenu) => contextMenu.destroy());
    this.removeParentCleanup();
    this.listenerSetter.removeAll();
  }
};

export default class GroupCallParticipantsElement {
  private container: HTMLDivElement;
  private sortedList: GroupCallParticipantsList;
  private instance: GroupCallInstance;
  private listenerSetter: ListenerSetter;
  private contextMenu: GroupCallParticipantContextMenu;
  private managers: AppManagers;
  private scrollable: Scrollable;
  private destroyed = false;
  private instanceGeneration = 0;
  private rowMutationGeneration = 0;
  private rowMutationGenerations = new Map<PeerId, number>();
  private releaseSpeaking: () => void;
  private middlewareHelper = getMiddleware();

  constructor(options: {
    appendTo: HTMLElement,
    instance: GroupCallInstance,
    listenerSetter: ListenerSetter,
    managers: AppManagers,
    videoList?: HTMLElement,
    videoGrid?: GroupCallVideoGrid,
    /** What grows the call, under its last participant. */
    actions?: Accessor<GroupCallParticipantsActions | undefined>
  }) {
    safeAssign(this, options);

    const className = 'group-call-participants';

    const scrollable = this.scrollable = new Scrollable(undefined);
    scrollable.container.classList.add(className + '-scrollable');
    // `scrolled-start` drives the fade at the top edge
    scrollable.attachBorderListeners();

    const container = this.container = document.createElement('div');
    container.classList.add(className);

    const sortedList = this.sortedList = new GroupCallParticipantsList(this.instance);

    const {instance, listenerSetter} = this;
    // the rows, and the video tiles wherever the grid has put them
    this.contextMenu = new GroupCallParticipantContextMenu({
      ...options,
      onContextElement: [sortedList.list, options.videoGrid?.stage, options.videoGrid?.list].filter(Boolean),
      listenerSetter,
      instance
    });

    // the video grid's tiles for this column sit above the rows and scroll with them
    if(options.videoList) {
      scrollable.append(options.videoList);
    }

    scrollable.append(createGroupCallParticipantsSection({
      list: sortedList.list,
      actions: options.actions,
      middleware: this.middlewareHelper.get()
    }));
    container.append(scrollable.container);

    options.appendTo.append(container);

    listenerSetter.add(rootScope)('group_call_participant', ({groupCallId, participant}) => {
      if(this.instance.id === groupCallId) {
        this.updateParticipant(participant);
      }
    });

    // * the invitations, after the participants and the chain-only members
    listenerSetter.add(instance)('pendingInvites', () => {
      this.refreshPendingInvites();
    });

    listenerSetter.add(instance)('speaking', ({peerId}) => {
      if(!this.destroyed) {
        this.sortedList.refreshState(peerId);
      }
    });
    // Audio levels are only sampled while the list is on screen.
    this.releaseSpeaking = instance.watchSpeaking();

    // Members that the e2e blockchain authorises but the SFU roster omits. They
    // hold the current call key, so they get a row like anyone else — see
    // `@lib/calls/e2e/conferenceMembership`.
    listenerSetter.add(instance)('membersWithAccess', ({current, previous, reassert}) => {
      const currentSet = new Set(current);
      const previousSet = new Set(previous);
      // A peer leaving the set either joined the SFU for real (a live row takes
      // over) or was removed from the chain (nothing left to show) — refreshRow
      // resolves which by re-reading the participant. A change re-reads only the
      // peers it moves: one read crosses to the worker, and the rows of a roster
      // come in one at a time.
      previous.filter((peerId) => !currentSet.has(peerId)).forEach((peerId) => {
        this.refreshRow(peerId);
      });
      current.filter((peerId) => reassert || !previousSet.has(peerId)).forEach((peerId) => this.refreshRow(peerId));
    });

    const scrollableLoader = new ScrollableLoader({
      scrollable,
      getPromise: () => {
        return this.managers.appGroupCallsManager.getGroupCallParticipants(this.instance.id).then(({participants, isEnd}) => {
          if(this.destroyed) return true;
          participants.forEach((participant) => {
            this.updateParticipant(participant);
          });

          return isEnd;
        });
      }
    });

    void this.setInstance(instance);
  }

  // Re-render one row from whatever the instance currently knows about the peer
  // (a real SFU participant, a chain-only member, our stand-in, or neither). Reading the
  // participant crosses the manager proxy, so swallow a transient failure
  // rather than dropping the row — or leaking an unhandled rejection.
  private async refreshRow(peerId: PeerId): Promise<void> {
    if(this.destroyed) return;
    const instance = this.instance;
    const generation = this.instanceGeneration;
    try {
      const participant = await instance.getParticipantRow(peerId);
      if(this.destroyed || this.instance !== instance || this.instanceGeneration !== generation) return;
      if(participant) {
        await this.updateParticipant(participant);
      } else if(this.sortedList.has(peerId) && !this.sortedList.isPendingRow(peerId)) {
        this.sortedList.delete(peerId);
      }
    } catch(err) {
      if(!this.destroyed && this.instance === instance && this.instanceGeneration === generation) {
        console.error('refresh group call participant row failed', err);
      }
    }
  }

  /** The instance's invitations as rows, once more: they changed, or the list is filled anew */
  private refreshPendingInvites(): Promise<void> {
    if(this.destroyed) return Promise.resolve();
    try {
      return this.sortedList.setPendingInvites(this.instance.getPendingInvites()).catch((err) => {
        if(!this.destroyed) console.error('group call pending invite rows failed', err);
      });
    } catch(err) {
      console.error('group call pending invites failed', err);
      return Promise.resolve();
    }
  }

  /** Resolves once its row is in place. */
  private updateParticipant(participant: GroupCallParticipant): Promise<void> {
    if(this.destroyed) return;
    const peerId = getPeerId(participant.peer);
    const mutationGeneration = ++this.rowMutationGeneration;
    this.rowMutationGenerations.set(peerId, mutationGeneration);
    // * someone left is not someone who joined: their invitation's row stays as it is
    if(participant.pFlags.left && this.sortedList.isPendingRow(peerId)) {
      return;
    }

    // * an invitation's row gives way to the participant's own
    if(this.sortedList.isPendingRow(peerId)) {
      this.sortedList.delete(peerId, true);
    }

    const has = this.sortedList.has(peerId);
    if(participant.pFlags.left) {
      // A `left` update says the SFU dropped them, NOT that they lost the call
      // key — that is the blockchain's word, and it is the one that matters
      // here. Deleting the row on the server's say-so is how a disclosed
      // chain-only key holder used to be erased for good: `getParticipantByPeerId`
      // falls back to the synthetic, but nothing re-added the row afterwards,
      // because publishMembersWithAccess only dispatches when the chain-only
      // SET changes and the set is unchanged by a roster push. Nor does it take
      // us off a conference we are in (getParticipantRow).
      if(this.instance.isMemberWithAccess(peerId) ||
        (this.instance.isConference && peerId === this.instance.selfPeerId)) {
        this.refreshRow(peerId);
        return;
      }

      if(has) {
        this.sortedList.delete(peerId);
      }

      return;
    }

    this.sortedList.setParticipant(peerId, participant);
    if(!has) {
      return this.runListMutation(peerId, mutationGeneration, 'add', this.sortedList.add(peerId));
    }

    return this.runListMutation(peerId, mutationGeneration, 'update', this.sortedList.update(peerId));
  }

  private runListMutation(
    peerId: PeerId,
    generation: number,
    operation: 'add' | 'update',
    result: MaybePromise<void>
  ) {
    return Promise.resolve(result).catch((err) => {
      if(this.destroyed || this.rowMutationGenerations.get(peerId) !== generation) return;
      if(operation === 'add' && this.sortedList.has(peerId)) {
        // SortedList registers the element before its async index lookup. If
        // that lookup fails, remove the half-created row so a later update can
        // retry from a clean state.
        this.sortedList.delete(peerId, true);
      }
      console.error(`group call participant row ${operation} failed`, err);
    });
  }

  public async setInstance(instance: GroupCallInstance) {
    const generation = ++this.instanceGeneration;
    // @ts-ignore
    /* const users = appUsersManager.users;
    for(const userId in users) {
      const participant: GroupCallParticipant = {
        _: 'groupCallParticipant',
        date: 0,
        peer: {_: 'peerUser', user_id: userId.toPeerId()},
        pFlags: {
          muted: true
        },
        source: 1
      };

      instance.participants.set(userId.toPeerId(), participant);
      this.updateParticipant(participant);
    } */
    // the rows already in the call just appear, as the chat list's first page does
    const unblockGlide = this.sortedList.blockGlide();
    try {
      const participants = await instance.participants;
      if(this.destroyed || this.instance !== instance || this.instanceGeneration !== generation) return;
      const placed: Promise<void>[] = [];
      participants.forEach((participant) => {
        placed.push(this.updateParticipant(participant));
      });

      // The popup can open mid-call, after reconciliation already ran.
      instance.memberWithAccessPeerIds.forEach((peerId) => placed.push(this.refreshRow(peerId)));
      // and we are on the list before the server lists us (getParticipantRow)
      if(!participants.has(instance.selfPeerId)) placed.push(this.refreshRow(instance.selfPeerId));
      await Promise.all(placed);
      if(this.destroyed || this.instance !== instance || this.instanceGeneration !== generation) return;
      // * after everyone in the call, so that nobody listed gets an invitation's row
      await this.refreshPendingInvites();
    } catch(err) {
      if(!this.destroyed && this.instance === instance && this.instanceGeneration === generation) {
        console.error('load group call participants failed', err);
      }
    } finally {
      unblockGlide();
    }
  }

  public destroy() {
    if(this.destroyed) return;
    this.destroyed = true;
    ++this.instanceGeneration;
    this.releaseSpeaking?.();
    this.rowMutationGenerations.clear();
    this.contextMenu.destroy();
    this.scrollable.destroy();
    this.sortedList.destroy();
    this.middlewareHelper.destroy();
  }
}
