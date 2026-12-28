// @vitest-environment jsdom
import {expect, it, vi} from 'vitest';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {rerenderHotHosts} from '@helpers/hotModule';
import {renderHotTab} from '@components/solidJsTabs/scaffoldSolidJSTab';
import flushTimers from './helpers/flushTimers';

vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({default: (props: any) => props.children, hotReloadGuard: {}}));

it('ends what a run of the component left on its tab, however late, with that run, and what the opener left there with the tab', async() => {
  const element = (parent: HTMLElement) => parent.appendChild(document.createElement('div'));
  const container = element(document.body), content = element(container), scrollable = element(content), fill = document.createElement('div');
  container.className = 'hot-tab';
  const ended: string[] = [];
  const tab = {
    container,
    header: element(container),
    title: element(container),
    content,
    scrollable: {container: scrollable, append: (child: HTMLElement) => scrollable.append(child)},
    listenerSetter: new ListenerSetter(),
    middlewareHelper: getMiddleware()
  } as any;
  tab.middlewareHelper.get().onClean(() => ended.push('opener'));

  let runs = 0;
  const load = async(run: number) => {
    await Promise.resolve();
    tab.middlewareHelper.onDestroy(() => ended.push('run ' + run));
  };
  const {dispose} = renderHotTab(() => {
    void load(++runs);
    return <p>{runs}</p>;
  }, tab, fill);
  scrollable.append(fill);
  await flushTimers();
  expect(ended).toEqual([]);

  rerenderHotHosts('.hot-tab');
  await flushTimers();
  expect(fill.textContent).toBe('2');
  expect(ended).toEqual(['run 1']);

  dispose();
  tab.middlewareHelper.destroy();
  expect(ended.slice(1).sort()).toEqual(['opener', 'run 2']);
});
