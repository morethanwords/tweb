import {getAppWindow} from '@helpers/appWindow';

export default function getSelectedNodes() {
  const nodes: Node[] = [];
  const selection = getAppWindow().getSelection();
  for(let i = 0; i < selection.rangeCount; ++i) {
    const range = selection.getRangeAt(i);
    let {startContainer, endContainer} = range;
    if(endContainer.nodeType !== endContainer.TEXT_NODE) endContainer = endContainer.firstChild;

    while(startContainer && startContainer !== endContainer) {
      nodes.push(startContainer.nodeType === endContainer.TEXT_NODE ? startContainer : startContainer.firstChild);
      startContainer = startContainer.nextSibling;
    }

    if(nodes[nodes.length - 1] !== endContainer) {
      nodes.push(endContainer);
    }
  }

  // * filter null's due to <br>
  return nodes.filter((node) => !!node);
}
