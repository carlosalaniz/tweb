export default function applyWithoutTransition(elements: HTMLElement[], mutate: () => void, priority?: string) {
  if(!elements.length) {
    mutate();
    return;
  }

  elements.forEach((element) => element.style.setProperty('transition', 'none', priority));
  mutate();
  void elements[0].offsetHeight; // * the new state is laid out with no transition before it gets it back
  elements.forEach((element) => element.style.removeProperty('transition'));
}
