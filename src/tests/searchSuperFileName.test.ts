// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appSearchSuperUi';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {fileInMessage} from '@/tests/helpers/wrapDocumentFixture';
import {findResizeObserver} from '@/tests/mocks/resizeObserver';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

vi.mock('@lib/apiManagerProxy', () => ({default: {getCacheContext: () => ({downloaded: 1000})}}));
vi.mock('@components/lazyLoadQueue', () => ({default: class {}}));

test('a search result keeps the file version and extension visible beside the date', async() => {
  stubComponentGlobals();
  vi.doUnmock('@components/wrappers/document');
  vi.doMock('@components/wrappers/senderToPeer', () => ({default: () => 'Alice'}));
  // jsdom has neither font metrics nor layout.
  const textWidth = (text: string) => text.length * 8;
  vi.doMock('@helpers/canvas/getTextWidth', () => ({default: textWidth}));
  const {default: AppSearchSuper} = await import('@components/appSearchSuper');
  const {default: rootScope} = await import('@lib/rootScope');
  installLocalStrings();
  const file_name = 'Project_report_November_2026_03.pdf';
  const {message, middleware, managers} = fileInMessage({_: 'document', id: '1', file_name, mime_type: 'application/pdf', size: 1000});
  const previous = rootScope.managers;
  rootScope.managers = managers;
  onTestFinished(() => {
    rootScope.managers = previous;
  });

  const search = Object.assign(Object.create(AppSearchSuper.prototype), {
    showSender: true, searchContext: {folderId: 0}, nextRates: {}
  });
  const query = middleware.create();
  const {element} = await search.processDocumentFilter({message, middleware: query.get(), inputFilter: 'inputMessagesFilterDocument'});
  const name = element.querySelector('middle-ellipsis-element') as HTMLElement;
  document.body.append(element);
  onTestFinished(() => element.remove());
  const resize = (width: number) => findResizeObserver(name)?.emit([{target: name, contentRect: {width}}]);

  resize(216);
  expect(name.textContent).toMatch(/^Project.*….*_03\.pdf$/);
  expect(textWidth(name.textContent!)).toBeLessThanOrEqual(216);
  expect(name.title).toBe(file_name);
  resize(350);
  expect(name.textContent).toBe(file_name);
  expect(name.title).toBe('');
  query.destroy();
  expect(findResizeObserver(name)).toBeUndefined();
}, 120_000);
