import { Worker } from 'node:worker_threads';

const WORKER_URL = new URL('./worker.js', import.meta.url);

export function createBotPool({ size = 2, logger, taskTimeoutMs = 5000, maxQueue = 100 } = {}) {
  const poolSize = Math.max(1, Math.min(4, size));
  const workers = [];
  const queue = [];
  const tasks = new Map();
  const queueLimit = Math.max(1, maxQueue);

  let nextId = 1;
  let started = false;
  let closed = false;

  function spawnWorker() {
    const worker = new Worker(WORKER_URL);
    const state = { worker, currentId: null, dead: false };

    worker.on('message', (message) => {
      if (state.dead) return;
      const task = tasks.get(message?.id);
      if (!task || task.state !== state) return;

      finishTask(task, message.error ?? null, message.result);
    });

    worker.on('error', (error) => {
      handleWorkerFailure(state, error);
    });

    worker.on('exit', (code) => {
      if (state.dead) return;
      if (closed) {
        state.dead = true;
        return;
      }
      handleWorkerFailure(
        state,
        new Error(`Le worker de bots s'est arrêté avec le code ${code}.`)
      );
    });

    workers.push(state);
    return state;
  }

  function ensureStarted() {
    if (started) return;
    started = true;
    for (let index = 0; index < poolSize; index += 1) {
      spawnWorker();
    }
  }

  function finishTask(task, error, result) {
    clearTimeout(task.timer);
    tasks.delete(task.id);
    if (task.state) task.state.currentId = null;

    if (error) {
      task.reject(new Error(error.message ?? 'Échec du moteur de bots.'));
    } else {
      task.resolve(result);
    }

    dispatch();
  }

  function handleWorkerFailure(state, error) {
    if (state.dead) return;
    state.dead = true;

    if (!closed) {
      logger?.error('Worker de bots en échec', error);
    }

    const task = state.currentId !== null ? tasks.get(state.currentId) : null;
    if (task) {
      const stillCurrent = task.state === state;
      task.state = null;
      finishTask(task, { message: error?.message ?? 'Worker indisponible.' });
      if (!stillCurrent) {
        // La tache a déjà ete terminée par un autre chemin.
      }
    }

    try {
      state.worker.terminate();
    } catch {
      // Le worker est peut-être déjà terminé.
    }

    const index = workers.indexOf(state);
    if (index !== -1) workers.splice(index, 1);

    if (!closed) {
      spawnWorker();
      dispatch();
    }
  }

  function dispatch() {
    if (closed) return;

    while (queue.length > 0) {
      const state = workers.find((candidate) => !candidate.dead && candidate.currentId === null);
      if (!state) break;

      const task = queue.shift();
      if (task.cancelled) continue;

      task.state = state;
      state.currentId = task.id;

      state.worker.postMessage({
        id: task.id,
        task: task.task
      });
    }
  }

  function run(task, { timeoutMs } = {}) {
    if (closed) {
      return Promise.reject(new Error('Le pool de bots est ferme.'));
    }

    ensureStarted();

    if (queue.length >= queueLimit) {
      return Promise.reject(new Error('Le pool de bots est sature.'));
    }

    return new Promise((resolve, reject) => {
      const id = nextId;
      nextId += 1;
      const timeout = timeoutMs ?? taskTimeoutMs;

      const entry = {
        id,
        task,
        resolve,
        reject,
        state: null,
        timer: setTimeout(() => {
          if (entry.cancelled) return;
          entry.cancelled = true;
          if (!entry.state) {
            const index = queue.indexOf(entry);
            if (index !== -1) queue.splice(index, 1);
            tasks.delete(id);
            reject(new Error('Le moteur de bots a depasse le temps imparti.'));
            return;
          }
          const state = entry.state;
          entry.state = null;
          finishTask(entry, { message: 'Le moteur de bots a depasse le temps imparti.' });
          handleWorkerFailure(state, new Error('Délai du moteur de bots depasse.'));
        }, timeout),
        timeoutMs: timeout
      };
      entry.timer.unref?.();

      tasks.set(id, entry);
      queue.push(entry);
      dispatch();
    });
  }

  async function close() {
    if (closed) return;
    closed = true;

    const pendingTasks = [...tasks.values()];
    queue.length = 0;

    for (const task of pendingTasks) {
      clearTimeout(task.timer);
      task.cancelled = true;
      task.reject(new Error('Le pool de bots est ferme.'));
    }
    tasks.clear();

    await Promise.allSettled(workers.map((state) => state.worker.terminate()));
    workers.length = 0;
  }

  return {
    run,
    close,
    stats() {
      return {
        size: workers.length,
        poolSize,
        queueLength: queue.length,
        active: [...tasks.values()].filter((task) => task.state).length,
        pending: tasks.size
      };
    },
    get size() {
      return workers.length;
    }
  };
}