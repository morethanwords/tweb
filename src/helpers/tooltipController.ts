type TooltipClose = () => void;
type TooltipOptions = {outlivesPopups?: boolean};

class TooltipController {
  private closeCallbacks = new Map<TooltipClose, TooltipOptions>();

  public register(close: TooltipClose, options: TooltipOptions = {}) {
    this.closeCallbacks.set(close, options);
    return () => this.closeCallbacks.delete(close);
  }

  public closeAll() {
    [...this.closeCallbacks.keys()].forEach((close) => close());
  }

  public closeForPopup() {
    [...this.closeCallbacks].forEach(([close, {outlivesPopups}]) => !outlivesPopups && close());
  }
}

const tooltipController = new TooltipController();
if(import.meta.hot) import.meta.hot.accept();
export default tooltipController;
