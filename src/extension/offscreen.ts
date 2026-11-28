import type { EngineReply, EngineRequest, Wire, WorkerBody, WorkerReply, Boot } from './protocol.js';

/**
 * The engine page. It starts a worker that holds the detector, the name model and the token map,
 * and relays requests from the service worker to it. An offscreen page can use only chrome.runtime,
 * so it reads and writes no browser storage: the service worker sends the settings, the decrypted client
 * list and the saved token map along when the engine starts, and keeps the token map after each reply.
 */

const worker = new Worker(chrome.runtime.getURL('engine-worker.js'));
let nextId = 1;
const waiting = new Map<number, (r: EngineReply) => void>();
worker.onmessage = (ev: MessageEvent<WorkerReply>) => {
  waiting.get(ev.data.id)?.(ev.data.reply);
  waiting.delete(ev.data.id);
};
worker.onerror = (ev) => {
  for (const done of waiting.values()) done({ ok: false, error: `The engine stopped: ${ev.message}` });
  waiting.clear();
};

function send(req: WorkerBody): Promise<EngineReply> {
  return new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    worker.postMessage({ ...req, id });
  });
}

let started: Promise<EngineReply> | null = null;

async function handle(req: EngineRequest, boot?: Boot): Promise<EngineReply> {
  if (!started) {
    if (!boot) return { ok: false, error: 'The engine is starting.', needBoot: true };
    started = send({ op: 'init', modelUrl: boot.modelUrl, vault: boot.vault, ...boot.cfg });
  }
  const init = await started;
  if (!init.ok) {
    started = null;
    return init;
  }
  if (req.op === 'reload') return boot ? send({ op: 'config', ...boot.cfg }) : { ok: false, error: 'No settings were sent.', needBoot: true };
  return send(req);
}

chrome.runtime.onMessage.addListener((msg: Wire<EngineRequest>, _sender, sendResponse) => {
  if (msg?.cw !== 'relay' || !msg.req) return false;
  handle(msg.req, msg.boot).then(sendResponse, (e: Error) => sendResponse({ ok: false, error: e.message }));
  return true;
});
