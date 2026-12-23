import type {Update} from '@layer';

type DraftUpdateListener = (update: Update.updateDraftMessage) => void;

export function captureDraftUpdates() {
  let listener: DraftUpdateListener;
  return {
    apiUpdatesManager: {
      addMultipleEventsListeners: (listeners: {updateDraftMessage: DraftUpdateListener}) => {
        listener = listeners.updateDraftMessage;
      },
      // Forward the original update objects because AppDraftsManager tracks draft reads by object identity.
      processUpdateMessage: vi.fn((message: {updates?: Update[]}) => {
        message?.updates?.forEach((update) => {
          if(update._ === 'updateDraftMessage') listener(update);
        });
      }),
      updatesState: {}
    },
    receive: (update: Omit<Update.updateDraftMessage, '_'>) => listener({_: 'updateDraftMessage', ...update} as Update.updateDraftMessage)
  };
}
