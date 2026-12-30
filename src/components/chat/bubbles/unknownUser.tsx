import {createResource, Show, JSX} from 'solid-js';
import {PeerSettings, User, UserFull} from '@layer';

import classNames from '@helpers/string/classNames';
import {PeerTitleTsx} from '@components/peerTitleTsx';

import stylesCommon from '@components/chat/bubbles/service.module.scss';
import styles from '@components/chat/bubbles/unknownUser.module.scss';

import {I18nTsx} from '@helpers/solid/i18n';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import {getCountryEmoji} from '@vendor/emoji';
import I18n from '@lib/langPack';
import {monthsLocalized} from '@helpers/date';
import {IconTsx} from '@components/iconTsx';
import formatDuration from '@helpers/formatDuration';
import noop from '@helpers/noop';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import rootScope from '@lib/rootScope';
import {StackedAvatarsTsx} from '@components/stackedAvatars';
import {wrapAdaptiveCustomEmoji} from '@components/wrappers/customEmojiSimple';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import Modes from '@config/modes';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {getServerTime} from '@stores/serverTime';

export function UnknownUserBubble(props: {
  peerId: PeerId,
  user: User.user,
  userFull: UserFull,
  peerSettings?: PeerSettings
}) {
  const countryName = () => {
    const country = I18n.countriesList.find((it) => it.iso2 === props.peerSettings?.phone_country);
    return country?.name ?? country?.default_name;
  };

  const registrationDate = () => {
    const monthStr = props.peerSettings?.registration_month;
    if(!monthStr) return;
    const m = monthStr.match(/^(\d{2})\.(\d{4})$/);
    if(!m) return monthStr;

    const [, month, year] = m;
    return monthsLocalized[Number(month) - 1] + ' ' + year;
  };

  const [commonChats] = createResource(() => {
    if(!props.userFull.common_chats_count) return;
    return rootScope.managers.appUsersManager.getCommonChats(props.peerId.toUserId(), 3, 0);
  });

  const Footer = (props: {
    icon: JSX.Element,
    text: JSX.Element
  }) => {
    return (
      <div class={/* @once */ styles.footer}>
        <span class={/* @once */ styles.footerIcon}>{props.icon}</span>
        <span>{props.text}</span>
      </div>
    );
  };

  return (
    <Show when={props.peerSettings?.phone_country || props.peerSettings?.registration_month}>
      <div class={/* @once */ styles.spacerTop} />
      <div class={/* @once */ classNames(stylesCommon.addon, styles.bubble)}>
        <div class={/* @once */ styles.head}>
          <PeerTitleTsx
            peerId={props.peerId}
            class={/* @once */ styles.peerTitle}
          />
          {!props.user.pFlags.contact && (
            <I18nTsx
              class={/* @once */ styles.notAContact}
              key="UnknownUserNotAContact"
            />
          )}
        </div>
        <div class={/* @once */ styles.table}>
          <div class={/* @once */ styles.tableLeft}>
            {props.peerSettings?.phone_country && <I18nTsx key="UnknownUserPhoneNumber" />}
            {props.peerSettings?.registration_month && <I18nTsx key="UnknownUserRegistrationDate" />}
            {props.userFull.common_chats_count && <I18nTsx key="UnknownUserSharedGroups" />}
          </div>
          <div class={/* @once */ styles.tableRight}>
            {props.peerSettings?.phone_country && (
              <div class={/* @once */ styles.phoneCountry}>
                {wrapEmojiText(getCountryEmoji(props.peerSettings.phone_country))}
                {countryName()}
              </div>
            )}
            {props.peerSettings?.registration_month && registrationDate()}
            {props.userFull.common_chats_count && (
              <div
                class={/* @once */ styles.commonChats}
                data-text-link
                role="button"
                tabindex={Modes.a11y ? 0 : undefined}
                aria-label={I18n.format('UnknownUserSharedGroups', true)}
                onClick={() => {
                  const {appSidebarRight} = hotReloadGuard;
                  const {sharedMediaTab} = appSidebarRight;
                  if(sharedMediaTab?.peerId !== props.peerId) return;
                  appSidebarRight.toggleSidebar(true);
                  sharedMediaTab.setSearchTab('groups').catch(noop);
                }}
                onKeyDown={buttonKeyDown}
              >
                <I18nTsx
                  key="RequestPeer.MultipleLimit.Groups"
                  args={String(props.userFull.common_chats_count)}
                />
                <StackedAvatarsTsx
                  peerIds={commonChats()?.chats.map((chat) => chat.id.toPeerId(true)) ?? []}
                  avatarSize={18}
                />
                <IconTsx class={styles.commonChatsArrow} icon="next" />
              </div>
            )}
          </div>
        </div>
        {!props.user.pFlags.verified && !props.user.pFlags.support && !props.user.bot_verification_icon && (
          <Footer
            icon={<IconTsx icon="info2_filled" />}
            text={<I18nTsx key="UnknownUserUnofficial" />}
          />
        )}
        {props.user.bot_verification_icon && props.userFull.bot_verification && (
          <Footer
            icon={wrapAdaptiveCustomEmoji({
              docId: props.user.bot_verification_icon,
              size: 32,
              as: 'span',
              wrapOptions: {
                textColor: 'white'
              }
            }).container}
            text={wrapRichText(props.userFull.bot_verification.description.text, {entities: props.userFull.bot_verification.description.entities})}
          />
        )}
      </div>

      <div class={/* @once */ styles.spacerBottom} />

      {props.peerSettings?.name_change_date && (
        <div class={/* @once */ classNames(stylesCommon.text, styles.text)}>
          <I18nTsx
            key="UnknownUserName"
            args={[wrapFormattedDuration(
              formatDuration(getServerTime() - props.peerSettings.name_change_date, 1)
            )]}
          />
        </div>
      )}

      {props.peerSettings?.photo_change_date && (
        <div class={/* @once */ classNames(stylesCommon.text, styles.text)}>
          <I18nTsx
            key="UnknownUserPhoto"
            args={[wrapFormattedDuration(
              formatDuration(getServerTime() - props.peerSettings.photo_change_date, 1)
            )]}
          />
        </div>
      )}
    </Show>
  )
}
