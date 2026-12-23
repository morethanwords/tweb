export function stubSystemDark(win: Window, dark: boolean) {
  win.matchMedia = ((query: string) => ({matches: dark && query.includes('dark')})) as any;
}
