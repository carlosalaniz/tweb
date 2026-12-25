export default function setCaretAt(node: Node) {
  const doc = node.ownerDocument;
  if(!doc) {
    return;
  }

  const originalNode = node;
  let targetNode: ChildNode | null = node.previousSibling;

  const needNewTextNode = !!targetNode && targetNode.nodeType === targetNode.ELEMENT_NODE;
  if(needNewTextNode && targetNode) {
    const newNode = doc.createTextNode('');
    targetNode.parentNode?.insertBefore(
      newNode,
      !originalNode.nextSibling || originalNode.nextSibling.nodeType === targetNode.nodeType ?
        originalNode :
        originalNode.nextSibling
    );
    targetNode = newNode;
  }

  const range = doc.createRange();
  if(targetNode) {
    range.setStartAfter(targetNode);
    range.insertNode(targetNode);
    range.setStart(targetNode, targetNode.nodeValue?.length ?? 0);
  }

  range.collapse(true);

  const sel = doc.defaultView?.getSelection();
  if(sel) {
    sel.removeAllRanges();
    sel.addRange(range);
  }

  if(needNewTextNode && targetNode) {
    targetNode.parentNode?.removeChild(targetNode);
  }
}
