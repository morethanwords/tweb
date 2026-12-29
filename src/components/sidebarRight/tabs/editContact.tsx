import {Component, createSignal, type Signal} from 'solid-js';
import InputField from '@components/inputField';
import EditPeer from '@components/editPeer';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import Button from '@components/button';
import PeerTitle from '@components/peerTitle';
import Row from '@components/rowTsx';
import rootScope from '@lib/rootScope';
import confirmDeleteContacts from '@components/popups/deleteContacts';
import noop from '@helpers/noop';
import {i18n} from '@lib/langPack';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import toggleDisability from '@helpers/dom/toggleDisability';
import {renderComponent} from '@helpers/solid/renderComponent';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import formatUserPhone from '@components/wrappers/formatUserPhone';
import Section from '@components/section';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import type {InputFieldEmoji} from '@components/inputFieldEmoji';
import createContactNoteField from '@components/contactNoteField';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import showBirthdayPopup, {suggestUserBirthday} from '@components/popups/birthday';
import {pickAvatarAndUpload} from '@components/avatarEdit';
import confirmationPopup from '@components/confirmationPopup';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import type {AppEditContactTab} from '@components/solidJsTabs/tabs';

const EditContact: Component = () => {
  const [tab] = useSuperTab<typeof AppEditContactTab>();
  const promiseCollector = usePromiseCollector();
  const peerId = tab.payload;

  promiseCollector.collect((async() => {
    const userId = peerId.toUserId();
    tab.container.classList.add('edit-peer-container', 'edit-contact-container');
    const isNew = !await tab.managers.appUsersManager.isContact(userId);
    tab.title.replaceChildren(i18n(isNew ? 'AddContactTitle' : 'Edit'));

    let nameInputField: InputField;
    let lastNameInputField: InputField;
    let noteInputField: InputFieldEmoji;
    let editPeer: EditPeer;
    let sharePhoneSignal: Signal<boolean>;

    let canSuggestBirthday = false;
    let needPhoneException = false;

    let photoSectionContainer: HTMLElement | undefined;

    async function buildPhotoSection(): Promise<HTMLElement> {
      const [user, fullUser] = await Promise.all([
        tab.managers.appUsersManager.getUser(userId),
        tab.managers.appProfileManager.getProfile(userId)
      ]);
      const hasPersonal = !!fullUser?.personal_photo;
      const firstName = user.first_name || '';

      const btnSetPhoto = Button('btn-primary btn-transparent', {
        icon: 'cameraadd',
        text: hasPersonal ? 'UserInfo.UpdatePhotoFor' : 'UserInfo.SetPhotoFor',
        textArgs: [firstName]
      });
      attachClickEvent(btnSetPhoto, () => {
        pickAvatarAndUpload({
          managers: tab.managers,
          mode: {userId},
          onUploaded: () => {
            toastNew({langPackKey: 'UserInfo.PhotoSetToast', langPackArguments: [firstName]});
            refreshPhotoSection();
          }
        });
      }, {listenerSetter: tab.listenerSetter});

      const btnSuggestPhoto = Button('btn-primary btn-transparent', {
        icon: 'edit',
        text: 'UserInfo.SuggestPhotoFor',
        textArgs: [firstName]
      });
      attachClickEvent(btnSuggestPhoto, () => {
        pickAvatarAndUpload({
          managers: tab.managers,
          mode: {userId, suggest: true},
          onUploaded: () => {
            toastNew({langPackKey: 'UserInfo.PhotoSuggestedToast', langPackArguments: [firstName]});
            refreshPhotoSection();
          }
        });
      }, {listenerSetter: tab.listenerSetter});

      let btnResetPhoto: HTMLElement;
      if(hasPersonal) {
        btnResetPhoto = Button('btn-primary btn-transparent danger', {
          icon: 'delete',
          text: 'UserInfo.RemovePersonalPhoto'
        });
        attachClickEvent(btnResetPhoto, async() => {
          try {
            await confirmationPopup({
              titleLangKey: 'UserInfo.ResetCustomPhoto',
              descriptionLangKey: 'UserInfo.ResetCustomPhotoDescription',
              button: {langKey: 'Reset', isDanger: true}
            });
          } catch{ return; }
          try {
            await tab.managers.appProfileManager.uploadContactProfilePhoto({userId, save: true});
          } catch(err) {
            toastError(err as ApiError, 'reset contact photo error', tab.managers);
            return;
          }

          toastNew({langPackKey: 'UserInfo.PhotoResetToast'});
          refreshPhotoSection();
        }, {listenerSetter: tab.listenerSetter});
      }

      return wrapSolidComponent(() => (
        <Section caption="UserInfo.CustomPhotoHelp">
          {btnSetPhoto}
          {btnSuggestPhoto}
          {btnResetPhoto}
        </Section>
      ), tab.middlewareHelper.get());
    }

    async function refreshPhotoSection() {
      const old = photoSectionContainer;
      if(!old?.isConnected) return;
      // Force-refetch the full user before rebuilding: right after a set/suggest/reset
      // the cached full user is stale (re-populated by the updateUser local update with
      // the old personal_photo), so getProfile() alone would keep the wrong Set/Update
      // label + Reset-button visibility. refreshFullPeer drops the cache + refetches.
      await tab.managers.appProfileManager.refreshFullPeer(peerId);
      if(!old.isConnected) return;
      const fresh = await buildPhotoSection();
      if(!old.isConnected) return;
      old.replaceWith(fresh);
      photoSectionContainer = fresh;
    }

    {
      const inputFields: InputField[] = [];
      let rowsContainer: HTMLElement;

      const inputWrapper = document.createElement('div');
      inputWrapper.classList.add('input-wrapper');

      nameInputField = new InputField({
        label: 'FirstName',
        name: 'contact-name',
        maxLength: 70,
        required: true
      });
      lastNameInputField = new InputField({
        label: 'LastName',
        name: 'contact-lastname',
        maxLength: 70
      });

      if(userId) {
        const user = await tab.managers.appUsersManager.getUser(userId);

        if(isNew) {
          nameInputField.setDraftValue(user.first_name);
          lastNameInputField.setDraftValue(user.last_name);
        } else {
          nameInputField.setOriginalValue(user.first_name);
          lastNameInputField.setOriginalValue(user.last_name);
        }
      }

      inputWrapper.append(nameInputField.container, lastNameInputField.container);
      inputFields.push(nameInputField, lastNameInputField);

      if(userId) {
        // getProfile (not getCachedFullUser): resetting a personal photo deletes
        // the cached full user, so a cached lookup here returns undefined and
        // crashes on reopen ("Cannot read properties of undefined (reading 'note')").
        const fullUser = await tab.managers.appProfileManager.getProfile(userId);
        noteInputField = createContactNoteField('contact-note');
        tab.middlewareHelper.get().onClean(() => noteInputField.cleanup());
        noteInputField.setRichOriginalValue(fullUser?.note ?? {_: 'textWithEntities', text: '', entities: []});
        inputFields.push(noteInputField);
        inputWrapper.append(noteInputField.container);

        canSuggestBirthday = !fullUser?.birthday;
        needPhoneException = !!fullUser?.settings?.pFlags.need_contacts_exception;
      }

      editPeer = new EditPeer({
        peerId: peerId,
        inputFields,
        listenerSetter: tab.listenerSetter,
        doNotEditAvatar: true,
        middleware: tab.middlewareHelper.get()
      });
      tab.content.append(editPeer.nextBtn);

      if(peerId) {
        const div = document.createElement('div');
        div.classList.add('avatar-edit');
        div.append(editPeer.avatarElem.node);

        const notificationsSignal = createSignal(false);

        tab.listenerSetter.add(rootScope)('notify_settings', async(update) => {
          const {peer} = update;
          if((peer._ === 'notifyPeer' || peer._ === 'notifyForumTopic') && getPeerId(peer.peer) !== peerId) {
            return;
          }

          const enabled = !(await tab.managers.appNotificationsManager.isPeerLocalMuted({peerId}));
          notificationsSignal[1](enabled);
        });

        const profileNameDiv = document.createElement('div');
        profileNameDiv.classList.add('profile-name');
        profileNameDiv.append(new PeerTitle({
          peerId
        }).element);

        const profileSubtitleDiv = document.createElement('div');
        profileSubtitleDiv.classList.add('profile-subtitle');
        profileSubtitleDiv.append(i18n('EditContact.OriginalName'));

        tab.scrollable.append(div, profileNameDiv, profileSubtitleDiv);
        rowsContainer = document.createElement('div');

        if(!isNew) {
          const enabled = !(await tab.managers.appNotificationsManager.isPeerLocalMuted({peerId}));
          notificationsSignal[1](enabled);

          renderComponent({
            element: rowsContainer,
            Component: () => (
              <>
                <Row>
                  <Row.CheckboxFieldToggle>
                    <CheckboxFieldTsx
                      signal={notificationsSignal}
                      toggle
                      onChange={(checked) => tab.managers.appMessagesManager.togglePeerMute({peerId, mute: !checked})}
                    />
                  </Row.CheckboxFieldToggle>
                  <Row.Title>{i18n('Notifications')}</Row.Title>
                  <Row.Subtitle>{i18n(notificationsSignal[0]() ? 'Checkbox.Enabled' : 'Checkbox.Disabled')}</Row.Subtitle>
                </Row>
                {canSuggestBirthday && (
                  <Row
                    clickable={() => {
                      showBirthdayPopup({
                        suggestForPeer: peerId,
                        onSave: (it) => it ? suggestUserBirthday(userId, it) : false
                      });
                    }}
                  >
                    <Row.Icon icon="gift_filled" />
                    <Row.Title>{i18n('SuggestBirthdayRow')}</Row.Title>
                  </Row>
                )}
              </>
            ),
            middleware: tab.middlewareHelper.get()
          });
        } else {
          const user = await tab.managers.appUsersManager.getUser(userId);
          renderComponent({
            element: rowsContainer,
            Component: () => (
              <Row>
                <Row.Icon icon="phone_filled" />
                <Row.Title>{user.phone ? <span dir="ltr">{formatUserPhone(user.phone)}</span> : i18n('MobileHidden')}</Row.Title>
                <Row.Subtitle>{
                  user.phone ?
                    i18n('Phone') :
                    i18n('MobileHiddenExceptionInfo', [new PeerTitle({peerId}).element])
                }</Row.Subtitle>
              </Row>
            ),
            middleware: tab.middlewareHelper.get()
          });
        }
      }

      tab.scrollable.append(wrapSolidComponent(() => (
        <Section noDelimiter>
          {inputWrapper}
          {rowsContainer}
        </Section>
      ), tab.middlewareHelper.get()));
    }

    if(!isNew) {
      photoSectionContainer = await buildPhotoSection();
      tab.scrollable.append(photoSectionContainer);

      const btnDelete = Button('btn-primary btn-transparent danger', {icon: 'delete', text: 'PeerInfo.DeleteContact'});

      attachClickEvent(btnDelete, () => {
        confirmDeleteContacts([peerId]).then(() => {
          const toggle = toggleDisability([btnDelete], true);

          tab.managers.appUsersManager.deleteContacts([userId]).then(() => {
            tab.close();
          }, () => {
            toggle();
          });
        }, noop);
      }, {listenerSetter: tab.listenerSetter});

      tab.scrollable.append(wrapSolidComponent(() => (
        <Section>
          {btnDelete}
        </Section>
      ), tab.middlewareHelper.get()));
    } else if(needPhoneException) {
      const peerTitle = await wrapPeerTitle({peerId});
      sharePhoneSignal = createSignal(true);

      tab.scrollable.append(wrapSolidComponent(() => (
        <Section
          caption="NewContact.Exception.ShareMyPhoneNumber.Desc"
          captionArgs={[peerTitle]}
        >
          <Row>
            <Row.CheckboxField>
              <CheckboxFieldTsx signal={sharePhoneSignal} />
            </Row.CheckboxField>
            <Row.Title>{i18n('NewContact.Exception.ShareMyPhoneNumber')}</Row.Title>
          </Row>
        </Section>
      ), tab.middlewareHelper.get()));
    }

    attachClickEvent(editPeer.nextBtn, async() => {
      if(editPeer.showInvalidField(tab.scrollable)) return;
      editPeer.nextBtn.disabled = true;

      try {
        await tab.managers.appUsersManager.addContact(
          userId,
          nameInputField.value,
          lastNameInputField.value,
          (await tab.managers.appUsersManager.getUser(userId)).phone || '',
          sharePhoneSignal?.[0]()
        );

        if(noteInputField.isChanged()) {
          await tab.managers.appProfileManager.updateUserNote(userId, noteInputField.richValue);
        }
      } catch(error) {
        console.error(error);
        toastNew({langPackKey: 'Error.AnError'});
        return;
      } finally {
        editPeer.nextBtn.removeAttribute('disabled');
      }

      tab.close();
    }, {listenerSetter: tab.listenerSetter, cancelMouseDown: true});
  })());

  return null;
};

export default EditContact;
