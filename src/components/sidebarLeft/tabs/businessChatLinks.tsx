import {createMemo, createResource, createSignal, For, JSX, Show} from 'solid-js';
import confirmationPopup from '@components/confirmationPopup';
import confirmDiscard from '@components/confirmDiscard';
import InputField from '@components/inputField';
import MediaHeader from '@components/mediaHeader';
import Row from '@components/rowTsx';
import Section from '@components/section';
import {toastNew} from '@components/toast';
import UsernameRow from '@components/usernameRow';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import shareUrlToPeers from '@components/popups/shareUrl';
import attachPlainMessageEditor from '@components/chat/inputEditor/plainField';
import type {AppBusinessChatLinksTab} from '@components/solidJsTabs/tabs';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {MarkupTooltipTypes} from '@components/chat/markupTooltip';
import {copyTextToClipboard} from '@helpers/clipboard';
import anchorCallback from '@helpers/dom/anchorCallback';
import {setDirection} from '@helpers/dom/setInnerHTML';
import deepEqual from '@helpers/object/deepEqual';
import {BusinessChatLink, User} from '@layer';
import {i18n} from '@lib/langPack';
import type {PreloadedLottieAsset} from '@lib/lottie/lottieLoader';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import type {AppManagers} from '@lib/managers';
import {useAppConfig} from '@stores/appState';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import getPrivacyRulesDetails from '@appManagers/utils/privacy/getPrivacyRulesDetails';
import PrivacyType from '@appManagers/utils/privacy/privacyType';
import type {BusinessChatLinkDraft} from '@appManagers/appBusinessManager';

type AppBusinessChatLinksTabType = typeof AppBusinessChatLinksTab;
type ChatLink = BusinessChatLink.businessChatLink;

export type BusinessChatLinksTabPayload = {
  animationData: PreloadedLottieAsset,
  links: MaybePromise<ChatLink[]>
};

const DEFAULT_LINKS_LIMIT = 100;
const BUSINESS_CHAT_LINK_NAME_MAX_LENGTH = 32;
const MESSAGE_FORMATTING: MarkupTooltipTypes[] = ['bold', 'italic', 'underline', 'strikethrough', 'monospace', 'spoiler', 'quote', 'link'];

const stripHttps = (link: string) => link.replace(/^https:\/\//, '');

const copyLink = (url: string) => {
  copyTextToClipboard(url);
  toastNew({langPackKey: 'LinkCopied'});
};

const BusinessChatLinksTab = () => {
  const [tab] = useSuperTab<AppBusinessChatLinksTabType>();
  const promiseCollector = usePromiseCollector();

  const loadPromise = Promise.resolve(tab.payload.links).catch((err): ChatLink[] => {
    console.error('getBusinessChatLinks error:', err);
    toastNew({langPackKey: 'Error.AnError'});
    return [];
  });
  promiseCollector.collect(loadPromise);

  const [links] = createResource(() => loadPromise);

  return (
    <>
      <MediaHeader marginBottom>
        <MediaHeader.Sticker animationData={tab.payload.animationData} size={130} restartOnClick={false} />
        <MediaHeader.Title>{i18n('PremiumBusinessChatLinks')}</MediaHeader.Title>
        <MediaHeader.Subtitle>{i18n('BusinessLinksInfo')}</MediaHeader.Subtitle>
      </MediaHeader>
      <Show when={links()}>
        {(links) => <BusinessChatLinksList links={links()} />}
      </Show>
    </>
  );
};

export default BusinessChatLinksTab;

async function editLinkMessage(
  managers: AppManagers,
  save: (message: Pick<BusinessChatLinkDraft, 'message' | 'entities'>) => Promise<boolean>,
  link?: ChatLink
) {
  const {message_length_max: maxLength} = await managers.apiManager.getConfig();
  const inputField = new InputField({
    placeholder: 'BusinessLinksEnter',
    withLinebreaks: true,
    maxLength,
    canHaveFormatting: MESSAGE_FORMATTING
  });
  const editor = attachPlainMessageEditor(inputField.input);
  if(link?.message) {
    inputField.setValueSilently({text: link.message, entities: link.entities ?? []});
  }

  const getMessage = () => editor.getRichValue(true, false);
  const initialMessage = getMessage();
  // * the popup's own buttons close it with no question, Cancel too, as in tdesktop
  let isAnswered = false;
  const isConfirmationNeededOnClose = () => {
    if(isAnswered || deepEqual(getMessage(), initialMessage)) return false;

    return confirmDiscard('BusinessLinkDiscardChangesTitle', 'BusinessLinkDiscardChangesMessage');
  };

  try {
    await confirmationPopup({
      titleLangKey: link ? 'BusinessLinkEditTitle' : 'BusinessLinkNewTitle',
      descriptionLangKey: 'BusinessLinksIntro',
      inputField,
      isConfirmationNeededOnClose,
      cancelButton: {
        langKey: 'Cancel',
        callback: () => {
          isAnswered = true;
        }
      },
      button: {
        langKey: link ? 'Save' : 'Create',
        // * refused, it leaves the popup up with the text
        callback: async() => {
          const {value, entities} = getMessage();
          editor.setEditable(false); // what is typed while it is being saved would close with the popup
          const isSaved = isAnswered = await save({message: value, entities});
          if(!isSaved) editor.setEditable(true);
          return isSaved;
        }
      }
    });
  } catch{} finally {
    editor.destroy();
  }
}

async function editLinkName(link: ChatLink): Promise<string | undefined> {
  const inputField = new InputField({
    label: 'BusinessLinksNamePlaceholder',
    plainText: true,
    maxLength: BUSINESS_CHAT_LINK_NAME_MAX_LENGTH
  });
  inputField.setValueSilently(link.title || '');

  try {
    await confirmationPopup({
      titleLangKey: 'BusinessLinksRenameTitle',
      descriptionLangKey: 'BusinessLinksRenameMessage',
      inputField,
      button: {langKey: 'Done'}
    });
    return inputField.value.trim();
  } catch{
    return;
  }
}

function BusinessChatLinksList(props: {links: ChatLink[]}) {
  const [tab] = useSuperTab<AppBusinessChatLinksTabType>();
  const managers = tab.managers;
  const appConfig = useAppConfig();
  const [links, setLinks] = createSignal(props.links.slice().reverse());
  const [creating, setCreating] = createSignal(false);

  const linksLimit = () => appConfig.business_chat_links_limit || DEFAULT_LINKS_LIMIT;
  const simpleLinksCaption = createSimpleLinksCaption(managers);
  const replaceLink = (link: ChatLink) => {
    setLinks((links) => links.map((item) => item.link === link.link ? link : item));
  };
  const latest = (link: ChatLink) => links().find((item) => item.link === link.link) || link;

  const create = async(message: Pick<BusinessChatLinkDraft, 'message' | 'entities'>) => {
    setCreating(true);
    try {
      const link = await managers.appBusinessManager.createBusinessChatLink(message);
      setLinks((links) => [link, ...links]);
      toastNew({langPackKey: 'BusinessLinkSaved'});
      return true;
    } catch(err) {
      console.error('createBusinessChatLink error:', err);
      toastNew({langPackKey: 'Error.AnError'});
      return false;
    } finally {
      setCreating(false);
    }
  };

  /** Sends only the changed part: the manager sends one link's edits in turn, from what the previous ones left. */
  const edit = async(link: ChatLink, changes: Partial<BusinessChatLinkDraft>, savedLangKey?: 'BusinessLinkSaved') => {
    try {
      replaceLink(await managers.appBusinessManager.editBusinessChatLink(link.link, changes));
      if(savedLangKey) toastNew({langPackKey: savedLangKey});
      return true;
    } catch(err) {
      console.error('editBusinessChatLink error:', err);
      toastNew({langPackKey: 'Error.AnError'});
      return false;
    }
  };

  const editMessage = (link: ChatLink) => {
    return editLinkMessage(managers, (message) => edit(link, message, 'BusinessLinkSaved'), latest(link));
  };

  const rename = async(link: ChatLink) => {
    const title = await editLinkName(latest(link));
    if(title !== undefined && title !== (latest(link).title || '')) edit(link, {title});
  };

  const remove = async(link: ChatLink) => {
    try {
      await confirmationPopup({
        titleLangKey: 'BusinessLinksDeleteTitle',
        descriptionLangKey: 'BusinessLinksDeleteMessage',
        button: {langKey: 'Delete', isDanger: true}
      });
    } catch{
      return;
    }

    try {
      await managers.appBusinessManager.deleteBusinessChatLink(link.link);
      setLinks((links) => links.filter((item) => item.link !== link.link));
      toastNew({langPackKey: 'BusinessLinkDeleted'});
    } catch(err) {
      console.error('deleteBusinessChatLink error:', err);
      toastNew({langPackKey: 'Error.AnError'});
    }
  };

  const menuButtons = (link: ChatLink): ButtonMenuItemOptionsVerifiable[] => [{
    icon: 'copy',
    text: 'Copy',
    onClick: () => copyLink(link.link)
  }, {
    icon: 'forward',
    text: 'Share',
    onClick: () => shareUrlToPeers({url: link.link})
  }, {
    icon: 'tag_name',
    text: 'Rename',
    onClick: () => rename(link)
  }, {
    icon: 'edit',
    text: 'Edit',
    onClick: () => editMessage(link)
  }, {
    icon: 'delete',
    text: 'Delete',
    danger: true,
    onClick: () => remove(link)
  }];

  return (
    <Section caption={simpleLinksCaption()}>
      <Show when={links().length < linksLimit()}>
        <Row clickable={() => editLinkMessage(managers, create)} disabled={creating()}>
          <Row.Icon icon="add" />
          <Row.Title class="primary">{i18n('BusinessLinksAdd')}</Row.Title>
        </Row>
      </Show>
      <For each={links()}>{(link) => <BusinessChatLinkRow link={link} menuButtons={menuButtons(link)} />}</For>
    </Section>
  );
}

function BusinessChatLinkRow(props: {link: ChatLink, menuButtons: ButtonMenuItemOptionsVerifiable[]}) {
  const [tab] = useSuperTab<AppBusinessChatLinksTabType>();
  const title = () => {
    if(props.link.title) return props.link.title;
    const span = document.createElement('span');
    setDirection(span);
    span.textContent = stripHttps(props.link.link);
    return span;
  };

  return (
    <UsernameRow
      ref={(element) => element.setAttribute('aria-haspopup', 'menu')}
      contextMenu={{buttons: props.menuButtons, middleware: tab.middlewareHelper.get()}}
      isLink
      title={title()}
      titleRight={props.link.views ? i18n('Clicks', [props.link.views]) : i18n('NoClicks')}
      titleRightSecondary
      subtitle={wrapRichText(props.link.message, {
        entities: props.link.entities,
        noLinks: true,
        noLinebreaks: true,
        middleware: tab.middlewareHelper.get()
      })}
    />
  );
}

function createSimpleLinksCaption(managers: AppManagers) {
  const user = apiManagerProxy.getUser(rootScope.myId.toUserId()) as User.user;
  const username = user && getPeerActiveUsernames(user)[0];

  const [phoneLinkAllowed] = createResource(() => user?.phone ? Promise.all([
    managers.appPrivacyManager.getPrivacy('inputPrivacyKeyPhoneNumber'),
    managers.appPrivacyManager.getPrivacy('inputPrivacyKeyAddedByPhone')
  ]).then(([phoneRules, addedByPhoneRules]) => (
    getPrivacyRulesDetails(phoneRules).type !== PrivacyType.Nobody ||
    getPrivacyRulesDetails(addedByPhoneRules).type !== PrivacyType.Contacts
  ), () => false) : false);

  const makeLink = (path: string) => {
    const a = anchorCallback(() => copyLink('https://t.me/' + path));
    a.textContent = 't.me/' + path;
    a.dir = 'ltr';
    return a;
  };

  return createMemo((): JSX.Element => {
    const links: HTMLAnchorElement[] = [];
    if(username) links.push(makeLink(username));
    if(phoneLinkAllowed() && user?.phone) links.push(makeLink('+' + user.phone));
    if(!links.length) return;
    return i18n(links.length > 1 ? 'BusinessLinksFooterTwoLinks' : 'BusinessLinksFooterOneLink', links);
  });
}
