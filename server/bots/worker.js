import { parentPort } from 'node:worker_threads';
import { chooseBotMove } from './engine.js';

if (!parentPort) {
  throw new Error('Le worker de bots doit être execute dans un worker thread.');
}

parentPort.on('message', (message) => {
  const { id, task } = message ?? {};

  try {
    const result = chooseBotMove(task ?? {});
    parentPort.postMessage({ id, result });
  } catch (error) {
    parentPort.postMessage({
      id,
      error: {
        message: error?.message ?? 'Erreur inconnue du moteur de bots.',
        stack: error?.stack ?? null
      }
    });
  }
});