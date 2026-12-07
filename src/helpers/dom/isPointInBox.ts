/** Whether the point is in the box, its edges included */
export default function isPointInBox(x: number, y: number, box: {left: number, top: number, width: number, height: number}) {
  return x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height;
}
