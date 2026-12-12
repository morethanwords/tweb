import groupCallsController from '@lib/calls/groupCallsController';

type ReserveConferenceTransition = () => Promise<() => void>;

export class CallTransitionCoordinator {
  // Not createSerializedQueue: the reservation below must be taken EAGERLY, before the previous transition settles.
  private transitionQueue: Promise<void> = Promise.resolve();

  constructor(
    private reserveConferenceTransition: ReserveConferenceTransition =
      () => groupCallsController.reserveConferenceTransition()
  ) {}

  public run<T>(callback: () => Promise<T>): Promise<T> {
    const previous = this.transitionQueue;
    // Reserve immediately: keeps conference liveness from starting a recovery in the gap while a user-triggered switch is queued.
    const reservation = this.reserveConferenceTransition();
    const transition = (async() => {
      let release: () => void;
      try {
        release = await reservation;
      } catch(err) {
        // Keeps FIFO ordering when the reservation fails: a later transition must not overtake the current one.
        await previous;
        throw err;
      }

      try {
        await previous;
        return await callback();
      } finally {
        release();
      }
    })();

    this.transitionQueue = transition.then(
      (): void => undefined,
      (): void => undefined
    );
    return transition;
  }
}

const callTransitionCoordinator = new CallTransitionCoordinator();
export default callTransitionCoordinator;

if(import.meta.hot) import.meta.hot.accept();
