import SaveButton from '@components/saveButton';
import Section from '@components/section';
import StarRangeInput from '@components/sidebarLeft/tabs/privacy/messages/starsRangeInput';
import useStarsCommissionAndWithdrawalPrice from '@components/sidebarLeft/tabs/privacy/messages/useStarsCommissionAndWithdrawalPrice';
import type {AppDirectMessagesTab} from '@components/solidJsTabs';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import toastError from '@components/toastError';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import useIsConfirmationNeededOnClose from '@hooks/useIsConfirmationNeededOnClose';
import {i18n} from '@lib/langPack';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {createMemo, createSignal, Show} from 'solid-js';
import {Portal} from 'solid-js/web';
import {Transition} from 'solid-transition-group';


const ChannelDirectMessages = () => {
  const [tab] = useSuperTab<typeof AppDirectMessagesTab>();
  const {apiManagerProxy, Row} = useHotReloadGuard();

  const chat = tab.payload.chat;
  if(!chat) return <></>;

  const linkedChat = chat.linked_monoforum_id ? apiManagerProxy.getChat(chat.linked_monoforum_id) : undefined;

  const initialEnabled = !!linkedChat;
  const initialStars = linkedChat?._ === 'channel' ? +(linkedChat.send_paid_messages_stars ?? 0) || 0 : 0;

  const [enabled, setEnabled] = createSignal(initialEnabled);
  const [stars, setStars] = createSignal(initialStars);

  const hasChanges = createMemo(() => initialEnabled !== enabled() || (enabled() && initialStars !== stars()));

  const {commissionPercents, willReceiveDollars} = useStarsCommissionAndWithdrawalPrice(stars);

  let isSaving = false;

  async function saveSettings() {
    if(isSaving) return false;
    isSaving = true;

    try {
      await tab.managers.appChatsManager.updateChannelPaidMessagesPrice(
        chat.id,
        enabled() ? stars() : 0,
        enabled()
      );
      return true;
    } catch(err) {
      toastError(err as ApiError, 'direct messages save error', tab.managers);
      return false;
    } finally {
      isSaving = false;
    }
  }

  const onSaveClick = async() => {
    if(await saveSettings()) tab.close();
  };

  tab.isConfirmationNeededOnClose = useIsConfirmationNeededOnClose({
    saveAllSettings: async() => {
      if(!await saveSettings()) throw new Error('DIRECT_MESSAGES_NOT_SAVED');
    },
    hasChanges,
    descriptionLangKey: 'UnsavedChangesDescription.Channel',
    waitForSave: true
  });

  return <>
    <Portal mount={tab.header}>
      <SaveButton hasChanges={hasChanges()} onClick={onSaveClick} />
    </Portal>

    <Section caption='ChannelDirectMessages.Settings.SwitchLabelCaption'>
      <Row>
        <Row.CheckboxFieldToggle>
          <CheckboxFieldTsx toggle checked={enabled()} onChange={setEnabled} />
        </Row.CheckboxFieldToggle>
        <Row.Title>
          {i18n('ChannelDirectMessages.Settings.SwitchLabel')}
        </Row.Title>
      </Row>
    </Section>

    <Transition name='fade'>
      <Show when={enabled()}>
        <Section
          name='PaidMessages.SetPrice'
          class='overflow-hidden'
          caption='PaidMessages.SetPriceChannelDescription'
          captionArgs={[commissionPercents(), willReceiveDollars()]}
        >
          <StarRangeInput value={stars()} onChange={setStars} startFromZero />
        </Section>
      </Show>
    </Transition>
  </>;
};

export default ChannelDirectMessages;
