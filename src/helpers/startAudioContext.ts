import withTimeout from '@helpers/schedulers/withTimeout';

// Autoplay restrictions can leave AudioContext.resume() pending indefinitely.
const RESUME_TIMEOUT = 1000;

export default async function startAudioContext(context: AudioContext, timeout = RESUME_TIMEOUT) {
  if(context.state !== 'running') {
    await withTimeout(context.resume(), timeout);
  }

  if(context.state !== 'running') {
    throw new Error(`AudioContext is ${context.state}`);
  }
}
