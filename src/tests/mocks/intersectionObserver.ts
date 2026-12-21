export class IntersectionObserverMock {
  disconnect() {}
  observe(_target?: Element) {}
  unobserve(_target?: Element) {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

export class ManualIntersectionObserverMock extends IntersectionObserverMock {
  static instances: ManualIntersectionObserverMock[] = [];
  static deliver: (entries: Partial<IntersectionObserverEntry>[]) => void;

  public targets = new Set<Element>();
  public options?: IntersectionObserverInit;
  private callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    super();
    this.callback = callback;
    this.options = options;
    ManualIntersectionObserverMock.instances.push(this);
    ManualIntersectionObserverMock.deliver = (entries) => this.emit(entries);
  }

  public observe(target: Element) {
    this.targets.add(target);
  }

  public unobserve(target: Element) {
    this.targets.delete(target);
  }

  public disconnect() {
    this.targets.clear();
  }

  public emit(entries: Partial<IntersectionObserverEntry>[]) {
    this.callback(entries as IntersectionObserverEntry[], this as unknown as IntersectionObserver);
  }

  public trigger(target: Element, isIntersecting: boolean, extra?: Partial<IntersectionObserverEntry>) {
    this.emit([{target, isIntersecting, ...extra}]);
  }

  static reset() {
    ManualIntersectionObserverMock.instances = [];
    ManualIntersectionObserverMock.deliver = undefined!;
  }
}
