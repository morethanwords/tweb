import {createEffect, createSignal, For, Show} from 'solid-js';
import type {UrlAuthResult, User} from '@layer';
import type {AppManagers} from '@lib/managers';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import confirmationPopup, {type ConfirmationPopupRejectReason} from '@components/confirmationPopup';
import {AvatarNewTsx} from '@components/avatarNew';
import {ButtonMenuSelect} from '@components/buttonMenuSelect';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {IconTsx} from '@components/iconTsx';
import MediaHeader from '@components/mediaHeader';
import Row from '@components/rowTsx';
import Section from '@components/section';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import formatUserPhone from '@components/wrappers/formatUserPhone';
import keepLeftToRight from '@helpers/dom/keepLeftToRight';
import wrapLeftToRight from '@helpers/dom/wrapLeftToRight';
import noop from '@helpers/noop';
import {I18nTsx} from '@helpers/solid/i18n';
import classNames from '@helpers/string/classNames';
import AccountController from '@lib/accounts/accountController';
import bindManagersToAccount from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {i18n} from '@lib/langPack';
import getEmojiUnified from '@lib/richTextProcessor/getEmojiUnified';
import wrapEmojiText, {EmojiTextTsx} from '@lib/richTextProcessor/wrapEmojiText';
import styles from '@components/popups/urlAuth.module.scss';

type LoginRequest = UrlAuthResult.urlAuthResultRequest;

type LoginAccount = {
  accountNumber: ActiveAccountNumber,
  managers: AppManagers,
  user: User.user
};

export type UrlAuthLogin = {
  result: UrlAuthResult,
  /** Who the user logged in to, as the login's own toast names it */
  name: HTMLElement,
  /** The number was asked for and not given */
  withoutPhone?: boolean
};

type UrlAuthOptions = {
  managers: AppManagers,
  url: string,
  request: LoginRequest,
  /** The button the login was asked with: its message is of this account, so no other can answer */
  button?: {peerId: PeerId, mid: number, buttonId?: number}
};

function createServiceName(request: LoginRequest) {
  const element = document.createElement('b');
  if(!request.pFlags.is_app) {
    element.append(request.domain);
    keepLeftToRight(element);
  } else {
    element.dir = 'auto';
    element.append(request.verified_app_name ? wrapEmojiText(request.verified_app_name) : i18n('BotAuthUnverifiedApp'));
  }

  return element;
}

const getUserName = (user: User.user) => [user.first_name, user.last_name].filter(Boolean).join(' ');

async function getLoginAccounts({managers, button}: UrlAuthOptions): Promise<LoginAccount[]> {
  const {accountNumber: ownAccountNumber} = getManagersSession(managers);
  const accounts = button ? [] : await AccountController.getAccounts();
  if(!accounts.some(([accountNumber]) => accountNumber === ownAccountNumber)) {
    accounts.unshift([ownAccountNumber, await AccountController.get(ownAccountNumber)]);
  }

  return Promise.all(accounts.map(async([accountNumber, {userId, firstName, lastName, phone}]): Promise<LoginAccount> => {
    const accountManagers = accountNumber === ownAccountNumber ? managers : bindManagersToAccount(managers, accountNumber);
    return {
      accountNumber,
      managers: accountManagers,
      // * an account not opened here yet has only what its sign-in has kept
      user: await accountManagers.appUsersManager.getSelf() ??
        {_: 'user', id: userId, first_name: firstName || lastName ? firstName : '' + userId, last_name: lastName, phone, pFlags: {}}
    };
  }));
}

const LoginHeader = () => (
  <PopupElement.Header>
    <PopupElement.CloseButton />
    <PopupElement.Title title="BotAuthNotificationTitle" />
  </PopupElement.Header>
);

/** Nothing when it is closed with no code picked */
function pickMatchCode(options: {codes: string[], request: LoginRequest, managers: AppManagers}) {
  return new Promise<string | undefined>((resolve) => {
    const {codes, request, managers} = options;
    const isEmoji = codes.every((code) => getEmojiUnified(code));
    let picked: string | undefined;

    createPopup(() => (
      <PopupElement
        class={styles.popup}
        closable
        holdPresses
        managers={managers}
        onClose={() => resolve(picked)}
      >
        <LoginHeader />
        <PopupElement.Body>
          <MediaHeader>
            <MediaHeader.Title size={20}>
              <I18nTsx key={isEmoji ? 'BotAuthSelectEmoji' : 'BotAuthSelectCode'} />
            </MediaHeader.Title>
            <MediaHeader.Subtitle color="secondary">
              <I18nTsx key="BotAuthLoginRequestFrom" args={[createServiceName(request)]} />
            </MediaHeader.Subtitle>
          </MediaHeader>
          <div class={styles.codes}>
            <For each={codes}>{(code) => (
              <PopupElement.Button
                noDefaultClass
                class={classNames(styles.code, isEmoji && styles.emoji)}
                callback={() => {
                  picked = code;
                }}
              >
                <span dir="ltr">{wrapEmojiText(code)}</span>
              </PopupElement.Button>
            )}</For>
          </div>
        </PopupElement.Body>
      </PopupElement>
    ));
  });
}

/** Whether the service gets the number; nothing when the question is closed unanswered */
function askPhoneNumber(request: LoginRequest, phone: string, managers: AppManagers): Promise<boolean | undefined> {
  const number = wrapLeftToRight(formatUserPhone(phone));
  return confirmationPopup({
    managers,
    titleLangKey: 'PrivacyPhone',
    descriptionLangKey: 'BotAuthPhoneNumberText',
    descriptionLangArgs: [createServiceName(request), number],
    button: {langKey: 'Allow'},
    cancelButton: {langKey: 'BotAuthPhoneNumberDeny'},
    rejectWithReason: true,
    // * it comes up right under the press on Log In
    holdPresses: true,
    // * Enter pressed on the passcode screen, which lies over the open popups, must not give the number away
    btnConfirmOnEnter: () => undefined
  }).then(() => true, (reason: ConfirmationPopupRejectReason) => reason === 'canceled' ? false : undefined);
}

function AccountRow(props: {
  account: LoginAccount,
  /** Leads to the other accounts */
  clickable?: boolean,
  disabled?: boolean,
  ref?: (element: HTMLElement) => void
}) {
  return (
    <Row ref={props.ref} clickable={props.clickable} disabled={props.disabled}>
      <Row.Media size="abitbigger">
        <Show when={props.account} keyed>{(account) => (
          <AvatarNewTsx
            size={42}
            accountNumber={account.accountNumber}
            peerId={account.user.id.toPeerId()}
            peer={account.user}
          />
        )}</Show>
      </Row.Media>
      <Row.Title><EmojiTextTsx text={getUserName(props.account.user)} /></Row.Title>
      <Row.Subtitle>{i18n('BotAuthAccount')}</Row.Subtitle>
      <Show when={props.clickable}>
        <Row.RightContent class={styles.chevron}>
          <IconTsx icon="down" />
        </Row.RightContent>
      </Show>
    </Row>
  );
}

function AccountPicker(props: {
  accounts: LoginAccount[],
  account: LoginAccount,
  disabled: boolean,
  onPick: (account: LoginAccount) => void
}) {
  const [menuOpen, setMenuOpen] = createSignal(false);
  let row!: HTMLElement;
  createEffect(() => row.setAttribute('aria-expanded', '' + menuOpen()));
  return (
    <ButtonMenuSelect<LoginAccount>
      onToggleMenu={setMenuOpen}
      single
      value={[props.account]}
      options={props.accounts}
      optionKey={(account) => '' + account.accountNumber}
      // * the chosen one picked again comes as nothing
      onValueChange={([account]) => account && !props.disabled && props.onPick(account)}
      renderOption={({option, chosen}) => (
        <>
          <AvatarNewTsx
            class="btn-menu-item-icon is-external btn-menu-item-avatar"
            size={24}
            accountNumber={option.accountNumber}
            peerId={option.user.id.toPeerId()}
            peer={option.user}
          />
          <div class="btn-menu-item-text" dir="auto"><EmojiTextTsx text={getUserName(option.user)} /></div>
          {chosen && <IconTsx icon="check" class="btn-menu-item-icon-right" />}
        </>
      )}
      direction="bottom-left"
    >
      <AccountRow
        ref={(element) => {
          row = element;
          element.setAttribute('aria-haspopup', 'listbox');
        }}
        account={props.account}
        clickable
        disabled={props.disabled}
      />
    </ButtonMenuSelect>
  );
}

function confirmLogin(options: UrlAuthOptions & {
  accounts: LoginAccount[],
  account: LoginAccount,
  /** Picked and checked before the confirmation (`match_codes_first`) */
  matchCode?: string,
  ask: (account: LoginAccount) => Promise<UrlAuthResult>,
  decline: (account: LoginAccount) => void
}) {
  const {managers, url, button, accounts, ask, decline} = options;

  return new Promise<UrlAuthLogin | 'declined' | undefined>((resolve, reject) => {
    createPopup(() => {
      const [show, setShow] = createSignal(true);
      const [login, setLogin] = createSignal({account: options.account, request: options.request});
      const [allowMessages, setAllowMessages] = createSignal(false);
      const [busy, setBusy] = createSignal(false);
      const [sent, setSent] = createSignal(false);
      const request = () => login().request;
      const device = () => [request().browser, request().platform].filter(Boolean).join(', ');
      const address = () => [request().ip, request().region].filter(Boolean).join(', ');
      const {bot} = options.request;
      let answered = false;

      const pickAccount = async(account: LoginAccount) => {
        setBusy(true);
        try {
          const result = await ask(account);
          if(answered) {
            return;
          }

          if(result._ === 'urlAuthResultRequest') {
            setLogin({account, request: result});
          } else {
            // * nobody has agreed to anything yet, whatever the server took (tdesktop's reloadForSession)
            toastError(undefined, 'url auth account', managers);
          }
        } catch(err) {
          if(answered) {
            return;
          }

          if((err as ApiError)?.type === 'URL_EXPIRED') {
            answered = true;
            reject(err);
            setShow(false);
          } else {
            toastError(err as ApiError, 'url auth account', managers);
          }
        } finally {
          setBusy(false);
        }
      };

      const accept = async() => {
        const {account, request} = login();
        let {matchCode} = options;
        if(!matchCode && request.match_codes?.length) {
          matchCode = await pickMatchCode({codes: request.match_codes, request, managers});
          if(!matchCode) {
            return false;
          }
        }

        let sharePhone: boolean | undefined;
        if(request.pFlags.request_phone_number) {
          sharePhone = await askPhoneNumber(request, account.user.phone!, managers);
          if(sharePhone === undefined) {
            return false;
          }
        }

        if(answered) {
          return false;
        }

        answered = true;
        setSent(true);
        await account.managers.appSeamlessLoginManager.acceptUrlAuth(
          url,
          button?.peerId,
          button?.mid,
          button?.buttonId,
          (request.pFlags.request_write_access && allowMessages()) || undefined,
          matchCode,
          sharePhone || undefined
        ).then((result) => {
          resolve({result, name: createServiceName(request), withoutPhone: sharePhone === false});
        }, reject);
      };

      return (
        <PopupElement
          class={styles.popup}
          closable
          holdPresses
          show={show()}
          managers={managers}
          onClose={() => {
            if(!answered) {
              answered = true;
              // * closing it is a refusal too, but for a button's login, which only Decline refuses (tdesktop)
              if(!button) decline(login().account);
              resolve(undefined);
            }
          }}
        >
          <LoginHeader />
          <PopupElement.Scrollable>
            <MediaHeader marginBottom>
              <MediaHeader.Sticker
                size={80}
                element={() => (
                  <AvatarNewTsx
                    size={80}
                    accountNumber={options.account.accountNumber}
                    peerId={bot.id.toPeerId()}
                    peer={bot as User.user}
                  />
                )}
              />
              <MediaHeader.Title size={20}>
                <I18nTsx key="BotAuthTitle" args={[createServiceName(request())]} />
              </MediaHeader.Title>
              <MediaHeader.Subtitle color="secondary">
                <I18nTsx key={request().pFlags.is_app ? 'BotAuthAppSubtitle' : 'BotAuthSiteSubtitle'} />
              </MediaHeader.Subtitle>
            </MediaHeader>
            <Show when={accounts.length > 1 || button}>
              <Section>
                <Show when={!button} fallback={<AccountRow account={options.account} />}>
                  <AccountPicker accounts={accounts} account={login().account} disabled={busy() || sent()} onPick={pickAccount} />
                </Show>
              </Section>
            </Show>
            <Show when={device() || address()}>
              <Section caption="BotAuthInfo">
                <Show when={device()}>
                  <Row>
                    <Row.Icon icon="devices" />
                    <Row.Title>{device()}</Row.Title>
                    <Row.Subtitle>{i18n('AuthSessions.View.Device')}</Row.Subtitle>
                  </Row>
                </Show>
                <Show when={address()}>
                  <Row>
                    <Row.Icon icon="location" />
                    <Row.Title>{address()}</Row.Title>
                    <Row.Subtitle>{i18n('BotAuthIPAddress')}</Row.Subtitle>
                  </Row>
                </Show>
              </Section>
            </Show>
            <Show when={request().pFlags.request_write_access}>
              <Section
                caption={<I18nTsx key="BotAuthAllowMessagesInfo" args={[<b dir="auto"><EmojiTextTsx text={getUserName(bot as User.user)} /></b>]} />}
              >
                <Row disabled={sent()}>
                  <Row.CheckboxFieldToggle>
                    <CheckboxFieldTsx toggle disabled={sent()} checked={allowMessages()} onChange={setAllowMessages} />
                  </Row.CheckboxFieldToggle>
                  <Row.Title>{i18n('BotAuthAllowMessages')}</Row.Title>
                </Row>
              </Section>
            </Show>
          </PopupElement.Scrollable>
          <PopupElement.Footer>
            {/* no `confirm`: Enter pressed on the passcode screen over the window would log in */}
            <PopupElement.FooterButton langKey="BotAuthLogin" callback={accept} disabled={busy()} preloader />
            <PopupElement.FooterButton
              langKey="Decline"
              color="danger"
              disabled={sent()}
              cancel
              callback={() => {
                if(button && !answered) {
                  answered = true;
                  decline(login().account);
                  resolve('declined');
                }
              }}
            />
          </PopupElement.Footer>
        </PopupElement>
      );
    });
  });
}

/**
 * Confirms a login to a site or an app with what the server asks of it: the code shown on the login screen, the phone
 * number, the account it is meant for. Nothing when the user refused, or the link proved to be of no use (said so);
 * `declined` when a button's login was, and its link is still to open.
 */
export default async function showUrlAuthPopup(options: UrlAuthOptions): Promise<UrlAuthLogin | 'declined' | undefined> {
  const {managers, url, button} = options;
  let {request} = options;
  const session = getManagersSession(managers);
  const accounts = await getLoginAccounts(options);
  let account = accounts.find((account) => account.accountNumber === session.accountNumber)!;

  const ask = async(account: LoginAccount) => {
    const result = await account.managers.appSeamlessLoginManager.requestUrlAuth(
      url,
      button?.peerId,
      button?.mid,
      button?.buttonId
    );

    // * the number to be given is shown, and an account not opened here yet may be kept without it
    if(result._ === 'urlAuthResultRequest' && result.pFlags.request_phone_number && !account.user.phone) {
      [account.user] = await account.managers.appUsersManager.getApiUsers([{_: 'inputUserSelf'}]) as User.user[];
    }

    return result;
  };

  // * an account switched away from is not a refusal
  const decline = (account: LoginAccount) => {
    if(!isSessionLeaving(session)) {
      account.managers.appSeamlessLoginManager.declineUrlAuth(url).catch(noop);
    }
  };

  const hinted = request.user_id_hint && accounts.find(({user}) => user.id === request.user_id_hint);
  if(hinted && hinted !== account) {
    // * the account on screen can still answer when the hinted one cannot, but for a link that is over
    const result = await ask(hinted).catch((err: ApiError): undefined => {
      if(err?.type === 'URL_EXPIRED') {
        throw err;
      }
    });

    if(result?._ === 'urlAuthResultRequest') {
      account = hinted;
      request = result;
    }
  }

  if(isSessionLeaving(session)) {
    return;
  }

  let matchCode: string | undefined;
  if(request.pFlags.match_codes_first && request.match_codes?.length) {
    matchCode = await pickMatchCode({codes: request.match_codes, request, managers});
    if(!matchCode) {
      if(!button) decline(account);
      return;
    }

    const isValid = await account.managers.appSeamlessLoginManager.checkUrlAuthMatchCode(url, matchCode);
    if(isSessionLeaving(session)) {
      return;
    }

    if(!isValid) {
      toastNew({langPackKey: 'BotAuthLoggedInFailNoDomain'});
      return;
    }
  }

  return confirmLogin({...options, request, accounts, account, matchCode, ask, decline});
}
