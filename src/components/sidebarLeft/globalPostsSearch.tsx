import {batch, createEffect, createMemo, createSignal, Match, on, onMount, Show, Switch} from 'solid-js';
import {wrapSolidComponent} from '../../helpers/solid/wrapSolidComponent';
import {Middleware} from '../../helpers/middleware';

import styles from './globalPostsSearch.module.scss';
import {I18nTsx} from '../../helpers/solid/i18n';
import rootScope from '../../lib/rootScope';
import Section from '../section';
import {Message, SearchPostsFlood} from '../../layer';
import Button from '../buttonTsx';
import {i18n} from '../../lib/langPack';
import classNames from '../../helpers/string/classNames';
import {IconTsx} from '../iconTsx';
import wrapEmojiText from '../../lib/richTextProcessor/wrapEmojiText';
import {NULL_PEER_ID, STARS_CURRENCY} from '../../lib/appManagers/constants';
import createMiddleware from '../../helpers/solid/createMiddleware';
import {PreloaderTsx} from '../putPreloader';
import paymentsWrapCurrencyAmount from '../../helpers/paymentsWrapCurrencyAmount';
import {createCurrentTime} from '../../helpers/solid/createCurrentTime';
import {wrapLeftDuration} from '../wrappers/wrapDuration';
import usePremium from '../../stores/premium';
import {toastNew} from '../toast';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import Animated from '@helpers/solid/animations';
import {getServerTime} from '@stores/serverTime';
import tsNow from '@helpers/tsNow';

const renderHistoryResult = (options: {
  messages: (Message.message | Message.messageService)[]
  query: string
  middleware: Middleware
}) => {
  const promises = options.messages.map(async(message) => {
    const loadPromises: Promise<any>[] = [];
    const {dom} = hotReloadGuard.appDialogsManager.addDialogAndSetLastMessage({
      peerId: message.peerId,
      container: false,
      avatarSize: 'bigger',
      message,
      query: options.query,
      wrapOptions: {
        middleware: options.middleware
      },
      loadPromises,
      autonomous: true
    });

    await Promise.all(loadPromises);
    return dom.containerEl;
  });

  return Promise.all(promises);
};

export function GlobalPostsSearch(props: {
  query: string
  loadMoreRef?: (fn: () => void) => void
}) {
  const [flood, setFlood] = createSignal<SearchPostsFlood | null>(null)
  // * a wait the server answers with ends at a date of its own (`wait_till`); one a FLOOD_WAIT gives is a period, counted
  // * here on this device's clock, which a correction of the server's offset meanwhile does not move
  const countedHere = new WeakSet<SearchPostsFlood>()
  const [results, setResults] = createSignal<HTMLElement[]>([])
  // * the query the results shown are of: another one's come in with a crossfade
  const [resultsQuery, setResultsQuery] = createSignal<string>()
  const [placeholder, setPlaceholder] = createSignal(true)
  const [loading, setLoading] = createSignal(false)
  const [canShowButtonAfterEmpty, setCanShowButtonAfterEmpty] = createSignal(false)
  // * the day's quota could not be checked: the Search button is offered instead of a spinner that never ends
  const [floodFailed, setFloodFailed] = createSignal(false)
  const middleware = createMiddleware()
  const isPremium = usePremium()

  // * the pages of the query shown, each from where the one before ended, until one says there are no more: no rate
  // * to go on from (Android), or nothing in it (tdesktop). Another query, or its first page asked for again, starts
  // * anew, and what was asked for before answers no more - even when the same text has been typed again
  let paging: {lastMessage?: Message.message | Message.messageService, nextRate?: number, ended?: boolean} = {}
  const loadMore = (refetch = false, allowPaid = false) => {
    if(loading() && !refetch) return
    if(!props.query) return
    // * a scroll only goes on with the pages shown: the first one may spend a free search of the day, so it is the
    // * user's to ask for, unless the server says the query is free (`loadFlood`)
    if(refetch) paging = {}
    else if(!paging.lastMessage || paging.ended) return
    setLoading(true)

    // * the first page of a query takes the place of what is shown, which stays until then
    const query = props.query
    const current = paging
    const isCurrent = () => current === paging
    const isFirstPage = !current.lastMessage
    const offsetId = current.lastMessage?.mid || 0
    const offsetPeerId = current.lastMessage?.peerId || NULL_PEER_ID
    // * no page after all: what the query before found gives way, to what this one offers (a retry for Stars)
    const dropShown = () => {
      if(isFirstPage && isCurrent()) {
        batch(() => {
          setResults([])
          setPlaceholder(true)
        })
      }
    }

    rootScope.managers.appMessagesManager.getHistory({
      peerId: NULL_PEER_ID,
      inputFilter: {_: 'inputMessagesFilterEmpty'},
      offsetId,
      offsetPeerId,
      nextRate: current.nextRate ?? 0,
      limit: 30,
      isPublicPosts: true,
      query: props.query,
      allowStars: allowPaid ? flood()?.stars_amount : 0
    }).then((res) => {
      // * a query typed since answers for itself
      if(!isCurrent()) return

      if(allowPaid && !res.flood.pFlags.query_is_free) {
        toastNew({
          langPackKey: 'PostsSearch.StarsSpent',
          langPackArguments: [
            paymentsWrapCurrencyAmount(res.flood.stars_amount, STARS_CURRENCY, false, false, true)
          ]
        })
      }

      if(!res.messages) {
        dropShown();
        setLoading(false);
        return;
      }
      current.nextRate = res.nextRate;
      current.lastMessage = res.messages[res.messages.length - 1];
      current.ended = !res.messages.length || res.nextRate === undefined;
      if(res.flood) setFlood(res.flood);
      renderHistoryResult({
        messages: res.messages,
        query: props.query,
        middleware: middleware.get()
      }).then((doms) => {
        if(!isCurrent()) return

        batch(() => {
          setPlaceholder(false)
          setResults(isFirstPage ? doms : [...results(), ...doms]);
          setResultsQuery(query);
          setLoading(false);
        })
      }).catch((err) => {
        console.error(err);
        dropShown();
        setLoading(false);
      })
    }).catch((err: ApiError) => {
      if(!isCurrent()) return

      dropShown()
      const m = (err.type as string ?? '').match(/^FLOOD_WAIT_(\d+)_OR_STARS_(\d+)$/)
      if(m) {
        const wait: SearchPostsFlood = {
          _: 'searchPostsFlood',
          pFlags: {},
          remains: 0,
          total_daily: flood()?.total_daily || 0,
          wait_till: tsNow(true) + parseInt(m[1]),
          stars_amount: parseInt(m[2])
        }
        countedHere.add(wait)
        setFlood(wait)
      }
      console.error(err)
      setLoading(false)
    })
  }
  props.loadMoreRef?.(loadMore)

  const loadFlood = () => {
    const myQuery = props.query
    // * asked for the paging the query has just started: an answer that comes after the query changed (even when
    // * the same text has been typed again since) or after its first page was asked for again answers no more
    const current = paging
    rootScope.managers.appMessagesManager.checkSearchPostsFlood(myQuery).then((res) => {
      if(current !== paging) return
      setFlood(res)
      setCanShowButtonAfterEmpty(true)
      if(myQuery) {
        if(res.pFlags.query_is_free) {
          loadMore(true)
        } else {
          setResults([])
          setPlaceholder(true)
        }
      }
    }, (err: ApiError) => {
      if(current !== paging) return
      console.error(err)
      setFloodFailed(true)
      setCanShowButtonAfterEmpty(true)
    })
  }

  createEffect(on(() => props.query, (value, prev) => {
    // only show the button after we load flood, to avoid blinking for free queries
    if(prev === '') setCanShowButtonAfterEmpty(false)
    if(value === '') {
      setResults([])
      setPlaceholder(true)
    }
    paging = {}
    // * what the last query was loading answers no more (`loadMore`)
    setLoading(false)
    loadFlood()
  }))

  const now = createCurrentTime({
    fn: getServerTime,
    updateInterval: 1000
  })
  const remainingUntilReset = createMemo(() => {
    const flood$ = flood()
    if(!flood$?.wait_till) return null

    // * nothing left once it is over (and a clock set right while it runs out may jump past it); `now` ticks for either
    const serverTime = now()
    const left = flood$.wait_till - (countedHere.has(flood$) ? tsNow(true) : serverTime)
    return left > 0 ? wrapLeftDuration(left) : null
  })

  const title = () => {
    if(!isPremium()) {
      return 'PostsSearch.Title'
    }
    if(flood()?.remains === 0) {
      return 'PostsSearch.TitleLimited'
    }
    return 'PostsSearch.Title'
  }

  const description = () => {
    if(!isPremium()) {
      return <I18nTsx key="PostsSearch.Description" class={styles.description} />
    }
    if(flood()?.remains === 0) {
      return (
        <I18nTsx
          key="PostsSearch.DescriptionLimited"
          args={[String(flood().total_daily)]}
          class={styles.description}
        />
      )
    }
    return <I18nTsx key="PostsSearch.Description" class={styles.description} />
  }

  const button = () => {
    if(!isPremium()) {
      return (
        <Button
          class={classNames('btn-primary btn-color-primary', styles.button)}
          onClick={() => hotReloadGuard.showPremiumPopup()}
        >
          {i18n('PostsSearch.SubscribeToPremium')}
        </Button>
      )
    }

    if(!props.query || !canShowButtonAfterEmpty()) return null

    if(remainingUntilReset()) {
      return (
        <Button
          class={classNames('btn-primary btn-color-primary', styles.button, styles.buttonPaidSearch)}
          onClick={() => loadMore(true, true)}
        >
          <I18nTsx key="PostsSearch.SearchFor" args={[paymentsWrapCurrencyAmount(flood().stars_amount, STARS_CURRENCY)]} />
          <I18nTsx key="PostsSearch.FreeUnlocksIn" args={[remainingUntilReset()]} class={styles.remainingUntilReset} />
        </Button>
      )
    }

    return (
      <Button
        class={classNames('btn-primary btn-color-primary', styles.button)}
        onClick={() => loadMore(true)}
      >
        <IconTsx icon="search" />
        {i18n('Search')}
        <span class={styles.searchQuery}>
          {wrapEmojiText(props.query)}
        </span>
        <IconTsx icon="next" />
      </Button>
    )
  }

  const footer = () => {
    if(!isPremium()) {
      return (
        <I18nTsx key="PostsSearch.NeedPremium" class={styles.footer} />
      )
    }
    if(!flood() || flood().remains === 0) return null

    return (
      <I18nTsx
        key="PostsSearch.FreeSearches"
        args={[String(flood().remains)]}
        class={styles.footer}
      />
    )
  }

  return (
    <div class="crossfade-block">
      <Animated type="cross-fade" noItemClass itemClass="crossfade-block-item">
        <Switch>
          <Match when={results().length && resultsQuery()} keyed>
            {(_query) => (
              <Section noShadow noDelimiter>
                <div
                  ref={(el) => {
                    hotReloadGuard.appDialogsManager.setListClickListener({
                      list: el,
                      autonomous: true
                    })
                  }}
                >
                  {results()}
                </div>
              </Section>
            )}
          </Match>
          <Match when={loading() || (!flood() && !floodFailed())}>
            <PreloaderTsx />
          </Match>
          <Match when={placeholder()}>
            <div class={styles.placeholder}>
              <I18nTsx key={title()} class={styles.title} />
              {description()}
              {button()}
              {footer()}
            </div>
          </Match>
          <Match when={true}>
            <div class={styles.placeholder}>
              {i18n('Chat.Search.NothingFound')}
            </div>
          </Match>
        </Switch>
      </Animated>
    </div>
  )
}

export function wrapGlobalPostsSearch(options: {
  middleware: Middleware
  query: string
}) {
  const [query, setQuery] = createSignal(options.query);

  let loadMore!: () => void
  const dom = wrapSolidComponent(() => (
    <GlobalPostsSearch
      query={query()}
      loadMoreRef={fn => loadMore = fn}
    />
  ), options.middleware)

  return {
    dom,
    loadMore,
    setQuery
  }
}
