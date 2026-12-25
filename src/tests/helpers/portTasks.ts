import type {MockInstance} from 'vitest';

/** The tasks a spy on a `SuperMessagePort`'s `postMessage` saw go out, batches unpacked: to `port`, or to any */
export default function portTasks(postMessage: MockInstance, port?: unknown): any[] {
  return postMessage.mock.calls
  .filter(([to]) => !port || to === port || (Array.isArray(to) && to.includes(port)))
  .flatMap(([, task]) => task.type === 'batch' ? task.payload : [task]);
}
