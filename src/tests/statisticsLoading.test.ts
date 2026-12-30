// @vitest-environment ./src/tests/domEnv.ts
import {beforeAll, describe, expect, it, onTestFinished, vi} from 'vitest';
import {createComponent} from 'solid-js';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import type {MessageMedia, TextWithEntities} from '@layer';
import deferred from '@/tests/helpers/deferred';

vi.mock('@helpers/themeController', () => ({default: {isNight: () => false}}));
vi.mock('@components/wrappers/localSticker', () => ({
  default: async() => ({container: document.createElement('div'), promise: Promise.resolve()})
}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));

const PEER_ID = -5 as PeerId;

let AppStatisticsTab: any;
let StatisticsOverviewItems: typeof import('@components/sidebarRight/tabs/statistics')['StatisticsOverviewItems'];
beforeAll(async() => {
  stubComponentGlobals();
  ({default: AppStatisticsTab, StatisticsOverviewItems} = await import('@components/sidebarRight/tabs/statistics'));
}, 120000);

const DAY = 86400000;
const graph = (dates: number[], zoom_token?: string) => ({
  _: 'statsGraph',
  json: {_: 'dataJSON', data: JSON.stringify({columns: [['x', ...dates], ['y0', ...dates.map(() => 1)]]})},
  zoom_token
});

async function loadViews(views_graph: any, loadAsyncGraph: any) {
  const stats = {_: 'stats.storyStats', views_graph};
  await load({isStory: true}, stats, 'getStoryStats', loadAsyncGraph);
  return stats.views_graph;
}

const refuseOne = async(token: string) => {
  if(token === 'refused') throw {type: 'GRAPH_EXPIRED_RELOAD'};
  return {_: 'statsGraph', pFlags: {}, json: {_: 'dataJSON', data: '{}'}};
};

function load(tabFields: any, stats: any, func: string, loadAsyncGraph: any = refuseOne) {
  const tab = Object.assign(Object.create(AppStatisticsTab.prototype), {
    peerId: PEER_ID,
    messages: new Map(),
    stories: new Map(),
    renderPeer: vi.fn(),
    managers: {appStatisticsManager: {[func]: async() => ({stats, dcId: 2}), loadAsyncGraph}},
    ...tabFields
  });
  return tab.loadStats();
}

describe('statistics', () => {
  it('shows the rest when one of the graphs is refused', async() => {
    const stats: any = {
      _: 'stats.broadcastStats',
      growth_graph: {_: 'statsGraphAsync', token: 'refused'},
      followers_graph: {_: 'statsGraphAsync', token: 'fine'},
      recent_posts_interactions: []
    };
    await load({isBroadcast: true}, stats, 'getBroadcastStats');
    expect(stats.growth_graph).toBeUndefined();
    expect(stats.followers_graph._).toBe('statsGraph');
  });

  it('of a poll are nothing but its graph: its refusal is theirs', async() => {
    const stats: any = {_: 'stats.pollStats', votes_graph: {_: 'statsGraphAsync', token: 'refused'}};
    await expect(load({isPoll: true}, stats, 'getPollStats')).rejects.toMatchObject({type: 'GRAPH_EXPIRED_RELOAD'});
  });
});

it('an average is shown without its fraction', () => {
  const container = document.createElement('div');
  const items = [500.7, 0.5].map((current) => ({title: 'ViewsPerPost', value: {_: 'statsAbsValueAndPrev', current, previous: 0}}));
  onTestFinished(render(() => createComponent(StatisticsOverviewItems, {items: items as any}), container));
  expect([...container.querySelectorAll('.statistics-overview-item-value')].map((element) => element.textContent)).toEqual(['500', '0']);
});

describe('the views of what was published today', () => {
  it('are shown by hours, as one day alone cannot be drawn', async() => {
    const hours = graph([DAY, DAY + 3600000]);
    const loadAsyncGraph = vi.fn(async() => hours);

    expect(await loadViews(graph([DAY], 'zoom'), loadAsyncGraph)).toBe(hours);
    expect(loadAsyncGraph).toHaveBeenCalledExactlyOnceWith('zoom', DAY, 2);
  });

  it('are shown by hours when the graph itself comes later', async() => {
    const hours = graph([DAY, DAY + 3600000]);
    const loadAsyncGraph = vi.fn(async(token: string) => token === 'later' ? graph([DAY], 'zoom') : hours);

    expect(await loadViews({_: 'statsGraphAsync', token: 'later'}, loadAsyncGraph)).toBe(hours);
  });

  it('open with every hour in sight, unless the server says which', async() => {
    const dates = [DAY, DAY + 3600000, DAY + 7200000];
    const zoomOf = (statsGraph: any) => JSON.parse(statsGraph.json.data).subchart?.defaultZoom;
    expect(zoomOf(await loadViews(graph([DAY], 'zoom'), async() => graph(dates)))).toEqual([dates[0], dates[2]]);

    const own = graph(dates);
    own.json.data = JSON.stringify({...JSON.parse(own.json.data), subchart: {show: true, defaultZoom: [dates[1], dates[2]]}});
    expect(zoomOf(await loadViews(graph([DAY], 'zoom'), async() => own))).toEqual([dates[1], dates[2]]);
  });

  it('leave the rest of the statistics alone when the hours are refused', async() => {
    const day = graph([DAY], 'zoom');
    expect(await loadViews(day, vi.fn().mockRejectedValue({type: 'GRAPH_EXPIRED_RELOAD'}))).toBe(day);
  });

  it('stay by days once there are two', async() => {
    const loadAsyncGraph = vi.fn();
    await loadViews(graph([DAY, 2 * DAY], 'zoom'), loadAsyncGraph);
    expect(loadAsyncGraph).not.toHaveBeenCalled();
  });
});

describe('poll results', () => {
  const vote = (user_id: number) => ({_: 'messagePeerVoteInputOption', peer: {_: 'peerUser', user_id}, date: 1790000000});

  async function openResults(voters: number) {
    const {default: AppPollResultsTab} = await import('@components/sidebarRight/tabs/pollResults');
    (await import('@/tests/helpers/localLangPack')).applyLocalLangPack();
    const first = deferred<{count: number, votes: unknown[], next_offset?: string}>();
    const getVotes = vi.fn().mockReturnValueOnce(first.promise);
    const text = (value: string): TextWithEntities => ({_: 'textWithEntities', text: value, entities: []});
    const option = Uint8Array.of(1);
    const other = Uint8Array.of(2);
    const media: MessageMedia.messageMediaPoll = {
      _: 'messageMediaPoll',
      poll: {
        _: 'poll', id: '9', hash: 1, pFlags: {public_voters: true}, question: text('When?'),
        answers: [
          {_: 'pollAnswer', option, text: text('Monday')},
          {_: 'pollAnswer', option: other, text: text('Tuesday')}
        ]
      },
      results: {
        _: 'pollResults', pFlags: {}, total_voters: voters,
        results: [
          {_: 'pollAnswerVoters', pFlags: {chosen: true}, option, voters},
          {_: 'pollAnswerVoters', pFlags: {}, option: other, voters: 0}
        ]
      }
    };
    const tab = new AppPollResultsTab();
    const dialogs = hotReloadGuard.appDialogsManager;
    hotReloadGuard.appDialogsManager = {
      createChatList: () => document.createElement('ul'),
      setListClickListener: vi.fn(),
      addDialogNew: () => ({dom: {lastMessageSpan: document.createElement('span'), containerEl: document.createElement('li')}})
    } as any;
    onTestFinished(() => {
      hotReloadGuard.appDialogsManager = dialogs;
      tab.onCloseAfterTimeout();
    });
    tab.managers = {appPollsManager: {getPoll: async() => media, getVotes}} as any;
    document.body.append(tab.container);
    await tab.init({_: 'message', pFlags: {}, id: 1, peer_id: {_: 'peerChat', chat_id: 5}, date: 1, message: '', media});
    expect(getVotes).toHaveBeenCalledOnce();
    const more = () => tab.content.querySelector('button');
    const rows = () => tab.content.querySelectorAll('li');
    return {getVotes, first, more, rows};
  }

  it('hides Show More for a short list while loading and lets a failed page be requested again', async() => {
    const {getVotes, first, more, rows} = await openResults(2);
    expect(more()).toBeNull();
    first.reject(new Error('offline'));
    await vi.waitFor(() => expect(more()?.textContent).toContain('Show More (2)'));
    getVotes.mockResolvedValueOnce({count: 2, votes: [vote(1), vote(2)]});
    more()!.click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(more()).toBeNull();
  });

  it('counts beyond the reserved rows, then beyond the voters actually shown', async() => {
    const {getVotes, first, more, rows} = await openResults(5);
    expect(more()?.textContent).toContain('Show More (1)');
    first.resolve({count: 6, votes: [1, 2, 3, 4].map(vote), next_offset: 'next'});
    await vi.waitFor(() => expect(more()?.textContent).toContain('Show More (2)'));
    getVotes.mockResolvedValueOnce({count: 6, votes: [vote(5), vote(6)]});
    more()!.click();
    await vi.waitFor(() => expect(rows()).toHaveLength(6));
    expect(more()).toBeNull();
  });
});
