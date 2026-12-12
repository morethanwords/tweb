import {paintQrCode} from '@helpers/qrCode/paintQrCode';

const QR_BITMAP_SIDE = 768;

export type QrModules = {count: number, dark: boolean[]};

export type RenderedQr = {canvas: HTMLCanvasElement, url: string, modules?: QrModules};

function readModules(qrCode: any): QrModules | undefined {
  const qr = qrCode?._qr;
  const count: number = qr?.getModuleCount?.();
  if(!count) return;
  const dark: boolean[] = [];
  for(let row = 0; row < count; ++row) {
    for(let col = 0; col < count; ++col) {
      dark.push(!!qr.isDark(row, col));
    }
  }

  return {count, dark};
}

export default async function renderQr(url: string, ink: string): Promise<RenderedQr | undefined> {
  const host = document.createElement('div');
  const {qrCode} = await paintQrCode({
    data: url,
    size: QR_BITMAP_SIDE,
    pixelRatio: 1,
    host,
    background: 'rgba(0,0,0,0)',
    foreground: ink,
    logoColor: ink
  });

  const canvas = host.lastChild;
  if(canvas instanceof HTMLCanvasElement) return {canvas, url, modules: readModules(qrCode)};
}
