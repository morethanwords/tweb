import type {Document, HelpAppConfig, HelpCountriesList, MessagesAvailableReactions} from '@layer';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {describe, expect, test} from 'vitest';
import {SimServer, scenarioIds, type Params, type Scenario} from './sim/index.ts';
import {inputPeerOf} from './sim/testing.ts';
import {BOOT_METHODS, BOOT_PUBLIC_METHODS} from './sim/methods/boot.ts';
import {getMethodType, TLReader, TLWriter, writeResult} from './sim/mtproto/tl.ts';

const NOW = 1_800_000_000_000;

/** The fields of a constructor, and whether each is a bare flag */
const FIELDS = new Map<string, Map<string, boolean>>(
  JSON.parse(readFileSync(new URL('../scripts/out/schema.json', import.meta.url), 'utf8')).API.constructors
  .map(({predicate, params}: {predicate: string, params: {name: string, type: string}[]}) =>
    [predicate, new Map(params.map(({name, type}) => [name, type.endsWith('?true')]))])
);

const scenario: Scenario = {
  users: {alice: {contacts: ['bob'], online: true}, bob: {username: 'bob', online: true}, robot: {bot: true}},
  groups: {team: {creator: 'alice', members: ['bob']}},
  channels: {news: {creator: 'alice', members: ['bob'], broadcast: true, username: 'news'}},
  messages: [{from: 'alice', to: 'bob', text: 'hi'}, {from: 'alice', to: 'news', text: 'post'}]
};
const ids = scenarioIds(scenario);

function start() {
  const server = new SimServer({now: () => NOW, scenario});
  const {world} = server;
  const as = (viewer: string) => ({
    user: (name: string) => ({...inputPeerOf(server, ids[viewer], `u${ids[name]}`), _: 'inputUser'}),
    peer: (name: string) => inputPeerOf(server, ids[viewer], `u${ids[name]}`),
    channel: (name: string) => inputPeerOf(server, ids[viewer], `c${ids[name]}`)
  });
  return {server, as, alice: server.connect(ids.alice), bob: server.connect(ids.bob)};
}

const {as} = start();
const bobPeer = as('alice').peer('bob'), newsPeer = as('alice').channel('news');
const privacyKey = {_: 'inputPrivacyKeyPhoneCall'};

/** What a method cannot do without; the rest are called with the parameters of COMMON */
const PARAMS: {[method: string]: Params} = {
  'account.getPrivacy': {key: privacyKey},
  'account.setPrivacy': {key: privacyKey, rules: [
    {_: 'inputPrivacyValueAllowUsers', users: [as('alice').user('bob')]}, {_: 'inputPrivacyValueDisallowChatParticipants', chats: [ids.team]},
    {_: 'inputPrivacyValueDisallowAll'}
  ]},
  'account.setGlobalPrivacySettings': {settings: {_: 'globalPrivacySettings', pFlags: {hide_read_marks: true}}},
  'account.setAccountTTL': {ttl: {_: 'accountDaysTTL', days: 365}},
  'account.setContactSignUpNotification': {silent: true},
  'account.setReactionsNotifySettings': {settings: {_: 'reactionsNotifySettings', sound: {_: 'notificationSoundNone'}, show_previews: false}},
  'messages.setDefaultHistoryTTL': {period: 86400},
  'messages.setDefaultReaction': {reaction: {_: 'reactionEmoji', emoticon: '👍'}},
  'messages.getStickerSet': {stickerset: {_: 'inputStickerSetAnimatedEmoji'}, hash: 0},
  'messages.getMessagesViews': {peer: newsPeer, id: [1, 100], increment: true},
  'messages.getOnlines': {peer: newsPeer},
  'messages.getFactCheck': {peer: newsPeer, msg_id: [1]},
  'messages.getWebPage': {url: 'https://example.com', hash: 0},
  'bots.getBotInfo': {bot: as('alice').user('robot'), lang_code: ''},
  'stories.getPeerMaxIDs': {id: [bobPeer, newsPeer]},
  'premium.getBoostsStatus': {peer: newsPeer},
  'langpack.getStrings': {lang_pack: 'webk', lang_code: 'en', keys: ['Login.Title']}
};
const COMMON: Params = {
  peer: bobPeer, id: [1], user_id: as('alice').user('bob'), max_id: 0, limit: 10, hash: 0, offset: '', lang_pack: 'webk', lang_code: 'en', from_version: 0
};

/** These have nothing they could answer with */
const REFUSED: {[method: string]: string} = {'account.getWallPaper': 'WALLPAPER_INVALID', 'messages.getAttachMenuBot': 'BOT_INVALID'};

const errorOf = (run: () => unknown) => {
  try {
    run();
  } catch(err) {
    return (err as {type?: string}).type;
  }
};

describe('the answers around the start of the client', () => {
  test.each(BOOT_METHODS)('%s answers in its own type', (name) => {
    const {alice} = start();
    const params = PARAMS[name] ?? COMMON;
    const type = getMethodType(name);
    expect(type, 'the schema has the method').toBeDefined();
    if(REFUSED[name]) {
      expect(errorOf(() => alice.invoke(name, params))).toBe(REFUSED[name]);
      return;
    }

    const answer = alice.invoke(name, params);
    const bytes = writeResult(answer, type!);
    const reader = new TLReader(bytes);
    const read = reader.value(type!);
    expect(reader.left).toBe(0);
    // * a flag written past its pFlags or a misspelt field would be lost on the way, and the bytes be no longer the same
    expect(new TLWriter().value(read, type!, name).finish().equals(bytes)).toBe(true);
    expect(unknownFields(answer), 'every field given is one of the schema').toEqual([]);
  });

  test.each(BOOT_PUBLIC_METHODS)('%s answers before the sign-in', (name) => {
    const session = start().server.connect();
    writeResult(session.invoke(name, PARAMS[name] ?? COMMON), getMethodType(name)!);
  });

  test('the config has the date of the world and the five data centers', () => {
    const config = start().alice.invoke('help.getConfig');
    expect(config).toMatchObject({date: NOW / 1000, this_dc: 2, test_mode: false});
    expect(config.dc_options.map(({id}: {id: number}) => id)).toEqual([1, 2, 3, 4, 5]);
  });

  test('what has not changed since the hash is not given twice', () => {
    const {alice} = start();
    const appConfig: HelpAppConfig.helpAppConfig = alice.invoke('help.getAppConfig', {hash: 0});
    expect(alice.invoke('help.getAppConfig', {hash: appConfig.hash})).toEqual({_: 'help.appConfigNotModified'});
    const countries: HelpCountriesList.helpCountriesList = alice.invoke('help.getCountriesList', {lang_code: 'en', hash: 0});
    expect(countries.countries.length).toBeGreaterThan(200);
    expect(alice.invoke('help.getCountriesList', {lang_code: 'en', hash: countries.hash})._).toBe('help.countriesListNotModified');
  });

  test('a language nobody has is refused', () => {
    expect(errorOf(() => start().alice.invoke('langpack.getLangPack', {lang_pack: 'webk', lang_code: 'xx'}))).toBe('LANG_CODE_NOT_SUPPORTED');
  });

  test('a set nobody has is refused', () => {
    const stickerset = {_: 'inputStickerSetShortName', short_name: 'nobody_has_it'};
    expect(errorOf(() => start().alice.invoke('messages.getStickerSet', {stickerset, hash: 0}))).toBe('STICKERSET_INVALID');
  });

  test('the files of the reactions can be downloaded', () => {
    const {alice} = start();
    const {reactions}: MessagesAvailableReactions.messagesAvailableReactions = alice.invoke('messages.getAvailableReactions', {hash: 0});
    const download = (document: Document): Uint8Array => {
      if(document._ !== 'document') throw new Error('an empty document');
      const {id, access_hash, file_reference, size} = document;
      const location = {_: 'inputDocumentFileLocation', id, access_hash, file_reference, thumb_size: ''};
      const {bytes} = alice.invoke('upload.getFile', {location, offset: 0, limit: 4096});
      expect(bytes).toHaveLength(+size!);
      return bytes;
    };
    for(const reaction of reactions) {
      download(reaction.static_icon);
      expect(JSON.parse(gunzipSync(download(reaction.select_animation)).toString())).toMatchObject({tgs: 1, w: 512, h: 512});
    }
  });

  test('a setting stays with its account, and the other devices hear of a privacy one', () => {
    const {server, alice, bob} = start();
    const pushed: any[] = [];
    server.connect(ids.alice).onUpdates = (updates) => pushed.push(updates);
    alice.invoke('account.setPrivacy', PARAMS['account.setPrivacy']);
    const {rules, users, chats} = alice.invoke('account.getPrivacy', {key: privacyKey});
    expect(rules[0]).toEqual({_: 'privacyValueAllowUsers', users: [ids.bob]});
    expect(users.map(({id}: {id: number}) => id)).toEqual([ids.bob]);
    expect(chats.map(({id}: {id: number}) => id)).toEqual([ids.team]);
    expect(pushed[0].updates[0]).toMatchObject({_: 'updatePrivacy', key: {_: 'privacyKeyPhoneCall'}});
    expect(bob.invoke('account.getPrivacy', {key: privacyKey}).rules).toEqual([{_: 'privacyValueAllowAll'}]);

    alice.invoke('messages.setDefaultReaction', PARAMS['messages.setDefaultReaction']);
    expect(alice.invoke('help.getConfig').reactions_default.emoticon).toBe('👍');
    expect(bob.invoke('help.getConfig').reactions_default.emoticon).toBe('❤');
  });

  test('a post is seen by an account once', () => {
    const {bob} = start();
    const params = {peer: as('bob').channel('news'), id: [1], increment: true};
    const [{views}] = bob.invoke('messages.getMessagesViews', params).views;
    expect(views).toBe(2);
    expect(bob.invoke('messages.getMessagesViews', params).views[0].views).toBe(2);
  });

  test('the groups in common', () => {
    const {alice} = start();
    const {chats} = alice.invoke('messages.getCommonChats', {user_id: as('alice').user('bob'), max_id: 0, limit: 10});
    expect(chats.map(({id}: {id: number}) => id)).toEqual([ids.team]);
  });
});

function unknownFields(value: any): string[] {
  if(!value || typeof(value) !== 'object' || value instanceof Uint8Array) return [];
  if(Array.isArray(value)) return value.flatMap(unknownFields);
  const known = FIELDS.get(value._);
  if(!known) return [`${value._}`];
  return Object.entries(value).flatMap(([key, item]) => {
    if(key === '_') return [];
    if(key === 'pFlags') return Object.keys(item as object).flatMap((flag) => known.get(flag) ? [] : `${value._}.pFlags.${flag}`);
    return known.get(key) === false ? unknownFields(item) : [`${value._}.${key}`];
  });
}
