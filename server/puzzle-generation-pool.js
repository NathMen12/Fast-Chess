import { Worker } from 'node:worker_threads';

const WORKER_URL = new URL('./puzzle-generation-worker.js', import.meta.url);

export function createPuzzleGenerationPool({ logger } = {}) {
  let worker = null;
  let closed = false;
  let nextId = 1;
  const tasks = new Map();

  function ensureWorker() {
    if (worker && !worker.dead) return worker;
    const created = new Worker(WORKER_URL);
    const state = { worker: created, dead: false, currentId: null };
    created.on('message', (message) => {
      if (state.dead) return;
      const task = tasks.get(message?.id);
      if (!task) return;
      tasks.delete(message.id);
      state.currentId = null;
      clearTimeout(task.timer);
      if (message.error) {
        task.reject(new Error(message.error.message ?? 'Erreur du generateur de problemes.'));
      } else {
        task.resolve(message.result ?? { candidates: [] });
      }
    });
    const fail = (error) => {
      if (state.dead) return;
      state.dead = true;
      logger?.error('Worker de generation en echec', error);
      if (state.currentId !== null) {
        const task = tasks.get(state.currentId);
        if (task) {
          tasks.delete(state.currentId);
          clearTimeout(task.timer);
          task.reject(error instanceof Error ? error : new Error('Worker indisponible.'));
        }
        state.currentId = null;
      }
      try {
        created.terminate();
      } catch {
        // Worker deja arrete.
      }
      if (worker === state) worker = null;
    };
    created.on('error', fail);
    created.on('exit', (code) => {
      if (!closed && code !== 0) fail(new Error(`Le worker de generation s'est arrete avec le code ${code}.`));
    });
    worker = state;
    return state;
  }

  function run(task, { timeoutMs = 8000 } = {}) {
    if (closed) return Promise.reject(new Error('Le pool de generation est ferme.'));
    const state = ensureWorker();
    if (state.currentId !== null) {
      const busy = new Error('Generateur occupe.');
      busy.code = 'puzzle_generator_busy';
      return Promise.reject(busy);
    }

    const id = nextId;
    nextId += 1;
    state.currentId = id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!tasks.has(id)) return;
        tasks.delete(id);
        state.currentId = null;
        reject(new Error('Le generateur de problemes a depasse le temps imparti.'));
        state.dead = true;
        try {
          state.worker.terminate();
        } catch {
          // Worker deja arrete.
        }
        if (worker === state) worker = null;
      }, Math.max(250, timeoutMs));
      tasks.set(id, { resolve, reject, timer });
      state.worker.postMessage({ id, task });
    });
  }

  async function close() {
    closed = true;
    for (const task of tasks.values()) {
      clearTimeout(task.timer);
      task.reject(new Error('Le pool de generation est ferme.'));
    }
    tasks.clear();
    if (worker) {
      try {
        await worker.worker.terminate();
      } catch {
        // Worker deja arrete.
      }
      worker = null;
    }
  }

  return {
    run,
    close,
    stats() {
      return {
        busy: Boolean(worker && !worker.dead && worker.currentId !== null),
        pending: tasks.size,
        queueLength: 0
      };
    }
  };
}
