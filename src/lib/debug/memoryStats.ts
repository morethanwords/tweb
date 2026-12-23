// Workers import this module directly, so keep it free of app dependencies.
export type ThreadMemoryStats = {
  thread: string,
  // Chrome exposes `performance.memory` to windows only, so worker reports usually have no heap reading.
  jsHeap?: number,
  jsHeapTotal?: number,
  // Keys ending in `Bytes` are rendered as MB by the report
  details?: Record<string, number>,
  events?: MemoryEvent[]
};

export type MemoryEvent = {
  t: number,
  thread?: string,
  name: string,
  value: number,
  details?: Record<string, number>
};

export function readThreadMemory(
  thread: string,
  details?: Record<string, number>,
  events?: MemoryEvent[]
): ThreadMemoryStats {
  const memory = (performance as any).memory;
  return {
    thread,
    jsHeap: memory?.usedJSHeapSize,
    jsHeapTotal: memory?.totalJSHeapSize,
    details,
    events
  };
}

// Never drained by readers: a SharedWorker answers every tab, and each must see all records
export function createPeakRecorder(name: string, {min, step = 1.25, keep = 16}: {min: number, step?: number, keep?: number}) {
  const events: MemoryEvent[] = [];
  let next = min;
  return {
    events,
    observe(value: number, details?: () => Record<string, number>) {
      if(value < next) {
        return;
      }

      events.push({t: Date.now(), name, value, details: details?.()});
      if(events.length > keep) {
        events.shift();
      }

      next = value * step;
    },
    reset() {
      next = min;
    }
  };
}

export function canvasBytes(canvas: {width?: number, height?: number}) {
  return (canvas?.width || 0) * (canvas?.height || 0) * 4;
}

export function sumCanvasBytes(canvases: Iterable<{width?: number, height?: number}>) {
  let bytes = 0;
  for(const canvas of canvases) {
    bytes += canvasBytes(canvas);
  }

  return bytes;
}

export function formatBytes(bytes: number) {
  return (bytes / 1048576).toFixed(1) + ' MB';
}

// Resolves to a placeholder instead of rejecting. The caller's label wins: a pool's members all call themselves 'lottie'
export function withMemoryStatsTimeout(
  promise: Promise<ThreadMemoryStats>,
  thread: string,
  timeout = 3000
): Promise<ThreadMemoryStats> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise.then(
      (stats) => ({...stats, thread}),
      () => ({thread, details: {error: 1}} as ThreadMemoryStats)
    ),
    new Promise<ThreadMemoryStats>((resolve) => {
      timer = setTimeout(() => resolve({thread: thread + ' (no answer)'}), timeout);
    })
  ]).finally(() => clearTimeout(timer));
}
