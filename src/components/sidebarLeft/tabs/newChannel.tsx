import toastError from '@components/toastError';
import {onCleanup, onMount} from 'solid-js';
import InputField from '@components/inputField';
import {InputFieldTsx} from '@components/inputFieldTsx';
import AvatarEdit, {AvatarEditPayload} from '@components/avatarEdit';
import ButtonCorner from '@components/buttonCorner';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import focusNewChatField from '@components/sidebarLeft/tabs/focusNewChatField';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import Section from '@components/section';
import addChatUsers from '@components/addChatUsers';
import {handleChannelsTooMuch} from '@components/popups/channelsTooMuch';
import type {AppChatsManager} from '@lib/appManagers/appChatsManager';
import toggleDisability from '@helpers/dom/toggleDisability';
import {saveNewChatAvatar} from '@components/communities/communityEditState';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import type {AppNewChannelTab} from '@components/solidJsTabs/tabs';

const NewChannel = () => {
  const [tab] = useSuperTab<typeof AppNewChannelTab>();
  const {appImManager, appSidebarLeft} = useHotReloadGuard();
  const {onCreate, openAfter = true} = tab.payload;

  let uploadAvatar: AvatarEditPayload | undefined;
  let nameField!: InputField;
  let descField!: InputField;
  let nextBtn: HTMLButtonElement;

  const avatarEdit = new AvatarEdit((_upload) => {
    uploadAvatar = _upload;
  });

  const onLengthChange = () => {
    nextBtn.classList.toggle('is-visible', !!nameField.value.length &&
      !nameField.input.classList.contains('error') &&
      !descField.input.classList.contains('error'));
  };

  onMount(() => {
    tab.container.classList.add('new-channel-container');

    nextBtn = ButtonCorner({icon: 'arrow_next', ariaLabel: 'Next'});
    tab.content.append(nextBtn);

    attachClickEvent(nextBtn, () => {
      const title = nameField.value;
      const about = descField.value;

      const toggle = toggleDisability(nextBtn, true);
      const options: Parameters<AppChatsManager['createChannel']>[0] = {
        title,
        about,
        broadcast: true
      };
      handleChannelsTooMuch(() => tab.managers.appChatsManager.createChannel(options))
      .then(async(channelId) => {
        if(uploadAvatar) saveNewChatAvatar(tab.managers, channelId, uploadAvatar);

        await onCreate?.(channelId);
        if(!tab.slider.getHistory().includes(tab)) return; // * left before the answer: nothing opens over where the user is now
        if(!openAfter) {
          tab.close();
          return;
        }

        appImManager.setInnerPeer({peerId: channelId.toPeerId(true)});
        appSidebarLeft.removeTabFromHistory(tab);
        addChatUsers({
          peerId: channelId.toPeerId(true),
          slider: tab.slider,
          skippable: true
        });
      }).catch((err) => {
        if(err) toastError(err, 'createChannel error', tab.managers); // none when the limit popup was closed
        toggle();
      });
    }, {listenerSetter: tab.listenerSetter});

    nameField.input.addEventListener('input', onLengthChange);
    descField.input.addEventListener('input', onLengthChange);

    focusNewChatField(tab, nameField.input);

    nameField.input.addEventListener('keydown', (e) => {
      if(e.key !== 'Enter' || isImeKeyEvent(e) || nameField.isEmpty()) return;
      e.preventDefault(); // * or the same press breaks the line in the description
      placeCaretAtEnd(descField.input, true);
    });
  });

  onCleanup(() => {
    avatarEdit.clear(); // * `uploadAvatar` stays: a channel still being created takes it when the answer comes
  });

  return (
    <Section caption="Channel.DescriptionHolderDescrpiton">
      {avatarEdit.container}
      <div class="input-wrapper">
        <InputFieldTsx
          label="EnterChannelName"
          maxLength={128}
          instanceRef={(ref) => nameField = ref}
        />
        <InputFieldTsx
          label="DescriptionOptionalPlaceholder"
          maxLength={255}
          withLinebreaks
          instanceRef={(ref) => descField = ref}
        />
      </div>
    </Section>
  );
};

export default NewChannel;
