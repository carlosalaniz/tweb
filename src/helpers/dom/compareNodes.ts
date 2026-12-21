import clamp from '@helpers/number/clamp';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import whichChild from '@helpers/dom/whichChild';

export default function compareNodes(node1: ChildNode, node1Offset: number, node2: ChildNode, node2Offset: number) {
  let diff: number;
  if(node1 === node2) {
    diff = node1Offset - node2Offset;
  } else if(node1.parentElement === node2.parentElement) {
    diff = whichChild(node1, true) - whichChild(node2, true);
  } else {
    const parents: HTMLElement[] = [];
    let parentElement = node1.parentElement;
    while(parentElement) {
      parents.push(parentElement);
      parentElement = parentElement.parentElement;
    }

    parentElement = node2.parentElement;
    while(parentElement) {
      if(parents.includes(parentElement)) {
        break;
      }
      parentElement = parentElement.parentElement;
    }

    const commonAncestorContainer = parentElement;
    const ancestor1 = findUpAsChild(node1, commonAncestorContainer);
    const ancestor2 = findUpAsChild(node2, commonAncestorContainer);
    diff = (ancestor1 ? whichChild(ancestor1, true) : -1) - (ancestor2 ? whichChild(ancestor2, true) : -1);
  }

  return clamp(diff, -1, 1);
}

(window as any).compareNodes = compareNodes;
