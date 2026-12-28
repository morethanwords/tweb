import {ButtonIconTsx} from '@components/buttonIconTsx';
import {InstantViewBlocks} from '@components/instantView';
import {instantViewStyles} from '@components/instantViewFormatting';
import {previewStyles} from '@components/popups/previewCard';
import Scrollable, {ScrollableContextValue} from '@components/scrollable2';
import {Skeleton} from '@components/skeleton';
import {toastNew} from '@components/toast';
import {copyTextToClipboard} from '@helpers/clipboard';
import prepareTextWithEntitiesForCopying from '@helpers/prepareTextWithEntitiesForCopying';
import createMiddleware from '@helpers/solid/createMiddleware';
import {I18nTsx} from '@helpers/solid/i18n';
import {requestRAF} from '@helpers/solid/requestRAF';
import classNames from '@helpers/string/classNames';
import {Message, RichMessage, TextWithEntities} from '@layer';
import {flattenRichMessageContent, richMessageToPage} from '@lib/richMessage';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {createEffect, createResource, createSignal, JSX, Match, Show, Switch} from 'solid-js';
import {Transition} from 'solid-transition-group';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

type TranslationResult =
  {type: 'text', value: TextWithEntities} |
  {type: 'rich', value: RichMessage, mid: number};

const ResultSkeleton = (props: {height?: number}) => {
  return (
    <Skeleton.Div
      class={previewStyles.resultSkeleton}
      secondary
      style={props.height ? {height: props.height + 'px'} : undefined}
    />
  );
};

export const Result = (props: {
  title: JSX.Element;
  language: TranslatableLanguageISO;
  message?: Message.message;
  textWithEntities?: TextWithEntities;
  wireCaptionClick?: (div: HTMLElement) => void;
  noCopy?: boolean;
}) => {
  const {rootScope, wrapRichText} = useHotReloadGuard();

  const [translation] = createResource<TranslationResult | undefined, TranslatableLanguageISO>(
    () => props.language,
    async(lang) => {
      const managers = bindManagersToSession(rootScope.managers);
      if(props.message?.rich_message) {
        const {peerId, mid} = props.message;
        if(peerId === undefined || mid === undefined) return;
        const value = await managers.appTranslationsManager.translateRichMessage({
          peerId,
          mid,
          lang
        });
        return value ? {type: 'rich', value, mid} : undefined;
      }

      let params: Parameters<typeof managers.appTranslationsManager.translateText>[0];
      if(props.message && props.message.peerId !== undefined && props.message.mid !== undefined) {
        params = {peerId: props.message.peerId, mid: props.message.mid, lang};
      } else if(props.textWithEntities) {
        params = {text: props.textWithEntities, lang};
      } else {
        return;
      }

      const value = await managers.appTranslationsManager.translateText(params);
      return value ? {type: 'text', value} : undefined;
    }
  );

  let scrollableRef: HTMLDivElement | undefined, scrollableContextRef: ScrollableContextValue | undefined;
  const [skeletonHeight, setSkeletonHeight] = createSignal<number>();

  createEffect(() => {
    if(translation.state !== 'ready' && scrollableRef?.isConnected) {
      setSkeletonHeight(scrollableRef.clientHeight);
    }
  });

  const onCopyClick = async() => {
    if(translation.state !== 'ready') return;
    const translated = translation();
    if(!translated?.value) return;
    const textWithEntities = translated.type === 'rich' ?
      flattenRichMessageContent(translated.value) :
      translated.value;
    const {text, html} = prepareTextWithEntitiesForCopying(textWithEntities);
    try {
      await copyTextToClipboard(text, html, {rethrow: true});
      toastNew({langPackKey: 'TextCopied'});
    } catch{
      toastNew({langPackKey: 'TextCopyFailed'});
    }
  };

  return (
    <>
      <div class={previewStyles.resultHeader}>
        <div class={previewStyles.resultTitleWrapper}>
          {props.title}
          <Show when={!props.noCopy}>
            <ButtonIconTsx
              class={previewStyles.copyButton}
              classList={{
                [previewStyles.hidden]: translation.state !== 'ready'
              }}
              icon='copy'
              onClick={onCopyClick}
            />
          </Show>
        </div>
      </div>
      <div class={previewStyles.resultContent}>
        <Transition
          name='fade-2'
          mode='outin'
          onAfterEnter={(el) => {
            if(el === scrollableRef) requestRAF(() => {
              scrollableContextRef?.onSizeChange?.();
            });
          }}>
          <Switch>
            <Match when={translation.state === 'ready' && translation()} keyed>
              {(translated) => (
                <Scrollable
                  tabIndex={0}
                  ref={scrollableRef}
                  contextRef={(value) => void (scrollableContextRef = value)}
                  relative
                  class={previewStyles.richTextScrollable}
                  withBorders='manual'
                >
                  <div
                    class={classNames(previewStyles.richTextScrollableContent, 'spoilers-container')}
                    dir='auto'
                    ref={(el) => props.wireCaptionClick?.(el)}
                  >
                    {translated.type === 'rich' ? (
                      <InstantViewBlocks
                        webPageId={translated.mid}
                        page={richMessageToPage(translated.value)}
                        noForwards={props.noCopy}
                        openNewPage={(page) => {
                          hotReloadGuard.openInstantViewInAppBrowser({
                            cachedPage: page,
                            HotReloadGuardProvider: SolidJSHotReloadGuardProvider
                          });
                        }}
                        collapse={() => {}}
                        class={instantViewStyles.RichMessage}
                        paddings={0}
                      />
                    ) : wrapRichText(translated.value.text, {
                      textColor: 'primary-text-color',
                      middleware: createMiddleware().get(),
                      entities: translated.value.entities
                    })}
                  </div>
                </Scrollable>
              )}
            </Match>
            <Match when={translation.state === 'pending' || translation.state === 'refreshing'}>
              <ResultSkeleton height={skeletonHeight()} />
            </Match>
            <Match when>
              <div class={previewStyles.error}>
                <I18nTsx key='Translate.Error' />
              </div>
            </Match>
          </Switch>
        </Transition>
      </div>
    </>
  );
};
