// @vitest-environment jsdom
// The shared DOM removes the window listeners jsdom uses to track :hover between files.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  dispose: undefined as (() => void) | undefined,
  hide: undefined as ReturnType<typeof import('vitest').vi.fn> | undefined,
  groupCallPopupShown: false,
  onClose: undefined as (() => void) | undefined,
  isTouch: false,
  icons: [] as {destroyed: boolean}[]
}));

vi.mock('@components/groupCall/popupKind', () => ({
  isGroupCallPopupShown: () => mocks.groupCallPopupShown
}));

vi.mock('@components/popups/indexTsx', async() => {
  const {createContext} = await import('solid-js');
  const {getMiddleware} = await import('@helpers/middleware');
  const {render} = await import('solid-js/web');
  const PopupContext = createContext<any>();

  const PopupElement = (props: any) => {
    mocks.onClose = props.onClose;
    const context = {
      middlewareHelper: getMiddleware(),
      hide: mocks.hide,
      element: document.createElement('div')
    };

    return (
      <PopupContext.Provider value={context}>
        <div
          ref={(element) => props.containerProps?.ref?.(element)}
          class={props.containerClass}
          data-testid="call-panel"
        >
          {props.children}
        </div>
      </PopupContext.Provider>
    );
  };
  PopupElement.Header = (props: any) => <div class="popup-header">{props.children}</div>;
  PopupElement.CloseButton = () => <button class="popup-close" />;

  return {
    default: PopupElement,
    PopupContext,
    createPopup: (factory: () => any) => {
      const host = document.createElement('div');
      document.body.append(host);
      mocks.dispose = render(factory, host);
    }
  };
});

vi.mock('@lib/calls/callInstance', () => ({default: class CallInstance {}}));
vi.mock('@lib/calls/conferenceInviteInstance', () => ({default: class ConferenceInviteInstance {}}));

vi.mock('@components/chat/gradientRenderer', () => ({
  default: {
    create: (colors: string) => {
      const canvas = document.createElement('canvas');
      canvas.dataset.colors = colors;
      return {canvas, gradientRenderer: {toNextPosition: vi.fn(), cleanup: vi.fn()}};
    }
  }
}));

vi.mock('@helpers/animateValue', () => ({animateValue: () => () => {}}));

vi.mock('@components/groupCall/microphoneIconMini', () => ({
  default: class GroupCallMicrophoneIconMini {
    public container = document.createElement('div');
    public destroyed = false;
    constructor() {
      mocks.icons.push(this);
    }

    public setState(_on?: boolean, _active?: boolean, onFrame?: () => void) {
      onFrame?.();
    }

    public getItem() {
      return {player: undefined as unknown};
    }

    public destroy() {
      this.destroyed = true;
    }
  }
}));

vi.mock('@components/peerTitle', () => ({
  default: class PeerTitle {
    public element = document.createElement('span');
    constructor() {
      this.element.textContent = 'Anna';
    }
  }
}));

vi.mock('@components/avatarNew', () => ({
  avatarNew: () => ({node: document.createElement('div')})
}));

vi.mock('@components/stackedAvatars', () => ({
  default: class StackedAvatars {
    public container = document.createElement('div');
    public render() {}
  }
}));

vi.mock('@components/buttonIcon', () => ({
  default: (className: string) => {
    const button = document.createElement('button');
    button.className = 'btn-icon ' + className;
    return button;
  }
}));

vi.mock('@helpers/movablePanel', () => ({
  default: class MovablePanel {
    public movable: undefined;
    public state = {width: 400, height: 580};
    public destroy() {}
  }
}));

vi.mock('@environment/touchSupport', () => ({get default() { return mocks.isTouch; }}));

vi.mock('@helpers/themeController', () => ({default: {setThemeColor: vi.fn()}}));
vi.mock('@components/animationIntersector', () => ({default: {checkAnimations: vi.fn()}}));
vi.mock('@components/call/videoCanvasBlur', () => ({default: () => document.createElement('canvas')}));
vi.mock('@components/call/settingsPopup', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/call/addPeopleToCall', () => ({default: vi.fn(async() => {})}));
vi.mock('@environment/conferenceCallSupport', () => ({default: true}));
vi.mock('@lib/calls/callsController', async() => {
  const {default: EventListenerBase} = await import('@helpers/eventListenerBase');
  return {default: new EventListenerBase()};
});
vi.mock('@lib/calls/groupCallsController', async() => {
  const {default: EventListenerBase} = await import('@helpers/eventListenerBase');
  return {default: new EventListenerBase()};
});
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({
  default: (text: string) => document.createTextNode(text)
}));

vi.mock('@components/singleTransition', () => ({
  default: ({element, className, forwards}: {element: HTMLElement, className: string, forwards: boolean}) => {
    element.classList.toggle(className, forwards);
    element.classList.toggle('forwards', forwards);
  }
}));

import EventListenerBase from '@helpers/eventListenerBase';
import I18n from '@lib/langPack';
import CALL_STATE from '@lib/calls/callState';
import {CallMediaState} from '@lib/calls/types';
import showCallPopup from '@components/call';
import CallDescriptionElement from '@components/call/description';
import addPeopleToCall from '@components/call/addPeopleToCall';
import callsController from '@lib/calls/callsController';
import groupCallsController from '@lib/calls/groupCallsController';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const showOngoingCall = vi.fn();
registerHotReloadGuard({showOngoingCall});

const STRINGS: {[key: string]: string} = {
  'AccDescr.CallSignalStrength': 'Signal strength: %1$d of %2$d',
  'VoipWeakNetwork': 'Weak network signal',
  'VoipUserMicrophoneIsOff': '%s\'s microphone is off',
  'Call.Toast.LowBattery': '%@\'s battery is low',
  'ConferenceCall.Invite.Title': 'Add People',
  'Call.Decline': 'Decline',
  'Call.End': 'End',
  'CallSettings.EndCall': 'End Call',
  'Call.Mute': 'Mute'
};

for(const key in STRINGS) {
  I18n.strings.set(key as any, {_: 'langPackString', key, value: STRINGS[key]});
}

const WEAK_COLORS = 'c0508d,f09536,ce5081,fc7c4c';
const ACTIVE_COLORS = 'acbd65,459f8d,53a4d1,3e917a';

class FakeCallInstance extends EventListenerBase<{
  state: (state: CALL_STATE) => void,
  mediaState: (mediaState: CallMediaState) => void,
  signalBars: (bars: number) => void
}> {
  public interlocutorUserId = 42 as UserId;
  public isOutgoing = true;
  public wasTryingToJoin = true;
  public connectionState = CALL_STATE.CONNECTED;
  public connectedAt = performance.now();
  public signalBars: number | undefined;
  public isMuted = false;
  public isSharingVideo = false;
  public isSharingScreen = false;
  public outputMediaState: CallMediaState;
  public call: any;

  public get duration() {
    return 65;
  }

  public get isClosing() {
    return this.connectionState === CALL_STATE.CLOSING || this.connectionState === CALL_STATE.CLOSED;
  }

  public getMediaState(type: 'input' | 'output') {
    return type === 'output' ? this.outputMediaState : {videoState: this.isSharingVideo ? 'active' : 'inactive'};
  }

  public async toggleVideoSharing() {
    this.isSharingVideo = !this.isSharingVideo;
    this.dispatchEvent('state', this.connectionState);
  }

  public getVideoElement(): HTMLVideoElement | undefined {
    return undefined;
  }

  public getEmojisFingerprint() {
    return ['🐶', '🌴', '🎩', '🍎'];
  }

  public setSignalBars(bars: number) {
    this.signalBars = bars;
    this.dispatchEvent('signalBars', bars);
  }

  public setState(state: CALL_STATE) {
    this.connectionState = state;
    this.dispatchEvent('state', state);
  }

  public setRemoteMediaState(state: Partial<CallMediaState>) {
    this.outputMediaState = {
      '@type': 'MediaState',
      type: 'output',
      muted: false,
      lowBattery: false,
      screencastState: 'inactive',
      videoRotation: 0,
      videoState: 'inactive',
      ...state
    };
    this.dispatchEvent('mediaState', this.outputMediaState);
  }
}

let instance: FakeCallInstance;

function open(options: {state?: CALL_STATE, signalBars?: number, isOutgoing?: boolean, conferenceSupported?: boolean} = {}) {
  instance = new FakeCallInstance();
  instance.connectionState = options.state ?? CALL_STATE.CONNECTED;
  instance.isOutgoing = options.isOutgoing ?? true;
  if(options.conferenceSupported) {
    instance.call = {_: 'phoneCall', pFlags: {conference_supported: true}};
  }
  instance.signalBars = options.signalBars;
  showCallPopup(instance as any);
}

const panel = () => document.querySelector<HTMLElement>('[data-testid="call-panel"]')!;
const bars = () => panel().querySelector<HTMLElement>('.call-subtitle [role="img"]')!;
const pill = (text: string) => [...panel().querySelectorAll<HTMLElement>('.call-party-state')]
.find((element) => element.textContent === text)!;
const announcements = () => [...panel().querySelectorAll<HTMLElement>('.call-party-states [role="status"]')]
.map((element) => element.textContent)
.filter(Boolean);
const shownGradient = () => [...panel().querySelectorAll<HTMLCanvasElement>('canvas.call-gradient')]
.filter((canvas) => !canvas.classList.contains('is-hidden'))
.map((canvas) => canvas.dataset.colors);

beforeEach(() => {
  mocks.hide = vi.fn();
  mocks.groupCallPopupShown = false;
  showOngoingCall.mockClear();
});

afterEach(() => {
  mocks.icons.length = 0;
  mocks.dispose?.();
  mocks.dispose = undefined;
  document.body.replaceChildren();
});

describe('the controls over a video', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    mocks.isTouch = false;
    vi.useRealTimers();
  });

  const isShown = () => panel().classList.contains('show-controls');
  const provideVideo = () => {
    const video = document.createElement('video');
    Object.defineProperties(video, {videoWidth: {value: 640}, videoHeight: {value: 480}, paused: {value: false}});
    vi.spyOn(instance, 'getVideoElement').mockReturnValue(video);
  };
  const openWithVideo = () => {
    open();
    provideVideo();
    instance.setRemoteMediaState({videoState: 'active'});
    expect(panel().classList).not.toContain('no-video');
  };

  it.each([false, true])('keeps the controls up when the camera brings in the first video (touch: %s)', async(touch) => {
    mocks.isTouch = touch;
    open();
    provideVideo();
    panel().querySelector<HTMLButtonElement>('.call-button')!.click();
    await vi.advanceTimersByTimeAsync(2999);
    expect(panel().classList).not.toContain('no-video');
    expect(isShown()).toBe(true);
    vi.advanceTimersByTime(1);
    // a mouse still rests on the button: a press on it must not need another one first
    expect(isShown()).toBe(!touch);
    if(!touch) {
      panel().dispatchEvent(new MouseEvent('mouseover', {bubbles: true}));
      panel().dispatchEvent(new MouseEvent('mousemove'));
      vi.advanceTimersByTime(3000);
      expect(isShown()).toBe(false);
    }
    panel().click();
    expect(isShown()).toBe(true);
  });

  it('come back on a click of a mouse at rest', () => {
    openWithVideo();
    panel().dispatchEvent(new MouseEvent('mousemove'));
    vi.advanceTimersByTime(4000);
    expect(isShown()).toBe(false);
    panel().click();
    expect(isShown()).toBe(true);
  });

  it('stay up when a finger presses one of them and go when it taps the video', async() => {
    mocks.isTouch = true;
    openWithVideo();
    panel().click();
    expect(isShown()).toBe(true);
    const button = panel().querySelector<HTMLElement>('.call-button')!;
    button.click();
    await vi.advanceTimersByTimeAsync(2000);
    button.click();
    vi.advanceTimersByTime(2000);
    expect(isShown()).toBe(true);
    panel().click();
    expect(isShown()).toBe(false);
  });
});

describe('call panel hang-up button', () => {
  const label = () => panel().querySelector('.call-button-red + .call-button-text')!.textContent;

  it('keeps End Call when an outgoing call starts ringing', () => {
    open({state: CALL_STATE.REQUESTING});
    expect(label()).toBe('End Call');
    instance.setState(CALL_STATE.PENDING);
    expect(label()).toBe('End Call');
  });

  it('offers Decline only until an incoming call is answered', () => {
    open({state: CALL_STATE.PENDING, isOutgoing: false});
    expect(label()).toBe('Decline');
    instance.setState(CALL_STATE.EXCHANGING_KEYS);
    expect(label()).toBe('End Call');
  });
});

describe('call panel signal bars', () => {
  it('puts the bars in front of the duration, counted in words', () => {
    open({signalBars: 3});

    const subtitle = panel().querySelector('.call-subtitle')!;
    expect(subtitle.firstElementChild).toBe(bars());
    expect(subtitle.lastElementChild!.classList).toContain('call-description');
    expect(subtitle.lastElementChild!.classList).toContain('has-duration');
    expect(bars().hidden).toBe(false);
    expect(bars().getAttribute('aria-label')).toBe('Signal strength: 3 of 4');
    expect(bars().children).toHaveLength(4);

    instance.setSignalBars(1);
    expect(bars().getAttribute('aria-label')).toBe('Signal strength: 1 of 4');
  });

  it('waits for the first count, and shows none while the call is not connected', () => {
    open();
    expect(bars().hidden).toBe(true);

    instance.setSignalBars(4);
    expect(bars().hidden).toBe(false);

    instance.setState(CALL_STATE.CONNECTING);
    expect(bars().hidden).toBe(true);
    instance.setState(CALL_STATE.CONNECTED);
    expect(bars().hidden).toBe(false);
  });

  it('has none at all for a call that is still ringing', () => {
    open({state: CALL_STATE.PENDING, signalBars: 2});
    expect(bars().hidden).toBe(true);
  });
});

describe('call panel weak network', () => {
  it('raises the pill and the warm palette at no bars, and takes them back', () => {
    open({signalBars: 2});
    const notice = pill('Weak network signal');

    expect(notice.classList.contains('is-visible')).toBe(false);
    expect(shownGradient()).toContain(ACTIVE_COLORS);

    instance.setSignalBars(0);
    expect(notice.classList.contains('is-visible')).toBe(true);
    expect(shownGradient()).toContain(WEAK_COLORS);
    expect(announcements()).toEqual(['Weak network signal']);

    instance.setSignalBars(1);
    expect(notice.classList.contains('is-visible')).toBe(false);
    expect(announcements()).toEqual([]);
  });

  it('stays quiet while the call is not connected', () => {
    open({state: CALL_STATE.CONNECTING, signalBars: 0});
    expect(pill('Weak network signal').classList.contains('is-visible')).toBe(false);
    expect(shownGradient()).not.toContain(WEAK_COLORS);
  });
});

describe('call panel notices about the other side', () => {
  it('says when their battery is low, next to the microphone notice', () => {
    open({signalBars: 4});
    const battery = pill('Anna\'s battery is low');
    const muted = pill('Anna\'s microphone is off');
    expect(battery.parentElement).toBe(muted.parentElement);
    expect(battery.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(battery.classList.contains('is-visible')).toBe(false);

    instance.setRemoteMediaState({lowBattery: true});
    expect(battery.classList.contains('is-visible')).toBe(true);
    expect(muted.classList.contains('is-visible')).toBe(false);
    expect(announcements()).toEqual(['Anna\'s battery is low']);

    instance.setRemoteMediaState({lowBattery: true, muted: true});
    expect(muted.classList.contains('is-visible')).toBe(true);
    expect(announcements()).toEqual(['Anna\'s microphone is off', 'Anna\'s battery is low']);

    instance.setRemoteMediaState({});
    expect(battery.classList.contains('is-visible')).toBe(false);
    expect(muted.classList.contains('is-visible')).toBe(false);
    expect(announcements()).toEqual([]);
  });

  it('keeps every pill away from assistive technology, which hears the status regions instead', () => {
    open();
    const pills = [...panel().querySelectorAll<HTMLElement>('.call-party-state')];
    expect(pills).toHaveLength(3);
    expect(pills.every((element) => element.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(panel().querySelectorAll('.call-party-states [role="status"]')).toHaveLength(3);
  });
});

describe('call panel Add People', () => {
  const firstRowLabels = () => [...panel().querySelectorAll<HTMLElement>('.call-buttons.is-first .call-button-text')]
  .map((label) => label.textContent);

  it('stands right after the microphone when the call can become a conference', () => {
    open({conferenceSupported: true});

    const labels = firstRowLabels();
    expect(labels.indexOf('Add People')).toBe(labels.indexOf('Mute') + 1);
    expect(panel().classList).toContain('has-add-people');

    const label = [...panel().querySelectorAll<HTMLElement>('.call-button-text')]
    .find((element) => element.textContent === 'Add People')!;
    panel().querySelector<HTMLButtonElement>(`button[aria-labelledby="${label.id}"]`)!.click();
    expect(addPeopleToCall).toHaveBeenCalledWith(instance);
  });

  it('is offered to a call still being set up, which explains itself on a press', () => {
    open({state: CALL_STATE.EXCHANGING_KEYS, conferenceSupported: true});
    expect(firstRowLabels()).toContain('Add People');
  });

  it('is not there when the server does not allow it', () => {
    open();
    expect(firstRowLabels()).not.toContain('Add People');
    expect(panel().classList).not.toContain('has-add-people');
  });

  it('is not there while an incoming call rings unanswered', () => {
    open({state: CALL_STATE.PENDING, isOutgoing: false, conferenceSupported: true});
    expect(firstRowLabels()).not.toContain('Add People');

    instance.setState(CALL_STATE.EXCHANGING_KEYS);
    expect(firstRowLabels()).toContain('Add People');
  });
});

describe('call panel becoming a conference', () => {
  const ours = {isClosing: false, id: 'ours'};
  const theirs = {isClosing: false, id: 'theirs'};

  function upgradeLosingToTheirs(oursPanelOpen: boolean) {
    open({conferenceSupported: true});
    (callsController as any).dispatchEvent('conferenceMigration', {instance, state: 'started'});
    (groupCallsController as any).dispatchEvent('instance', ours, false);
    expect(showOngoingCall).toHaveBeenCalledWith(ours);

    mocks.groupCallPopupShown = oursPanelOpen;
    (callsController as any).dispatchEvent('conferenceSuperseded', {instance, conference: ours});
    mocks.groupCallPopupShown = false;
    (groupCallsController as any).dispatchEvent('instance', theirs, false);
    (callsController as any).dispatchEvent('conferenceMigration', {instance, state: 'completed'});
  }

  it('opens theirs in place of ours while the panel of ours is open', () => {
    upgradeLosingToTheirs(true);
    expect(showOngoingCall).toHaveBeenLastCalledWith(theirs);
  });

  it('leaves a panel the user closed closed', () => {
    upgradeLosingToTheirs(false);
    expect(showOngoingCall).not.toHaveBeenCalledWith(theirs);
    expect(showOngoingCall).toHaveBeenCalledTimes(1);
  });
});

describe('call panel closing', () => {
  it('stops the duration ticking and lets the icons go, the call going on', () => {
    const detach = vi.spyOn(CallDescriptionElement.prototype, 'detach');
    open();
    expect(mocks.icons.length).toBeGreaterThan(0);

    mocks.onClose!();
    mocks.dispose!();
    mocks.dispose = undefined;
    expect(detach).toHaveBeenCalled();
    expect(mocks.icons.every((icon) => icon.destroyed)).toBe(true);
    detach.mockRestore();
  });

  it('leaves no duration ticking when the call changes while the panel fades out', () => {
    const ticking = new Set<number>();
    const {setInterval, clearInterval} = window;
    vi.spyOn(window, 'setInterval').mockImplementation(((...args: Parameters<typeof setInterval>) => {
      const id = setInterval(...args);
      ticking.add(id);
      return id;
    }) as typeof setInterval);
    vi.spyOn(window, 'clearInterval').mockImplementation((id) => {
      ticking.delete(id as number);
      clearInterval(id);
    });
    open();

    mocks.onClose!();
    instance.setRemoteMediaState({muted: true});
    mocks.dispose!();
    mocks.dispose = undefined;

    expect(ticking.size).toBe(0);
    vi.restoreAllMocks();
  });
});
