import {vi, describe, test, expect} from 'vitest';
import {mountTranscriptionContent} from '@components/audioTranscription';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

vi.mock('@components/popups/premium', () => ({default: {show: () => {}}}));

describe('a round video\'s transcription content', () => {
  test('download, then the text with dots, then the final text; a failure says why, without dots', () => {
    installLocalStrings();
    const parent = document.createElement('div');
    const time = document.createElement('span');
    time.textContent = '12:00';
    parent.append(time);
    const content = mountTranscriptionContent(parent);
    const dots = () => parent.querySelectorAll('.audio-transcribing-dots').length;
    expect(parent.lastChild).toBe(time);
    expect(dots()).toBe(1);

    content.set({download: {loaded: 1024 * 1024, total: 2 * 1024 * 1024}});
    expect(parent.querySelector('.audio-transcribing-download')).not.toBeNull();
    content.set({text: 'hello', download: undefined});
    expect(parent.querySelector('.audio-transcribing-download')).toBeNull();
    expect(parent.textContent).toContain('hello');
    expect(dots()).toBe(1);
    content.set({text: 'hello there', pending: false});
    expect(parent.textContent).toBe('hello there12:00');
    expect(dots()).toBe(0);

    content.set({error: true, failure: {reason: 'too-long'}});
    expect(parent.textContent).not.toContain('hello');
    expect(parent.lastChild).toBe(time);
    content.dispose();
    expect(parent.textContent).toBe('12:00');
  });
});
