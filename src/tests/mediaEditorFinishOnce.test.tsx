import {JSX} from 'solid-js';
import {afterEach, expect, test, vi} from 'vitest';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({
  createFinalResult: vi.fn()
}));

vi.mock('@components/mediaEditor/finalRender/createFinalResult', () => ({
  createFinalResult: mocks.createFinalResult
}));
vi.mock('@components/mediaEditor/canvas/mainCanvas', () => ({default: (): JSX.Element => null}));
vi.mock('@components/mediaEditor/toolbar', () => ({
  default: (props: {onClose: () => void}) => <button class="test-close" onClick={() => props.onClose()} />
}));
vi.mock('@components/ripple', () => ({default: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn(() => new Promise(() => {}))}));

import confirmationPopup from '@components/confirmationPopup';
import {openMediaEditor} from '@components/mediaEditor/mediaEditor';
import {closeAllMediaEditors} from '@components/mediaEditor/openEditors';

const Provider = (props: {children: JSX.Element}) => props.children;

function open(canFinishWithoutChanges: boolean) {
  const onEditFinish = vi.fn();
  const onClose = vi.fn();
  openMediaEditor({
    managers: {} as any,
    mediaSrc: 'blob:test',
    mediaType: 'image',
    getMediaBlob: async() => null,
    canFinishWithoutChanges,
    onEditFinish,
    onClose,
    onCanvasReady: async() => {},
    onImageRendered: () => {}
  }, Provider as any);
  return {onEditFinish, onClose};
}

const makeResult = () => ({isVideo: false, getResult: () => ({}), editingMediaState: {}});
const press = (selector: string) => document.querySelector<HTMLElement>(selector).click();
const pressDone = () => press('.media-editor__finish-button');
const pressClose = () => press('.test-close');
// * lets the promises settle, well within the editor's 200 ms fade
const settle = () => pause(0);
const waitForClose = () => pause(300);

afterEach(() => {
  document.querySelectorAll('.media-editor__overlay').forEach((element) => element.parentElement.remove());
  mocks.createFinalResult.mockReset();
  vi.mocked(confirmationPopup).mockClear();
});

test('a second press of Done while the editor fades out does not hand the result over again', async() => {
  mocks.createFinalResult.mockImplementation(async() => makeResult());
  const {onEditFinish, onClose} = open(true);

  pressDone();
  await settle();
  expect(onEditFinish).toHaveBeenCalledTimes(1);

  // * the overlay only fades out (200 ms) and still takes clicks: a double click lands here
  pressDone();
  await settle();
  await waitForClose();

  expect(mocks.createFinalResult).toHaveBeenCalledTimes(1);
  expect(onEditFinish).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Close pressed while the finished editor fades out asks nothing', async() => {
  mocks.createFinalResult.mockImplementation(async() => makeResult());
  const {onClose} = open(true);

  pressDone();
  await settle();
  pressClose();
  await waitForClose();

  expect(confirmationPopup).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Discard confirmed after the editor finished meanwhile does not close it again', async() => {
  const confirmation = deferred(), finalResult = deferred<ReturnType<typeof makeResult>>();
  vi.mocked(confirmationPopup).mockImplementationOnce(() => confirmation.promise);
  mocks.createFinalResult.mockImplementation(() => finalResult.promise);
  const {onEditFinish, onClose} = open(true);

  // * Done is making the result while Close asks whether to discard it
  pressDone();
  pressClose();
  finalResult.resolve(makeResult());
  await settle();
  confirmation.resolve();
  await waitForClose();

  expect(onEditFinish).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Discard confirmed while Done is making the result does not hand it over', async() => {
  const confirmation = deferred(), finalResult = deferred<object>();
  vi.mocked(confirmationPopup).mockImplementationOnce(() => confirmation.promise);
  mocks.createFinalResult.mockImplementation(() => finalResult.promise);
  const {onEditFinish, onClose} = open(true);
  const animatedPreview = document.createElement('img');
  document.body.append(animatedPreview);
  const cancel = vi.fn();

  // * Done is making the result, Close asks whether to discard, the user discards, then the result comes
  pressDone();
  pressClose();
  confirmation.resolve();
  await settle();
  finalResult.resolve({...makeResult(), animatedPreview, cancel});
  await waitForClose();

  expect(onEditFinish).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(animatedPreview.isConnected).toBe(false);
  expect(cancel).toHaveBeenCalledTimes(1);
});

test('closed from outside while Done is making the result (an account switch), it does not hand it over', async() => {
  const finalResult = deferred<object>();
  mocks.createFinalResult.mockImplementation(() => finalResult.promise);
  const {onEditFinish, onClose} = open(true);
  const cancel = vi.fn();

  pressDone();
  closeAllMediaEditors();
  finalResult.resolve({...makeResult(), cancel});
  await settle();

  expect(onEditFinish).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledTimes(1);
});

test('a second press of Close while the editor fades out does not close it again', async() => {
  const {onClose} = open(false);

  pressClose();
  pressClose();
  await waitForClose();

  expect(onClose).toHaveBeenCalledTimes(1);
});
