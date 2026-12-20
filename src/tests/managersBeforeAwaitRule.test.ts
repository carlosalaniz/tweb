import {describe, expect, test} from 'vitest';
import {createOxlintRuleTester, markedLines} from '@/tests/helpers/oxlintRule';

const reportedLines = createOxlintRuleTester('managers-before-await', '.tsx');

describe('tweb/managers-before-await', () => {
  test('reports managers read after a wait, and kept as they are for after one', () => {
    const source = `
declare const rootScope: any, wait: () => Promise<void>, createPopup: (callback: () => any) => void, PopupElement: any;
declare const button: {onclick: () => void}, getAccountManagers: (accountNumber: number) => any;
export async function afterAwait() {
  rootScope.managers.a.read();
  await wait();
  rootScope.managers.a.write(); // reported
}
export function inContinuation() {
  wait().then(() => rootScope.managers.a.write()); // reported
  setTimeout(() => rootScope.managers.a.write(), 10); // reported
}
export async function inCallbackRunAtOnce(ids: number[]) {
  await wait();
  ids.forEach((id) => rootScope.managers.a.write(id)); // reported
}
export async function inLoop(ids: number[]) {
  for(const id of ids) {
    rootScope.managers.a.write(id); // reported
    await wait();
  }
}
export async function keptAsTheyAre() {
  const managers = rootScope.managers; // reported
  await wait();
  managers.a.write();
}
export function keptMethod() {
  const write = rootScope.managers.a.write; // reported
  wait().then(() => write());
}
export function keptForAHandler() {
  const managers = rootScope.managers; // reported
  button.onclick = async() => {
    await wait();
    managers.a.write();
  };
}
export async function keptAsAFallback(props: {managers?: any}) {
  const managers = props.managers || rootScope.managers; // reported
  await wait();
  managers.a.write();
}
export async function keptAsAChoice(accountNumber?: number) {
  const managers = accountNumber ? getAccountManagers(accountNumber) : rootScope.managers; // reported
  await wait();
  managers.a.write();
}
export async function popupAfterAwait() {
  await wait();
  createPopup(() => (
    <PopupElement class="late"> {/* reported */}
      <PopupElement.Body />
    </PopupElement>
  ));
}
export async function popupInAPromiseAfterAwait() {
  await wait();
  return new Promise<void>((resolve) => {
    createPopup(() => <PopupElement onClose={resolve} />); // reported
  });
}
export class Screen {
  managers: any;
  async keptByDestructuring() {
    const {managers} = this; // reported
    await wait();
    managers.a.write();
  }
  async ownAfterAwait() {
    await wait();
    this.managers.a.write(); // reported
  }
}
`;
    expect(reportedLines(source)).toEqual(markedLines(source));
  });

  test('lets through what is read before the wait, bound, for every account, or in a handler of its own', () => {
    const source = `
declare const rootScope: any, wait: () => Promise<void>, bindManagersToSession: (managers: any) => any;
declare const createPopup: (callback: () => any) => void, PopupElement: any;
declare const button: {onclick: () => void};
export async function bound() {
  const managers = bindManagersToSession(rootScope.managers);
  await wait();
  managers.a.write();
}
export async function readBeforeTheWait() {
  await rootScope.managers.a.read();
}
export async function everyAccount() {
  await wait();
  rootScope.managers.all.a.stop();
  rootScope['managers']['all'].a.stop();
}
export async function setsThem(managers: any) {
  await wait();
  rootScope.managers = managers;
}
export async function handlerOfItsOwn() {
  await wait();
  button.onclick = () => rootScope.managers.a.write();
}
export function keptWithoutWaiting() {
  const managers = rootScope.managers;
  managers.a.write();
}
export function fallbackWithoutWaiting(props: {managers?: any}) {
  const managers = props.managers || rootScope.managers;
  [1, 2].forEach((id) => managers.a.write(id));
}
export async function popupHandedItsManagers() {
  const managers = bindManagersToSession(rootScope.managers);
  await wait();
  createPopup(() => <PopupElement managers={managers} />);
}
export function popupAtOnce() {
  createPopup(() => <PopupElement />);
}
`;
    expect(reportedLines(source)).toEqual([]);
  });

  test('allowThis: managers tied to an account when the class is made are read whenever', () => {
    const source = `
declare const wait: () => Promise<void>;
export class Chat {
  managers: any;
  async send() {
    await wait();
    this.managers.a.write();
  }
}
`;
    expect(reportedLines(source, {allowThis: true})).toEqual([]);
  });
});
