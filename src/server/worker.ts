import { parentPort, workerData } from 'node:worker_threads';
import { NameEngine } from '../model/engine.js';

/** One inference worker: holds its own copy of the network and answers window requests. */
const engine = new NameEngine(new Uint8Array((workerData as { bytes: Uint8Array }).bytes));
parentPort!.on('message', (msg: { id: number; ids: Int32Array } | 'close') => {
  if (msg === 'close') {
    process.exit(0);
  }
  const logits = engine.run(msg.ids);
  parentPort!.postMessage({ id: msg.id, logits }, [logits.buffer as ArrayBuffer]);
});
