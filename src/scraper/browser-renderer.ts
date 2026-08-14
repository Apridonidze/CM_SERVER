import { chromium, type Browser, type Page } from "playwright";
import type { HttpResponse } from "./types.js";
import { assertPublicHttpUrl } from "./urlSafety.js";

const DEFAULT_WAIT_MS = 2_000;
const MAX_SCROLL_STEPS = 12;
const MAX_INTERACTIVE_CLICKS = 6;
const MAX_BROWSER_CONTEXTS = 2;

let browserPromise: Promise<Browser> | undefined;
let activeContexts = 0;
const contextWaiters: Array<() => void> = [];

async function acquireContextSlot(): Promise<void> {
  if (activeContexts >= MAX_BROWSER_CONTEXTS) {
    await new Promise<void>((resolve) => contextWaiters.push(resolve));
  }
  activeContexts += 1;
}

function releaseContextSlot(): void {
  activeContexts -= 1;
  contextWaiters.shift()?.();
}

function getBrowser(): Promise<Browser> {
  browserPromise ??= chromium.launch({ headless: true }).catch((error: unknown) => {
    browserPromise = undefined;
    throw error;
  });
  return browserPromise;
}

async function settle(page: Page, waitMs: number): Promise<void> {
  await page.waitForLoadState("domcontentloaded");
  await page.waitForLoadState("networkidle", { timeout: Math.max(3_000, waitMs) }).catch(() => undefined);
  await page.waitForTimeout(waitMs);
}

async function selectEnglishLanguage(page: Page, waitMs: number): Promise<void> {
  const control = page.locator(
    'a, button, [role="button"], [role="menuitem"], select option',
  ).filter({ hasText: /^(?:EN|English)$/i }).first();

  if (await control.count() === 0) return;

  await control.click({ timeout: 2_000 }).catch(() => undefined);
  await settle(page, waitMs).catch(() => undefined);
}

async function revealInteractiveContent(page: Page, waitMs: number): Promise<string[]> {
  const snapshots: string[] = [];

  const tabs = page.locator('[role="tab"]');
  const tabCount = Math.min(await tabs.count(), MAX_INTERACTIVE_CLICKS);
  for (let index = 0; index < tabCount; index += 1) {
    await tabs.nth(index).click({ timeout: 1_500 }).catch(() => undefined);
    await page.waitForTimeout(250);
    snapshots.push(await page.locator("body").innerText().catch(() => ""));
  }

  const moreControls = page.locator('button, [role="button"], a').filter({
    hasText: /^(?:load more|show more|view more|read more|see more)$/i,
  });
  const moreCount = Math.min(await moreControls.count(), MAX_INTERACTIVE_CLICKS);
  for (let index = 0; index < moreCount; index += 1) {
    await moreControls.nth(index).click({ timeout: 1_500 }).catch(() => undefined);
    await page.waitForTimeout(350);
  }

  await page.evaluate(async (maxSteps) => {
    for (let step = 1; step <= maxSteps; step += 1) {
      const height = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      window.scrollTo(0, Math.min(height, (height / maxSteps) * step));
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    window.scrollTo(0, document.body.scrollHeight);
  }, MAX_SCROLL_STEPS);
  await page.waitForTimeout(waitMs);

  return snapshots.filter(Boolean);
}

export interface BrowserRenderOptions {
  timeout: number;
  waitMs?: number;
}

export async function renderPage(url: URL, options: BrowserRenderOptions): Promise<HttpResponse> {
  await assertPublicHttpUrl(url);
  await acquireContextSlot();
  const browser = await getBrowser();
  let context;

  try {
    context = await browser.newContext({
      userAgent: "ProductScraper/1.0 (+browser-renderer)",
      locale: "en-US",
    });
    const page = await context.newPage();

    await page.route("**/*", async (route) => {
      const resourceType = route.request().resourceType();
      if (["font", "image", "media"].includes(resourceType)) {
        await route.abort();
        return;
      }
      try {
        await assertPublicHttpUrl(route.request().url());
        await route.continue();
      } catch {
        await route.abort();
      }
    });

    const response = await page.goto(url.toString(), {
      waitUntil: "domcontentloaded",
      timeout: options.timeout,
    });
    const waitMs = options.waitMs ?? DEFAULT_WAIT_MS;

    await settle(page, waitMs);
    await selectEnglishLanguage(page, waitMs);
    const snapshots = await revealInteractiveContent(page, waitMs);

    if (snapshots.length > 0) {
      await page.evaluate((capturedText) => {
        const container = document.createElement("section");
        container.setAttribute("data-scraper-captured", "interactive-content");
        container.textContent = capturedText.join("\n");
        document.body.append(container);
      }, snapshots);
    }

    const html = await page.content();
    const headers = await response?.allHeaders() ?? {};

    return {
      statusCode: response?.status() ?? 200,
      finalUrl: page.url(),
      html,
      headers,
    };
  } finally {
    await context?.close();
    releaseContextSlot();
  }
}

export async function closeBrowserRenderer(): Promise<void> {
  const browser = await browserPromise?.catch(() => undefined);
  browserPromise = undefined;
  await browser?.close();
}
