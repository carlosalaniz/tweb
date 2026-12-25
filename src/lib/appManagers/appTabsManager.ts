import type {TabState} from '@lib/apiManagerProxy';
import {MOUNT_CLASS_TO} from '@config/debug';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';

type Tab = {
  source: MessageEventSource,
  state: TabState
};

type PendingTab = {
  source: MessageEventSource,
  state?: TabState
};

export class AppTabsManager {
  private tabs: Map<Tab['source'], PendingTab>;

  constructor() {
    this.tabs = new Map();
  }

  public start() {
    const port = MTProtoMessagePort.getInstance<false>();

    port.addEventListener('tabState', (state, source) => {
      const tab = this.tabs.get(source);
      if(!tab) {
        return;
      }

      tab.state = state;

      this.onTabStateChange();
      this.sendTabsUpdated();
    });
  }

  // * a tab connected a moment ago has not said its state yet: it is not one of them until it does
  private sendTabsUpdated() {
    MTProtoMessagePort.getInstance<false>().invokeVoid('tabsUpdated', this.getTabs().map(({state}) => state));
  }

  public onTabStateChange = () => {};

  public getTabs(): Tab[] {
    return [...this.tabs.values()].filter((tab): tab is Tab => !!tab.state);
  }

  public addTab(source: MessageEventSource) {
    const tab: PendingTab = {
      source,
      state: undefined
    };

    this.tabs.set(source, tab);
    this.onTabStateChange();
  }

  public deleteTab(source: MessageEventSource) {
    this.tabs.delete(source);
    this.onTabStateChange();
    this.sendTabsUpdated();
  }
}

const appTabsManager = new AppTabsManager();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.appTabsManager = appTabsManager);
export default appTabsManager;
