export function textSpan(text: string) {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
}

export function mockI18nElement(element: HTMLElement, key: string, _args?: unknown, property?: string) {
  if(property) {
    element.setAttribute(property, key);
  } else {
    element.textContent = key;
  }

  return element;
}

export function attachPlainClickEvent(element: HTMLElement, callback: EventListener) {
  element.addEventListener('click', callback);
}
