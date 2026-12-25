import type {Update} from '@layer';
import {AppDraftsManager} from '@appManagers/appDraftsManager';
import pause from '@helpers/schedulers/pause';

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

/** A drafts manager started on stubs, its pushes captured; `fields` replace or add managers */
export async function createDraftsManager(fields: Record<string, unknown> = {}) {
  const manager = new AppDraftsManager();
  const updates = captureDraftUpdates();
  Object.assign(manager, {
    aiTonesManager: {applyDraftChatStyle: vi.fn()},
    apiManager: {invokeApi: vi.fn(async() => true)},
    apiUpdatesManager: updates.apiUpdatesManager,
    appDocsManager: {saveDoc: (document: unknown) => document},
    appPhotosManager: {savePhoto: (photo: unknown) => photo},
    appMessagesIdsManager: {generateMessageId: (id: number) => id},
    appStateManager: {storage: {get: async(): Promise<unknown> => undefined, set: vi.fn()}},
    rootScope: {myId: (1 as UserId).toPeerId(false), dispatchEvent: vi.fn()},
    ...fields
  });
  (manager as unknown as {after(): void}).after();
  await pause(0);
  return {manager, updates};
}
