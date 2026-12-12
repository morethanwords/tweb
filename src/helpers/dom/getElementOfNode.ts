export default function getElementOfNode(node: Node) {
  return node.nodeType === node.ELEMENT_NODE ? node as Element : node.parentElement;
}
