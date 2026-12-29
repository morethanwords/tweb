import eachTimeout from '@helpers/eachTimeout';
import formatDuration from '@helpers/formatDuration';
import toHHMMSS from '@helpers/string/toHHMMSS';
import {Accessor, createEffect, createMemo, createSignal, JSX, onCleanup} from 'solid-js';
import {wrapFormattedDuration} from './wrappers/wrapDuration';


const hourInSeconds = 60 * 60;
const minuteInSeconds = 60;
// a minute more than the hour: above it the time is looked at once a minute
const updateTimerFrom = hourInSeconds + minuteInSeconds;

type Props = {
  finishTimestamp: number;
  children: (time: Accessor<JSX.Element>) => JSX.Element;
};

export const RemainingTime = (props: Props) => {
  const [updateStep, setUpdateStep] = createSignal(0);

  const nowMillis = useNowMillis(updateStep);
  const nowSeconds = createMemo(() => Math.floor(nowMillis() / 1000));

  const finishesAtSeconds = createMemo(() => props.finishTimestamp);
  const remainingSeconds = createMemo(() => Math.max(0, finishesAtSeconds() - nowSeconds()) || 0);

  createEffect(() => {
    setUpdateStep(!remainingSeconds() ? 0 : (remainingSeconds() < updateTimerFrom ? 1 : minuteInSeconds) * 1000);
  });

  const formattedTime = createMemo(() => {
    if(remainingSeconds() < hourInSeconds) {
      return toHHMMSS(remainingSeconds());
    }
    return wrapFormattedDuration(formatDuration(remainingSeconds(), 1))
  });

  return props.children(formattedTime);
};

function useNowMillis(updateStep: Accessor<number>) {
  const [now, setNow] = createSignal(Date.now());

  createEffect(() => {
    const step = updateStep();
    if(!step) {
      return;
    }

    onCleanup(eachTimeout(() => setNow(Date.now()), () => step - Date.now() % step));
  });

  return now;
}
