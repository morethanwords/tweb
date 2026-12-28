import deferredPromise from '@helpers/cancellablePromise';
import {Middleware} from '@helpers/middleware';
import {modifyAckedPromise} from '@helpers/modifyAckedResult';
import usePeerTranslation from '@hooks/usePeerTranslation';
import {Message, TextWithEntities} from '@layer';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import {createRoot, createSignal, createMemo, onCleanup, createEffect, Accessor, untrack} from 'solid-js';
import rootScope from '@lib/rootScope';
import SuperIntersectionObserver from '@helpers/dom/superIntersectionObserver';
import {processMessageForTranslation} from '@stores/peerLanguage';
import createMiddleware from '@helpers/solid/createMiddleware';
import wrapTextWithEntities from '@lib/richTextProcessor/wrapTextWithEntities';
import isLocalMessage from '@appManagers/utils/messages/isLocalMessage';

const USE_OBSERVER = false;

export function TranslatableMessageTsx(props: {
  peerId: PeerId,
  message?: Message.message,
  textWithEntities?: TextWithEntities,
  richTextOptions?: Parameters<typeof wrapRichText>[1],
  observer?: SuperIntersectionObserver,
  observeElement?: HTMLElement,
  container?: HTMLElement,
  enabled?: boolean,
  summarizing?: Accessor<boolean>,
  onTranslation?: (callback: () => void) => void,
  onDisplayedTranslation?: (element: HTMLElement, text: string | undefined) => void,
  onTextWithEntities?: (textWithEntities: TextWithEntities) => TextWithEntities,
  onFragment?: (fragment: DocumentFragment) => DocumentFragment,
  onError?: (error: ApiError) => void
}) {
  const useObserver = USE_OBSERVER && props.observer && props.enabled === undefined;
  const [visible, setVisible] = createSignal(!useObserver);
  const wasVisible = createMemo<boolean>((prev) => prev || visible());
  const [textWithEntities, setTextWithEntities] = createSignal<TextWithEntities>();
  const translation = usePeerTranslation(props.peerId);
  const deferred = deferredPromise<void>();
  onCleanup(() => deferred.resolve());
  let originalText: TextWithEntities | undefined = props.textWithEntities;
  let first = true, hadText = false;

  const dontShowOriginalFirst = props.enabled;
  const container = props.container ?? document.createElement('span');
  container.classList.add('translatable-message');
  if(props.onDisplayedTranslation) onCleanup(() => props.onDisplayedTranslation!(container, undefined));

  if(props.message) {
    if(props.message.mid !== undefined) {
      processMessageForTranslation(props.peerId, props.message.mid);
    }
    originalText = {
      _: 'textWithEntities',
      text: props.message.message,
      entities: props.message.totalEntities ?? props.message.entities ?? []
    };
  }

  if(props.richTextOptions?.loadPromises) {
    props.richTextOptions.loadPromises.push(deferred);
  }

  const translate = (lang: string, onlyCache?: boolean) => {
    const options = props.message && props.message.peerId !== undefined && props.message.mid !== undefined ? {
      peerId: props.message.peerId,
      mid: props.message.mid,
      lang,
      onlyCache
    } : props.textWithEntities ? {
      text: props.textWithEntities,
      lang,
      onlyCache
    } : undefined;
    if(!options) {
      return Promise.resolve({cached: true, result: undefined});
    }

    return modifyAckedPromise(rootScope.managers.acknowledged.appTranslationsManager.translateText(options));
  };

  const summarizeText = (lang?: string) => {
    if(!props.message || props.message.mid === undefined) {
      return Promise.resolve({cached: true, result: undefined});
    }

    return modifyAckedPromise(rootScope.managers.acknowledged.appTranslationsManager.summarizeText({
      peerId: props.peerId,
      mid: props.message.mid,
      lang
    }));
  };

  const setOriginalText = (loading?: boolean) => {
    setTextWithEntities(originalText);
    container.classList.toggle('text-loading', !!loading);
  };

  if(props.observer && props.observeElement && useObserver) {
    const {observer, observeElement} = props;
    const onVisible = (entry: IntersectionObserverEntry) => {
      setVisible(entry.isIntersecting);
    };

    observer.observe(observeElement, onVisible);
    onCleanup(() => {
      observer.unobserve(observeElement, onVisible);
    });
  }

  createEffect(async() => {
    const middleware = createMiddleware().get();
    const _first = first;
    first = false;

    const summarizing = props.summarizing?.();

    if(
      // if the message is invisible and it's not the first time we're opening the chat
      (!summarizing && ((!translation.enabled() && !props.enabled) || (!wasVisible() && !_first))) ||
      // * a message on its way has no id on the server yet: its temporary one names the message before it
      (props.message && isLocalMessage(props.message))
    ) {
      setOriginalText();
      return;
    }

    const r = await (summarizing ?
      summarizeText(translation.enabled() ? translation.language() : undefined) :
      translate(translation.language(), _first && useObserver));
    if(!middleware()) {
      return;
    }

    if(!r.cached) {
      if(!dontShowOriginalFirst && !untrack(textWithEntities)) {
        setOriginalText(true);
      } else {
        container.classList.add('text-loading');
      }
    } else if(!r.result) {
      setOriginalText();
      return;
    }

    try {
      const textWithEntities$ = await r.result;
      if(!middleware()) {
        return;
      }

      if(!textWithEntities$) {
        setOriginalText();
        return;
      }

      setTextWithEntities(textWithEntities$);
    } catch(err) {
      if(!middleware()) {
        return;
      }

      setOriginalText();
      props.onError?.(err as ApiError);
    }
  });

  createEffect(() => {
    let r = textWithEntities();
    if(!r) {
      return;
    }

    const isTranslated = r !== originalText;
    if(props.onTextWithEntities) {
      r = props.onTextWithEntities(r);
    }

    if(originalText !== r || !props.message || !props.message.totalEntities) {
      r = wrapTextWithEntities(r);
    }

    const middleware = createMiddleware().get();
    const loadPromises: Promise<any>[] = [];
    let wrapped = wrapRichText(r.text, {
      ...(props.richTextOptions || {}),
      loadPromises,
      entities: r.entities
    });

    Promise.all(loadPromises).then(() => {
      if(!middleware()) return;

      const set = () => {
        if(!middleware()) return;
        deferred.resolve();

        if(props.onFragment) {
          wrapped = props.onFragment(wrapped);
        }

        container.replaceChildren(wrapped);
        props.onDisplayedTranslation?.(container, isTranslated ? r.text : undefined);
        if(hadText || dontShowOriginalFirst) container.classList.remove('text-loading');
        hadText = true;
      };

      if(hadText && props.onTranslation) {
        props.onTranslation(set);
        return;
      }

      set();
    });
  });

  return container;
}

export default function TranslatableMessage(props: Parameters<typeof TranslatableMessageTsx>[0] & {middleware: Middleware}) {
  return createRoot((dispose) => {
    props.middleware.onDestroy(dispose);
    return TranslatableMessageTsx(props);
  });
}
