import {getAppWindow} from '@helpers/appWindow';

export default function getSelectedNodes() {
  const nodes: Node[] = [];
  const selection = getAppWindow().getSelection();
  if(!selection) {
    return nodes;
  }

  for(let i = 0; i < selection.rangeCount; ++i) {
    const range = selection.getRangeAt(i);
    let startContainer: Node | null = range.startContainer;
    let endContainer: Node | null = range.endContainer;
    if(endContainer.nodeType !== endContainer.TEXT_NODE) endContainer = endContainer.firstChild;

    while(startContainer && startContainer !== endContainer) {
      const node = startContainer.nodeType === Node.TEXT_NODE ? startContainer : startContainer.firstChild;
      if(node) {
        nodes.push(node);
      }
      startContainer = startContainer.nextSibling;
    }

    if(endContainer && nodes[nodes.length - 1] !== endContainer) {
      nodes.push(endContainer);
    }
  }

  return nodes;
}
