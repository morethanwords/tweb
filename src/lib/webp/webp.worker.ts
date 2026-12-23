import {webp2png} from '@lib/webp/webp';
import type {ConvertWebPTask} from '@lib/webp/webpWorkerController';

const ctx = self as any as DedicatedWorkerGlobalScope;
const tasks: ConvertWebPTask[] = [];

function finishTask() {
  processTasks();
}

function processTasks() {
  const task = tasks.shift();
  if(!task) return;

  switch(task.type) {
    case 'convertWebp': {
      const {fileName, bytes} = task.payload;

      let convertedBytes: Uint8Array;
      try {
        convertedBytes = webp2png(bytes).bytes;
      } catch(err) {
        console.error('Convert webp2png error:', err, 'payload:', task.payload);
      }

      ctx.postMessage({
        type: 'convertWebp',
        payload: {
          fileName,
          bytes: convertedBytes
        }
      });

      finishTask();

      break;
    }

    default:
      finishTask();
  }
}

function scheduleTask(task: ConvertWebPTask) {
  tasks.push(task);
  processTasks();
}

ctx.addEventListener('message', (event) => {
  scheduleTask(event.data);
});
