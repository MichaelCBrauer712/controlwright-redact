import { availableParallelism } from 'node:os';
import type { OcrProvider } from '../core/types.js';
import { pageImages } from '../pdf/images.js';
import { toPng } from './png.js';

export interface OcrPaths {
  /** Folder that holds eng.traineddata.gz. */
  langPath: string;
  /** The bundled worker script. Left out when running from source, where the package finds its own. */
  workerPath?: string;
  /** Folder, with a trailing slash, that holds the PDF reader's decoders for scanner formats (fax and JPEG 2000 pictures). */
  pdfWasmUrl?: string;
}

interface Scheduler {
  addWorker(w: unknown): string;
  addJob(action: 'recognize', image: Uint8Array): Promise<{ data: { text: string } }>;
  terminate(): Promise<unknown>;
}

const JOB_SECONDS = 180;

/**
 * Reads scanned pages and images with Tesseract (Apache 2.0) running inside this program: a WebAssembly build that needs
 * no network and no outside program. The English data file is bundled. Nothing is cached on disk and nothing is sent anywhere.
 * The reader starts on first use and keeps a few worker threads until `close`.
 */
export class TesseractOcr implements OcrProvider {
  private scheduler: Scheduler | null = null;
  private starting: Promise<Scheduler> | null = null;
  private readonly workers: number;

  constructor(
    private readonly paths: OcrPaths,
    workers?: number,
  ) {
    const env = Number(process.env.CW_OCR_WORKERS);
    this.workers = workers ?? (Number.isInteger(env) && env > 0 ? Math.min(env, 8) : Math.max(1, Math.min(3, availableParallelism() - 1)));
  }

  private async start(): Promise<Scheduler> {
    if (this.scheduler) return this.scheduler;
    this.starting ??= (async () => {
      const { createScheduler, createWorker, OEM } = await import('tesseract.js');
      const sched = createScheduler() as unknown as Scheduler;
      for (let i = 0; i < this.workers; i++) {
        const w = await createWorker('eng', OEM.LSTM_ONLY, {
          langPath: this.paths.langPath,
          ...(this.paths.workerPath ? { workerPath: this.paths.workerPath } : {}),
          cacheMethod: 'none',
          gzip: true,
          workerBlobURL: false,
          logger: () => {},
          errorHandler: () => {},
        });
        sched.addWorker(w);
      }
      this.scheduler = sched;
      return sched;
    })().catch((e) => {
      this.starting = null;
      throw new Error(`The text reader could not start: ${(e as Error)?.message ?? String(e)}`);
    });
    return this.starting;
  }

  private async recognize(image: Uint8Array): Promise<string> {
    const sched = await this.start();
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Reading one page took longer than ${JOB_SECONDS} seconds.`)), JOB_SECONDS * 1000);
      });
      const res = await Promise.race([sched.addJob('recognize', image), timeout]);
      return res.data.text;
    } catch (e) {
      const msg = (e as Error).message;
      if (/took longer/.test(msg)) {
        await this.close();
        throw e;
      }
      throw new Error(`The text reader could not read that picture (${msg}). Use a PNG, JPEG, BMP, GIF, TIFF or WebP file.`);
    } finally {
      clearTimeout(timer);
    }
  }

  async image(data: Uint8Array): Promise<string> {
    return this.recognize(data);
  }

  async pdfPages(data: Uint8Array, pages: number[], password?: string): Promise<Map<number, string>> {
    const found = await pageImages(data, pages, { password, wasmUrl: this.paths.pdfWasmUrl });
    const out = new Map<number, string>();
    await Promise.all(
      [...found].map(async ([page, images]) => {
        const texts = await Promise.all(images.map((img) => this.recognize(toPng(img))));
        const joined = texts.map((t) => t.trim()).filter(Boolean).join('\n\n');
        if (joined) out.set(page, joined);
      }),
    );
    return new Map([...out].sort((a, b) => a[0] - b[0]));
  }

  async close(): Promise<void> {
    const s = this.scheduler;
    this.scheduler = null;
    this.starting = null;
    await s?.terminate().catch(() => {});
  }
}
