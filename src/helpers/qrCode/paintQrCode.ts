import forgetFailedRequest from '@helpers/forgetFailedRequest';
import pause from '@helpers/schedulers/pause';
import textToSvgURL from '@helpers/textToSvgURL';

export type PaintQrOptions = {
  data: string;
  size: number;
  host: HTMLElement;
  background: string;
  foreground: string;
  logoColor: string;
  pixelRatio?: number;
  /**
   * Class added to the QR canvas the instant it's appended — before the draw
   * race is awaited — so the canvas is already correctly sized while qr-code-
   * styling finishes loading the logo (the auth `SignQRCard` reveal relies on
   * the canvas filling its container during that window).
   */
  canvasClass?: string;
  hidden?: boolean;
  QRCodeStylingCtor?: any;
};

let constructorPromise: Promise<any> | undefined;
export function loadQRCodeStyling(): Promise<any> {
  return constructorPromise ??= import('qr-code-styling' as any).then((module) => module.default, (err) => {
    constructorPromise = undefined;
    throw err;
  });
}

const logoUrlCache = new Map<string, Promise<string>>();
function getLogoUrl(logoColor: string): Promise<string> {
  let url = logoUrlCache.get(logoColor);
  if(!url) {
    url = forgetFailedRequest(
      fetch('assets/img/logo_padded.svg')
      .then((res) => res.ok ? res.text() : Promise.reject(new Error(`QR logo: ${res.status}`)))
      .then((text) => textToSvgURL(text.replace(/(fill:).+?(;)/, `$1${logoColor}$2`))),
      () => logoUrlCache.get(logoColor),
      () => logoUrlCache.delete(logoColor)
    );
    logoUrlCache.set(logoColor, url);
  }
  return url;
}

/** The share of the code its logo hides */
export const QR_LOGO_SHARE = 0.07;
// * What a reader can restore at this level (tdesktop's and iOS's), as qr-code-styling counts it. At level L it is all
// * hidden by the logo: a third of the invite links and nearly all call links were unreadable.
const LEVEL_Q_RESTORES = 0.25;

export async function paintQrCode(options: PaintQrOptions) {
  const {data, size, host, background, foreground, logoColor, pixelRatio = window.devicePixelRatio} = options;

  const [QRCodeStylingCtor, logoUrl] = await Promise.all([
    options.QRCodeStylingCtor ?? loadQRCodeStyling(),
    getLogoUrl(logoColor)
  ]);

  const qrCode = new QRCodeStylingCtor({
    width: size * pixelRatio,
    height: size * pixelRatio,
    data,
    image: logoUrl,
    dotsOptions: {color: foreground, type: 'rounded'},
    cornersSquareOptions: {type: 'extra-rounded', color: foreground},
    imageOptions: {imageSize: QR_LOGO_SHARE / LEVEL_Q_RESTORES, margin: 0},
    backgroundOptions: {color: background},
    qrOptions: {errorCorrectionLevel: 'Q'}
  });

  qrCode.append(host);
  const canvas = host.lastChild as HTMLCanvasElement;
  if(options.canvasClass) canvas.classList.add(options.canvasClass);
  if(options.hidden) canvas.style.visibility = 'hidden';

  // qr-code-styling races the image-load against a 1s upper bound — matches the
  // legacy behaviour so we don't leave the host stuck behind a never-loading logo.
  let drawingPromise: Promise<void>;
  const internalDrawingPromise = qrCode._drawingPromise || qrCode._canvasDrawingPromise;
  if(internalDrawingPromise) {
    drawingPromise = internalDrawingPromise;
  } else {
    const image = qrCode._canvas?._image;
    drawingPromise = Promise.race([
      pause(1000),
      new Promise<void>((resolve) => {
        if(!image || image.complete) {
          window.requestAnimationFrame(() => resolve());
          return;
        }

        image.addEventListener('load', () => {
          window.requestAnimationFrame(() => resolve());
        }, {once: true});
      })
    ]);
  }
  await drawingPromise;

  return {canvas, qrCode};
}

export function buildTelegramUserQrUrl(username: string) {
  return `https://t.me/${username}`;
}
