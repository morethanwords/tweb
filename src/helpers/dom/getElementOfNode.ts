/** The node itself when it is an element, else the element it stands in (a text node's parent) */
export default function getElementOfNode(node: Node) {
  return node.nodeType === node.ELEMENT_NODE ? node as Element : node.parentElement;
}
