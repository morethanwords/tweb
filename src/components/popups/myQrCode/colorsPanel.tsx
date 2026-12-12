import {Accessor, createMemo, For, onCleanup, onMount} from 'solid-js';
import {ShareThemeBackdropOption} from '@layer';
import {attachPickerGrid} from '@helpers/dom/attachListNavigation';
import {rgbIntToHex} from '@helpers/color';
import I18n from '@lib/langPack';
import Scrollable from '@components/scrollable2';
import {DEFAULT_BACKDROP_NAME} from '@components/popups/myQrCode/colors';
import {getDefaultBackdrop} from '@components/popups/myQrCode/theme';
import styles from '@components/popups/myQrCode.module.scss';

export function colorOptions(backdrops?: ShareThemeBackdropOption[]) {
  const list: Array<ShareThemeBackdropOption | undefined> = backdrops ? [...backdrops] : [];
  if(!list.some((option) => option?.name === DEFAULT_BACKDROP_NAME)) list.unshift(undefined);
  return list;
}

const swatchBackground = (center: number, edge: number) => `linear-gradient(135deg, ${rgbIntToHex(center)}, ${rgbIntToHex(edge)})`;

export function ColorsPanel(props: {
  backdrops: Accessor<ShareThemeBackdropOption[] | undefined>,
  selectedId: Accessor<number | undefined>,
  onPick: (option: ShareThemeBackdropOption | undefined) => void
}) {
  let grid: HTMLDivElement;
  const options = createMemo(() => colorOptions(props.backdrops()));
  const isSelected = (option: ShareThemeBackdropOption | undefined) => {
    const id = props.selectedId();
    if(id === undefined) return false;
    return (option || getDefaultBackdrop(props.backdrops()) as ShareThemeBackdropOption).backdrop_id === id;
  };

  onMount(() => {
    const detach = attachPickerGrid(grid, '.' + styles.swatch);
    onCleanup(detach);
  });

  return (
    <Scrollable>
      <div
        ref={grid}
        class={styles.swatches}
        role="group"
        aria-label={I18n.format('QRCode.Colors', true)}
      >
        <For each={options()}>
          {(option) => {
            const backdrop = option || getDefaultBackdrop();
            return (
              <button
                type="button"
                class={styles.swatch}
                style={{'background-image': swatchBackground(backdrop.center_color, backdrop.edge_color)}}
                aria-label={option?.name || DEFAULT_BACKDROP_NAME}
                aria-pressed={isSelected(option)}
                onClick={() => props.onPick(option)}
              />
            );
          }}
        </For>
      </div>
    </Scrollable>
  );
}
