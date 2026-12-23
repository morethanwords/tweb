// ! doesn't work for exact selection
export default function isNodeFullyInsideRange(range: Range, node: Node): boolean {
  if(!range.intersectsNode(node)) return false;

  const nodeRange = document.createRange();
  nodeRange.selectNodeContents(node);

  return (
    range.compareBoundaryPoints(Range.START_TO_START, nodeRange) <= 0 &&
    range.compareBoundaryPoints(Range.END_TO_END, nodeRange) >= 0
  ) || range.toString() === node.textContent;
}
