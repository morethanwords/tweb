import {
  Component,
  createMemo,
  createResource,
  createSignal,
  onCleanup,
  Show
} from 'solid-js';
import {Portal} from 'solid-js/web';
import getPeerEditableUsername
from '@appManagers/utils/peers/getPeerEditableUsername';
import AvatarEdit, {AvatarEditPayload} from '@components/avatarEdit';
import {AvatarNewTsx} from '@components/avatarNew';
import Button from '@components/buttonTsx';
import EditBotCommunitySection
from '@components/communities/editBotCommunitySection';
import type InputField from '@components/inputField';
import {InputFieldTsx} from '@components/inputFieldTsx';
import Section from '@components/section';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import Modes from '@config/modes';
import TransactionHistorySection from '@components/stars/transactionHistory';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import type {AppEditBotTab} from '@components/solidJsTabs/tabs';
import {toastNew} from '@components/toast';
import UsernamesSection from '@components/usernamesSection';
import type {User} from '@layer';
import {i18n, LangPackKey} from '@lib/langPack';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';

async function loadEditBotData(
  tab: InstanceType<typeof AppEditBotTab>,
  peerId: PeerId
) {
  const botId = peerId.toUserId();
  const [botInfo, joinedCommunities, userFull] = await Promise.all([
    tab.managers.appProfileManager.getBotInfo(botId),
    tab.managers.appCommunitiesManager
    .getJoinedCommunities()
    .catch((): [] => []),
    Promise.resolve(tab.managers.appProfileManager.getProfile(botId)).catch((): undefined => undefined)
  ]);
  // read after the profile, which may have brought a newer bot (its usernames) with it
  const user = await tab.managers.appUsersManager.getUser(botId);

  return {
    botId,
    peerId,
    user: user as User.user,
    botInfo,
    joinedCommunities,
    verifierSettings: userFull?.bot_info?.verifier_settings
  };
}

// limits of a bot, not of the owner's own name and bio: tdesktop's kNameLimit and kAboutLimit for bots.setBotInfo
const BOT_NAME_MAX_LENGTH = 64;
const BOT_ABOUT_MAX_LENGTH = 120;

/** As the field gives it back (`getRichValueWithCaret`): it reports the text it is filled with, which is no edit */
const toFieldValue = (text = '') => text.replace(/\u00A0/g, ' ');

type EditBotData = Awaited<ReturnType<typeof loadEditBotData>>;

const EditBot: Component = () => {
  const [tab] = useSuperTab<typeof AppEditBotTab>();
  const promiseCollector = usePromiseCollector();
  const initialPromise = loadEditBotData(tab, tab.payload);
  promiseCollector.collect(initialPromise);
  tab.container.classList.add('edit-profile-container');

  const [data] = createResource(() => initialPromise);

  return (
    <Show when={data()} keyed>
      {(loaded) => <EditBotForm data={loaded} />}
    </Show>
  );
};

export default EditBot;

function EditBotForm(props: {data: EditBotData}) {
  const [tab] = useSuperTab<typeof AppEditBotTab>();
  const initialUsername = getPeerEditableUsername(props.data.user);
  // what is saved here is the name for every language without its own, while the user carries the one in this account's language
  const initialName = toFieldValue(props.data.botInfo.name || props.data.user.first_name);
  const initialAbout = toFieldValue(props.data.botInfo.about);
  const [firstName, setFirstName] = createSignal(initialName);
  const [about, setAbout] = createSignal(initialAbout);
  const [usernameField, setUsernameField] = createSignal<InputField>();
  const [hasAvatarPreview, setHasAvatarPreview] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  let uploadAvatar: AvatarEditPayload | undefined;

  const avatarEdit = new AvatarEdit((payload) => {
    uploadAvatar = payload;
    setHasAvatarPreview(!!payload);
  });
  const isNameChanged = () => firstName() !== initialName;
  const isAboutChanged = () => about() !== initialAbout;
  const isDirty = createMemo(() => isNameChanged() || isAboutChanged() || hasAvatarPreview());
  const isValid = () => (!isNameChanged() || !!firstName().trim() && [...firstName()].length <= BOT_NAME_MAX_LENGTH) &&
    (!isAboutChanged() || [...about()].length <= BOT_ABOUT_MAX_LENGTH);
  const canSave = () => isDirty() && !saving() && isValid();

  onCleanup(() => {
    avatarEdit.clear();
    uploadAvatar = undefined;
  });

  const save = async() => {
    if(!canSave()) {
      return;
    }

    const promises: Promise<unknown>[] = [];
    if(isNameChanged() || isAboutChanged()) {
      promises.push(tab.managers.appProfileManager.setBotInfo(
        props.data.botId,
        isNameChanged() ? firstName() : undefined,
        isAboutChanged() ? about() : undefined
      ));
    }

    if(uploadAvatar) {
      const {file: fileFn, video: videoFn, videoStartTs} = uploadAvatar;
      promises.push(Promise.all([fileFn(), videoFn?.()]).then(
        ([file, video]) => {
          return tab.managers.appProfileManager.uploadProfilePhoto({
            file,
            video,
            videoStartTs,
            botId: props.data.botId
          });
        }
      ));
    }

    setSaving(true);
    try {
      await Promise.all(promises);
      tab.close();
    } catch(error) {
      console.error('edit bot error', error);
      toastNew({langPackKey: 'Error.AnError'});
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Portal mount={tab.content}>
        <Show when={isDirty()}>
          <Button.Corner
            class="is-visible"
            icon="check"
            aria-label={i18n('Save').textContent}
            disabled={!canSave()}
            tabIndex={0}
            onClick={save}
          />
        </Show>
      </Portal>

      {avatarEdit.container}
      <Portal mount={avatarEdit.container}>
        <Show when={!hasAvatarPreview()}>
          <AvatarNewTsx
            class="avatar-placeholder"
            peerId={props.data.peerId}
            size={120}
          />
        </Show>
      </Portal>

      <Section>
        <div class="input-wrapper">
          <InputFieldTsx
            label="EditProfile.FirstNameLabel"
            name="first-name"
            maxLength={BOT_NAME_MAX_LENGTH}
            value={firstName()}
            onRawInput={setFirstName}
          />
          <InputFieldTsx
            label="DescriptionPlaceholder"
            name="bio"
            maxLength={BOT_ABOUT_MAX_LENGTH}
            value={about()}
            onRawInput={setAbout}
          />
        </div>
      </Section>

      <Section caption="EditBot.Buttons.Caption">
        <BotFatherButton
          username={initialUsername}
          suffix="intro"
          icon="info"
          text="EditBot.Buttons.Intro"
        />
        <BotFatherButton
          username={initialUsername}
          suffix="commands"
          icon="botcom"
          text="EditBot.Buttons.Commands"
        />
        <BotFatherButton
          username={initialUsername}
          icon="bots"
          text="EditBot.Buttons.Settings"
        />
      </Section>

      <Show when={props.data.verifierSettings}>
        {(settings) => (
          <Section>
            {/* native only with the a11y layer, and nothing returned to disable it: the picker takes the focus from it */}
            <Button
              ref={ensureButtonSemantics}
              as={Modes.a11y ? 'button' : 'div'}
              class="btn-primary btn-transparent"
              icon="factcheck"
              text="BotVerify.Manage"
              onClick={() => {
                import('@components/popups/verifyPeers').then(({default: showVerifyPeersPopup}) => {
                  showVerifyPeersPopup(props.data.botId, settings(), tab.managers);
                });
              }}
            />
          </Section>
        )}
      </Show>

      <Show when={
        props.data.user.pFlags.bot &&
        props.data.user.pFlags.bot_can_edit
      }>
        <TransactionHistorySection peerId={props.data.peerId} stars ton />
        <EditBotCommunitySection
          tab={tab}
          peerId={props.data.peerId}
          initialUser={props.data.user}
          initialCommunities={props.data.joinedCommunities}
        />
      </Show>

      <Section
        name="EditAccount.Username"
        caption="EditBot.Username.Caption"
      >
        <div class="input-wrapper">
          <InputFieldTsx
            instanceRef={setUsernameField}
            value={initialUsername}
            class="disable-hover"
            label="Username"
            name="username"
            plainText
            canBeEdited={false}
          />
        </div>
      </Section>

      <Show when={usernameField()}>
        {(field) => (
          <UsernamesSection
            peerId={props.data.peerId}
            peer={props.data.user}
            usernameInputField={field()}
          />
        )}
      </Show>
    </>
  );
}

function BotFatherButton(props: {
  username?: string,
  suffix?: string,
  icon: Icon,
  text: LangPackKey
}) {
  const url = 't.me/botfather?start=' + (props.username || '') +
    (props.suffix ? '-' + props.suffix : '');
  const wrapped = wrapUrl(url);

  return (
    <Button
      as="a"
      class="btn-primary btn-transparent"
      icon={props.icon}
      text={props.text}
      ref={(element) => {
        const anchor = element as HTMLAnchorElement;
        anchor.href = wrapped.url;
        anchor.setAttribute('onclick', wrapped.onclick + '(this)');
      }}
    />
  );
}
