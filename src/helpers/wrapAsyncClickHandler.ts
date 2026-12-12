export function wrapAsyncClickHandler<Args extends any[]>(handler: (...args: Args) => Promise<void>) {
  let isPending = false;
  const wrapped = async(...args: Args) => {
    if(isPending) return;

    try {
      isPending = true;
      await handler(...args);
    } finally {
      isPending = false;
    }
  };

  return Object.assign(wrapped, {isPending: () => isPending});
}
