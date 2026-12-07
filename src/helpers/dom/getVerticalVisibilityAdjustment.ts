type VerticalRect = {
  bottom: number,
  top: number
};

/**
 * How far to scroll a viewport down (negative: up) to bring the target into it the least way; one taller than the
 * viewport has its top brought to the viewport's
 */
export default function getVerticalVisibilityAdjustment(target: VerticalRect, viewport: VerticalRect) {
  if(target.bottom - target.top > viewport.bottom - viewport.top) {
    return target.top - viewport.top;
  }
  if(target.top < viewport.top) return target.top - viewport.top;
  if(target.bottom > viewport.bottom) return target.bottom - viewport.bottom;
  return 0;
}
