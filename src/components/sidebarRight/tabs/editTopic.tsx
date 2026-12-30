import {Component, createSignal} from 'solid-js';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import Modes from '@config/modes';
import toggleDisability from '@helpers/dom/toggleDisability';
import {makeMediaSize} from '@helpers/mediaSize';
import copy from '@helpers/object/copy';
import deepEqual from '@helpers/object/deepEqual';
import {ForumTopic} from '@layer';
import {GENERAL_TOPIC_ID, TOPIC_COLORS} from '@appManagers/constants';
import I18n, {i18n} from '@lib/langPack';
import getAbbreviation from '@lib/richTextProcessor/getAbbreviation';
import ButtonIcon from '@components/buttonIcon';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import EmojiTab from '@components/emoticonsDropdown/tabs/emoji';
import InputField from '@components/inputField';
import Row from '@components/rowTsx';
import Section from '@components/section';
import focusNewChatField from '@components/sidebarLeft/tabs/focusNewChatField';
import toastError from '@components/toastError';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import {wrapTopicIcon} from '@components/wrappers/messageActionTextNewUnsafe';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import type {AppEditTopicTab} from '@components/solidJsTabs/tabs';

// tdlib's MAX_FORUM_TOPIC_TITLE_LENGTH, the server's own limit
const TOPIC_TITLE_MAX_LENGTH = 128;
const size = 64;
const mediaSize = makeMediaSize(size, size);

type Topic = Parameters<typeof wrapTopicIcon>[0]['topic'];

const EditTopic: Component = () => {
  const [tab] = useSuperTab<typeof AppEditTopicTab>();
  const promiseCollector = usePromiseCollector();
  const {appImManager, appSidebarLeft} = useHotReloadGuard();
  const {peerId, threadId} = tab.payload;

  let colorIndex = 0;
  let topic: Topic | undefined;
  let originalTopic: ForumTopic.forumTopic | undefined;
  let iconDiv: HTMLElement;
  let emojiElement: HTMLElement;
  let confirmBtn: HTMLButtonElement;
  let nameInputField: InputField;

  const validate = () => {
    let isChanged = nameInputField.isValidToChange();
    if(!isChanged && originalTopic) {
      isChanged = topic?.icon_emoji_id !== originalTopic.icon_emoji_id;
    }

    confirmBtn.classList.toggle('hide', !isChanged);
  };

  const s = () => {
    if(topic?.icon_color) {
      colorIndex = TOPIC_COLORS.indexOf(topic.icon_color);
    }

    return setIcon(topic?.icon_emoji_id, undefined, true);
  };

  const setIcon = async(iconEmojiId?: Long, appendTo = iconDiv, force?: boolean) => {
    const title = nameInputField.value;

    const isMainIcon = appendTo === iconDiv;

    if(isMainIcon) {
      const newTopic: Topic = {
        id: topic?.id ?? 0,
        icon_color: TOPIC_COLORS[colorIndex],
        title: getAbbreviation(title, true).text || 'A',
        icon_emoji_id: iconEmojiId
      };

      const oldTopic = topic;
      topic = newTopic;

      if(
        force ||
        !oldTopic ||
        oldTopic.icon_color !== newTopic.icon_color ||
        oldTopic.title !== newTopic.title
      ) {
        setIcon(undefined, emojiElement);
      }

      if(deepEqual(oldTopic, newTopic) && !force) {
        return;
      }

      validate();
    }

    const currentTopic = topic;
    if(!currentTopic) return;

    const el = await wrapTopicIcon({
      topic: isMainIcon ? currentTopic : {...currentTopic, icon_emoji_id: undefined},
      customEmojiSize: mediaSize,
      middleware: tab.middlewareHelper.get()
    });

    const span = document.createElement('div');
    span.classList.add('edit-topic-icon');
    span.append(el);

    const oldEl = appendTo.lastElementChild as HTMLElement;
    appendTo.append(span);

    const applyFadeAnimation = (el: HTMLElement, fadeIn: boolean) => {
      const frames: Keyframe[] = [
        {opacity: '0', transform: 'scale(0.8)'},
        {opacity: '1', transform: 'scale(1)'}
      ];

      const animation = el.animate(frames, {
        duration: 200,
        iterations: 1,
        easing: 'ease-in-out',
        fill: 'forwards',
        direction: fadeIn ? 'normal' : 'reverse'
      });

      return new Promise<void>((resolve) => {
        animation.addEventListener('finish', () => {
          resolve();
        }, {once: true});
      });
    };

    if(oldEl) {
      applyFadeAnimation(oldEl, false).then(() => oldEl.remove());
    }

    applyFadeAnimation(span, true);
  };

  promiseCollector.collect((async() => {
    colorIndex = 0;
    const isNew = !threadId;
    const isGeneral = threadId === GENERAL_TOPIC_ID;
    tab.container.classList.add('edit-topic-container');

    if(threadId) {
      topic = originalTopic = copy(await tab.managers.dialogsStorage.getForumTopic(peerId, threadId));
    }

    {
      iconDiv = document.createElement('div');
      iconDiv.classList.add('edit-topic-icon-container');
      if(!threadId) {
        iconDiv.setAttribute('role', 'button');
        if(Modes.a11y) iconDiv.tabIndex = 0;
        iconDiv.setAttribute('aria-label', I18n.format('AccDescr.ChangeTopicColor', true));
      }

      !threadId && attachClickEvent(iconDiv, () => {
        if(topic?.icon_emoji_id) {
          return;
        }

        colorIndex = (colorIndex + 1) % TOPIC_COLORS.length;
        setIcon();
      }, {listenerSetter: tab.listenerSetter});

      if(threadId) {
        iconDiv.classList.add('disable-hover');
      }

      const inputWrapper = document.createElement('div');
      inputWrapper.classList.add('input-wrapper');

      nameInputField = new InputField({
        label: 'ForumTopic.Name.Placeholder',
        withLinebreaks: false,
        name: 'topic-name',
        maxLength: TOPIC_TITLE_MAX_LENGTH,
        required: true
      });

      if(topic) {
        nameInputField.setOriginalValue(topic.title, true);
      }

      confirmBtn = ButtonIcon('check btn-confirm blue hide', {noRipple: true, ariaLabel: 'Save'});
      tab.header.append(confirmBtn);

      attachClickEvent(confirmBtn, () => {
        const toggle = toggleDisability([confirmBtn], true);
        if(threadId) {
          tab.managers.appMessagesManager.editForumTopic({
            peerId,
            topicId: threadId,
            title: nameInputField.value,
            iconEmojiId: topic?.icon_emoji_id || 0
          }).then(() => {
            tab.close();
          }).catch((err) => {
            console.error('edit topic error', err);
            toggle();
          });
        } else {
          tab.managers.appMessagesManager.createForumTopic({
            peerId,
            iconColor: TOPIC_COLORS[colorIndex],
            iconEmojiId: topic?.icon_emoji_id,
            title: nameInputField.value
          }).then((threadId) => {
            tab.close();
            appImManager.setInnerPeer({
              peerId,
              threadId
            });
          }).catch((err) => {
            console.error('create topic error', err);
            toggle();
          });
        }
      }, {listenerSetter: tab.listenerSetter});

      tab.listenerSetter.add(nameInputField.input)('input', () => {
        validate();
        setIcon(topic?.icon_emoji_id);
      });

      inputWrapper.append(nameInputField.container);
      focusNewChatField(tab, nameInputField.input);

      tab.scrollable.append(wrapSolidComponent(() => (
        <Section name={isGeneral ? 'CreateGeneralTopicTitle' : 'CreateTopicTitle'}>
          {iconDiv}
          {inputWrapper}
        </Section>
      ), tab.middlewareHelper.get()));
    }

    const promises: Promise<any>[] = [];

    if(!isGeneral) {
      let sectionContent!: HTMLElement;
      const section = wrapSolidComponent(() => (
        <Section
          class="edit-topic-emoticons-container"
          contentProps={{ref: (element) => sectionContent = element}}
        />
      ), tab.middlewareHelper.get());

      const emojiTab = new EmojiTab({
        managers: tab.managers,
        isStandalone: true,
        noRegularEmoji: true,
        mainSets: () => {
          return tab.managers.appStickersManager.getLocalStickerSet('inputStickerSetEmojiDefaultTopicIcons')
          .then((messagesStickerSet) => messagesStickerSet?.documents.map((doc) => doc.id) ?? []);
        },
        onClick: (emoji) => {
          emojiTab.setActive(!emoji.docId ? {emoji: undefined, docId: undefined} : emoji);
          setIcon(emoji.docId);
        }
      });
      emojiTab.getContainerSize = () => ({
        width: appSidebarLeft.rect.width,
        height: 400
      });

      tab.middlewareHelper.onDestroy(() => {
        emojiTab.destroy();
      });

      emojiTab.container.classList.remove('tabs-tab');

      emojiElement = document.createElement('span');
      emojiElement.classList.add('super-emoji-topic-icon');

      const promise = emojiTab.init().then(async() => {
        const category = emojiTab.getCustomCategory();

        const iconEmojiId = topic?.icon_emoji_id;
        emojiTab.addEmojiToCategory({
          category,
          element: emojiElement,
          batch: false,
          prepend: true,
          active: !iconEmojiId
        });

        if(iconEmojiId) {
          emojiTab.setActive({docId: iconEmojiId, emoji: ''});
        }
      });

      promises.push(promise);

      sectionContent.replaceWith(emojiTab.container);
      tab.scrollable.append(section);
    } else {
      const hiddenSignal = createSignal(!originalTopic?.pFlags.hidden);
      const [busy, setBusy] = createSignal(false);
      const section = wrapSolidComponent(() => (
        <Section caption="EditTopicHideInfo">
          <Row disabled={busy()}>
            <Row.CheckboxFieldToggle>
              <CheckboxFieldTsx
                disabled={busy()}
                signal={hiddenSignal}
                toggle
                onChange={(checked) => {
                  const promise = tab.managers.appMessagesManager.editForumTopic({
                    peerId,
                    topicId: threadId,
                    hidden: !checked
                  });

                  setBusy(true);
                  promise.catch((err: ApiError) => {
                    hiddenSignal[1](!checked);
                    toastError(err, 'hide topic error', tab.managers);
                  }).finally(() => setBusy(false));
                }}
              />
            </Row.CheckboxFieldToggle>
            <Row.Title>{i18n('EditTopicHide')}</Row.Title>
          </Row>
        </Section>
      ), tab.middlewareHelper.get());

      tab.scrollable.append(section);
    }

    await Promise.all(promises);
    await s();
  })());

  return null;
};

export default EditTopic;
