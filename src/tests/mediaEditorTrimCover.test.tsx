// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/helpers/a11yLayer';
import {createRoot} from 'solid-js';
import {expect, onTestFinished, test, vi} from 'vitest';
import VideoControls from '@components/mediaEditor/canvas/videoControls';
import {createContextValue} from '@components/mediaEditor/context';
import useIsMobile from '@components/mediaEditor/useIsMobile';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import mountInMediaEditor from '@/tests/helpers/mediaEditorMount';
import pressKey from '@/tests/helpers/pressKey';

vi.mock('@components/mediaEditor/canvas/useVideoControlsCanvas', () => ({default: vi.fn()}));
vi.mock('@components/mediaEditor/useIsMobile', () => ({default: vi.fn()}));
vi.mock('@components/tooltip', () => ({default: vi.fn()}));
vi.mock('@components/ripple', () => ({default: vi.fn()}));

test.each([
  {mobile: false, isVideoAvatarMode: false},
  {mobile: false, isVideoAvatarMode: true},
  {mobile: true, isVideoAvatarMode: false},
  {mobile: true, isVideoAvatarMode: true}
])('the cover stays in the trim (mobile: $mobile, avatar: $isVideoAvatarMode)', ({mobile, isVideoAvatarMode}) => {
  vi.mocked(useIsMobile).mockReturnValue(() => mobile);
  installLocalStrings();
  const context = createRoot((dispose) => {
    onTestFinished(dispose);
    return createContextValue({mediaType: 'video', isVideoAvatarMode} as any);
  });
  context.editorState.renderingPayload = {media: {video: {duration: 10}}} as any;
  const root = mountInMediaEditor(context, () => <VideoControls />);
  const start = root.querySelector('[aria-label="Trim start"]')!;
  const end = root.querySelector('[aria-label="Trim end"]')!;
  const cover = root.querySelector('[aria-label="Cover frame"]')!;

  pressKey(start, 'ArrowRight');
  expect(start.getAttribute('aria-valuenow')).toBe('10');
  expect(cover.getAttribute('aria-valuenow')).toBe('10');

  pressKey(start, 'ArrowLeft');
  expect(cover.getAttribute('aria-valuenow')).toBe('10');
  pressKey(start, 'ArrowRight');
  pressKey(cover, 'ArrowRight');
  expect(cover.getAttribute('aria-valuenow')).toBe('20');
  pressKey(cover, 'Home');
  expect(cover.getAttribute('aria-valuenow')).toBe('10');
  pressKey(start, 'ArrowRight');
  expect(cover.getAttribute('aria-valuemin')).toBe('20');
  expect(cover.getAttribute('aria-valuenow')).toBe('20');
  pressKey(start, 'Home');
  expect(cover.getAttribute('aria-valuenow')).toBe('20');
  pressKey(cover, 'End');
  pressKey(end, 'ArrowLeft');
  expect(cover.getAttribute('aria-valuemax')).toBe('90');
  expect(cover.getAttribute('aria-valuenow')).toBe('90');
  pressKey(cover, 'Home');
  expect(context.mediaState.videoThumbnailPosition).toBe(0);
  pressKey(start, 'ArrowRight');
  expect(cover.getAttribute('aria-valuenow')).toBe('10');
});
