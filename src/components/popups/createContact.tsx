import PopupElement, {createPopup, usePopupContext} from '@components/popups/indexTsx';
import {createSignal, onCleanup, onMount, Show, untrack} from 'solid-js';
import {Portal} from 'solid-js/web';
import InputField from '@components/inputField';
import TelInputField from '@components/telInputField';
import EditPeer from '@components/editPeer';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {formatPhoneNumber} from '@helpers/formatPhoneNumber';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import I18n, {i18n} from '@lib/langPack';
import ListenerSetter from '@helpers/listenerSetter';
import createContactNoteField from '@components/contactNoteField';
import {PreloaderTsx} from '@components/putPreloader';
import type {User} from '@layer';
import type {AppManagers} from '@lib/managers';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {copyTextToClipboard} from '@helpers/clipboard';
import anchorCallback from '@helpers/dom/anchorCallback';
import setBlankToAnchor from '@lib/richTextProcessor/setBlankToAnchor';
import {IS_APPLE_MOBILE, IS_MOBILE} from '@environment/userAgent';

// * as iOS: a number as long as its country's pattern is looked up at once, one that may go on waits for the typing to stop -
// * every lookup counts towards the server's flood limits
const COMPLETE_PHONE_CHECK_DELAY = 100;
const PHONE_CHECK_DELAY = 2500;

type PhoneStatus = 'checking' | 'notOnTelegram' | User.user;

export default function showCreateContactPopup(options?: {
  managers?: AppManagers,
  openAfter?: boolean,
  firstName?: string,
  lastName?: string,
  phone?: string,
  /** Whose number it is, when it is known */
  user?: User.user
}): void {
  function Inner() {
    const context = usePopupContext();
    const middleware = untrack(() => context.middlewareHelper).get();
    const managers = untrack(() => context.managers);
    const listenerSetter = new ListenerSetter();

    const nameInputField = new InputField({
      label: 'FirstName',
      name: 'create-contact-name',
      maxLength: 70,
      required: true
    });
    nameInputField.container.classList.add('input-field-name');

    const lastNameInputField = new InputField({
      label: 'LastName',
      name: 'create-contact-lastname',
      maxLength: 70
    });

    const noteInputField = createContactNoteField('create-contact-note');

    const [phoneStatus, setPhoneStatus] = createSignal<PhoneStatus>();
    const phoneUser = () => {
      const status = phoneStatus();
      return typeof(status) === 'object' ? status : undefined;
    };
    let phoneDigits = '';
    let phoneCheckTimeout: number | undefined;

    const checkPhone = async(digits: string) => {
      setPhoneStatus('checking');
      const status = await managers.appUsersManager.resolvePhone(digits).then(
        (user) => user?._ === 'user' ? user : undefined,
        (err: ApiError) => err.type === 'PHONE_NOT_OCCUPIED' ? 'notOnTelegram' : undefined
      );
      if(middleware() && digits === phoneDigits) setPhoneStatus(status);
    };

    const telInputField = new TelInputField({
      required: true,
      onInput: (formatted) => {
        const digits = telInputField.value.replace(/\D/g, '');
        if(digits === phoneDigits) return;
        phoneDigits = digits;
        setPhoneStatus();
        clearTimeout(phoneCheckTimeout);

        // national numbers can be shorter than their pattern by a digit or two (iOS allows the same)
        const missingDigits = (formatted?.leftPattern.match(/\u2012/g) || []).length;
        if(digits.length > 4 && missingDigits < 3) {
          const {code} = formatted || {};
          const isComplete = !missingDigits && !!code?.patterns?.some((pattern) => {
            return code.country_code.length + pattern.replace(/ /g, '').length === digits.length;
          });
          phoneCheckTimeout = window.setTimeout(checkPhone, isComplete ? COMPLETE_PHONE_CHECK_DELAY : PHONE_CHECK_DELAY, digits);
        }
      }
    });
    telInputField.validate = () => {
      return !!telInputField.value.match(/\d/);
    };

    const inputFields: InputField[] = [nameInputField, lastNameInputField, telInputField, noteInputField];

    let editPeer: EditPeer;
    let confirmBtn!: HTMLButtonElement;

    const [avatarNode, setAvatarNode] = createSignal<HTMLElement>();

    const onInput = () => {
      const name = nameInputField.value + ' ' + lastNameInputField.value;
      editPeer.avatarElem.render({peerTitle: name});
    };

    listenerSetter.add(nameInputField.input)('input', onInput);
    listenerSetter.add(lastNameInputField.input)('input', onInput);

    const inviteLink = () => {
      const text = I18n.format('NewContact.InviteText', true, ['https://telegram.org/dl']);
      if(!IS_MOBILE) {
        return anchorCallback(() => {
          copyTextToClipboard(text);
          toastNew({langPackKey: 'TextCopied'});
        });
      }

      const a = setBlankToAnchor(document.createElement('a'));
      a.href = `sms:+${phoneDigits}${IS_APPLE_MOBILE ? '&' : '?'}body=${encodeURIComponent(text)}`;
      return a;
    };

    const profileLink = (user: User.user) => anchorCallback(() => {
      context.hide();
      void hotReloadGuard.showPeerProfilePopup({peerId: user.id.toPeerId(false)});
    });

    const phoneStatusText = () => {
      const user = phoneUser();
      if(user && !user.pFlags.contact) return i18n('NewContact.Phone.OnTelegram');
      if(!user && phoneStatus() !== 'notOnTelegram') return;

      const link = user ? profileLink(user) : inviteLink();
      // * Enter on the link opens it: the popup's own Enter would add the contact instead
      link.addEventListener('keydown', (e) => {
        if(e.key === 'Enter') e.stopPropagation();
      });
      return i18n(user ? 'NewContact.Phone.InContacts' : 'NewContact.Phone.NotOnTelegram', [link]);
    };

    const onConfirm = () => {
      const withNote = !!phoneUser();
      if(withNote && !noteInputField.isValid()) {
        noteInputField.input.focus();
        return;
      }

      const promise = managers.appUsersManager.importContact(
        nameInputField.value,
        lastNameInputField.value,
        telInputField.value,
        withNote && !noteInputField.isEmpty() ? noteInputField.richValue : undefined
      );

      promise.then((userId) => {
        if(context.destroyed) return;
        context.hide();
        if(options?.openAfter && !isSessionLeaving(getManagersSession(managers))) {
          void hotReloadGuard.appImManager.setInnerPeer({peerId: userId.toPeerId(false)});
        }
      }, (err: ApiError) => {
        if(err.type === 'NO_USER') {
          toastNew({langPackKey: 'Contacts.PhoneNumber.NotRegistred'});
          editPeer.disabled = false;
        } else {
          toastError(err, 'import contact error', managers);
        }
      });

      editPeer.lockWithPromise(promise);
    };

    onCleanup(() => {
      listenerSetter.removeAll();
      clearTimeout(phoneCheckTimeout);
      noteInputField.cleanup();
    });

    onMount(() => {
      editPeer = new EditPeer({
        inputFields,
        listenerSetter,
        doNotEditAvatar: true,
        nextBtn: confirmBtn,
        avatarSize: 100,
        middleware
      });
      setAvatarNode(editPeer.avatarElem.node);

      attachClickEvent(confirmBtn, onConfirm, {listenerSetter, pressOnClick: true});
      context.setBtnConfirmOnEnter(confirmBtn);

      if(options?.firstName) nameInputField.value = options.firstName;
      if(options?.lastName) lastNameInputField.value = options.lastName;
      if(options?.phone) {
        telInputField.value = options.phone;
        if(options.user) {
          // * whose number it is is known: the server is asked only once it is changed
          clearTimeout(phoneCheckTimeout);
          setPhoneStatus(options.user);
        }
        return;
      }

      managers.appUsersManager.getSelf().then((user) => {
        if(!middleware() || !user.phone) return;
        const formatted = formatPhoneNumber(user.phone);
        if(formatted.code) {
          telInputField.value = '+' + formatted.code.country_code;
        }
      });
    });

    return (
      <>
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title title="AddContactTitle" />
          <button ref={confirmBtn} class="btn-primary btn-color-primary">{i18n('Add')}</button>
        </PopupElement.Header>
        <div class="name-fields">
          {nameInputField.container}
          {lastNameInputField.container}
          {avatarNode()}
        </div>
        {telInputField.container}
        <Show when={phoneStatus() === 'checking'}>
          <Portal mount={telInputField.container}>
            {/* ltr as the number is: at its end in a mirrored interface too */}
            <div class="input-field-icon" dir="ltr"><PreloaderTsx /></div>
          </Portal>
        </Show>
        <div class="phone-status" role="status" aria-live="polite">{phoneStatusText()}</div>
        {phoneUser() && noteInputField.container}
      </>
    );
  }

  createPopup(() => (
    <PopupElement
      managers={options?.managers}
      class="popup-create-contact"
      closable={false}
      old
    >
      <Inner />
    </PopupElement>
  ));
}
