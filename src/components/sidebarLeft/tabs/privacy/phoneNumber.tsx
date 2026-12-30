import {Component, onMount} from 'solid-js';
import PrivacySection from '@components/privacySection';
import {i18n} from '@lib/langPack';
import anchorCopy from '@helpers/dom/anchorCopy';
import PrivacyType from '@appManagers/utils/privacy/privacyType';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import type {AppPrivacyPhoneNumberTab} from '@components/solidJsTabs/tabs';

const PrivacyPhoneNumber: Component = () => {
  const [tab] = useSuperTab<typeof AppPrivacyPhoneNumberTab>();
  const promiseCollector = usePromiseCollector();

  onMount(() => {
    tab.container.classList.add('privacy-tab', 'privacy-phone-number');
  });

  promiseCollector.collect((async() => {
    const formatted = '+' + (await tab.managers.appUsersManager.getSelf()).phone;
    // Both sections render their captions even when hidden, so each needs its own link.
    const createPublicCaption = () => {
      const caption = document.createElement('div');
      caption.append(
        i18n('PrivacyPhoneInfo'),
        document.createElement('br'),
        document.createElement('br'),
        i18n('PrivacyPhoneInfo4'),
        document.createElement('br'),
        anchorCopy({mePath: formatted})
      );
      return caption;
    };
    const captionEl = createPublicCaption();

    // * "added by phone" goes back to "Everybody" as the phone number's type changes, never as it loads: the two
    // * sections' rules come in any order, and a reset then would stand for a change nobody made
    let phoneType: PrivacyType;
    const phoneSection = new PrivacySection({
      tab,
      title: 'PrivacyPhoneTitle',
      inputKey: 'inputPrivacyKeyPhoneNumber',
      captions: [captionEl, captionEl, ''],
      exceptionTexts: ['PrivacySettingsController.NeverShare', 'PrivacySettingsController.AlwaysShare'],
      appendTo: tab.scrollable,
      onRadioChange: (type) => {
        if(phoneType !== undefined && type !== phoneType) {
          s.setRadio(PrivacyType.Everybody);
        }
        phoneType = type;
        s.radioSection.container.classList.toggle('hide', type !== PrivacyType.Nobody);
      },
      managers: tab.managers
    });

    const s = new PrivacySection({
      tab,
      title: 'PrivacyPhoneTitle2',
      inputKey: 'inputPrivacyKeyAddedByPhone',
      captions: [createPublicCaption(), i18n('PrivacyPhoneInfo3'), ''],
      noExceptions: true,
      skipTypes: [PrivacyType.Nobody],
      managers: tab.managers
    });

    tab.scrollable.container.insertBefore(s.radioSection.container, phoneSection.radioSection.container.nextSibling);
  })());

  return null;
};

export default PrivacyPhoneNumber;
