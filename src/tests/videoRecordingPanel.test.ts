// @vitest-environment ./src/tests/domEnv.ts
import {compile} from 'sass';
import {createVideoRecordingPanel} from '@components/chat/recording/videoRecordingPanel';

test('the round video preview and progress ring stay square when either viewport dimension limits them', () => {
  const panel = createVideoRecordingPanel();
  const style = document.createElement('style');
  style.textContent = compile('src/scss/partials/_videoRecordingPanel.scss').css;
  document.head.append(style);
  document.body.append(panel.element);
  onTestFinished(() => {
    panel.destroy();
    style.remove();
  });

  panel.setMode('recording');
  const circle = getComputedStyle(panel.previewVideo.parentElement!);
  expect(circle.width).toBe(circle.height);
  expect(circle.maxWidth).toBe(circle.maxHeight);
  expect(circle.maxWidth).toContain('90vw');
  expect(circle.maxHeight).toContain('70vh');

  const ring = panel.element.querySelector('svg')!;
  expect(getComputedStyle(ring).width).toBe('100%');
  expect(getComputedStyle(ring).height).toBe('100%');
  expect(ring.getAttribute('viewBox')).toBe(`0 0 ${ring.getAttribute('width')} ${ring.getAttribute('height')}`);
});
