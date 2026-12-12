/**
 * Runs `callback` once `element` is out of the document, for teardown that must outlive the scope that rendered it: `<Transition>` keeps a leaving element on screen while Solid has already disposed its component, so `onCleanup` teardown (e.g. destroying a lottie player) blanks it mid-fade. `timeout` is the backstop for an element removed with its whole subtree (the observer watches its parent).
 */
export default function whenDetached(element: HTMLElement, callback: () => void, timeout = 1000) {
  const parent = element?.parentElement;
  if(!element?.isConnected || !parent) {
    callback();
    return;
  }

  let done = false;
  const finish = () => {
    if(done) return;
    done = true;
    observer.disconnect();
    clearTimeout(timer);
    callback();
  };

  const observer = new MutationObserver(() => {
    if(!element.isConnected) finish();
  });
  observer.observe(parent, {childList: true});
  const timer = self.setTimeout(finish, timeout);
}
