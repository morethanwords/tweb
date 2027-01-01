import {readFileSync} from 'fs';
import {join, relative, resolve} from 'path';
import {readLangStrings} from '../../src/scripts/lib/readLangStrings';
import {walkLangArguments} from '../../src/scripts/lib/validateLangStrings';
import matchUrlProtocol from '../../src/lib/richTextProcessor/matchUrlProtocol';
import walkSources from '../../src/tests/helpers/walkSources';

/** An argument of a string: text and numbers as they are, `link` an empty anchor the string's `[label]()` fills, `text` another string */
export type ToastArg = string | number | {link: true} | {text: ToastText};
export type ToastText = {key: string, args?: ToastArg[]};

export type ToastScreen = {
  item: string,
  sources: string[]
} & ({
  kind: 'toast',
  title?: ToastText,
  text: ToastText,
  /** `makeUndoToastContent` around the text */
  undo?: boolean,
  /** A link after the text, as `anchorCallback` with this string in it */
  action?: ToastText
} | {
  kind: 'confirm',
  title?: ToastText | string,
  description?: ToastText,
  /** One that closes the popup (`isCancel`) takes the place of the Cancel added beside the others */
  buttons: (ToastText & {isCancel?: true})[],
  /** The only button closes the popup: no Cancel is added beside it */
  buttonIsCancel?: true,
  /** What stands in the place of Cancel */
  cancelButton?: ToastText,
  /** Shown for a peer: its avatar stands beside the title, which has that much less room */
  peer?: true,
  checkboxes?: ToastText[]
} | {
  kind: 'chatToast',
  icon: Icon,
  title?: ToastText,
  text: ToastText
} | {
  kind: 'dropZone',
  drops: {icon?: Icon, header: ToastText, subtitle?: ToastText}[]
} | {
  kind: 'dateMenu'
} | {
  kind: 'peerStatus',
  mode: 'typingUser' | 'typingChat' | 'typingPair' | 'typingMulti' | 'onlineCount'
});

const ROOT = resolve(__dirname, '../..');
const SKIP_DIRS = ['vendor', 'tests', 'scripts', 'popupSandbox', 'bubbleSandbox'];
const SKIP_FILES = new Set(['src/lang.ts', 'src/langSign.ts', 'src/layer.d.ts']);

const PEER_NAME = 'Alice Johnson';
const SAMPLE_STRINGS = [PEER_NAME, 'Tech News', 'example.com', 'Bob'];
const SAMPLE_COUNT = 3;
const giftName = 'Plush Pepe #123';
const peerRequest = ['Tech News', 'Example Bot', 'Example Bot', 'Tech News'];
const countText = (key: string, count = SAMPLE_COUNT): ToastArg => ({text: {key, args: [count]}});
const stars = (amount: number) => countText('Stars', amount);
// strings whose arguments are not names: what the call site passes there
const SAMPLE_ARGS: Record<string, ToastArg[]> = {
  'SlowModeHint': [countText('Minutes', 4)],
  'PaymentInfoHint': ['$4.99', 'Premium Sticker Pack'],
  'BotAuthLoggedInSuccess': ['example.com'],
  'AreYouSureShareMyContactInfoUser': ['+1 202 555 0145', PEER_NAME],
  'SuggestedPosts.AcceptOfferDescription.ForAdminPaid': [PEER_NAME, stars(85), '85%', 24],
  'SuggestedPosts.AcceptOfferDescription.ForSubscriberPaid': ['Tech News', stars(100), 'Dec 21, 14:30'],
  'SuggestedPosts.AcceptOfferDescription.ForSubscriberPaidNow': ['Tech News', stars(100)],
  'PaidMessages.UserChargesForOneMessageWarning': [PEER_NAME, stars(10), stars(10)],
  'PaidMessages.UserChargesForMultipleMessageWarning': [PEER_NAME, stars(10), stars(10 * SAMPLE_COUNT), SAMPLE_COUNT],
  'PostsSearch.StarsSpent': [stars(10)],
  'StarGiftResalePriceChangedText': [stars(1500)],
  'StarGiftResaleBuyConfirm': [stars(1500)],
  'StarGiftResaleBoughtSelf': [giftName],
  'StarGiftUnlistTitle': [giftName],
  'StarGiftFragmentTransferText': [giftName],
  'StarGiftResaleCooldown': [countText('Days')],
  'StarGiftTransferCooldown': [countText('Days')],
  'GiftCode.Activation.After': ['Dec 21, 14:30', {link: true}],
  'CantBoostTooOftenDescription': [countText('Hours')],
  'Boost.Reassign.Wait': [countText('MoreBoosts'), {link: true}],
  'BoostingReassignedFromPlural': [SAMPLE_COUNT, countText('BoostingFromOtherChannel', 2)],
  'RequestPeer.MultipleLimit': [countText('RequestPeer.MultipleLimit.Users')],
  'Chat.Service.PeerRequest.Confirm.Add': peerRequest,
  'Chat.Service.PeerRequest.Confirm.Permission': [...peerRequest, {text: {key: 'EditAdminPostMessages'}}],
  'ResetPassword.Wait': [countText('Days')],
  'CreateBot.TooManyBotsCreated': [countText('Hours')],
  'Wallet.Backup.RotateFailedText': [{text: {key: 'Error.AnError'}}],
  'Wallet.Collectible.Sent': [giftName, PEER_NAME],
  'TerminateWebSessionText': ['example.com'],
  'OpenUrlAlert2': ['https://example.com'],
  'OpenUrlOption1': ['example.com', PEER_NAME],
  'ChannelVisibility.Confirm.MakePrivate.Channel': ['technews'],
  'ChannelVisibility.Confirm.MakePrivate.Group': ['technews'],
  'Attach.FileEmpty': ['notes.txt'],
  'Dictation.Google.Text': ['English'],
  'Dictation.Downloading': ['English'],
  'Dictation.DownloadFailed': ['English'],
  'Calendar.ClearHistory.Confirm': [countText('Calendar.ClearHistory.SelectedDays')],
  'Wallet.Details.FeesText': [' ($0.01)', countText('Wallet.Details.Transfers')]
};

type LangEntry = {key: string, value: string, plural?: string};

function loadStrings() {
  const strings = new Map<string, {value: string, plural: boolean}>();
  for(const {key, value, plural} of readLangStrings() as LangEntry[]) {
    if(!plural || plural === 'other') strings.set(key, {value, plural: !!plural});
  }
  return strings;
}

/** The arguments a string takes, read the way `I18n.superFormatter` consumes them: indexed placeholders first, then the rest in order */
function sampleArgs(value: string, plural: boolean): ToastArg[] {
  const args: ToastArg[] = [];
  walkLangArguments(value, (url) => !matchUrlProtocol(url), (index, type) => {
    args[index] ??= type === 'link' ? {link: true} : type === 'd' || (plural && !index) ? SAMPLE_COUNT : SAMPLE_STRINGS[index % SAMPLE_STRINGS.length];
  });

  for(let i = 0; i < args.length; ++i) args[i] ??= PEER_NAME;
  return args;
}

/** Skips a string literal, template literal or comment that starts at `i`; returns where it ends, or `i` when nothing does */
function skipToken(source: string, i: number) {
  const char = source[i];
  if(char === '\'' || char === '"' || char === '`') {
    for(let j = i + 1; j < source.length; ++j) {
      if(source[j] === '\\') ++j;
      else if(source[j] === char) return j + 1;
    }
  } else if(char === '/' && source[i + 1] === '/') {
    const end = source.indexOf('\n', i);
    return end === -1 ? source.length : end;
  } else if(char === '/' && source[i + 1] === '*') {
    return source.indexOf('*/', i) + 2;
  }
  return i;
}

/** The end of the expression at `start`: the first `,`, `;` or closing bracket outside nested brackets */
function expressionEnd(source: string, start: number) {
  let depth = 0;
  for(let i = start; i < source.length;) {
    const skipped = skipToken(source, i);
    if(skipped !== i) {
      i = skipped;
      continue;
    }

    const char = source[i];
    if('([{'.includes(char)) ++depth;
    else if(')]}'.includes(char)) {
      if(!depth) return i;
      --depth;
    } else if((char === ',' || char === ';') && !depth) return i;
    ++i;
  }
  return source.length;
}

/** The top-level properties of the object literal whose `{` is at `open`: name → expression (a shorthand is its own name) */
function readObject(source: string, open: number) {
  const properties = new Map<string, string>();
  let i = open + 1;
  for(;;) {
    while(/[\s,]/.test(source[i]) || skipToken(source, i) !== i && source[i] === '/') {
      i = /[\s,]/.test(source[i]) ? i + 1 : skipToken(source, i);
    }
    if(source[i] === '}' || i >= source.length) return properties;

    const name = source.slice(i).match(/^(?:\.\.\.)?[\w$]+/)?.[0];
    if(!name) return properties;
    i += name.length;
    while(/\s/.test(source[i])) ++i;
    if(source[i] === ':') {
      const end = expressionEnd(source, i + 1);
      properties.set(name, source.slice(i + 1, end).trim());
      i = end;
    } else {
      const end = expressionEnd(source, i);
      if(source[i] === ',' || source[i] === '}') properties.set(name, name);
      i = end;
    }
  }
}

/** The arguments of the call whose `(` is at `open` */
function readArguments(source: string, open: number) {
  const args: string[] = [];
  for(let i = open + 1; ;) {
    const end = expressionEnd(source, i);
    const arg = source.slice(i, end).trim();
    if(arg) args.push(arg);
    if(source[end] !== ',') return args;
    i = end + 1;
  }
}

const literals = (expression: string) => [...(expression ?? '').matchAll(/'([A-Za-z][\w.]*)'/g)].map((match) => match[1]);

/** A bare identifier stands for what the file assigns it, so `toastNew({langPackKey})` reads the keys the code picks from */
// * what the variable a call at `at` names can hold: the assignments after its nearest declaration (or parameter) before
// * the call, as another function's variable of the same name is declared again
function resolveIdentifier(source: string, expression: string, at: number) {
  if(!/^[\w$]+$/.test(expression ?? '')) return expression;
  const declared = new RegExp(`\\b(?:let|const|var)\\s+(?:[^;=]*?,\\s*)?${expression}\\b|[(,]\\s*${expression}\\s*(?:[:?]|=(?!=))`, 'g');
  const declaration = [...source.slice(0, at).matchAll(declared)].pop();
  if(!declaration) return expression;
  const scope = source.slice(declaration.index, at);
  const assignments = [...scope.matchAll(new RegExp(`\\b${expression}(?:\\s*:\\s*[\\w$.<>\\[\\]'|\\s]+?)?\\s*=(?![=>])`, 'g'))];
  return assignments.map((match) => {
    const start = match.index + match[0].length;
    return scope.slice(start, expressionEnd(scope, start));
  }).join(' ') || expression;
}

function listSources(dir: string) {
  return walkSources(dir, SKIP_DIRS).filter((path) => !path.endsWith('.d.ts') && !SKIP_FILES.has(relative(ROOT, path))).sort();
}

/**
 * Shown by the call sites the source does not spell out for the extraction: a toast built of two strings, a template-literal
 * key, checkboxes kept in variables
 */
function handScreens(): ToastScreen[] {
  const screens: ToastScreen[] = [{
    item: 'Ephemeral.SendFailed',
    sources: ['src/lib/appImManager.ts'],
    kind: 'toast',
    text: {key: 'Ephemeral.SendFailed'},
    action: {key: 'Ephemeral.Retry'}
  }, {
    item: 'QRCode.PremiumGiftsToast',
    sources: ['src/components/popups/myQrCode/premiumToast.ts'],
    kind: 'toast',
    text: {key: 'QRCode.PremiumGiftsToast'},
    action: {key: 'QRCode.PremiumSubscribe'}
  }, {
    item: 'confirm.OpenUrlAlert2.checkboxes',
    sources: ['src/lib/appImManager.ts'],
    kind: 'confirm',
    title: {key: 'OpenUrlTitle'},
    description: {key: 'OpenUrlAlert2', args: ['example.com']},
    buttons: [{key: 'Open'}],
    checkboxes: [{key: 'OpenUrlOption1', args: ['example.com', PEER_NAME]}, {key: 'OpenUrlOption2', args: ['Example Bot']}]
  }, {
    item: 'confirm.BotWebAppDisclaimerSubtitle',
    sources: ['src/lib/appImManager.ts'],
    kind: 'confirm',
    title: {key: 'TermsOfUse'},
    description: {key: 'BotWebAppDisclaimerSubtitle'},
    buttons: [{key: 'Continue'}],
    checkboxes: [{key: 'WebApp.Disclaimer.Check', args: [{link: true}]}]
  }];

  for(const [active, button] of [[true, 'Hide'], [false, 'Show']] as const) for(const whose of ['Bot', 'Channel', 'Profile']) {
    const verb = active ? 'Deactivate' : 'Activate';
    screens.push({
      item: `confirm.Username${verb}Link${whose}Message`,
      sources: ['src/components/usernamesSection.tsx'],
      kind: 'confirm',
      title: {key: `Username${verb}Link`},
      description: {key: `Username${verb}Link${whose}Message`},
      buttons: [{key: button}]
    });
  }

  for(const [description, args, checkbox] of [
    ['AreYouSureClearHistorySavedMessages', [], undefined],
    ['AreYouSureClearHistoryWithUser', [PEER_NAME], {key: 'ClearHistoryOptionAlso', args: ['Alice']}],
    ['AreYouSureClearHistoryWithChannel', ['Tech News'], undefined],
    ['AreYouSureClearHistory', [], {key: 'DeleteMessagesOptionAlsoChat'}]
  ] as [string, ToastArg[], ToastText][]) {
    screens.push({
      item: `confirm.${description}`,
      sources: ['src/components/clearHistory.ts'],
      kind: 'confirm',
      title: {key: 'AlertClearHistory'},
      description: {key: description, args},
      buttons: [{key: 'AlertClearHistory'}],
      ...(checkbox ? {checkboxes: [checkbox]} : {})
    });
  }

  // * their options are put together in a variable, or the text is a node: nothing for the search below to read
  screens.push({
    item: 'confirm.PaidMessages.ChargeFeeWarning',
    sources: ['src/components/chat/removeFee.tsx'],
    kind: 'confirm',
    title: {key: 'PaidMessages.ChargeFee'},
    description: {key: 'PaidMessages.ChargeFeeWarning', args: ['Alice']},
    buttons: [{key: 'Confirm'}]
  }, {
    item: 'confirm.PaidMessages.RemoveFeeWarning',
    sources: ['src/components/chat/removeFee.tsx'],
    kind: 'confirm',
    title: {key: 'PaidMessages.RemoveFee'},
    description: {key: 'PaidMessages.RemoveFeeWarning', args: ['Alice']},
    buttons: [{key: 'Confirm'}],
    checkboxes: [{key: 'PaidMessages.RemoveFeeRefund', args: [stars(25)]}]
  }, {
    item: 'confirm.Calendar.ClearHistory.Confirm',
    sources: ['src/components/clearHistory.ts'],
    kind: 'confirm',
    description: {key: 'Calendar.ClearHistory.Confirm', args: [countText('Calendar.ClearHistory.SelectedDays', 3)]},
    buttons: [{key: 'Delete'}],
    checkboxes: [{key: 'DeleteMessagesOptionAlso', args: ['Alice']}]
  }, {
    item: 'confirm.DiscussionLinkGroup',
    sources: ['src/components/sidebarRight/tabs/chatDiscussion.tsx'],
    kind: 'confirm',
    description: {key: 'DiscussionLinkGroupAlertHistory'},
    buttons: [{key: 'DiscussionLinkGroup'}]
  });

  const types = ['Call', 'Conference', 'Live', 'Voice'];
  for(const from of types) for(const to of types) {
    const change = to === 'Live' ? 'JoinLive' : from === 'Call' && to === 'Call' ? 'NewCall' : `To${to}`;
    const key = `Call.Confirm.Discard.${from}.${change}.Text`;
    screens.push({
      item: `confirm.${key}`,
      sources: ['src/lib/appImManager.ts'],
      kind: 'confirm',
      title: {key: `Call.Confirm.Discard.${from}.Header`},
      description: {key, args: [from === 'Conference' ? '' : PEER_NAME, to === 'Conference' ? '' : 'Tech News']},
      buttons: [{key: 'OK'}]
    });
  }

  for(const [key, source, args] of [
    ['ConferenceCall.Invite.Done', 'src/components/groupCall/inviteParticipants.ts', [PEER_NAME]],
    ['ConferenceCall.Invite.DoneMany', 'src/components/groupCall/inviteParticipants.ts', [3]],
    ['ConferenceCall.Invite.Already', 'src/components/groupCall/inviteParticipants.ts', [PEER_NAME]],
    ['ConferenceCall.Invite.AlreadyMany', 'src/components/groupCall/inviteParticipants.ts', [3]],
    ['ConferenceCall.Invite.Fail', 'src/components/groupCall/inviteParticipants.ts', [PEER_NAME]],
    ['ConferenceCall.Invite.FailMany', 'src/components/groupCall/inviteParticipants.ts', [3]],
    ['ConferenceCall.Invite.Kicked', 'src/components/groupCall/inviteParticipants.ts', [PEER_NAME]],
    ['ConferenceCall.Invite.KickedMany', 'src/components/groupCall/inviteParticipants.ts', [3]],
    ['VoipGroupInvitedUser', 'src/components/groupCall/inviteParticipants.ts', [PEER_NAME]],
    ['VoiceChat.Invite.DoneMany', 'src/components/groupCall/inviteParticipants.ts', [3]],
    ['InviteLinkSentSingle', 'src/components/call/inviteLinkBox.tsx', [PEER_NAME]],
    ['InviteLinkSentMany', 'src/components/call/inviteLinkBox.tsx', [3]],
    ['Rtmp.StreamPopup.URLCopied', 'src/components/rtmp/rtmpData.tsx', []],
    ['Rtmp.StreamPopup.KeyCopied', 'src/components/rtmp/rtmpData.tsx', []],
    ['BusinessLinkInvalid', 'src/lib/internalLinkProcessor.ts', []],
    ['Wallet.Collectible.NotOwned', 'src/components/wallet/send.ts', []],
    ['Wallet.Collectible.OwnWallet', 'src/components/wallet/send.ts', []],
    ['Wallet.Error.InProgress', 'src/components/wallet/send.ts', []],
    ['Wallet.Error.Insufficient', 'src/components/wallet/send.ts', []],
    ['Wallet.Error.KeyChanged', 'src/components/wallet/send.ts', []],
    ['Wallet.Backup.KeyChanging', 'src/components/wallet/send.ts', []],
    ['Wallet.Restore.Outdated', 'src/components/wallet/send.ts', []],
    ['Wallet.Restore.Foreign', 'src/components/wallet/send.ts', []],
    ['Wallet.Restore.Invalid', 'src/components/wallet/send.ts', []],
    ['WalletRecipientUnavailable', 'src/components/wallet/send.ts', []],
    ['Wallet.Error.NameNotFound', 'src/components/wallet/send.ts', []],
    ['Wallet.Error.LinkExpired', 'src/components/wallet/send.ts', []],
    ['Wallet.Error.InvalidAddress', 'src/components/wallet/send.ts', []],
    ['Wallet.Error.SendFailed', 'src/components/wallet/send.ts', []],
    ['Wallet.Error.TooFresh', 'src/components/wallet/send.ts', ['24 hours']],
    ['Wallet.Connect.WrongNetwork', 'src/components/wallet/tonConnect/parts.tsx', []],
    ['Wallet.Connect.KeyMismatch', 'src/components/wallet/tonConnect/parts.tsx', []],
    ['Wallet.Connect.KeyChanging', 'src/components/wallet/tonConnect/parts.tsx', []],
    ['Wallet.Connect.Undelivered', 'src/components/wallet/tonConnect/parts.tsx', []],
    ['Wallet.Request.NotSent', 'src/components/wallet/tonConnect/parts.tsx', []]
  ] as [string, string, ToastArg[]][]) {
    screens.push({
      item: key,
      sources: [source],
      kind: 'toast',
      text: args.length ? {key, args} : {key}
    });
  }

  for(const [title, textKey, source, args] of [
    ['WalletBackupDisabled', 'WalletBackupDisabledInfo', 'src/components/wallet/rotation.tsx', []],
    ['WalletBackupEnabled', 'WalletBackupEnabledInfo', 'src/components/wallet/rotation.tsx', []],
    ['WalletImported', 'WalletImportedInfo', 'src/components/wallet/screens/restore.tsx', []],
    ['WalletCreated', 'WalletCreatedInfo', 'src/components/wallet/screens/replace.tsx', []],
    ['Wallet.Connect.SuccessTitle', 'Wallet.Connect.SuccessText', 'src/components/wallet/tonConnect/index.ts', ['Fragment']],
    ['TwoStepVerificationPasswordSet', 'Wallet.PasswordSetText', 'src/components/wallet/screens/main.tsx', []]
  ] as [string, string, string, ToastArg[]][]) {
    screens.push({
      item: `walletToast.${textKey}`,
      sources: [source],
      kind: 'toast',
      title: {key: title},
      text: args.length ? {key: textKey, args} : {key: textKey}
    });
  }

  for(const [item, title, description, source, args, actions] of [
    ['Wallet.Auth.PasswordRetryAfter', 'Wallet.Auth.PasswordTooNewTitle', 'Wallet.Auth.PasswordRetryAfter', 'src/components/wallet/alerts.tsx', ['24 hours'], undefined],
    ['Wallet.Auth.SessionRetryAfter', 'Wallet.Auth.SessionTooNewTitle', 'Wallet.Auth.SessionRetryAfter', 'src/components/wallet/alerts.tsx', ['24 hours'], undefined],
    ['Wallet.Import.PhraseChangedText', 'Wallet.Import.PhraseChangedTitle', 'Wallet.Import.PhraseChangedText', 'src/components/wallet/screens/restore.tsx', [], ['Wallet.Import.Proceed']],
    ['Wallet.Auth.TwoStepRequiredText', 'Wallet.Auth.TwoStepRequiredTitle', 'Wallet.Auth.TwoStepRequiredText', 'src/components/wallet/alerts.tsx', [], undefined],
    ['Wallet.Auth.BackupDisabledText', 'Wallet.Auth.BackupDisabledTitle', 'Wallet.Auth.BackupDisabledText', 'src/components/wallet/alerts.tsx', [], undefined],
    ['Wallet.Auth.BackupUnavailableText', 'Wallet.Auth.BackupUnavailableTitle', 'Wallet.Auth.BackupUnavailableText', 'src/components/wallet/alerts.tsx', [], undefined],
    ['Wallet.Auth.UpdatePhraseErrorText', 'Wallet.Backup.UpdatePhraseErrorTitle', 'Wallet.Auth.UpdatePhraseErrorText', 'src/components/wallet/alerts.tsx', [], undefined],
    ['Wallet.Auth.VerifyWalletErrorText', 'Wallet.Auth.VerifyWalletErrorTitle', 'Wallet.Auth.VerifyWalletErrorText', 'src/components/wallet/alerts.tsx', [], undefined],
    ['Wallet.Auth.VerificationExpiredText', 'Wallet.Auth.VerificationExpiredTitle', 'Wallet.Auth.VerificationExpiredText', 'src/components/wallet/alerts.tsx', [], undefined],
    ['Wallet.Backup.DisableVerificationErrorText', 'Wallet.Auth.VerifyWalletErrorTitle', 'Wallet.Backup.DisableVerificationErrorText', 'src/components/wallet/rotation.tsx', [], undefined],
    ['Wallet.Backup.DisableVerificationExpiredText', 'Wallet.Auth.VerificationExpiredTitle', 'Wallet.Backup.DisableVerificationExpiredText', 'src/components/wallet/rotation.tsx', [], undefined],
    ['Wallet.Backup.DisablePhraseUpdatePendingText', 'Wallet.Backup.PhraseUpdatePendingTitle', 'Wallet.Backup.DisablePhraseUpdatePendingText', 'src/components/wallet/rotation.tsx', [], undefined],
    ['Wallet.Backup.RequiredBalance', 'WalletNotEnoughGram', 'Wallet.Backup.RequiredBalance', 'src/components/wallet/rotation.tsx', ['0.05', '~$0.11'], undefined],
    ['Wallet.Backup.RequiredBalanceGrams', 'WalletNotEnoughGram', 'Wallet.Backup.RequiredBalanceGrams', 'src/components/wallet/rotation.tsx', ['0.05'], undefined],
    ['Wallet.Backup.DisableErrorText', 'Wallet.Backup.DisableErrorTitle', 'Wallet.Backup.DisableErrorText', 'src/components/wallet/rotation.tsx', [], undefined],
    ['Wallet.Backup.DisablePhraseUpdateErrorText', 'Wallet.Backup.UpdatePhraseErrorTitle', 'Wallet.Backup.DisablePhraseUpdateErrorText', 'src/components/wallet/rotation.tsx', [], undefined],
    ['Wallet.Backup.VerifyPhraseErrorText', 'Wallet.Backup.VerifyPhraseErrorTitle', 'Wallet.Backup.VerifyPhraseErrorText', 'src/components/wallet/rotation.tsx', [], ['Wallet.Backup.EnterCurrentPhrase']],
    ['Wallet.Backup.EnableVerificationExpiredText', 'Wallet.Auth.VerificationExpiredTitle', 'Wallet.Backup.EnableVerificationExpiredText', 'src/components/wallet/rotation.tsx', [], ['Wallet.Retry']],
    ['Wallet.Backup.InvalidPhraseText', 'WalletInvalidRecoveryPhrase', 'Wallet.Backup.InvalidPhraseText', 'src/components/wallet/rotation.tsx', [], ['Wallet.Backup.EnterCurrentPhrase']],
    ['Wallet.Backup.EnableErrorTitle', 'Wallet.Backup.EnableErrorTitle', 'Wallet.NetworkError', 'src/components/wallet/rotation.tsx', [], ['Wallet.Retry']],
    ['Wallet.Transfer.CommentTooLongText', 'Wallet.Transfer.CommentTooLongTitle', 'Wallet.Transfer.CommentTooLongText', 'src/components/wallet/send.ts', [], undefined],
    ['Wallet.Transfer.PublicCommentTooLongText', 'Wallet.Transfer.CommentTooLongTitle', 'Wallet.Transfer.PublicCommentTooLongText', 'src/components/wallet/send.ts', [], undefined],
    ['Wallet.Transfer.CommentEncryptionUnavailable', 'Wallet.Transfer.CommentEncryptionErrorTitle', 'Wallet.Transfer.CommentEncryptionUnavailable', 'src/components/wallet/send.ts', [], undefined],
    ['Wallet.Transfer.CommentEncryptionErrorText', 'Wallet.Transfer.CommentEncryptionErrorTitle', 'Wallet.Transfer.CommentEncryptionErrorText', 'src/components/wallet/send.ts', [], undefined],
    ['Wallet.Transfer.PendingText', 'Wallet.Transfer.PendingTitle', 'Wallet.Transfer.PendingText', 'src/components/wallet/send.ts', [], undefined],
    ['Wallet.Import.InvalidCurrentPhraseLength', 'WalletInvalidRecoveryPhrase', 'Wallet.Import.InvalidCurrentPhraseLength', 'src/components/wallet/screens/restore.tsx', [{text: {key: 'WalletPhraseWords', args: [15]}}], undefined],
    ['Wallet.Import.InvalidPhraseLength', 'WalletInvalidRecoveryPhrase', 'Wallet.Import.InvalidPhraseLength', 'src/components/wallet/screens/restore.tsx', [{text: {key: 'WalletPhraseWords', args: [15]}}], undefined],
    ['WalletInvalidRecoveryPhraseInfo', 'WalletInvalidRecoveryPhrase', 'WalletInvalidRecoveryPhraseInfo', 'src/components/wallet/screens/restore.tsx', [], undefined],
    ['Wallet.Import.ErrorText', 'Wallet.Import.ErrorTitle', 'Wallet.Import.ErrorText', 'src/components/wallet/screens/restore.tsx', [], undefined],
    ['Wallet.Restore.ErrorTitle', 'Wallet.Restore.ErrorTitle', 'Wallet.NetworkError', 'src/components/wallet/screens/restore.tsx', [], undefined],
    ['WalletEnterSecretPhraseInfo', 'WalletSecretPhrase', 'WalletEnterSecretPhraseInfo', 'src/components/wallet/screens/restore.tsx', [], undefined],
    ['Wallet.Replace.ErrorTitle', 'Wallet.Replace.ErrorTitle', 'Wallet.NetworkError', 'src/components/wallet/screens/replace.tsx', [], undefined],
    ['Wallet.Receive.PurchaseUnavailableText', 'Wallet.Receive.PurchaseUnavailableTitle', 'Wallet.Receive.PurchaseUnavailableText', 'src/components/wallet/screens/receive.tsx', [], undefined],
    ['Wallet.Receive.PurchaseFailedText', 'Wallet.Receive.PurchaseFailedTitle', 'Wallet.Receive.PurchaseFailedText', 'src/components/wallet/screens/receive.tsx', [], undefined],
    ['Wallet.Keys.ForgetUpdatePendingText', 'Wallet.Backup.PhraseUpdatePendingTitle', 'Wallet.Keys.ForgetUpdatePendingText', 'src/components/wallet/screens/keys.tsx', [], undefined],
    ['Wallet.Conflict.UpdatePendingText', 'Wallet.Backup.PhraseUpdatePendingTitle', 'Wallet.Conflict.UpdatePendingText', 'src/components/wallet/screens/conflict.tsx', [], undefined],
    ['Wallet.Phrase.Error', 'Wallet.Phrase.ErrorTitle', 'Wallet.Phrase.Error', 'src/components/wallet/screens/phrase.tsx', [], undefined],
    ['Wallet.Details.DecryptErrorText', 'Wallet.Details.DecryptErrorTitle', 'Wallet.Details.DecryptErrorText', 'src/components/wallet/transferComment.ts', [], undefined],
    ['Wallet.Details.RestoreErrorTitle', 'Wallet.Details.RestoreErrorTitle', 'Wallet.Error.Generic', 'src/components/wallet/transferComment.ts', [], ['Wallet.Retry']],
    ['Wallet.Connect.OutcomeUnknown', 'Wallet.Transfer.PendingTitle', 'Wallet.Connect.OutcomeUnknown', 'src/components/wallet/tonConnect/parts.tsx', [], undefined]
  ] as [string, string, string, string, ToastArg[], string[] | undefined][]) {
    screens.push({
      item: `confirm.${item}`,
      sources: [source],
      kind: 'confirm',
      title: {key: title},
      description: args.length ? {key: description, args} : {key: description},
      buttons: actions ? [...actions.map((key) => ({key})), {key: 'Cancel', isCancel: true}] : [{key: 'OK'}],
      ...(!actions ? {buttonIsCancel: true} : {})
    });
  }

  screens.push(
    {
      item: 'chatToast.DownloadSpeedLimited',
      sources: ['src/lib/appImManager.ts'],
      kind: 'chatToast',
      icon: 'premium_speed_filled',
      title: {key: 'DownloadSpeedLimited'},
      text: {key: 'Chat.DownloadLimit.Text', args: [2, {link: true}]}
    },
    {
      item: 'chatToast.UploadSpeedLimited',
      sources: ['src/lib/appImManager.ts'],
      kind: 'chatToast',
      icon: 'premium_speed_filled',
      title: {key: 'UploadSpeedLimited'},
      text: {key: 'Chat.UploadLimit.Text', args: [2, {link: true}]}
    },
    {
      item: 'chatToast.ReminderScheduled',
      sources: ['src/lib/appImManager.ts'],
      kind: 'chatToast',
      icon: 'saved_filled',
      text: {key: 'ReminderScheduled', args: [{link: true}]}
    },
    {
      item: 'dropZone.chat',
      sources: ['src/lib/appImManager.ts'],
      kind: 'dropZone',
      drops: [
        {icon: 'dragfiles', header: {key: 'Chat.DropTitle'}, subtitle: {key: 'Chat.DropAsFilesDesc'}},
        {icon: 'dragmedia', header: {key: 'Chat.DropTitle'}, subtitle: {key: 'Chat.DropQuickDesc'}}
      ]
    },
    {
      item: 'dropZone.media',
      sources: ['src/lib/appImManager.ts'],
      kind: 'dropZone',
      drops: [
        {header: {key: 'Preview.Dragging.AddItems', args: [2]}}
      ]
    },
    {
      item: 'dateMenu.FormattedDate',
      sources: ['src/lib/appImManager.ts'],
      kind: 'dateMenu'
    },
    {
      item: 'peerStatus.typingUser',
      sources: ['src/lib/appImManager.ts'],
      kind: 'peerStatus',
      mode: 'typingUser'
    },
    {
      item: 'peerStatus.typingChat',
      sources: ['src/lib/appImManager.ts'],
      kind: 'peerStatus',
      mode: 'typingChat'
    },
    {
      item: 'peerStatus.typingPair',
      sources: ['src/lib/appImManager.ts'],
      kind: 'peerStatus',
      mode: 'typingPair'
    },
    {
      item: 'peerStatus.typingMulti',
      sources: ['src/lib/appImManager.ts'],
      kind: 'peerStatus',
      mode: 'typingMulti'
    },
    {
      item: 'peerStatus.onlineCount',
      sources: ['src/lib/appImManager.ts'],
      kind: 'peerStatus',
      mode: 'onlineCount'
    }
  );
  return screens;
}

function screenKeys(screen: ToastScreen) {
  const texts: (ToastText | false | undefined)[] = screen.kind === 'toast' ?
    [screen.title, screen.text, screen.action] :
    screen.kind === 'confirm' ?
    [typeof(screen.title) === 'object' && screen.title, screen.description, ...screen.buttons, screen.cancelButton, ...(screen.checkboxes ?? [])] :
    screen.kind === 'chatToast' ?
    [screen.title, screen.text] :
    screen.kind === 'dropZone' ?
    screen.drops.flatMap((drop) => [drop.header, drop.subtitle]) :
    screen.kind === 'dateMenu' ?
    [{key: 'FormattedDate.CopyDate'}, {key: 'Chat.Send.SetReminder'}] :
    [];
  const keys: string[] = [];
  const add = (text: ToastText | false | undefined) => {
    if(!text) return;
    keys.push(text.key);
    text.args?.forEach((arg) => typeof(arg) === 'object' && 'text' in arg && add(arg.text));
  };
  texts.forEach(add);
  return keys;
}

/** Every toast and confirmation whose text is a lang key, read from the call sites in `src/`, plus the hand-written ones */
export function collectToastScreens() {
  const strings = loadStrings();
  const text = (key: string): ToastText => {
    const string = strings.get(key);
    const args = SAMPLE_ARGS[key] ?? sampleArgs(string!.value, string!.plural);
    return args.length ? {key, args} : {key};
  };
  const known = (keys: string[]) => keys.filter((key) => strings.has(key));
  const absent = new Set<string>();
  /** The keys of an expression where a key stands. One that is a string and nothing more has to be there; of the strings in a longer one some may be no keys */
  const keysOf = (expression: string | undefined) => {
    const [, only] = /^'([^']+)'$/.exec(expression?.trim() ?? '') ?? [];
    if(only && !strings.has(only)) absent.add(only);
    return known(literals(expression!));
  };

  const screens: ToastScreen[] = [];
  const add = (screen: ToastScreen, source: string) => {
    const same = screens.find((other) => other.kind === screen.kind && JSON.stringify({...other, item: 0, sources: 0}) === JSON.stringify({...screen, item: 0, sources: 0}));
    if(same) {
      if(!same.sources.includes(source)) same.sources.push(source);
      return;
    }

    let item = screen.item;
    for(let n = 2; screens.some((other) => other.item === item); ++n) item = `${screen.item}.${n}`;
    screens.push({...screen, item, sources: [source]});
  };

  for(const file of listSources(join(ROOT, 'src'))) {
    // * as long as it was: the places found in it are the file's
    const source = readFileSync(file, 'utf8').replace(/ as const\b/g, (cast) => ' '.repeat(cast.length));
    const at = (index: number) => `${relative(ROOT, file)}:${source.slice(0, index).split('\n').length}`;

    for(const match of source.matchAll(/\btoastNew\(\s*\{/g)) {
      const properties = readObject(source, match.index + match[0].length - 1);
      for(const key of keysOf(resolveIdentifier(source, properties.get('langPackKey')!, match.index))) {
        add({item: key, sources: [], kind: 'toast', text: text(key)}, at(match.index));
      }
    }

    // helpers that show a toast of the keys they are called with; `said` adds Undo when it is given what to undo
    for(const match of source.matchAll(/\b(said|toast|showLimitReplacedToast)\(/g)) {
      const args = readArguments(source, match.index + match[0].length - 1);
      const undo = match[1] === 'said' && args.length > 2;
      for(const key of known(args.flatMap(literals))) {
        add({item: undo ? `${key}.undo` : key, sources: [], kind: 'toast', text: text(key), ...(undo ? {undo} : {})}, at(match.index));
      }
    }

    for(const match of source.matchAll(/\bconfirmationPopup\(\s*\{/g)) {
      const properties = readObject(source, match.index + match[0].length - 1);
      const read = (name: string) => resolveIdentifier(source, properties.get(name)!, match.index);
      // a key put together at run time is in the hand-written list
      if([...properties.values()].some((expression) => /^`[^`]*\$\{/.test(expression) && /LangKey|langKey|text/.test(expression))) continue;

      const titles: (ToastText | string)[] = keysOf(read('titleLangKey')).map(text);
      if(!titles.length && properties.has('title')) titles.push(PEER_NAME);
      const descriptions = keysOf(read('descriptionLangKey')).map(text);
      if(!descriptions.length && !titles.some((title) => typeof(title) === 'object')) continue;
      const nested = (name: string, property: string) => {
        return [...(read(name) ?? '').matchAll(new RegExp(`${property}:\\s*([^,}\\n]+)`, 'g'))].flatMap((m) => keysOf(m[1]));
      };
      const buttonKeys = nested('button', 'langKey');
      // * each button of the list with its role: one that closes the popup is its Cancel
      const extraButtons = [...(read('buttons') ?? '').matchAll(/\{[^{}]*\}/g)].flatMap(([object]) => {
        const [key] = [...object.matchAll(/langKey:\s*([^,}\n]+)/g)].flatMap((m) => keysOf(m[1]));
        return key ? [{...text(key), ...(/isCancel:\s*true/.test(object) ? {isCancel: true as const} : {})}] : [];
      });
      const [cancelKey] = nested('cancelButton', 'langKey');
      // * `checkbox` holds one, so several are the branches' alternatives; `checkboxes` are shown together
      const checkboxAlternatives = nested('checkbox', 'text').map(text);
      const checkboxesTogether = nested('checkboxes', 'text').map(text);

      const lengths = [titles.length, descriptions.length, buttonKeys.length, checkboxAlternatives.length];
      const count = Math.max(...lengths, 1);
      // * branches of different numbers cannot be told apart by order: what goes with what is in handScreens
      if(lengths.some((length) => length > 1 && length !== count)) continue;
      for(let i = 0; i < count; ++i) {
        const title = titles[Math.min(i, titles.length - 1)];
        const description = descriptions[Math.min(i, descriptions.length - 1)];
        const button = buttonKeys.length ? text(buttonKeys[Math.min(i, buttonKeys.length - 1)]) : undefined;
        if(description?.key === 'PaidMessages.UserChargesForOneMessageWarning' && button?.key === 'PaidMessages.PayForMessages') button.args = [1];
        const checkboxes = [checkboxAlternatives[Math.min(i, checkboxAlternatives.length - 1)], ...checkboxesTogether].filter(Boolean);
        const buttons = extraButtons.length ? extraButtons : [button ?? {key: 'OK'}];
        const named = description?.key ?? (typeof(title) === 'object' ? title.key : buttons[0].key);
        add({
          item: `confirm.${named}`,
          sources: [],
          kind: 'confirm',
          ...(title ? {title} : {}),
          ...(description ? {description} : {}),
          buttons,
          ...(/isCancel:\s*true/.test(read('button') ?? '') && !extraButtons.length ? {buttonIsCancel: true as const} : {}),
          ...(cancelKey ? {cancelButton: text(cancelKey)} : {}),
          ...(properties.has('peerId') ? {peer: true as const} : {}),
          ...(checkboxes.length ? {checkboxes} : {})
        }, at(match.index));
      }
    }
  }

  for(const screen of handScreens()) {
    const [source] = screen.sources;
    add(screen, source);
  }

  const keys = [...new Set(screens.flatMap(screenKeys))];
  return {screens, missing: [...absent, ...keys.filter((key) => !strings.has(key))], keys};
}
