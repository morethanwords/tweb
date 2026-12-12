import {createMemo} from 'solid-js';
import {MediaArea} from '@layer';
import {appSettings, setAppSettings} from '@stores/appSettings';
import {computePerceivedBrightness} from '@helpers/color';
import createMiddleware from '@helpers/solid/createMiddleware';
import wrapStickerEmoji from '@components/wrappers/stickerEmoji';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import formatTemperature, {getDefaultTemperatureUnit} from '@helpers/temperature';
import styles from '@components/stories/weatherArea.module.scss';
import getMediaAreaRadius from '@components/stories/mediaAreaRadius';

export function getTemperatureUnit() {
  return appSettings.temperatureUnit ?? getDefaultTemperatureUnit();
}

export function toggleTemperatureUnit() {
  setAppSettings('temperatureUnit', getTemperatureUnit() === 'celsius' ? 'fahrenheit' : 'celsius');
}

/** Measurements are fractions of the media area's height, from iOS (`StoryItemOverlaysView.WeatherView`). */
export default function StoryWeatherArea(props: {
  mediaArea: MediaArea.mediaAreaWeather,
  /** The area's own height, as a percentage of the story — the pill's whole scale. */
  height: number,
  /** Story height in px, only to pick the resolution the emoji is rendered at. */
  storyHeight: number
}) {
  const middleware = createMiddleware().get();

  const {color, emoji, coordinates} = props.mediaArea;
  const rgb: [number, number, number] = [(color >> 16) & 0xFF, (color >> 8) & 0xFF, color & 0xFF];
  const alpha = ((color >> 24) & 0xFF) / 255;

  const emojiSize = Math.max(16, Math.round(props.storyHeight * props.height / 100 * 0.71));
  const emojiDiv = (<div class={styles.Emoji} />) as HTMLDivElement;
  wrapStickerEmoji({
    div: emojiDiv,
    emoji,
    width: emojiSize,
    height: emojiSize,
    middleware,
    loop: true
  }).catch(() => {
    if(!middleware()) return;
    emojiDiv.classList.remove('media-sticker-wrapper');
    emojiDiv.append(wrapEmojiText(emoji));
  });

  const temperature = createMemo(() => formatTemperature(props.mediaArea.temperature_c, getTemperatureUnit()));

  const radius = getMediaAreaRadius(coordinates);

  return (
    <div
      class={styles.Pill}
      style={{
        '--weather-size': `calc(var(--stories-height) * ${props.height / 100})`,
        '--weather-radius': `min(${radius}, calc(var(--weather-size) * .5))`,
        '--weather-color': `rgba(${rgb.join(', ')}, ${alpha})`,
        '--weather-text-color': computePerceivedBrightness(rgb) > 0.705 ? '#000' : '#fff'
      }}
    >
      {emojiDiv}
      {temperature()}
    </div>
  );
}
