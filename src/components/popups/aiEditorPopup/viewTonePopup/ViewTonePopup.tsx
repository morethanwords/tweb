import tonePopupShellStyles from '@/scss/modulePartials/tonePopupShell.module.scss';
import A11yButton from '@components/a11yButton';
import {AutoHeight} from '@components/autoHeight';
import EmojiDocumentIcon from '@components/emojiDocumentIcon';
import {IconTsx} from '@components/iconTsx';
import MediaHeader from '@components/mediaHeader';
import PopupElement from '@components/popups/indexTsx';
import toastError from '@components/toastError';
import Scrollable from '@components/scrollable2';
import {Skeleton} from '@components/skeleton';
import Space from '@components/space';
import Modes from '@config/modes';
import {refocusIfLost} from '@helpers/dom/focusTrap';
import createMiddleware from '@helpers/solid/createMiddleware';
import {createMutation} from '@helpers/solid/createMutation';
import {I18nTsx} from '@helpers/solid/i18n';
import {AiComposeTone, AiComposeToneExample} from '@layer';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {LangPackKey} from '@lib/langPack';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {batch, createMemo, createResource, createSignal, Match, Show, Switch} from 'solid-js';
import {Transition} from 'solid-transition-group';
import {CreatorLink} from '../creatorLink';
import {useMaxSavedTones} from '../limits';
import styles from './styles.module.scss';


export type ViewTonePopupProps = {
  tone: AiComposeTone.aiComposeTone;
  isSaved: boolean;
  savedTones: number;
};

const ViewTonePopup = (props: ViewTonePopupProps) => {
  const {rootScope, toastNew, confirmationPopup, wrapRichText, useAppConfig, PeerTitleTsx, appImManager} = useHotReloadGuard();

  const appConfig = useAppConfig();
  // * examples are numbered from 0, and the style comes with that one when it has any
  const lastNum = () => (appConfig.aicompose_tone_examples_num || 3) - 1;
  const maxSavedTones = useMaxSavedTones();

  const [show, setShow] = createSignal(true);
  let comparisonRef!: HTMLDivElement;

  const [docId, setDocId] = createSignal(props.tone.emoji_id);
  const [exampleNum, setExampleNum] = createSignal(0);
  const [canFetch, setCanFetch] = createSignal(!props.tone.example_english);

  const [example] = createResource<AiComposeToneExample, number>(
    () => canFetch() ? exampleNum() : undefined,
    (num, {value}) => {
      const managers = bindManagersToSession(rootScope.managers);
      return managers.aiTonesManager.fetchExample(props.tone, num).catch((err: ApiError) => {
        toastError(err, 'fetch tone example error', managers);
        // * the example shown before stays, and the next press asks for this one again, as tdesktop does
        batch(() => {
          setExampleNum(num - 1);
          setCanFetch(false);
        });
        return value!;
      });
    },
    {initialValue: props.tone.example_english} as {}
  );

  const isCreator = () => props.tone.pFlags.creator;
  const canHaveMoreTones = () => props.savedTones < maxSavedTones();

  const hasFooterButton = createMemo(() => props.isSaved || isCreator() || canHaveMoreTones());

  const getErrorLangKey = (): LangPackKey => {
    if(isCreator() || props.isSaved) return 'AiEditor.StyleRemoveError';
    return 'AiEditor.StyleAddError';
  };

  const getSuccessLangKey = (): LangPackKey => {
    if(isCreator() || props.isSaved) return 'AiEditor.StyleRemoved';
    return 'AiEditor.StyleAdded';
  };

  const mutation = createMutation(() => {
    if(isCreator()) return rootScope.managers.aiTonesManager.deleteTone(props.tone.id);
    // Unsaving must work even at the saved-tones limit; only *adding* a new tone is gated by capacity.
    if(props.isSaved || canHaveMoreTones()) return rootScope.managers.aiTonesManager.saveTone(props.tone, props.isSaved);
    return Promise.reject();
  }, {
    onError: () => toastNew({langPackKey: getErrorLangKey()}),
    onSuccess: () => toastNew({langPackKey: getSuccessLangKey()})
  });

  const onAnotherExample = () => {
    if(example.loading || exampleNum() >= lastNum()) return;
    batch(() => {
      setExampleNum(exampleNum() + 1);
      setCanFetch(true);
    });
  };

  const onSubmit = async() => {
    if(isCreator()) {
      try {
        await confirmationPopup({
          titleLangKey: 'AiEditor.DeleteStyle.Title',
          descriptionLangKey: 'AiEditor.DeleteStyle.Description',
          button: {langKey: 'Delete', isDanger: true}
        });
      } catch{
        return false;
      }
    }
    await mutation.mutateAsync();
    return true;
  };

  const Content = (props: {final?: boolean}) => {
    return (
      <AutoHeight>
        <Transition name='fade-2' mode='outin'>
          <Show
            when={example.state === 'ready' && (props.final ? example()?.to : example()?.from)}
            fallback={
              <Show when={example.loading}>
                <div class={styles.comparisonContentSkeletonWrapper}>
                  <Skeleton.Div secondary class={styles.comparisonContentSkeleton} />
                </div>
              </Show>
            }
            keyed
          >
            {(content) => (
              <Scrollable relative class={styles.comparisonContent}>
                <div dir="auto">
                  {wrapRichText(content.text, {
                    entities: content.entities,
                    middleware: createMiddleware().get()
                  })}
                </div>
              </Scrollable>
            )}
          </Show>
        </Transition>
      </AutoHeight>
    );
  };

  return (
    <PopupElement class={tonePopupShellStyles.popup} show={show()}>
      <PopupElement.Header>
        <PopupElement.CloseButton />
      </PopupElement.Header>
      <PopupElement.Body class={styles.popupBody}>
        <MediaHeader class={styles.header}>
          <Show when={docId()} keyed>
            {(docId) => (
              <MediaHeader.Sticker
                class={styles.emojiButton}
                size={96}
                element={(
                  <div class={styles.emoji}>
                    <EmojiDocumentIcon
                      docId={docId}
                      managers={rootScope.managers}
                      color='primary-text-color'
                      size={64}
                      onFail={() => setDocId()}
                    />
                  </div>
                )}
              />
            )}
          </Show>

          <MediaHeader.Title size={20}>
            {props.tone.title}
          </MediaHeader.Title>
          <MediaHeader.Subtitle color="secondary" class={styles.description}>
            <I18nTsx key="AiEditor.ViewStyle.Description" />
          </MediaHeader.Subtitle>
        </MediaHeader>

        <Space amount='1rem' />

        <div ref={comparisonRef} class={styles.comparison} tabIndex={Modes.a11y ? -1 : undefined}>
          <div class={styles.comparisonHeader}>
            <I18nTsx key="AiEditor.ViewStyle.Before" />
            <Transition
              name='fade-2'
              duration={200}
              onAfterExit={() => Modes.a11y && refocusIfLost(comparisonRef, {focusVisible: false})}
            >
              <Show when={exampleNum() < lastNum()}>
                <A11yButton
                  ripple
                  class={styles.anotherExampleButton}
                  onClick={onAnotherExample}
                  aria-disabled={example.loading}
                >
                  <IconTsx icon="flip" />
                  <I18nTsx key="AiEditor.ViewStyle.AnotherExample" />
                </A11yButton>
              </Show>
            </Transition>
          </div>
          <Content />
          <div class={styles.comparisonDivider} />
          <div class={styles.comparisonHeader}>
            <I18nTsx key="AiEditor.ViewStyle.After" />
          </div>
          <Content final />
        </div>

        <Space amount='0.75rem' />

        <Switch>
          <Match when={!isCreator() && props.tone.author_id} keyed>
            {(authorId) => (
              <div class={styles.note}>
                <I18nTsx key="AiEditor.ViewStyle.CreatedBy" args={[<CreatorLink peerId={authorId.toPeerId()} onClick={() => setShow(false)} />]} />
              </div>
            )}
          </Match>
          <Match when={isCreator() && props.tone.installs_count} keyed>
            {(installsCount) => (
              <div class={styles.note}>
                <I18nTsx
                  key="AiEditor.ViewStyle.InstallsCountCreatedByYou"
                  args={[installsCount.toString()]}
                />
              </div>
            )}
          </Match>
        </Switch>

        <Show when={!hasFooterButton()}>
          <Space amount='1rem' />
          <div class={styles.note}>
            <I18nTsx key="AiEditor.ViewStyle.MaxSavedTones" />
          </div>
        </Show>
      </PopupElement.Body>
      <Show when={hasFooterButton()}>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            disabled={mutation.isPending()}
            color={isCreator() || props.isSaved ? 'danger' : 'primary'}
            callback={onSubmit}
          >
            <Switch>
              <Match when={props.isSaved}>
                <I18nTsx key="AiEditor.ViewStyle.RemoveStyle" />
              </Match>
              <Match when={isCreator()}>
                <I18nTsx key="AiEditor.ViewStyle.DeleteStyle" />
              </Match>
              <Match when={canHaveMoreTones()}>
                <I18nTsx key="AiEditor.ViewStyle.SaveStyle" />
              </Match>
            </Switch>
          </PopupElement.FooterButton>
        </PopupElement.Footer>
      </Show>
    </PopupElement>
  );
};

export default ViewTonePopup;
