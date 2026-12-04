/**
 * Stands for `@helpers/dom/createContextMenu` in a test
 * (`vi.mock('@helpers/dom/createContextMenu', () => import('@/tests/helpers/contextMenuCapture'))`): keeps the options of
 * the menu made last, and opens it on a target as a right click does
 */
let menuOptions: any;

export default function createContextMenu(options: any) {
  menuOptions = options;
  return {destroy: () => {}};
}

export type CapturedMenuButton = {text: string, onClick: () => void, verify?: () => boolean};

/** The menu made last, opened on `target`: its buttons */
export async function openContextMenu(target: HTMLElement): Promise<CapturedMenuButton[]> {
  menuOptions.findElement({target});
  await menuOptions.onOpen();
  return menuOptions.buttons;
}
