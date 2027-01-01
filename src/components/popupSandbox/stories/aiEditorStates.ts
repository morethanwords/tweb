import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import type {AiComposeTone} from '@layer';
import {defineScreenshotStories as defineStories} from '../registry';
import type {PopupStoryContext} from '../context';
import type {ManagerHandlers} from '../mockManagers';
import aiEditorStyles from '@components/popups/aiEditorPopup/aiEditorPopup.module.scss';
import waitForElement, {clickInPopup, popupOpenedBy, storyGuard, waitForText} from '../waitForElement';
import {openAiEditorStory} from './misc';

const composed = (text: string): ManagerHandlers => ({
  aiTonesManager: {
    composeMessageWithAi: () => ({ok: true, data: {resultText: {_: 'textWithEntities', text, entities: []}}})
  }
});

const composeRefused = (isPremiumFlood: boolean): ManagerHandlers => ({
  aiTonesManager: {composeMessageWithAi: () => ({ok: false, isPremiumFlood})}
});

const makeTone = (ctx: PopupStoryContext, kind: 'own' | 'other'): AiComposeTone.aiComposeTone => ({
  _: 'aiComposeTone',
  pFlags: kind === 'own' ? {creator: true} : {},
  id: kind === 'own' ? '11' : '12',
  access_hash: '1',
  slug: kind === 'own' ? 'SandboxHaiku' : 'SandboxPirate',
  title: kind === 'own' ? 'Haiku' : 'Pirate',
  prompt: kind === 'own' ? 'Rewrite the message as a haiku.' : 'Rewrite the message as a pirate would say it.',
  installs_count: kind === 'own' ? 1280 : undefined,
  author_id: kind === 'own' ? ctx.peer('self') : ctx.peer('private')
});

async function openViewTone(ctx: PopupStoryContext, tone: AiComposeTone.aiComposeTone, isSaved: boolean, savedTones: number) {
  const [{default: showViewTonePopup}, {default: HotReloadGuard}] = await Promise.all([
    import('@components/popups/aiEditorPopup/viewTonePopup'),
    import('@lib/solidjs/hotReloadGuardProvider')
  ]);

  showViewTonePopup({HotReloadGuard, isSaved, savedTones, tone});
}

defineStories('AI editor', [
  {
    id: 'aiEditor/translate',
    title: 'AI editor — translate, always with emoji',
    fixtureOnly: true, // its text is composed on opening: canned here, live a real request
    managers: composed('Ein Entwurf, den der Editor umschreibt 🙂'),
    open: (ctx) => openAiEditorStory(ctx, {translateTo: 'de', emojify: true})
  },
  {
    id: 'aiEditor/toneByAuthor',
    title: 'AI editor — a saved style by another author',
    fixtureOnly: true, // its text is composed on opening: canned here, live a real request
    managers: (ctx) => {
      const handlers = composed('Arr, a draft the editor be rewritin’!');
      handlers.aiTonesManager.getTones = () => [makeTone(ctx, 'other'), makeTone(ctx, 'own')];
      return handlers;
    },
    open: (ctx) => openAiEditorStory(ctx, {toneNameOrId: '12'})
  },
  {
    id: 'aiEditor/deleteStyle',
    title: 'AI editor — delete an own style',
    fixtureOnly: true, // its click deletes the style it finds, which live is a real one
    managers: (ctx) => ({aiTonesManager: {getTones: () => [makeTone(ctx, 'own')]}}),
    open: async(ctx) => {
      const current = storyGuard();
      const popup = await popupOpenedBy(() => openAiEditorStory(ctx), '.' + aiEditorStyles.popup);
      const {title} = makeTone(ctx, 'own');
      let tone: HTMLElement | undefined;
      for(let attempt = 0; !tone && attempt < 100 && popup?.isConnected && current(); ++attempt) {
        await pause(50);
        tone = [...popup.querySelectorAll<HTMLElement>('button[aria-pressed]')].find((button) => button.textContent.includes(title));
      }
      // * the delete is pressed in the menu this style opened: with none, or the story left, nothing is
      if(!tone?.isConnected || !current()) return;
      const menusBefore = new Set(document.querySelectorAll('.btn-menu'));
      const rect = tone.getBoundingClientRect();
      tone.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: rect.x, clientY: rect.y}));
      const menu = await waitForElement('.btn-menu.active');
      if(!menu || menusBefore.has(menu) || !tone.isConnected) return;
      await clickInPopup(menu, '.btn-menu-item.danger', current);
    }
  },
  {
    id: 'aiEditor/composeError',
    title: 'AI editor — the text could not be rewritten',
    fixtureOnly: true, // its text is composed on opening: canned here, live a real request
    managers: composeRefused(false),
    open: async(ctx) => {
      const popup = await popupOpenedBy(() => openAiEditorStory(ctx, {proofRead: true}, 'a draft the editor will not rewrite'));
      if(popup) await waitForText(popup, 'AiEditor.ComposeError');
    }
  },
  {
    id: 'aiEditor/premiumFlood',
    title: 'AI editor — out of free rewrites',
    fixtureOnly: true, // its text is composed on opening: canned here, live a real request
    managers: composeRefused(true),
    open: async(ctx) => {
      const popup = await popupOpenedBy(() => openAiEditorStory(ctx, {proofRead: true}, 'a draft past the free rewrites'));
      if(popup) await waitForText(popup, 'AiEditor.PremiumFlood');
    }
  },
  {
    id: 'aiTone/edit',
    title: 'AI editor — edit a style',
    fixtureOnly: true, // the style edited is made up: live, the account's own would be
    open: async(ctx) => {
      const [{default: showCreateTonePopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/aiEditorPopup/createTonePopup'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);

      const tone = makeTone(ctx, 'own');
      showCreateTonePopup({
        HotReloadGuard,
        initialValues: {title: tone.title, prompt: tone.prompt, displayAuthor: true},
        titleLangKey: 'AiEditor.NewStyle.TitleEdit',
        submitLangKey: 'Save',
        errorLangKey: 'AiEditor.NewStyle.ErrorEdit',
        onSubmit: async() => {}
      });
    }
  },
  {
    id: 'aiTone/viewOwn',
    title: 'AI editor — view an own style',
    fixtureOnly: true, // a made-up style, whose example live would be asked of the server
    open: (ctx) => openViewTone(ctx, makeTone(ctx, 'own'), false, 1)
  },
  {
    id: 'aiTone/viewUnsaved',
    title: 'AI editor — view a style to save',
    fixtureOnly: true, // a made-up style, whose example live would be asked of the server
    open: (ctx) => openViewTone(ctx, makeTone(ctx, 'other'), false, 1)
  },
  {
    id: 'aiTone/viewMaxSaved',
    title: 'AI editor — view a style, no room to save it',
    fixtureOnly: true, // a made-up style, whose example live would be asked of the server
    open: (ctx) => openViewTone(ctx, makeTone(ctx, 'other'), false, 100)
  },
  {
    id: 'richEditor/createWithAiResult',
    title: 'Create with AI — generated',
    fixtureOnly: true, // its text is composed on opening: canned here, live a real request
    managers: composed('A short note for the team: the release goes out on Friday.'),
    open: async(ctx) => {
      const current = storyGuard();
      const [{openCreateWithAiPopup}, {default: HotReloadGuard}] = await Promise.all([
        import('@components/popups/aiEditorPopup/createWithAiPopup'),
        import('@lib/solidjs/hotReloadGuardProvider')
      ]);
      if(!current()) return;
      const popup = await popupOpenedBy(() => openCreateWithAiPopup({peerId: ctx.peer('private'), onApply: noop, onApplyRichMessage: noop}, HotReloadGuard));
      const input = popup && await waitForElement('.input-field-input', 100, 50, popup);
      if(!input?.isConnected || !current()) return;
      input.textContent = 'A note for the team about Friday’s release';
      input.dispatchEvent(new Event('input', {bubbles: true}));
      await clickInPopup(popup!, '.btn-primary.btn-color-primary:not([disabled])', current);
    }
  },
  {
    id: 'translate/pickLanguage',
    title: 'Pick a language',
    open: async() => {
      const {pickLanguage} = await import('@components/chat/translation');
      pickLanguage(false).catch(noop);
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
