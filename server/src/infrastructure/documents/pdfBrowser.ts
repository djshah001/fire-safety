import { mkdir, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import puppeteer, { type Browser, type Page } from "puppeteer";
import { AppError } from "../../core/errors/appError.js";
import { env } from "../../config/env.js";

const PDF_PROFILE_PREFIX = "fire-safety-pdf-";
const pdfUserDataDir = path.join(
  os.tmpdir(),
  `${PDF_PROFILE_PREFIX}${process.pid}-${env.COMPANY_PROFILE_KEY}`,
);

let browserPromise: Promise<Browser> | undefined;
let active = 0;
let idleTimer: NodeJS.Timeout | undefined;
let startupCleanupDone = false;
const waiting: Array<{ ready: () => void; timer: NodeJS.Timeout }> = [];

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Remove stale Puppeteer temp profiles left behind by crashed processes. */
export async function cleanupStalePdfUserDataDirs(): Promise<number> {
  let removed = 0;
  const tmpRoot = os.tmpdir();
  const entries = await readdir(tmpRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(PDF_PROFILE_PREFIX)) continue;
    const suffix = entry.name.slice(PDF_PROFILE_PREFIX.length);
    const pidText = suffix.split("-")[0] ?? "";
    const pid = Number(pidText);
    if (pid === process.pid || !isPidAlive(pid)) {
      await rm(path.join(tmpRoot, entry.name), { recursive: true, force: true }).catch(() => undefined);
      removed++;
    }
  }
  startupCleanupDone = true;
  return removed;
}

async function acquire() {
  if (active < env.PDF_RENDER_CONCURRENCY) {
    active++;
    return;
  }
  if (waiting.length >= 8)
    throw new AppError(
      "PDF_RENDER_BUSY",
      "PDF generation is busy. Try again shortly.",
      503,
    );
  await new Promise<void>((resolve, reject) => {
    const entry = {
      ready: resolve,
      timer: setTimeout(() => {
        const index = waiting.indexOf(entry);
        if (index >= 0) waiting.splice(index, 1);
        reject(
          new AppError(
            "PDF_RENDER_BUSY",
            "PDF generation is busy. Try again shortly.",
            503,
          ),
        );
      }, env.PDF_RENDER_TIMEOUT_MS),
    };
    waiting.push(entry);
  });
}

function release() {
  const next = waiting.shift();
  if (next) {
    clearTimeout(next.timer);
    next.ready();
  } else active--;
  if (active === 0) {
    // Do not keep CLI seeds/tests alive or leave idle Chrome processes behind.
    idleTimer = setTimeout(() => {
      void closePdfBrowser();
    }, 5_000);
    idleTimer.unref();
  }
}

async function browser() {
  if (browserPromise) {
    try {
      const existing = await browserPromise;
      if (existing && existing.connected === false) {
        browserPromise = undefined;
      }
    } catch {
      browserPromise = undefined;
    }
  }

  if (!browserPromise) {
    if (!startupCleanupDone) {
      await cleanupStalePdfUserDataDirs();
    }
    await mkdir(pdfUserDataDir, { recursive: true });
    const launched = puppeteer.launch({
      headless: true,
      userDataDir: pdfUserDataDir,
      timeout: env.PDF_RENDER_TIMEOUT_MS,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage", // Writes shared memory to /tmp instead of /dev/shm
        "--disable-gpu", // Avoids hardware acceleration overhead on headless servers
        "--no-first-run",
      ],
      ...(env.PUPPETEER_EXECUTABLE_PATH
        ? { executablePath: env.PUPPETEER_EXECUTABLE_PATH }
        : {}),
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    browserPromise = launched;
    try {
      const instance = await launched;
      instance.once("disconnected", () => {
        if (browserPromise === launched) browserPromise = undefined;
      });
    } catch {
      if (browserPromise === launched) browserPromise = undefined;
      throw new AppError(
        "PDF_BROWSER_UNAVAILABLE",
        "PDF generation is unavailable. Configure the server Chrome installation and retry.",
        503,
      );
    }
  }
  return browserPromise;
}

export async function closePdfBrowser() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = undefined;
  }
  const pending = browserPromise;
  browserPromise = undefined;
  const instance = await pending?.catch(() => undefined);
  if (instance) {
    await Promise.resolve(instance.close()).catch(() => {
      try {
        instance.process?.()?.kill("SIGKILL");
      } catch {
        // Ignore if already exited
      }
    });
  }
  await rm(pdfUserDataDir, { recursive: true, force: true }).catch(() => undefined);
}

export async function printPdf(
  html: string,
  footer: string,
  options?: {
    hasFooterBanner?: boolean;
    format?: "A4" | "A5";
    margin?: { top?: string; right?: string; bottom?: string; left?: string };
  },
) {
  await acquire();
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = undefined;
  }
  try {
    const instance = await browser();
    // Each request gets a fresh isolated context; never reuse authentication/cookies.
    const context = await instance.createBrowserContext();
    let page: Page | null = null;
    try {
      page = await context.newPage();
      page.setDefaultTimeout(env.PDF_RENDER_TIMEOUT_MS);
      page.setDefaultNavigationTimeout(env.PDF_RENDER_TIMEOUT_MS);
      await page.setJavaScriptEnabled(false);
      await page.setRequestInterception(true);
      page.on("request", (request) => {
        const allowed =
          request.url().startsWith("data:image/png;base64,") ||
          request.url().startsWith("data:image/jpeg;base64,") ||
          request.url().startsWith("data:image/webp;base64,");
        void (allowed ? request.continue() : request.abort()).catch(
          () => undefined,
        );
      });
      await page.setContent(html, {
        waitUntil: "load",
        timeout: env.PDF_RENDER_TIMEOUT_MS,
      });
      const isA5 = options?.format === "A5";
      return Buffer.from(
        await page.pdf({
          format: options?.format ?? "A4",
          printBackground: true,
          preferCSSPageSize: true,
          margin: {
            top: options?.margin?.top ?? (isA5 ? "7mm" : "8mm"),
            right: options?.margin?.right ?? (isA5 ? "7mm" : "8mm"),
            bottom:
              options?.margin?.bottom ??
              (options?.hasFooterBanner
                ? isA5
                  ? "22mm"
                  : "28mm"
                : isA5
                  ? "12mm"
                  : "14mm"),
            left: options?.margin?.left ?? (isA5 ? "7mm" : "8mm"),
          },
          displayHeaderFooter: true,
          headerTemplate: "<span></span>",
          footerTemplate: footer,
          timeout: env.PDF_RENDER_TIMEOUT_MS,
        }),
      );
    } finally {
      try {
        await context.close();
      } catch {
        // Ignore context disposal failures if the browser connection already dropped
      }
    }
  } catch (err: any) {
    if (
      err?.name === "ConnectionClosedError" ||
      err?.message?.includes("Connection closed") ||
      err?.message?.includes("Target closed")
    ) {
      void closePdfBrowser().catch(() => undefined);
    }
    throw err;
  } finally {
    release();
  }
}
