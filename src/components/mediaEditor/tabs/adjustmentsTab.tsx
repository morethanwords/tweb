import {adjustmentsConfig} from '@components/mediaEditor/adjustments';
import {useCropOffset} from '@components/mediaEditor/canvas/useCropOffset';
import {useMediaEditorContext} from '@components/mediaEditor/context';
import getResultSize from '@components/mediaEditor/finalRender/getResultSize';
import type {NumberPair} from '@components/mediaEditor/types';
import RangeInput from '@components/mediaEditor/rangeInput';
import StepInput, {StepInputStep} from '@components/mediaEditor/stepInput';
import useIsMobile from '@components/mediaEditor/useIsMobile';
import {availableQualityHeights, checkIfHasAnimatedStickers, getQualitySide, snapToAvailableQuality} from '@components/mediaEditor/utils';
import Space from '@components/space';
import {getOverlayRoot} from '@helpers/appWindow';
import {HeightTransition} from '@helpers/solid/heightTransition';
import {i18n} from '@lib/langPack';
import {createEffect, createMemo, createSignal, on, onCleanup, Show} from 'solid-js';


const ADJUST_TIMEOUT = 800;

export default function AdjustmentsTab() {
  const {editorState, mediaState, actions, mediaType, canImageResultInGIF, isVideoAvatarMode} = useMediaEditorContext()!;

  const isMobile = useIsMobile();
  const cropOffset = useCropOffset();

  let timeoutId = 0;
  function removeIsAdjusting() {
    window.clearTimeout(timeoutId);
    timeoutId = window.setTimeout(() => {
      editorState.isAdjusting = false;
    }, ADJUST_TIMEOUT);
  }

  const resultingSize = createMemo(() => editorState.mediaSize && editorState.mediaRatio !== undefined ?
    getResultSize({
      imageWidth: editorState.mediaSize[0],
      scale: mediaState.scale,
      newRatio: mediaState.currentImageRatio || editorState.mediaRatio,
      videoType: mediaType === 'video' ? 'video' : 'gif',
      imageRatio: editorState.mediaRatio,
      cropOffset: !cropOffset().width ? {width: 1, height: 1} : cropOffset()
    }) : [0, 0] as NumberPair
  );

  createEffect(() => {
    resultingSize();
    (window as any).debugResultingSize && console.log('resultingSize', resultingSize());
  });

  const maxVideoQuality = createMemo(() => snapToAvailableQuality(getQualitySide(resultingSize(), mediaType)));

  // * the best step of a video is its own size, which may lie between two steps
  const getQualityLabel = (quality: number) => {
    const isOwnSize = mediaType === 'video' && quality === maxVideoQuality();
    return (isOwnSize ? getQualitySide(resultingSize(), mediaType) : quality) + 'p';
  };

  const steps = createMemo((): StepInputStep[] =>
    availableQualityHeights
    .filter(height => height <= maxVideoQuality())
    .map(height => ({value: height, label: getQualityLabel(height)}))
  );

  const willResultInVideo = createMemo(() => {
    if(mediaType === 'video') return true;
    if(canImageResultInGIF && checkIfHasAnimatedStickers(mediaState.resizableLayers)) return true;
    return false;
  });

  const canShowQualityInput = createMemo(() => !isVideoAvatarMode && willResultInVideo() && steps().length > 1);

  return (
    <>
      <Space amount="16px" />

      <HeightTransition>
        <Show when={canShowQualityInput()}>
          <div>
            <StepInput
              label={i18n('Quality')}
              ariaLabel="Quality"
              ariaValueText={getQualityLabel}
              steps={steps()}
              value={Math.min(maxVideoQuality(), mediaState.videoQuality)}
              onChange={(value) => void(mediaState.videoQuality = value)}
            />

            <Space amount="32px" />
          </div>
        </Show>
      </HeightTransition>


      {adjustmentsConfig.map((item) => {
        const [container, setContainer] = createSignal<HTMLDivElement>();

        const [showGhost, setShowGhost] = createSignal(false);

        const value = () => mediaState.adjustments[item.key];
        const setValue = (v: number): void => void (mediaState.adjustments[item.key] = v);

        createEffect(
          on(showGhost, () => {
            const containerEl = container();
            if(!containerEl || !isMobile() || !showGhost()) return;
            const bcr = containerEl.getBoundingClientRect();
            const div = (
              <div
                class="night media-editor__inherit-color"
                style={{
                  'position': 'fixed',
                  'left': bcr.left + 'px',
                  'top': bcr.top + 'px',
                  'width': bcr.width + 'px',
                  'height': bcr.height + 'px',
                  'z-index': 100
                }}
              >
                <RangeInput
                  value={value()}
                  onChange={() => {}}
                  label={item.label()}
                  ariaLabel={item.labelKey}
                  min={item.to100 ? 0 : -50}
                  max={item.to100 ? 100 : 50}
                />
              </div>
            ) as HTMLDivElement;
            getOverlayRoot().append(div);

            onCleanup(() => {
              setTimeout(() => {
                div.remove();
              }, 200);
            });
          })
        );

        let timeoutId = 0;
        const removeGhost = () => {
          window.clearTimeout(timeoutId);
          timeoutId = window.setTimeout(() => {
            setShowGhost(false);
          }, ADJUST_TIMEOUT);
        };

        return (
          <>
            <RangeInput
              ref={setContainer}
              value={value()}
              onChange={(v) => {
                setValue(v);
                setShowGhost(true);
                editorState.isAdjusting = true;
                removeGhost();
                removeIsAdjusting();
              }}
              label={item.label()}
              ariaLabel={item.labelKey}
              onChangeFinish={(prevValue, currentValue) => {
                setShowGhost(false);
                editorState.isAdjusting = false;

                actions.pushToHistory({
                  path: ['adjustments', item.key],
                  newValue: currentValue,
                  oldValue: prevValue
                });
              }}
              min={item.to100 ? 0 : -50}
              max={item.to100 ? 100 : 50}
            />
            <Space amount="32px" />
          </>
        );
      })}
    </>
  );
}
