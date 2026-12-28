import DEBUG from '@config/debug';
import tabId from '@config/tabId';
import noop from '@helpers/noop';
import ctx from '@environment/ctx';
import withTimeout from '@helpers/schedulers/withTimeout';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import {IS_WORKER} from '@helpers/context';
import EventListenerBase from '@helpers/eventListenerBase';
import makeError from '@helpers/makeError';
import pause from '@helpers/schedulers/pause';
import {WorkerTaskTemplate, WorkerTaskVoidTemplate} from '@types';
import {logger} from '@lib/logger';

type SuperMessagePortTask = WorkerTaskTemplate & {
  transfer?: Transferable[]
};

interface InvokeTask extends SuperMessagePortTask {
  type: 'invoke',
  payload: WorkerTaskVoidTemplate & {withAck?: boolean, void?: boolean}
}

interface ResultTask extends SuperMessagePortTask {
  type: 'result',
  payload: {
    taskId: number,
    result?: any,
    error?: any
  }
}

interface AckTask extends SuperMessagePortTask {
  type: 'ack',
  payload: {
    cached: boolean,
    taskId: number
    result?: any,
    error?: any,
  }
}

interface PingTask extends SuperMessagePortTask {
  type: 'ping'
}

interface PongTask extends SuperMessagePortTask {
  type: 'pong'
}

interface BatchTask extends SuperMessagePortTask {
  type: 'batch',
  payload: Task[]
}

interface CloseTask extends SuperMessagePortTask {
  type: 'close'
}

type DataCloneError = {
  type: 'DATA_CLONE_ERROR',
  message: string
};

interface LockTask extends SuperMessagePortTask {
  type: 'lock',
  payload: string
}

type Task = InvokeTask | ResultTask | AckTask | PingTask | PongTask | BatchTask | CloseTask | LockTask;
type TaskMap = {
  [type in Task as type['type']]: (task: Extract<Task, type>, source: MessageEventSource, event: MessageEvent<any>) => void | Promise<any>
};

export type AckedResult<T> = {
  cached: boolean,
  result: Promise<T>
};

type ListenPort = WindowProxy | MessagePort | ServiceWorker | Worker | ServiceWorkerContainer;
type SendPort = Pick<MessageEventSource, 'postMessage'>;

export type MessageListenPort = ListenPort;

type ListenerCallback = (payload: any, source: MessageEventSource, event: MessageEvent<any>) => any;
type Listeners = Record<string, ListenerCallback>;

const USE_LOCKS = true;
// how long a page waits for its worker's first answer, and the service worker for the MTProto worker it hands its port to
export const WORKER_ANSWER_TIMEOUT = 15e3;
const USE_BATCHING = true;

const LOCK_REQUEST_WAIT = 10_000;

const STUCK_WATCHDOG_INTERVAL_MS = 2000;
const STUCK_WARN_FIRST_MS = 5000;
const STUCK_WARN_PERSIST_MS = 30000;

// A task payload holds the raw call arguments (for 'computeSRP' the user's plaintext cloud password), and logger.error reaches console.error and the worker's exportable log buffer even with DEBUG off: never log a task whole, identify it.
function describeTask(task: Task) {
  return {
    id: task?.id,
    type: task?.type,
    invoke: task?.type === 'invoke' ? (task as InvokeTask).payload?.type : undefined
  };
}

type AwaitingTaskName = {
  taskType: string,
  taskName?: string,
  taskMethod?: string
};

function getInvokeTaskName(type: string, value: unknown): AwaitingTaskName {
  const payload = value as {
    name?: string,
    method?: string
  };

  return {
    taskType: type,
    taskName: payload?.name,
    taskMethod: payload?.method
  };
}

function formatAwaitingName(entry: AwaitingTaskName) {
  return [
    entry.taskType,
    entry.taskName,
    entry.taskMethod
  ].filter(Boolean).join(':');
}


class SuperMessagePort<
  Workers extends Listeners,
  Masters extends Listeners,
  IsMaster extends boolean,
  Receive extends Listeners = IsMaster extends true ? Masters : Workers,
  Send extends Listeners = IsMaster extends true ? Workers : Masters
> extends EventListenerBase<Receive> {
  protected listenPorts: Array<ListenPort>;
  protected sendPorts: Array<SendPort>;
  protected pingResolves: Map<SendPort, () => void>;

  protected taskId: number;
  // the task name is stored unjoined on purpose: only the stuck watchdog and the debug log read it, so joining here would be per-call garbage
  protected awaiting: {
    [id: number]: AwaitingTaskName & {
      resolve: any,
      reject: any,
      port?: SendPort,
      task?: InvokeTask,
      sentTo?: SendPort[],
      createdAt: number,
      warned?: boolean
    }
  };
  protected stuckWatchdogInterval?: ReturnType<typeof setInterval>;
  protected pending: Map<SendPort | undefined, Task[]>;

  protected log: ReturnType<typeof logger>;
  protected debug: boolean;
  protected releasingPending: boolean;

  protected processTaskMap: TaskMap;

  protected onPortDisconnect: (source: MessageEventSource) => void;

  protected heldLocks: Map<SendPort, {resolve: () => void, id: string}>;
  private lifeLock: string;
  protected requestedLocks: Map<string, SendPort>;

  constructor(protected logSuffix?: string) {
    super(false);

    this.listenPorts = [];
    this.sendPorts = [];
    this.pingResolves = new Map();
    this.taskId = Math.random(); // [0 <-> 1] Have some decimals to prevent tabs from overlapping ids
    this.awaiting = {};
    this.pending = new Map();
    this.log = logger('MP' + (logSuffix ? '-' + logSuffix : ''));
    this.debug = DEBUG && false;
    this.heldLocks = new Map();
    this.requestedLocks = new Map();

    this.processTaskMap = {
      result: this.processResultTask,
      ack: this.processAckTask,
      invoke: this.processInvokeTask,
      ping: this.processPingTask,
      pong: this.processPongTask,
      close: this.processCloseTask,
      lock: this.processLockTask,
      batch: this.processBatchTask
    };

    // watchdog: a port-bridged invoke that hangs (handler unregistered, port never started, peer crashed) would sit in `awaiting` forever with nothing in the UI saying so; log anything older than the threshold
    if(DEBUG) {
      this.stuckWatchdogInterval = ctx.setInterval(this.scanStuckAwaiting, STUCK_WATCHDOG_INTERVAL_MS) as any;
    }
  }

  protected scanStuckAwaiting = () => {
    const now = Date.now();
    for(const id in this.awaiting) {
      const entry = this.awaiting[id];
      const age = now - entry.createdAt;
      if(!entry.warned && age >= STUCK_WARN_FIRST_MS) {
        entry.warned = true;
        this.log.warn(`[STUCK] ${formatAwaitingName(entry)} pending ${age}ms (id=${id})`);
      } else if(entry.warned && age >= STUCK_WARN_PERSIST_MS && age % STUCK_WARN_PERSIST_MS < STUCK_WATCHDOG_INTERVAL_MS) {
        this.log.error(`[STUCK] ${formatAwaitingName(entry)} still pending after ${age}ms (id=${id}) — likely no listener on peer or port not started`);
      }
    }
  };

  public setOnPortDisconnect(callback: (source: MessageEventSource) => void) {
    this.onPortDisconnect = callback;
  }

  public attachPort(port: MessageEventSource) {
    this.attachListenPort(port);
    this.attachSendPort(port);
  }

  public attachListenPort(port: ListenPort) {
    this.listenPorts.push(port);
    port.addEventListener('message', this.onMessage as any);
  }

  public attachSendPort(port: SendPort) {
    this.log.warn('attaching send port');

    (port as MessagePort).start?.();

    this.sendPorts.push(port);

    if(typeof(window) !== 'undefined' && USE_LOCKS) {
      if('locks' in navigator) {
        this.holdLock(port);
      } else {
        // * not on beforeunload: the page can ask there to be stayed on (a call), and stays with its ports closed
        window.addEventListener('pagehide', () => {
          const task = this.createTask('close', undefined);
          this.postMessage(undefined, task);
        });
      }
    }

    this.releasePending();
  }

  /** A lock held as long as this side has the port, told to the other side, which lets go of the port once it is let go of (`processLockTask`). A page holds one per attached port; a worker, for a port that is handed over again while the worker lives. */
  public holdLock(port: SendPort) {
    if(!USE_LOCKS || !('locks' in navigator) || this.heldLocks.has(port)) {
      return;
    }

    const id = ['lock', tabId, this.logSuffix || '', Math.random() * 0x7FFFFFFF | 0].join('-');
    this.log.warn('created lock', id);
    const promise = new Promise<void>((resolve) => this.heldLocks.set(port, {resolve, id}))
    .then(() => this.heldLocks.delete(port));
    navigator.locks.request(id, () => promise);
    // told at once, not once granted: a page closed or reloaded between `new SharedWorker()` and the grant was never detached there, and `invokeExceptSourceAsync` waited for it forever. The other side asks only once this request is there (`processLockTask`), or it could be granted first and take this page for a gone one
    this.resendLockTask(port);
  }

  /** A lock this side holds for as long as it lives, told to the other side of `port`, which lets go of the port once it is let go of (`processLockTask`): for a worker to be known gone by, whatever ports it has handed out. */
  public tellLifeLock(port: SendPort) {
    if(!USE_LOCKS || !('locks' in navigator)) {
      return;
    }

    if(!this.lifeLock) {
      this.lifeLock = ['lock', tabId, this.logSuffix || '', 'life', Math.random() * 0x7FFFFFFF | 0].join('-');
      navigator.locks.request(this.lifeLock, () => new Promise<void>(noop));
    }

    this.pushTask(this.createTask('lock', this.lifeLock), port);
  }

  public isLockTold(port: MessageEventSource) {
    for(const source of this.requestedLocks.values()) {
      if(source === port) {
        return true;
      }
    }

    return false;
  }

  public resendLockTask(port: SendPort) {
    const lock = this.heldLocks.get(port);
    if(!lock) {
      return;
    }

    this.pushTask(this.createTask('lock', lock.id), port);
  }

  public whenAnswers(port: SendPort, timeout: number) {
    const answered = new Promise<boolean>((resolve) => {
      this.pingResolves.set(port, () => resolve(true));
      this.pushTask(this.createTask('ping', undefined), port);
    });

    return withTimeout(answered, timeout, false).finally(() => this.pingResolves.delete(port));
  }

  public closePort(port: SendPort) {
    this.postMessage(port, this.createTask('close', undefined));
    this.detachPort(port as ListenPort);
  }

  public detachPort(port: ListenPort) {
    this.log.warn('disconnecting port');

    indexOfAndSplice(this.listenPorts, port);
    indexOfAndSplice(this.sendPorts, port as any);

    port.removeEventListener?.('message', this.onMessage as any);
    (port as MessagePort).close?.();

    this.onPortDisconnect?.(port as any);

    const heldLock = this.heldLocks.get(port as SendPort);
    heldLock?.resolve();

    const error = makeError('PORT_DISCONNECTED');
    for(const id in this.awaiting) {
      const entry = this.awaiting[id];
      if(entry.port === port) {
        this.rejectAwaiting(id, error);
      } else if(entry.sentTo) {
        indexOfAndSplice(entry.sentTo, port as SendPort);
        if(!entry.sentTo.length) {
          entry.sentTo = undefined;
          if(entry.task) {
            this.pushTask(entry.task);
          }
        }
      }
    }
  }

  /** Nothing more is asked of the other side, which is closing: what it has not answered is refused, never asked of the port that comes after it (as `detachPort` would). It is still answered itself till it is gone */
  public abandonPort(port: SendPort) {
    indexOfAndSplice(this.sendPorts, port);
    // * whoever waits to hear from it (`whenAnswers`) need not
    this.pingResolves.get(port)?.();
    this.pending.delete(undefined);

    const error = makeError('PORT_DISCONNECTED');
    for(const id in this.awaiting) {
      const entry = this.awaiting[id];
      if(!entry.port || entry.port === port) {
        this.rejectAwaiting(id, error);
      }
    }
  }

  protected postMessage(port: SendPort | SendPort[] | undefined, task: Task) {
    const ports = Array.isArray(port) ? port : (port ? [port] : this.sendPorts);
    ports.forEach((port) => {
      if(import.meta.env.MODE === 'test') {
        return;
      }

      port.postMessage(task, task.transfer as any);
    });
  }

  protected onMessage = (event: MessageEvent) => {
    const task: Task = event.data;

    const source: MessageEventSource = event.source || event.currentTarget as any;

    // @ts-ignore
    this.processTaskMap[task.type](task, source, event);
  };

  protected async releasePending() {
    if(this.releasingPending) {
      return;
    }

    this.releasingPending = true;

    if(USE_BATCHING) {
      await Promise.resolve();
    }

    this.debug && this.log.debug('releasing tasks, length:', this.pending.size);

    this.pending.forEach((portTasks, port) => {
      let tasks: Task[] = portTasks;
      if(USE_BATCHING) {
        let batchTask: BatchTask | undefined;
        tasks = [];
        portTasks.forEach((task) => {
          if(task.transfer) {
            batchTask = undefined;
            tasks.push(task);
          } else {
            if(!batchTask) {
              batchTask = this.createTask('batch', []);
              tasks.push(batchTask);
            }

            batchTask.payload.push(task);
          }
        });
      }

      const ports = port ? [port] : this.sendPorts;
      if(!ports.length) {
        return;
      }

      // * asked of whoever is there: kept with the ports it went to, to be asked again should they all go unanswered
      // * (`detachPort`) - not one answered in part (an ack), nor one that hands something over
      const sentTo = !port && ports.slice();
      sentTo && portTasks.forEach((task) => {
        const entry = this.awaiting[task.id];
        if(entry && !task.transfer && !(task as InvokeTask).payload.withAck) {
          entry.task = task as InvokeTask;
          entry.sentTo = sentTo;
        }
      });

      tasks.forEach((task) => {
        this.sendTask(ports, task);
      });

      this.pending.delete(port);
    });

    this.debug && this.log.debug('released tasks');

    this.releasingPending = false;
  }

  private createDataCloneError(): DataCloneError {
    return {
      type: 'DATA_CLONE_ERROR',
      message: 'Message port task payload could not be cloned'
    };
  }

  private isDataCloneError(error: unknown) {
    // * a payload nested deeper than the clone algorithm's stack goes throws a RangeError, not a DataCloneError
    return (error as {name?: string})?.name === 'DataCloneError' || error instanceof RangeError;
  }

  private sendDataCloneError(port: SendPort, taskId: number) {
    const task = this.createTask('result', {
      taskId,
      error: this.createDataCloneError()
    });

    try {
      this.postMessage(port, task);
    } catch(error) {
      this.log.error('postMessage clone-error fallback failed:', error, task.type, task.id);
    }
  }

  private rejectAwaiting(taskId: number | string, error: unknown) {
    const deferred = this.awaiting[taskId as number];
    if(!deferred) {
      return;
    }

    delete this.awaiting[taskId as number];
    deferred.reject(error);
  }

  private getTaskDebugName(task: Task) {
    return task.type === 'invoke' ?
      formatAwaitingName(getInvokeTaskName(task.payload.type, task.payload.payload)) :
      task.type;
  }

  private sendTask(ports: SendPort[], task: Task, deliveredElsewhere = false) {
    const failedPorts: SendPort[] = [];
    const cloneFailedPorts: SendPort[] = [];
    let firstError: unknown;
    let sent = false;

    ports.forEach((port) => {
      try {
        this.postMessage(port, task);
        sent = true;
      } catch(error) {
        failedPorts.push(port);
        firstError ??= error;
        if(this.isDataCloneError(error)) {
          cloneFailedPorts.push(port);
        } else {
          this.log.error('postMessage error:', error, task.type, task.id);
        }
      }
    });

    if(!failedPorts.length) {
      return;
    }

    if(cloneFailedPorts.length) {
      this.log.error(
        'postMessage data clone error:',
        this.getTaskDebugName(task),
        task.id
      );
    }

    if(task.type === 'batch') {
      const wasDelivered = deliveredElsewhere || sent;
      task.payload.forEach((innerTask) => {
        this.sendTask(failedPorts, innerTask, wasDelivered);
      });
    } else if(task.type === 'result' || task.type === 'ack') {
      cloneFailedPorts.forEach((port) => {
        this.sendDataCloneError(port, task.payload.taskId);
      });
    } else if(task.type === 'invoke' && !task.payload.void && !sent && !deliveredElsewhere) {
      this.rejectAwaiting(
        task.id,
        cloneFailedPorts.length === failedPorts.length ?
          this.createDataCloneError() :
          firstError
      );
    }
  }

  protected processResultTask = (task: ResultTask) => {
    const {taskId, result, error} = task.payload;
    const deferred = this.awaiting[taskId];
    if(!deferred) {
      return;
    }

    this.debug && this.log.debug('done', formatAwaitingName(deferred), result, error);
    'error' in task.payload ? deferred.reject(error) : deferred.resolve(result);
    delete this.awaiting[taskId];
  };

  protected processAckTask = (task: AckTask) => {
    const payload = task.payload;
    const deferred = this.awaiting[payload.taskId];
    if(!deferred) {
      return;
    }

    const previousResolve: (acked: AckedResult<any>) => void = deferred.resolve;

    const ret: AckedResult<any> = {
      cached: payload.cached,
      result: payload.cached ? ('result' in payload ? Promise.resolve(payload.result) : Promise.reject(payload.error)) : new Promise((resolve, reject) => {
        deferred.resolve = resolve;
        deferred.reject = reject;
      })
    };

    previousResolve(ret);

    if(payload.cached) {
      delete this.awaiting[payload.taskId];
    }
  };

  protected processPingTask = (task: PingTask, source: MessageEventSource) => {
    // * to the port it came by: a MessagePort's message has no `source`, and the pong went to every port
    this.pushTask(this.createTask('pong', undefined), source as SendPort);
  };

  protected processPongTask = (task: PongTask, source: MessageEventSource, event: MessageEvent) => {
    const pingResolve = this.pingResolves.get(source);
    if(pingResolve) {
      this.pingResolves.delete(source);
      pingResolve();
    }
  };

  protected processCloseTask = (task: CloseTask | undefined, source: MessageEventSource, event?: MessageEvent) => {
    this.detachPort(source);
  };

  protected processBatchTask = (task: BatchTask, source: MessageEventSource, event: MessageEvent) => {
    if(!USE_BATCHING) {
      return;
    }

    const newEvent: MessageEvent = {data: event.data, source: event.source, currentTarget: event.currentTarget} as any;
    task.payload.forEach((task) => {
      // @ts-ignore
      newEvent.data = task;
      this.onMessage(newEvent);
    });
  };

  protected processLockTask = async(task: LockTask, source: MessageEventSource, event: MessageEvent) => {
    const id = task.payload;
    if(this.requestedLocks.has(id)) {
      return;
    }

    this.requestedLocks.set(id, source);
    const onGone = () => {
      this.processCloseTask(undefined, source, undefined);
      this.requestedLocks.delete(id);
    };

    if(!(await SuperMessagePort.isLockRequested(id))) {
      onGone();
      return;
    }

    navigator.locks.request(id, onGone);
  };

  private static async isLockRequested(name: string) {
    const deadline = Date.now() + LOCK_REQUEST_WAIT;
    for(let delay = 50; ; delay = Math.min(delay * 2, 1000)) {
      // * no word of the origin's locks: asked for at once, as the page has asked for it before telling it
      const {held, pending} = await navigator.locks.query().catch((): LockManagerSnapshot => ({held: [{name}], pending: []}));
      if(held?.some((lock) => lock.name === name) || pending?.some((lock) => lock.name === name)) {
        return true;
      }

      if(Date.now() >= deadline) {
        return false;
      }

      await pause(delay);
    }
  }

  protected processInvokeTask = async(task: InvokeTask, source: MessageEventSource, event: MessageEvent) => {
    const id = task.id;
    const innerTask = task.payload;

    const resultTaskPayload: ResultTask['payload'] | undefined = !innerTask.void ? {taskId: id} : undefined;
    const resultTask = resultTaskPayload ? this.createTask('result', resultTaskPayload) : undefined;
    const ackTask = innerTask.withAck ? this.createTask('ack', {
      taskId: id,
      cached: true
    }) : undefined;

    let isPromise: boolean;

    try {
      const listeners = this.listeners[innerTask.type];
      if(!listeners?.size) {
        throw new Error('no listener');
      }

      const listener = listeners.values().next().value;

      // @ts-ignore
      let result = this.invokeListenerCallback(innerTask.type, listener, innerTask.payload, source, event);
      if(innerTask.void || !resultTask || !resultTaskPayload) {
        return;
      }

      isPromise = result instanceof Promise;

      if(ackTask) {
        const cached = !isPromise;
        ackTask.payload.cached = cached;
        if(cached) ackTask.payload.result = result;
        this.pushTask(ackTask, source);

        if(cached) {
          return;
        }
      }

      if(isPromise) {
        result = await result;
      }

      if(result instanceof SuperMessagePort.TransferableResult) {
        resultTask.transfer = result.transferables;
        result = result.value;
      }

      resultTaskPayload.result = result;
    } catch(error) {
      this.log.error('worker task error:', error, describeTask(task));
      if(innerTask.void || !resultTask || !resultTaskPayload) {
        return;
      }

      if(ackTask && ackTask.payload.cached) {
        ackTask.payload.error = error;
        this.pushTask(ackTask, source);
        return;
      }

      resultTaskPayload.error = error;
    }

    this.pushTask(resultTask, source);
  };

  protected createTask<T extends Task['type'], K extends Task = Parameters<TaskMap[T]>[0]>(type: T, payload: K['payload'], transfer?: Transferable[]): K {
    return {
      type,
      payload,
      id: this.getNextTaskId(),
      transfer
    } as K;
  }

  protected createInvokeTask(type: string, payload: any, withAck?: boolean, _void?: boolean, transfer?: Transferable[]): InvokeTask {
    return this.createTask('invoke', {
      type,
      payload,
      withAck,
      void: _void
    }, transfer);
  }

  protected pushTask(task: Task, port?: SendPort) {
    let tasks = this.pending.get(port);
    if(!tasks) {
      this.pending.set(port, tasks = []);
    }

    tasks.push(task);
    this.releasePending();
  }

  public getNextTaskId() {
    return this.taskId++;
  }

  public invokeVoid<T extends keyof Send>(type: T, payload: Parameters<Send[T]>[0], port?: SendPort, transfer?: Transferable[]) {
    const task = this.createInvokeTask(type as string, payload, undefined, true, transfer);
    this.pushTask(task, port);
  }

  // subclasses whose UI->worker methods aren't part of Send (both bundles share one <false> instance) route through these instead of per-class @ts-ignore wrappers
  protected invokeVoidAs<M extends Listeners, T extends keyof M>(type: T, payload: Parameters<M[T]>[0], port?: SendPort, transfer?: Transferable[]) {
    this.invokeVoid(type as any, payload as any, port, transfer);
  }

  protected invokeAs<M extends Listeners, T extends keyof M>(type: T, payload: Parameters<M[T]>[0], port?: SendPort, transfer?: Transferable[]): Promise<Awaited<ReturnType<M[T]>>> {
    return this.invoke(type as any, payload as any, false, port, transfer) as any;
  }

  protected invokeExceptSourceAsyncAs<M extends Listeners, T extends keyof M>(type: T, payload: Parameters<M[T]>[0], source?: SendPort) {
    return this.invokeExceptSourceAsync(type as any, payload as any, source);
  }

  public invoke<T extends keyof Send>(type: T, payload: Parameters<Send[T]>[0], withAck?: false, port?: SendPort, transfer?: Transferable[], timeout?: number): Promise<Awaited<ReturnType<Send[T]>>>;
  public invoke<T extends keyof Send>(type: T, payload: Parameters<Send[T]>[0], withAck?: true, port?: SendPort, transfer?: Transferable[], timeout?: number): Promise<AckedResult<Awaited<ReturnType<Send[T]>>>>;
  public invoke<T extends keyof Send>(type: T, payload: Parameters<Send[T]>[0], withAck?: boolean, port?: SendPort, transfer?: Transferable[], timeout?: number) {
    this.debug && this.log.debug('start', type, payload);

    const task = this.createInvokeTask(type as string, payload, withAck, undefined, transfer);
    const promise = new Promise<Awaited<ReturnType<Send[T]>>>((resolve, reject) => {
      this.awaiting[task.id] = {
        ...getInvokeTaskName(type as string, payload),
        resolve,
        reject,
        port,
        createdAt: Date.now()
      };
      this.pushTask(task, port);
    });

    if(timeout) {
      const deferred = this.awaiting[task.id];
      const timeoutId = setTimeout(() => {
        if(this.awaiting[task.id] !== deferred) {
          return;
        }

        delete this.awaiting[task.id];
        deferred.reject(makeError('TIMEOUT'));
      }, timeout);
      promise.then(
        () => clearTimeout(timeoutId),
        () => clearTimeout(timeoutId)
      );
    }

    if(IS_WORKER) {
      const clearLogInterval = () => {
        clearInterval(interval);
      };
      promise.then(clearLogInterval, clearLogInterval);

      const interval = ctx.setInterval(() => {
        this.log.error('task still has no result', describeTask(task), port);
      }, IS_WORKER ? 60e3 : 5e3);
    } else if(false) {
      const startTime = Date.now();
      promise.finally(() => {
        const elapsedTime = Date.now() - startTime;
        if(elapsedTime >= TIMEOUT) {
          this.log.error(`task was processing ${Date.now() - startTime}ms`, describeTask(task), port);
        }/*  else {
          clearTimeout(timeout);
        } */
      });

      const TIMEOUT = 10;
    }

    return promise;
  }

  public invokeExceptSource<T extends keyof Send>(type: T, payload: Parameters<Send[T]>[0], source?: SendPort) {
    const ports = this.sendPorts.slice();
    indexOfAndSplice(ports, source);

    ports.forEach((target) => {
      this.invokeVoid(type, payload, target);
    });
  }

  public async invokeExceptSourceAsync<T extends keyof Send>(type: T, payload: Parameters<Send[T]>[0], source?: SendPort) {
    const ports = this.sendPorts.slice();
    indexOfAndSplice(ports, source);

    await Promise.all(ports.map((target) => this.invoke(type, payload, undefined, target).catch((err: ApiError) => {
      if(err?.type !== 'PORT_DISCONNECTED') {
        throw err;
      }
    })));
  }
}

namespace SuperMessagePort {
  export type TransferableResultValue<T> = T extends MaybePromise<TransferableResult<infer U>> ? U : T;

  export class TransferableResult<T> {
    constructor(public value: T, public transferables: Transferable[]) { }
  };
}

export default SuperMessagePort;
