import pause from '@helpers/schedulers/pause';

/** Rejects with `error` a turn later (a zero-delay timer), after whatever runs at once has run. */
export default function rejectsLater(error: ApiError): Promise<never> {
  return pause(0).then(() => {
    throw error;
  });
}
