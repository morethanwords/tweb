import Scrollable from '@components/scrollable';
import safeAssign from '@helpers/object/safeAssign';

export default class ScrollableLoader {
  public loading = false;
  private scrollable: Scrollable;
  private getPromise: () => Promise<boolean>;
  private promise: Promise<any> | undefined;
  private loaded = false;

  constructor(options: {
    scrollable: ScrollableLoader['scrollable'],
    getPromise: ScrollableLoader['getPromise']
  }) {
    safeAssign(this, options);
    this.rearm();
  }

  /** The list was cut short: its end is to be loaded again */
  public rearm() {
    this.loaded = false;
    this.scrollable.onScrolledBottom = () => {
      this.load();
    };
  }

  public load() {
    if(this.loaded) {
      return Promise.resolve();
    }

    if(this.loading) {
      return this.promise;
    }

    this.loading = true;
    this.promise = this.getPromise().then((done) => {
      this.loading = false;
      this.promise = undefined;

      if(done) {
        this.loaded = true;
        this.scrollable.onScrolledBottom = null;
      } else {
        this.scrollable.checkForTriggers();
      }
    }, () => {
      this.promise = undefined;
      this.loading = false;
    });
  }
}
