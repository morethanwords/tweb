/**
 * Optimistic saves: each value is handed to `save` at once (the manager orders them), since holding it back could let another
 * screen's overtake it. A failure with a newer save behind it changes nothing; a failure as the last gets `revert` with what
 * the server holds: via `reload` when given (`undefined` if that fails too), else the value it last took from this screen.
 */
export default function createOptimisticSave<T>(
  save: (value: T) => Promise<unknown>,
  revert: (value: T) => void,
  reload?: () => Promise<T>
) {
  let pending = 0;
  let sent = 0;
  let confirmed: T;

  return (value: T, shown: T) => {
    if(!pending++) confirmed = shown;
    const order = ++sent;
    new Promise((resolve) => resolve(save(value))).then(() => {
      --pending;
      confirmed = value;
    }, () => {
      if(--pending) return;
      if(!reload) {
        revert(confirmed);
        return;
      }

      // * a save sent from here meanwhile decides instead
      const onReload = (value: T) => order === sent && revert(value);
      new Promise<T>((resolve) => resolve(reload())).then(onReload, () => onReload(undefined));
    });
  };
}
