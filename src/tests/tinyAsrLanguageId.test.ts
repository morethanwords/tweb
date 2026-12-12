import {LanguageDecider, LID_PERIOD} from '@lib/dictation/tinyasr/languageId';

const RATE = 16000;
const PIECE = 640;

function pieces(quiet: number, loud: number, after = 0) {
  const out: Float32Array[] = [];
  for(let i = 0; i < quiet + loud + after; ++i) {
    const pcm = new Float32Array(PIECE);
    if(i >= quiet && i < quiet + loud) for(let j = 0; j < PIECE; ++j) pcm[j] = 0.3 * Math.sin((i * PIECE + j) / 5);
    out.push(pcm);
  }

  return out;
}

function listen(audio: Float32Array[], answer: [string, number] = ['other', 1], language = 'en') {
  const looks: {speech: number, heard: number}[] = [];
  let heard = 0;
  const decider = new LanguageDecider(language, (speech) => {
    looks.push({speech: speech.length / RATE, heard});
    return new Map([answer]);
  });
  const verdicts: [number, string][] = [];
  for(const pcm of audio) {
    heard += pcm.length / RATE;
    const lang = decider.push(pcm);
    if(lang) verdicts.push([heard, lang]);
  }

  return {looks, verdicts, decider};
}

test('the first look comes as soon as there is a second of speech', () => {
  const {looks} = listen(pieces(50, 100));
  expect(looks[0].speech).toBeGreaterThanOrEqual(1);
  expect(looks[0].speech).toBeLessThan(1.1);
  const second = looks.find((look) => look.speech >= 2);
  expect(second.speech).toBeLessThan(2.1);
});

test('a sure first verdict comes with the first second of speech', () => {
  const {verdicts} = listen(pieces(50, 100), ['uk', 0.9]);
  expect(verdicts[0][1]).toBe('uk');
  expect(verdicts[0][0]).toBeLessThan(3.5);
});

test('until a verdict is sure, a look every 0.7 s of audio asks while the speech grows, and none once it stops', () => {
  const {looks} = listen(pieces(50, 38, 200));
  expect(looks.length).toBeGreaterThan(1);
  for(let i = 1; i < looks.length; ++i) {
    expect(looks[i].heard - looks[i - 1].heard).toBeGreaterThanOrEqual(LID_PERIOD - 0.05);
    expect(looks[i].heard - looks[i - 1].heard).toBeLessThanOrEqual(LID_PERIOD + 0.05);
    expect(looks[i].speech - looks[i - 1].speech).toBeGreaterThanOrEqual(0.1);
  }

  const speechEnd = (50 + 38) * 640 / RATE + 0.2;
  expect(looks[looks.length - 1].heard).toBeLessThanOrEqual(speechEnd + LID_PERIOD + 0.05);
});

test('once sure, a pause is looked at within the period of the speech stopping', () => {
  const {looks} = listen(pieces(50, 38, 50), ['en', 0.9]);
  expect(looks).toHaveLength(2);
  const speechEnd = (50 + 38) * PIECE / RATE;
  expect(looks[1].heard - speechEnd).toBeLessThanOrEqual(0.2 + 2 * LID_PERIOD + 0.05);
  expect(looks[1].speech).toBeGreaterThan(1.5);
});

test('no look without new speech: silence after a pause is not asked about again', () => {
  const {looks} = listen(pieces(50, 38, 200), ['en', 0.9]);
  expect(looks).toHaveLength(2);
});
