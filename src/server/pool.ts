import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';

interface Job {
  id: number;
  ids: Int32Array;
  resolve: (v: Float32Array) => void;
  reject: (e: Error) => void;
}

/**
 * A pool of worker threads, each with its own copy of the name model. `run` is the `runner` option of NameModel, so
 * the windows of one long text, or the cells of a big spreadsheet, are read in parallel on all cores.
 */
export class InferencePool {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly queue: Job[] = [];
  private readonly active = new Map<number, Job>();
  private next = 1;
  private closed = false;
  readonly size: number;

  /**
   * @param bytes the model container
   * @param workerFile path or URL of the compiled worker script (worker.mjs, or worker.ts when running under tsx)
   */
  constructor(bytes: Uint8Array, workerFile: string | URL, size = Math.max(1, Math.min(availableParallelism(), 8))) {
    this.size = size;
    const isTs = String(workerFile).endsWith('.ts');
    for (let k = 0; k < size; k++) {
      const w = new Worker(workerFile, { workerData: { bytes }, execArgv: isTs ? ['--import', import.meta.resolve('tsx')] : [] });
      w.on('message', (m: { id: number; logits: Float32Array }) => {
        const job = this.active.get(m.id);
        this.active.delete(m.id);
        job?.resolve(m.logits);
        this.idle.push(w);
        this.pump();
      });
      w.on('error', (e: Error) => this.fail(e));
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  readonly run = (ids: Int32Array): Promise<Float32Array> =>
    new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('The inference pool is closed'));
      this.queue.push({ id: this.next++, ids, resolve, reject });
      this.pump();
    });

  private pump() {
    while (this.queue.length && this.idle.length) {
      const job = this.queue.shift()!;
      const w = this.idle.shift()!;
      this.active.set(job.id, job);
      w.postMessage({ id: job.id, ids: job.ids });
    }
  }

  private fail(e: Error) {
    for (const job of [...this.queue, ...this.active.values()]) job.reject(e);
    this.queue.length = 0;
    this.active.clear();
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all(this.workers.map((w) => w.terminate()));
  }
}
