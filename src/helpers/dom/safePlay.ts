import noop from '@helpers/noop';

export default function safePlay(media: {play: () => any}, onFail: (err: any) => void = noop) {
  try {
    const promise = media.play();
    if(promise instanceof Promise) {
      promise.catch(onFail);
    }
  } catch(e) {
    console.error(e);
  }
}
