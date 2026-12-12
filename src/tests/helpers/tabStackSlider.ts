export function makeTabStackSlider(history: object[] = [], make: (ctor: any) => any = (ctor) => new ctor()) {
  return {
    history,
    getHistory: () => history,
    getTab: (ctor: any) => history.find((tab) => tab instanceof ctor),
    removeTabFromHistory: vi.fn((tab: object) => {
      const index = history.indexOf(tab);
      if(index !== -1) history.splice(index, 1);
    }),
    closeTabsUntilTab: vi.fn((_tab: object) => Promise.resolve(true)),
    createTab: vi.fn((ctor: any) => {
      const tab = make(ctor);
      // * a real tab's `open()` is async: a bare `vi.fn()` standing in for it still answers with a promise
      const open = tab.open;
      if(typeof open === 'function') tab.open = vi.fn((...args: any[]) => Promise.resolve(open.apply(tab, args)));
      history.push(tab);
      return tab;
    })
  };
}
