/** The system's colour scheme as `win`'s `matchMedia` answers it: dark when `dark`, light otherwise */
export function stubSystemDark(win: Window, dark: boolean) {
  win.matchMedia = ((query: string) => ({matches: dark && query.includes('dark')})) as any;
}
