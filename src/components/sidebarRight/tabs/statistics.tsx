import type TChart from '@lib/tchart/chart';
import type {TChartData, TChartSettings, TChatOriginalData} from '@lib/tchart/types';
import {Message, MessagesMessages, PostInteractionCounters, PublicForward, StatsAbsValueAndPrev, StatsBroadcastStats, StatsGraph, StatsGroupTopAdmin, StatsGroupTopInviter, StatsGroupTopPoster, StatsMegagroupStats, StatsMessageStats, StatsPercentValue, StatsPollStats, StatsPublicForwards, StatsStoryStats, StoryItem} from '@layer';
import I18n, {LangPackKey, i18n, join, joinElementsWith} from '@lib/langPack';
import Section from '@components/section';
import {SliderSuperTabEventable} from '@components/sliderTab';
import {For, render} from 'solid-js/web';
import {Accessor, JSX, Show, createEffect, createRoot, createSignal, onCleanup, onMount} from 'solid-js';
import {createLoadableList, type LoadableList} from '@helpers/solid/createLoadableList';
import formatNumber from '@helpers/number/formatNumber';
import {FontFamily, FontWeightBold} from '@config/font';
import {DcId, PickByType} from '@types';
import rootScope from '@lib/rootScope';
import customProperties from '@helpers/dom/customProperties';
import {hexToRgb, mixColors} from '@helpers/color';
import emptyPlaceholder from '@components/emptyPlaceholder';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import liteMode from '@helpers/liteMode';
import classNames from '@helpers/string/classNames';
import Icon from '@components/icon';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import RowTsx from '@components/rowTsx';
import {wrapReplyDivAndCaption} from '@components/chat/replyContainer';
import {formatFullSentTime} from '@helpers/date';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import {wrapStoryMedia} from '@components/stories/preview';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import Button from '@components/buttonTsx';
import themeController from '@helpers/themeController';
import assumeType from '@helpers/assumeType';
import getChatMembersString from '@components/wrappers/getChatMembersString';
import createContextMenu from '@helpers/dom/createContextMenu';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {avatarNew} from '@components/avatarNew';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import createStatisticsTopPeersMenu from '@components/sidebarRight/tabs/statisticsTopPeersMenu';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

const CHANNEL_GRAPHS_TITLES: {[key in keyof PickByType<StatsBroadcastStats, StatsGraph>]: LangPackKey} = {
  growth_graph: 'GrowthChartTitle',
  followers_graph: 'FollowersChartTitle',
  mute_graph: 'Notifications',
  top_hours_graph: 'TopHoursChartTitle',
  views_by_source_graph: 'ViewsBySourceChartTitle',
  new_followers_by_source_graph: 'NewFollowersBySourceChartTitle',
  languages_graph: 'LanguagesChartTitle',
  interactions_graph: 'InteractionsChartTitle',
  iv_interactions_graph: 'IVInteractionsChartTitle',
  reactions_by_emotion_graph: 'ReactionsByEmotionChartTitle',
  story_interactions_graph: 'StoryInteractionsChartTitle',
  story_reactions_by_emotion_graph: 'StoryReactionsByEmotionChartTitle'
};

const GROUP_GRAPH_TITLES: {[key in keyof PickByType<StatsMegagroupStats, StatsGraph>]: LangPackKey} = {
  growth_graph: 'GrowthChartTitle',
  members_graph: 'GroupMembersChartTitle',
  new_members_by_source_graph: 'NewMembersBySourceChartTitle',
  languages_graph: 'MembersLanguageChartTitle',
  messages_graph: 'MessagesChartTitle',
  actions_graph: 'ActionsChartTitle',
  top_hours_graph: 'TopHoursChartTitle',
  weekdays_graph: 'TopDaysOfWeekChartTitle'
};

type StatsMessageStatsWithPoll = StatsMessageStats & Partial<Pick<StatsPollStats, 'votes_graph'>>;

const MESSAGE_GRAPH_TITLES: {[key in keyof PickByType<StatsMessageStatsWithPoll, StatsGraph>]: LangPackKey} = {
  views_graph: 'ViewsAndSharesChartTitle',
  reactions_by_emotion_graph: 'ReactionsByEmotionChartTitle',
  votes_graph: 'PollStats.Votes'
};

const STORY_GRAPH_TITLES: {[key in keyof PickByType<StatsStoryStats, StatsGraph>]: LangPackKey} = {
  views_graph: 'ViewsAndSharesChartTitle',
  reactions_by_emotion_graph: 'ReactionsByEmotionChartTitle'
};

const POLL_GRAPH_TITLES: {[key in keyof PickByType<StatsPollStats, StatsGraph>]: LangPackKey} = {
  votes_graph: 'PollStats.Votes'
};

const getStatisticsErrorText = (error: unknown) => {
  if(typeof(error) === 'string') return error;
  if(!error || typeof(error) !== 'object') return;

  const apiErrorType = (error as Partial<ApiError>).type;
  if(apiErrorType) return apiErrorType;

  const message = (error as Partial<Error>).message;
  if(typeof(message) === 'string') return message;
};

const CHANNEL_OVERVIEW_ITEMS: {[key in keyof PickByType<StatsBroadcastStats, StatsAbsValueAndPrev | StatsPercentValue>]: LangPackKey} = {
  followers: 'FollowersChartTitle',
  enabled_notifications: 'EnabledNotifications',
  views_per_post: 'ViewsPerPost',
  views_per_story: 'ViewsPerStory',
  shares_per_post: 'SharesPerPost',
  shares_per_story: 'SharesPerStory',
  reactions_per_post: 'ReactionsPerPost',
  reactions_per_story: 'ReactionsPerStory'
};

const GROUP_OVERVIEW_ITEMS: {[key in keyof PickByType<StatsMegagroupStats, StatsAbsValueAndPrev | StatsPercentValue>]: LangPackKey} = {
  members: 'MembersOverviewTitle',
  messages: 'MessagesOverview',
  viewers: 'ViewingMembers',
  posters: 'PostingMembers'
};

const MESSAGE_OVERVIEW_ITEMS: {[key in keyof PickByType<StatsMessageStats, StatsAbsValueAndPrev | StatsPercentValue>]: LangPackKey} = {
  views: 'StatisticViews',
  public_shares: 'PublicShares',
  reactions: 'Reactions',
  private_shares: 'PrivateShares'
};

const STORY_OVERVIEW_ITEMS = MESSAGE_OVERVIEW_ITEMS;

function getGraphDates(statsGraph: StatsGraph.statsGraph): number[] {
  const {columns} = JSON.parse(statsGraph.json.data) as Partial<TChatOriginalData>;
  return columns?.find(([id]) => (id as unknown) === 'x')?.slice(1) ?? [];
}

let TChartPromise: Promise<any>;
let _TChart: typeof TChart;
function ensureTChart() {
  return TChartPromise ??= import('../../../lib/tchart/chart').then((module) => {
    _TChart = module.default;
  });
}

function extractColor(color: string): string {
  return color.substring(color.indexOf('#'));
}

export const makeAbsStats = (value: number, approximate?: boolean): StatsAbsValueAndPrev => {
  return {
    _: 'statsAbsValueAndPrev',
    current: value,
    previous: 0,
    approximate
  };
};

export {createLoadableList, type LoadableList};

export const MoreButton = (props: {
  count: number,
  callback: NonNullable<NonNullable<Parameters<typeof Button>[0]>['onClick']>,
  key?: LangPackKey
}) => {
  return (
    <Button
      text={props.key || 'PollResults.LoadMore'}
      textArgs={[props.count]}
      onClick={(e) => props.callback(e)}
      class="btn btn-primary btn-transparent primary"
      icon="down"
    />
  );
};

const StatisticsOverviewItem = ({
  value,
  title,
  includeZeroValue,
  describePercentage
}: {
  value: StatsAbsValueAndPrev | StatsPercentValue,
  title: LangPackKey,
  includeZeroValue?: boolean,
  describePercentage?: boolean
}) => {
  const isPercentage = value._ === 'statsPercentValue';
  let v: JSX.Element;
  if(isPercentage) {
    const n = (value.total ? value.part / value.total * 100 : 0).toFixed(2);
    v = `${n}%`;

    if(describePercentage) {
      v = (
        <>
          <span dir="ltr">{`≈${value.part}`}</span>{' '}
          <span class="statistics-overview-item-value-description">
            {v}
          </span>
        </>
      );
    }
  } else {
    // * an average comes with a fraction, which no client shows
    v = formatNumber(Math.trunc(value.current), 1);

    if(value.approximate) {
      v = (<span dir="ltr">{'≈' + v}</span>);
    }

    if(!value.current && !value.previous && !includeZeroValue) {
      return;
    }

    if(value.current !== value.previous && value.previous) {
      const diff = value.current - value.previous;
      const absDiff = Math.abs(diff);
      const vv = `${diff > 0 ? '+' : '-'}${formatNumber(absDiff, 1)}`;
      const p = +(Math.abs(1 - value.current / value.previous) * 100).toFixed(2);
      const str = `${vv} (${p}%)`;
      v = (
        <>
          {v}{' '}
          <span
            class={classNames('statistics-overview-item-value-description', diff > 0 ? 'green' : 'red')}
            dir="ltr"
          >
            {str}
          </span>
        </>
      );
    }
  }

  return (
    <div class="statistics-overview-item">
      <div class="statistics-overview-item-value">
        {v}
      </div>
      <div class="statistics-overview-item-name">
        {i18n(title)}
      </div>
    </div>
  );
};

export const StatisticsOverviewItems = (props: {
  items: Parameters<typeof StatisticsOverviewItem>[0][]
}) => {
  return (
    <div class="statistics-overview">
      <For each={props.items}>{StatisticsOverviewItem}</For>
    </div>
  );
};

export default class AppStatisticsTab extends SliderSuperTabEventable {
  private chatId: ChatId;
  private peerId: PeerId;
  private mid?: number;
  private storyId?: number;
  private stats: StatsBroadcastStats | StatsMegagroupStats | StatsMessageStatsWithPoll | StatsStoryStats | StatsPollStats;
  private messages: Map<number, Message.message>;
  private stories: Map<number, StoryItem.storyItem>;
  private dcId?: DcId;
  private graphDcIds: Map<string, DcId>;
  private openPromise: CancellablePromise<void>;
  private isBroadcast: boolean;
  private isMegagroup: boolean;
  private isMessage: boolean;
  private isStory: boolean;
  private isPoll: boolean;

  protected onOpenAfterTimeout(): void {
    this.openPromise.resolve();
  }

  private _construct(
    recentPosts: {container: HTMLElement, postInteractionCounters: PostInteractionCounters}[],
    topPosters: {container: HTMLElement, peerId: PeerId}[],
    topAdmins: {container: HTMLElement, peerId: PeerId}[],
    topInviters: {container: HTMLElement, peerId: PeerId}[],
    publicForwards: Accessor<LoadableList>,
    currentPost?: (typeof recentPosts)[0]
  ) {
    const dateElement = new I18n.IntlDateElement({options: {}});
    const getLabelDate: TChartData['getLabelDate'] = (value, options = {}) => {
      options.displayYear ??= true;
      options.isMonthShort ??= true;

      const date = new Date(value);
      dateElement.update({
        date,
        options: {
          weekday: options.displayWeekDay ? options.isShort ? 'short' : 'long' : undefined,
          year: options.displayYear ? 'numeric' : undefined,
          hour: options.displayHours ? '2-digit' : undefined,
          minute: options.displayHours ? '2-digit' : undefined,
          month: options.isMonthShort ? 'short' : 'long',
          day: 'numeric'
        }
      });

      return dateElement.element.textContent;
    };

    const getLabelTime: TChartData['getLabelTime'] = (value: number) => {
      const date = new Date(value);
      dateElement.update({
        date,
        options: {
          hour: '2-digit',
          minute: '2-digit'
        }
      });

      return dateElement.element.textContent;
    };

    const makeColors = () => {
      const surface = customProperties.getProperty('surface-color');
      const primary = customProperties.getProperty('primary-color');
      const secondary = customProperties.getProperty('secondary-color');
      const surfaceRgb = hexToRgb(surface);

      const miniMask = mixColors(
        hexToRgb(secondary),
        mixColors(
          hexToRgb(primary),
          surfaceRgb,
          0.1
        ),
        0.2
      );

      const miniFrame = mixColors(
        hexToRgb(secondary),
        mixColors(
          hexToRgb(primary),
          surfaceRgb,
          0.3
        ),
        0.4
      );

      const colors = {
        primary: customProperties.getProperty('primary-color'),
        secondary: customProperties.getProperty('secondary-color'),
        background: surface,
        backgroundRgb: surfaceRgb,
        text: customProperties.getProperty('primary-text-color'),
        dates: customProperties.getProperty('secondary-text-color'),
        grid: `rgba(${hexToRgb(customProperties.getProperty('secondary-text-color')).join(', ')}, 0.2)`,
        axis: {
          x: customProperties.getProperty('secondary-text-color'),
          y: customProperties.getProperty('secondary-text-color')
        },
        barsSelectionBackground: `rgba(${surfaceRgb.join(', ')}, 0.5)`,
        miniMask: `rgba(${miniMask.join(', ')}, 0.6)`,
        miniFrame: `rgb(${miniFrame.join(', ')})`
      } satisfies TChartSettings['COLORS'];

      return colors;
    };
    let colors = makeColors();
    this.listenerSetter.add(rootScope)('theme_changed', () => {
      colors = makeColors();
    });

    const titles = this.isPoll ? POLL_GRAPH_TITLES : (this.isBroadcast ? CHANNEL_GRAPHS_TITLES : (this.isMegagroup ? GROUP_GRAPH_TITLES : (this.isStory ? STORY_GRAPH_TITLES : MESSAGE_GRAPH_TITLES)));
    const graphs: {statsGraph: StatsGraph.statsGraph, title: LangPackKey, percentage: boolean, dcId?: DcId}[] = Object.keys(titles).map((key) => {
      const statsGraph = this.stats[key as keyof typeof titles];
      return statsGraph && {
        statsGraph,
        title: titles[key as keyof typeof titles],
        percentage: (key as keyof typeof titles) === 'languages_graph',
        dcId: this.graphDcIds.get(key) ?? this.dcId
      };
    }).filter((graph: {statsGraph: StatsGraph.statsGraph} | undefined) => {
      // a poll's graph is all there is on its screen
      if(!graph || this.isPoll) return !!graph;
      // a single date is no range to draw: Android leaves such a graph out too
      return getGraphDates(graph.statsGraph).length > 1;
    });
    const renderGraph = ({statsGraph, title, percentage, dcId}: typeof graphs[0]) => {
      onMount(() => {
        let data: TChatOriginalData = JSON.parse(statsGraph.json.data);

        const prepareData = (data: TChatOriginalData, percentage?: boolean) => {
          for(const i in data.colors) {
            const color = data.colors[i];
            data.colors[i] = extractColor(color);
          }

          if(percentage) for(const i in data.types) {
            if(data.types[i] === 'bar') {
              data.types[i] = 'area';
            }
          }

          return data;
        };

        data = prepareData(data, percentage);

        type T = ConstructorParameters<typeof TChart>[0]['data'];
        const addOptions: Partial<T> = {
          getLabelDate,
          getLabelTime,
          tooltipOnHover: true
        };

        const zoomToken = statsGraph.zoom_token;
        const tChart = _TChart.render({
          container,
          data: {
            ...data,
            ...addOptions,
            x_on_zoom: zoomToken ? async(x) => {
              const statsGraph = await this.managers.appStatisticsManager.loadAsyncGraph(zoomToken, x, dcId);
              if(statsGraph._ === 'statsGraphError') {
                return;
              }

              return {
                ...prepareData(JSON.parse((statsGraph as StatsGraph.statsGraph).json.data), percentage),
                ...addOptions
              };
            } : undefined
          } as T,
          settings: {
            darkMode: themeController.isNight(),
            ALL_LABEL: I18n.format('Chart.Tooltip.All', true),
            DATES_SIDE: 'left',
            DATES_WEIGHT: 'normal',
            DATES_FONT_SIZE: 14,
            ZOOM_TEXT: I18n.format('ZoomOut', true),
            FONT: {
              family: FontFamily,
              bold: FontWeightBold,
              normal: '400'
            },
            COLORS: colors
          }
        });

        onCleanup(() => tChart.destroy());

        const setStyles = () => {
          const p: [property: string, value: string][] = [
            ['primary-color', colors.primary],
            ['background-color', colors.background],
            ['background-color-rgb', colors.backgroundRgb.join(', ')],
            ['text-color', colors.text],
            ['secondary-color', colors.secondary],
            ['font-family', FontFamily]
          ];

          p.forEach(([property, value]) => {
            tChart.$wrapper.style.setProperty(`--tchart-${property}`, value);
          });
        };

        setStyles();

        this.listenerSetter.add(rootScope)('theme_changed', () => {
          tChart.setDarkMode(themeController.isNight(), {...colors});
          setStyles();
        });
      });

      const titleElement = document.createElement('div');
      const captionElement = document.createElement('div');
      titleElement.classList.add('statistics-title');
      const t = i18n(title);
      t.classList.add('statistics-title-text');
      titleElement.append(t);
      let container!: HTMLDivElement;
      return (
        <Section name={titleElement} nameRight={captionElement}>
          <div class="statistics-chart" ref={container}></div>
        </Section>
      );
    };

    const overviewTitles = this.isPoll ? undefined : (this.stats._ === 'stats.broadcastStats' ? CHANNEL_OVERVIEW_ITEMS : (this.isMegagroup ? GROUP_OVERVIEW_ITEMS : (this.isStory ? STORY_OVERVIEW_ITEMS : MESSAGE_OVERVIEW_ITEMS)));
    const overviewItems: {value: StatsAbsValueAndPrev | StatsPercentValue, title: LangPackKey}[] = overviewTitles ? Object.keys(overviewTitles).map((key) => {
      const value = this.stats[key as keyof typeof overviewTitles];
      return value && {
        value,
        title: overviewTitles[key as keyof typeof overviewTitles]
      };
    }).filter(Boolean) : [];

    const formatDateRange = (min: number, max: number) => {
      return joinElementsWith([min, max].map((timestamp) => {
        return new I18n.IntlDateElement({
          date: new Date(timestamp * 1e3),
          options: {
            month: 'short',
            day: 'numeric',
            year: 'numeric'
          }
        }).element;
      }), ' — ');
    };

    const period = (this.stats as StatsBroadcastStats).period;
    const topPeersTitles: [LangPackKey, LangPackKey, LangPackKey] = ['TopMembers', 'TopAdmins', 'TopInviters'];
    let postsContainer!: HTMLDivElement | undefined;
    const ret = (
      <>
        {currentPost && <Section>{currentPost.container}</Section>}
        {!!overviewItems.length && <Section name="StatisticOverview" nameRight={period && formatDateRange(period.min_date, period.max_date)}>
          <StatisticsOverviewItems items={overviewItems} />
        </Section>}
        <For each={graphs}>{renderGraph}</For>
        {!!recentPosts.length && <Section ref={postsContainer} name="RecentPosts">
          {recentPosts.map(({container}) => container)}
        </Section>}
        <For each={[topPosters, topAdmins, topInviters]}>{(topPeers, idx) => {
          if(!topPeers.length) {
            return;
          }

          topPeers = topPeers.slice();

          const chatlist = hotReloadGuard.appDialogsManager.createChatList();
          chatlist.append(...topPeers.splice(0, 10).map(({container}) => container));
          createStatisticsTopPeersMenu({
            listenTo: chatlist,
            chatId: this.chatId,
            slider: this.slider,
            managers: bindManagersToSession(this.managers),
            middleware: this.middlewareHelper.get()
          });
          const [moreButton, setMoreButton] = createSignal<JSX.Element>(!!topPeers.length && MoreButton({
            count: topPeers.length,
            callback: () => {
              setMoreButton(undefined);
              chatlist.append(...topPeers.map(({container}) => container));
            }
          }));
          return (
            <Section name={topPeersTitles[idx()]} nameRight={period && formatDateRange(period.min_date, period.max_date)}>
              {chatlist}
              {moreButton()}
            </Section>
          );
        }}</For>
        {!!publicForwards().count && <Section name="PublicSharesCount" nameArgs={[publicForwards().count]}>
          <div
            ref={(el) => {
              hotReloadGuard.appDialogsManager.setListClickListener({
                list: el,
                onFound: (target) => {
                  const storyId = target.dataset.storyId;
                  const peerId = target.dataset.peerId;
                  if(storyId && peerId) {
                    hotReloadGuard.createStoriesViewerWithPeer({
                      target: () => target.querySelector('.avatar'),
                      peerId: peerId.toPeerId(),
                      id: +storyId
                    });
                    return false;
                  }
                },
                withContext: undefined,
                autonomous: undefined,
                openInner: true
              });
            }}
          >
            {publicForwards().rendered}
          </div>
          <Show when={!!publicForwards().loadMore}>
            <MoreButton
              count={publicForwards().count - publicForwards().rendered.length}
              callback={() => publicForwards().loadMore?.()}
            />
          </Show>
        </Section>}
      </>
    );

    if(postsContainer) {
      const map: Map<HTMLElement, PostInteractionCounters> = new Map();
      recentPosts.forEach(({container, postInteractionCounters}) => {
        map.set(container, postInteractionCounters);
      });

      const findTarget = (e: MouseEvent | TouchEvent) => findUpClassName(e.target, 'statistics-post');
      let counters: PostInteractionCounters | undefined;

      const onOpenClick = () => {
        if(!counters) {
          return;
        }

        this.slider.createTab(AppStatisticsTab).open(
          this.chatId,
          (counters as PostInteractionCounters.postInteractionCountersMessage).msg_id,
          (counters as PostInteractionCounters.postInteractionCountersStory).story_id
        );
      };

      attachClickEvent(postsContainer, (e) => {
        counters = map.get(findTarget(e));
        if(!counters) {
          return;
        }

        onOpenClick();
      }, {listenerSetter: this.listenerSetter});

      createContextMenu({
        buttons: [{
          icon: 'statistics_filled',
          text: 'ViewStatistics',
          onClick: onOpenClick
        }, {
          icon: 'message',
          text: 'Message.Context.Goto',
          onClick: () => {
            if(!counters) {
              return;
            }

            hotReloadGuard.appImManager.setInnerPeer({
              peerId: this.chatId.toPeerId(true),
              lastMsgId: (counters as PostInteractionCounters.postInteractionCountersMessage).msg_id
            });
          },
          verify: () => counters?._ === 'postInteractionCountersMessage'
        }, {
          icon: 'stories',
          text: 'ViewStory',
          onClick: () => {
            if(!counters) {
              return;
            }

            hotReloadGuard.createStoriesViewerWithPeer({
              peerId: this.chatId.toPeerId(true),
              id: (counters as PostInteractionCounters.postInteractionCountersStory).story_id
            });
          },
          verify: () => counters?._ === 'postInteractionCountersStory'
        }],
        listenTo: postsContainer,
        listenerSetter: this.listenerSetter,
        findElement: (e) => {
          const target = findTarget(e);
          counters = map.get(target);
          return target;
        },
        middleware: this.middlewareHelper.get()
      });
    }

    return ret;
  }

  private async renderRecentPost(
    postInteractionCounters: PostInteractionCounters,
    peerId: PeerId = this.chatId.toPeerId(true),
    message?: Message.message,
    storyItem?: StoryItem.storyItem,
    noLabels?: boolean
  ) {
    const subtitleRightFragment = document.createDocumentFragment();
    const a: [Icon, number][] = [
      ['reactions', postInteractionCounters.reactions],
      ['reply', postInteractionCounters.forwards]
    ];

    !noLabels && a.forEach(([icon, count]) => {
      if(!count) {
        return;
      }

      const i = Icon(icon, 'statistics-post-counter-icon');
      if(icon === 'reply') {
        i.classList.add('icon-reflect');
      }

      const e = document.createElement('span');
      e.classList.add('statistics-post-counter');
      e.append(i, formatNumber(count, 1));
      subtitleRightFragment.append(e);
    });

    const middleware = this.middlewareHelper.get();
    const mediaEl = document.createElement('div');
    mediaEl.classList.add('statistics-post-media');
    let titleElement!: HTMLDivElement;
    let subtitleElement!: HTMLDivElement;
    const container = wrapSolidComponent(() => (
      <RowTsx
        clickable
        noWrap
        as={message || storyItem ? 'a' : undefined}
        class="statistics-post"
      >
        <RowTsx.Title
          ref={titleElement}
          class="statistics-post-title"
          titleRight={noLabels ? undefined : i18n('Views', [numberThousandSplitter(postInteractionCounters.views)])}
        />
        <RowTsx.Subtitle
          ref={subtitleElement}
          subtitleRight={noLabels ? undefined : subtitleRightFragment}
        />
        <RowTsx.Media element={mediaEl} size="abitbigger" />
      </RowTsx>
    ), middleware);

    if(message || storyItem) {
      const {node, readyThumbPromise, setStoriesSegments} = avatarNew({
        middleware,
        size: 42,
        isDialog: true,
        peerId
      });

      container.dataset.peerId = '' + peerId;
      if(storyItem) {
        setStoriesSegments([{length: 1, type: 'unread'}]);
        container.dataset.storyId = '' + storyItem.id;
      } else if(message) {
        container.dataset.mid = '' + message.mid;
      }

      mediaEl.append(node);
      await readyThumbPromise;
      titleElement.append(await wrapPeerTitle({peerId}));
      subtitleElement.append(formatFullSentTime((message || storyItem)!.date));
    } else if(postInteractionCounters._ === 'postInteractionCountersMessage') {
      container.classList.add('statistics-post-message');
      message ||= this.messages.get(postInteractionCounters.msg_id);
      let isMediaSet = false;
      if(message) {
        isMediaSet = await wrapReplyDivAndCaption({
          titleEl: subtitleElement,
          title: formatFullSentTime(message.date),
          subtitleEl: titleElement,
          message,
          mediaEl,
          middleware,
          withoutMediaType: true
        });
      }

      if(!isMediaSet) {
        const {node, readyThumbPromise} = avatarNew({middleware, peerId, size: 42});
        mediaEl.append(node);
        await readyThumbPromise;
      }
    } else {
      container.classList.add('statistics-post-story');
      const resolvedStoryItem = storyItem || this.stories.get(postInteractionCounters.story_id);
      titleElement.append(i18n('Story'));
      if(resolvedStoryItem) {
        subtitleElement.append(formatFullSentTime(resolvedStoryItem.date));

        const border = document.createElement('div');
        border.classList.add('avatar-stories-simple', 'is-unread');
        mediaEl.append(border);

        await createRoot((dispose) => {
          middleware.onDestroy(dispose);
          const {ready, div} = wrapStoryMedia({
            storyItem: resolvedStoryItem,
            peerId: this.chatId.toPeerId(true),
            forPreview: true,
            noInfo: true,
            withPreloader: false,
            noAspecter: true
          });

          const deferred = deferredPromise<void>();

          createEffect(() => {
            if(ready()) {
              mediaEl.append(div);
              deferred.resolve();
            }
          });

          return deferred;
        });
      }
    }

    return {container, postInteractionCounters};
  }

  private renderPeer = async(peer: StatsGroupTopPoster | StatsGroupTopAdmin | StatsGroupTopInviter | Message.message) => {
    const peerId = peer._ === 'message' ? (peer.peerId ?? getPeerId(peer.peer_id)) : peer.user_id.toPeerId(false);
    const loadPromises: Promise<any>[] = [];
    const {dom} = hotReloadGuard.appDialogsManager.addDialogNew({
      peerId: peerId,
      container: false,
      rippleEnabled: true,
      avatarSize: 'abitbigger',
      loadPromises,
      wrapOptions: {
        middleware: this.middlewareHelper.get()
      },
      meAsSaved: false
    });

    let toJoin: (Node | 0 | false | undefined)[];
    if(peer._ === 'message') {
      toJoin = [
        await getChatMembersString(peerId.toChatId()),
        i18n('Views', [formatNumber(peer.views || 0, 1)])
      ];
      dom.listEl.dataset.mid = '' + peer.mid;
    } else if(peer._ === 'statsGroupTopPoster') {
      toJoin = [
        peer.messages && i18n('messages', [peer.messages]),
        peer.avg_chars && i18n('CharactersPerMessage', [i18n('Characters', [peer.avg_chars])])
      ];
    } else if(peer._ === 'statsGroupTopAdmin') {
      toJoin = [
        peer.deleted && i18n('Deletions', [peer.deleted]),
        peer.banned && i18n('Bans', [peer.banned]),
        peer.kicked && i18n('Restrictions', [peer.kicked])
      ];
    } else {
      toJoin = [
        peer.invitations && i18n('Invitations', [peer.invitations])
      ];
    }

    const filtered = toJoin.filter((node): node is Node => !!node);
    if(filtered.length) {
      dom.lastMessageSpan.replaceChildren(...join(filtered, false));
    }

    await Promise.all(loadPromises);
    return {container: dom.listEl, peerId};
  };

  private renderPublicForward = async(publicForward: PublicForward) => {
    if(publicForward._ === 'publicForwardMessage') {
      const message = publicForward.message as Message.message;
      return this.renderRecentPost({
        _: 'postInteractionCountersMessage',
        forwards: message.forwards || 0,
        msg_id: message.mid ?? message.id,
        views: message.views || 0,
        reactions: message.reactions ? message.reactions.results.reduce((acc, v) => acc + v.count, 0) : 0
      }, message.peerId ?? getPeerId(message.peer_id), message);
    }

    const storyItem = publicForward.story as StoryItem.storyItem;
    if(!storyItem) {
      return;
    }

    const storyViews = storyItem.views;
    return this.renderRecentPost({
      _: 'postInteractionCountersStory',
      forwards: storyViews?.forwards_count || 0,
      story_id: storyItem.id,
      views: storyViews?.views_count || 0,
      reactions: storyViews?.reactions_count || 0
    }, getPeerId(publicForward.peer), undefined, storyItem);
  };

  private async loadStats() {
    const managers = bindManagersToSession(this.managers);
    const peerId = this.peerId;
    const {mid, storyId} = this;
    const manager = managers.appStatisticsManager;
    const loadLimit = 100;
    const func = this.isPoll ? manager.getPollStats : (this.isBroadcast ? manager.getBroadcastStats : (this.isMegagroup ? manager.getMegagroupStats : (this.isStory ? manager.getStoryStats : manager.getMessageStats)));
    const postPromise = this.isMessage && mid ? managers.appMessagesManager.reloadMessage(peerId, mid) : undefined;
    const postPublicForwardsPromise = this.isMessage && mid ? manager.getMessagePublicForwards({peerId, mid, limit: loadLimit}) : undefined;
    const storyPromise = this.isStory && storyId ? managers.appStoriesManager.getStoryById(peerId, storyId) : undefined;
    const storyPublicForwardsPromise = this.isStory && storyId ? manager.getStoryPublicForwards({peerId, id: storyId, limit: loadLimit}) : undefined;
    const statsPromise = func({
      peerId,
      dark: themeController.isNight(),
      storyId,
      mid
    });
    const loadPollStats = (message?: Message) => {
      if(message?._ !== 'message' || message.media?._ !== 'messageMediaPoll' || !message.media.results.pFlags.can_view_stats) {
        return;
      }

      return manager.getPollStats({
        peerId,
        mid,
        dark: themeController.isNight()
      });
    };
    const pollStatsPromise = this.isMessage && mid && postPromise ?
      managers.appMessagesManager.getMessageByPeer(peerId, mid).then((message) => {
        return loadPollStats(message) || postPromise.then(loadPollStats);
      }).catch((): undefined => undefined) :
      undefined;
    const [{stats, dcId}, pollStatsResult] = await Promise.all([statsPromise, pollStatsPromise]);
    this.graphDcIds = new Map();
    if(this.isMessage && pollStatsResult) {
      (stats as StatsMessageStatsWithPoll).votes_graph = pollStatsResult.stats.votes_graph;
      if(pollStatsResult.dcId !== undefined) {
        this.graphDcIds.set('votes_graph', pollStatsResult.dcId);
      }
    }

    this.stats = stats;
    this.dcId = dcId;

    const statsRecord: Record<string, unknown> = stats;
    const promises: PromiseLike<any>[] = [];
    let viewsGraphPromise: PromiseLike<any> | undefined;
    for(const key in stats) {
      const value = statsRecord[key] as StatsGraph | undefined;
      if(value?._ === 'statsGraphAsync') {
        const promise = manager.loadAsyncGraph(
          value.token,
          undefined,
          this.graphDcIds.get(key) ?? dcId
        ).then((statsGraph) => {
          if(statsGraph._ === 'statsGraphError') {
            if(this.isPoll && statsGraph.error) {
              throw new Error(statsGraph.error);
            }

            delete statsRecord[key];
            return;
          }

          statsRecord[key] = statsGraph;
        }, (err) => {
          // * the poll's screen is this one graph; any other shows what it has without it
          if(this.isPoll) {
            throw err;
          }

          delete statsRecord[key];
        });
        promises.push(promise);
        if(key === 'views_graph') viewsGraphPromise = promise;
      } else if(value?._ === 'statsGraphError') {
        if(this.isPoll && value.error) {
          throw new Error(value.error);
        }

        delete statsRecord[key];
      }
    }

    if(this.isMessage || this.isStory) {
      promises.push(Promise.resolve(viewsGraphPromise).then(async() => {
        const graph = statsRecord.views_graph as StatsGraph.statsGraph | undefined;
        const dates = graph?.zoom_token ? getGraphDates(graph) : [];
        if(dates.length !== 1) return;
        // published today: by days there is nothing to draw yet, by hours there is
        const day = await manager.loadAsyncGraph(graph!.zoom_token!, dates[0], dcId).catch((): undefined => undefined);
        if(day?._ !== 'statsGraph') return;
        // * all of it at once: a chart left to itself opens at its last quarter
        const data: TChatOriginalData = JSON.parse(day.json.data);
        const hours = getGraphDates(day);
        data.subchart = {show: true, defaultZoom: [hours[0], hours[hours.length - 1]], ...data.subchart};
        day.json.data = JSON.stringify(data);
        statsRecord.views_graph = day;
      }));
    }

    const recentPosts = (stats as StatsBroadcastStats).recent_posts_interactions || [];
    recentPosts.forEach((postInteractionCounters) => {
      let promise: PromiseLike<any>;
      if(postInteractionCounters._ === 'postInteractionCountersMessage') {
        promise = managers.appMessagesManager.reloadMessage(peerId, postInteractionCounters.msg_id)
        .then((message) => {
          if(!message) {
            indexOfAndSplice(recentPosts, postInteractionCounters);
            return;
          }

          this.messages.set(message.mid ?? postInteractionCounters.msg_id, message as Message.message);
        });
      } else {
        promise = managers.appStoriesManager.getStoryById(peerId, postInteractionCounters.story_id)
        .then((storyItem) => {
          if(!storyItem) {
            indexOfAndSplice(recentPosts, postInteractionCounters);
            return;
          }

          this.stories.set(storyItem.id, storyItem);
        });
      }

      promises.push(promise);
    });

    const renderedPublicForwards = Promise.all([
      postPromise,
      postPublicForwardsPromise,
      storyPromise,
      storyPublicForwardsPromise
    ]).then(async([message, messagePublicForwards, storyItem, storyPublicForwards]) => {
      const [f, setF] = createLoadableList();
      if(!message && !storyItem) {
        return f;
      }

      assumeType<StatsMessageStats | StatsStoryStats>(stats);
      const setShares = (publicCount: number, total: number | undefined) => {
        stats.public_shares = makeAbsStats(publicCount);
        // counted apart, the public ones can be ahead
        if(total !== undefined && total >= publicCount) {
          stats.private_shares = makeAbsStats(total - publicCount, true);
        }

        setF((value) => (value.count = publicCount, value));
      };

      if(message && messagePublicForwards && mid) {
        assumeType<Message.message>(message);
        this.messages.set(message.mid ?? mid, message);
        const totalPublicForwards = messagePublicForwards.count;
        if(message.views !== undefined) {
          stats.views = makeAbsStats(message.views);
        }
        stats.reactions = makeAbsStats(message.reactions ? message.reactions.results.reduce((acc, v) => acc + v.count, 0) : 0);
        setShares(totalPublicForwards, message.forwards);

        let offset: string | undefined;
        const r = async(statsPublicForwards: StatsPublicForwards.statsPublicForwards) => {
          offset = statsPublicForwards.next_offset;

          const promises = statsPublicForwards.forwards.map(this.renderPublicForward);
          const rendered = await Promise.all(promises);
          setF((value) => {
            value.rendered.push(...rendered.filter((item): item is NonNullable<typeof item> => !!item).map(({container}) => container));
            value.loadMore = offset ? () => {
              return manager.getMessagePublicForwards({
                peerId,
                mid,
                limit: loadLimit,
                offset
              }).then(r);
            } : undefined;
            return value;
          });
        };

        await r(messagePublicForwards);
      } else if(storyItem && storyPublicForwards) {
        const totalPublicForwards = storyPublicForwards.count;
        const storyViews = storyItem.views;
        if(storyViews) {
          stats.views = makeAbsStats(storyViews.views_count);
          if(storyViews.reactions_count !== undefined) {
            stats.reactions = makeAbsStats(storyViews.reactions_count);
          }
        }
        setShares(totalPublicForwards, storyViews?.forwards_count);

        let offset: string | undefined;
        const r = async(statsPublicForwards: StatsPublicForwards.statsPublicForwards) => {
          offset = statsPublicForwards.next_offset;

          const promises = statsPublicForwards.forwards.map(this.renderPublicForward);
          const rendered = await Promise.all(promises);
          setF((value) => {
            value.rendered.push(...rendered.filter((item): item is NonNullable<typeof item> => !!item).map(({container}) => container));
            value.loadMore = offset ? () => {
              return manager.getStoryPublicForwards({
                peerId,
                id: storyItem.id,
                limit: loadLimit,
                offset
              }).then(r);
            } : undefined;
            return value;
          });
        };

        await r(storyPublicForwards);
      }

      return f;
    });
    promises.push(renderedPublicForwards);

    const topPosters = (stats as StatsMegagroupStats).top_posters || [];
    const topAdmins = (stats as StatsMegagroupStats).top_admins || [];
    const topInvites = (stats as StatsMegagroupStats).top_inviters || [];
    const renderedTopPosters = topPosters.map(this.renderPeer);
    const renderedTopAdmins = topAdmins.map(this.renderPeer);
    const renderedTopInviters = topInvites.map(this.renderPeer);

    return Promise.all(promises).then(() => {
      const recentPostsPromises = recentPosts.map((postInteractionCounters) => {
        return this.renderRecentPost(postInteractionCounters);
      });

      const currentPostPromise = this.isMessage && mid ? this.renderRecentPost({
        _: 'postInteractionCountersMessage',
        msg_id: mid,
        forwards: 0,
        reactions: 0,
        views: 0
      }, undefined, undefined, undefined, true) : undefined;

      const promises = [
        Promise.all(recentPostsPromises),
        Promise.all(renderedTopPosters),
        Promise.all(renderedTopAdmins),
        Promise.all(renderedTopInviters),
        renderedPublicForwards,
        currentPostPromise
      ] as const;

      return Promise.all(promises);
    });
  }

  public async init(chatIdOrPeerId: ChatId | PeerId, mid?: number, storyId?: number, mode?: 'poll') {
    const managers = bindManagersToSession(this.managers);
    this.container.classList.add('statistics-container');

    this.isPoll = mode === 'poll';
    this.chatId = this.isPoll ? chatIdOrPeerId.toChatId() : chatIdOrPeerId as ChatId;
    this.peerId = this.isPoll ? chatIdOrPeerId as PeerId : this.chatId.toPeerId(true);
    this.mid = mid;
    this.storyId = storyId;
    this.messages = new Map();
    this.stories = new Map();
    this.graphDcIds = new Map();
    this.openPromise = deferredPromise<void>();

    if(!this.isPoll && mid) {
      this.isMessage = true;
    } else if(!this.isPoll && storyId) {
      this.isStory = true;
    } else if(!this.isPoll) {
      this.isBroadcast = await managers.appChatsManager.isBroadcast(this.chatId);
      this.isMegagroup = await managers.appChatsManager.isMegagroup(this.chatId);
    }

    this.setTitle(this.isPoll ? 'PollStats.Title' : (this.isBroadcast ? 'Statistics' : (this.isMegagroup ? 'GroupStats.Title' : (this.isStory ? 'StoryStatistics' : 'PostStatistics'))));

    const promise = Promise.all([
      ensureTChart(),
      this.openPromise,
      this.loadStats()
    ]);
    promise.catch((): undefined => undefined);

    const [hide, setHide] = createSignal(false);
    const [placeholderState, setPlaceholderState] = createSignal<'loading' | 'empty' | 'error'>('loading');
    const [statisticsError, setStatisticsError] = createSignal<string>();
    const middleware = this.middlewareHelper.get();

    const element = await emptyPlaceholder({
      title: () => placeholderState() === 'error' ? (statisticsError() || i18n('Error.AnError')) : i18n(placeholderState() === 'empty' ? 'PollStats.NoVotes' : 'LoadingStats'),
      description: () => placeholderState() === 'loading' ? i18n('LoadingStatsDescription') : undefined,
      assetName: 'StatsEmoji',
      middleware,
      hide,
      isFullSize: true
    });

    if(!middleware() || !element) {
      return;
    }

    this.scrollable.append(element);
    promise.then(async([_, __, loaded]) => {
      if(!middleware()) {
        return;
      }

      if(this.isPoll && (this.stats as StatsPollStats).votes_graph?._ !== 'statsGraph') {
        setPlaceholderState('empty');
        return;
      }

      const div = document.createElement('div');
      if(!middleware()) {
        return;
      }

      this.scrollable.append(div);
      const dispose = render(() => this._construct(...loaded), div);
      this.eventListener.addEventListener('destroy', dispose);

      if(liteMode.isAvailable('animations')) {
        const keyframes: Keyframe[] = [{opacity: '1'}, {opacity: '0'}];
        const options: KeyframeAnimationOptions = {duration: 200, fill: 'forwards', easing: 'ease-in-out'};
        const animations = [
          element.animate(keyframes, options),
          div.animate(keyframes.slice().reverse(), options)
        ];

        await Promise.all(animations.map((animation) => animation.finished)).catch((): undefined => undefined);
        if(!middleware()) {
          return;
        }
      }

      setHide(true);
    }, (error) => {
      if(middleware() && this.isPoll) {
        setStatisticsError(getStatisticsErrorText(error));
        setPlaceholderState('error');
      }
    });
  }
}
