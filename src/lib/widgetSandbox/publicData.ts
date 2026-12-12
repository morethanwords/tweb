import type {AppManagers} from '@lib/managers';
import {getManagersSession} from '@lib/accounts/getCurrentAccount';
import {WIDGET_POLL_DEFAULT_PERIOD} from '@appManagers/constants';

export type WidgetCarrier = {
  peerId: PeerId,
  mid: number,
  managers: AppManagers,
  active: boolean
};

type Poll = {
  carriers: Set<WidgetCarrier>,
  timer?: number,
  nextAt: number,
  inFlight: boolean
};

const polls = new Map<string, Poll>();

const canPollThrough = (carrier: WidgetCarrier) => carrier.active && Number.isInteger(carrier.mid);

const getDelay = (poll: Poll) => Math.max(0, poll.nextAt - Date.now());

function schedule(key: string, poll: Poll) {
  clearTimeout(poll.timer);
  poll.timer = undefined;
  // Keep the record through any in-flight poll and its next due time so a quickly reopened chat cannot poll early or twice.
  if(!poll.carriers.size) {
    if(!poll.inFlight) poll.timer = window.setTimeout(() => polls.get(key) === poll && polls.delete(key), getDelay(poll));
    return;
  }

  const carrier = [...poll.carriers].find(canPollThrough);
  if(!carrier || poll.inFlight) return;
  poll.nextAt ||= Date.now() + WIDGET_POLL_DEFAULT_PERIOD * 1000;
  poll.timer = window.setTimeout(() => run(key, poll), getDelay(poll));
}

function run(key: string, poll: Poll) {
  poll.timer = undefined;
  const carrier = [...poll.carriers].find(canPollThrough);
  if(!carrier || polls.get(key) !== poll) return;
  poll.inFlight = true;
  const carriers = [...poll.carriers].map(({peerId, mid}) => ({peerId, mid}));
  carrier.managers.appWidgetsManager.pollWidgetPublicData(carrier.peerId, carrier.mid, carriers).then((nextAt) => {
    poll.nextAt = nextAt;
  }, () => {
    // the worker did not answer (its session over): it is asked again the default period later
    poll.nextAt = Date.now() + WIDGET_POLL_DEFAULT_PERIOD * 1000;
  }).finally(() => {
    poll.inFlight = false;
    if(polls.get(key) === poll) schedule(key, poll);
  });
}

export function trackWidgetCarrier(widgetId: string, carrier: Omit<WidgetCarrier, 'active'>) {
  const key = `${getManagersSession(carrier.managers).accountNumber}_${widgetId}`;
  let poll = polls.get(key);
  if(!poll) polls.set(key, poll = {carriers: new Set(), nextAt: 0, inFlight: false});
  const tracked: WidgetCarrier = {...carrier, active: false};
  poll.carriers.add(tracked);
  // a record that outlived its carriers is taken again: it is not dropped
  schedule(key, poll);
  return {
    setActive(active: boolean) {
      if(tracked.active === active) return;
      tracked.active = active;
      schedule(key, poll);
    },
    dispose() {
      poll.carriers.delete(tracked);
      schedule(key, poll);
    }
  };
}
