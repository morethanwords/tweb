import SaveButton from '@components/saveButton';
import toastError from '@components/toastError';
import Section from '@components/section';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import deepEqual from '@helpers/object/deepEqual';
import noop from '@helpers/noop';
import {HeightTransition} from '@helpers/solid/heightTransition';
import {I18nTsx} from '@helpers/solid/i18n';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import useIsConfirmationNeededOnClose from '@hooks/useIsConfirmationNeededOnClose';
import {GlobalPrivacySettings} from '@layer';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {createComputed, createMemo, createResource, Show} from 'solid-js';
import {createStore} from 'solid-js/store';
import {Portal} from 'solid-js/web';


export default function ArchiveSettingsTab() {
  const [tab] = useSuperTab();
  const {Row, rootScope, usePremium} = useHotReloadGuard();

  const promiseCollector = usePromiseCollector();

  const [globalPrivacy, {mutate}] = createResource(() => {
    const promise = rootScope.managers.appPrivacyManager.getGlobalPrivacySettings();
    promiseCollector.collect(promise);
    return promise;
  });

  // the known ones open the screen at once, a change made on another device follows
  tab.managers.appPrivacyManager.getGlobalPrivacySettings(true).then((settings) => {
    if(!hasChanges()) mutate(settings);
  }, noop);

  const isPremium = usePremium();

  const isReady = createMemo(() => globalPrivacy.state === 'ready');

  const [store, setStore] = createStore({
    keepArchivedUnmutedChats: false,
    keepArchiveFromFolders: false,
    archiveNonContactChats: false
  });

  type StoreState = typeof store;

  let initialValues: StoreState = {
    keepArchivedUnmutedChats: false,
    keepArchiveFromFolders: false,
    archiveNonContactChats: false
  };

  const hasChanges = createMemo(() => !deepEqual(store, initialValues));

  createComputed(() => {
    if(!isReady()) return;

    initialValues = {
      keepArchivedUnmutedChats: !!globalPrivacy()?.pFlags?.keep_archived_unmuted,
      keepArchiveFromFolders: !!globalPrivacy()?.pFlags?.keep_archived_folders,
      archiveNonContactChats: !!globalPrivacy()?.pFlags?.archive_and_mute_new_noncontact_peers
    };

    setStore(initialValues);
  });

  const saveGlobalSettings = wrapAsyncClickHandler(async() => {
    if(!isReady()) return;

    // * only what was switched here: the rest may have changed on another device since the settings were read
    const pFlags: GlobalPrivacySettings['pFlags'] = {};
    const setChanged = (flag: keyof typeof pFlags, was: boolean, value: boolean) => {
      if(was !== value) pFlags[flag] = value || undefined;
    };

    setChanged('keep_archived_unmuted', initialValues.keepArchivedUnmutedChats, store.keepArchivedUnmutedChats);
    setChanged('keep_archived_folders', initialValues.keepArchiveFromFolders, store.keepArchivedUnmutedChats || store.keepArchiveFromFolders);
    // * the first one switches the other on, which another device may have switched off since
    if(pFlags.keep_archived_unmuted) pFlags.keep_archived_folders = true;
    setChanged('archive_and_mute_new_noncontact_peers', initialValues.archiveNonContactChats, store.archiveNonContactChats);

    try {
      await rootScope.managers.appPrivacyManager.editGlobalPrivacySettings({pFlags});
    } catch(err) {
      toastError(err as ApiError, 'save archive settings error', tab.managers);
      return;
    }

    tab.close();
  });

  tab.isConfirmationNeededOnClose = useIsConfirmationNeededOnClose({hasChanges, saveAllSettings: saveGlobalSettings, descriptionLangKey: 'UnsavedChangesDescription.Archive'});

  return (
    <>
      <Portal mount={tab.header}>
        <SaveButton hasChanges={hasChanges()} onClick={() => void saveGlobalSettings()} />
      </Portal>
      <Section name='ArchiveSettings.UnmutedChats.Title' caption='ArchiveSettings.UnmutedChats.Description'>
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              toggle
              checked={store.keepArchivedUnmutedChats}
              onChange={(checked) => setStore('keepArchivedUnmutedChats', checked)}
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>
            <I18nTsx key='ArchiveSettings.UnmutedChats.Action' />
          </Row.Title>
        </Row>
      </Section>
      <Show when={isReady()}> {/* Prevent animation triggering when the store is initialized */}
        <HeightTransition>
          <Show when={!store.keepArchivedUnmutedChats}>
            <div style={{overflow: 'hidden'}}> {/* Note: The `overflow: hidden` makes so the margin-bottom of the section is included in the scroll height */}
              <Section name='ArchiveSettings.FolderChats.Title' caption='ArchiveSettings.FolderChats.Description'>
                <Row>
                  <Row.CheckboxFieldToggle>
                    <CheckboxFieldTsx
                      toggle
                      checked={store.keepArchiveFromFolders}
                      onChange={(checked) => setStore('keepArchiveFromFolders', checked)}
                    />
                  </Row.CheckboxFieldToggle>
                  <Row.Title>
                    <I18nTsx key='ArchiveSettings.FolderChats.Action' />
                  </Row.Title>
                </Row>
              </Section>
            </div>
          </Show>
        </HeightTransition>
      </Show>
      <Show when={isPremium()}>
        <Section name='ArchiveSettings.NewChats.Title' caption='ArchiveSettings.NewChats.Description'>
          <Row>
            <Row.CheckboxFieldToggle>
              <CheckboxFieldTsx
                toggle
                checked={store.archiveNonContactChats}
                onChange={(checked) => setStore('archiveNonContactChats', checked)}
              />
            </Row.CheckboxFieldToggle>
            <Row.Title>
              <I18nTsx key='ArchiveSettings.NewChats.Action' />
            </Row.Title>
          </Row>
        </Section>
      </Show>
    </>
  );
}
