type VerticalRect = {
  bottom: number,
  top: number
};

export default function getVerticalVisibilityAdjustment(target: VerticalRect, viewport: VerticalRect) {
  if(target.bottom - target.top > viewport.bottom - viewport.top) {
    return target.top - viewport.top;
  }
  if(target.top < viewport.top) return target.top - viewport.top;
  if(target.bottom > viewport.bottom) return target.bottom - viewport.bottom;
  return 0;
}
