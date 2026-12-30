import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { ports } from "./ports";

// S03, against the production build. `/api` is forwarded to the test API, as the proxy does when deployed.
const built = `http://localhost:${ports.builtWeb}`;

const publicRoutes = [
  "/",
  "/login",
  "/signup",
  "/movies",
  "/series",
  "/anime",
  "/search",
  "/credits",
  "/privacy",
  "/no-such-page",
];
const userRoutes = ["/onboarding", "/discover", "/settings", "/library", "/notifications", "/activity", "/parties"];

let visitor = 0;

/** Forwards the API and collects what must stay empty. */
async function watch(page: Page) {
  const address = `203.0.113.${(test.info().project.name === "phone" ? 100 : 10) + visitor++}`;
  const problems: string[] = [];
  const foreign: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    // The unknown URL answers 404 on purpose.
    if (message.type() === "error" && !message.location().url.includes("/no-such-page"))
      problems.push(message.text());
  });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      /^https?:/.test(url.protocol) &&
      url.hostname !== "localhost" &&
      url.hostname !== "image.tmdb.org"
    )
      foreign.push(url.href);
  });
  await page.route(`${built}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    try {
      const response = await route.fetch({
        url: `http://127.0.0.1:${ports.api}${url.pathname}${url.search}`,
        headers: {
          ...(await request.allHeaders()),
          origin: `http://localhost:${ports.devWeb}`,
          "x-real-ip": address,
        },
      });
      await route.fulfill({ response });
    } catch (error) {
      // Leaving a page, or ending a test, abandons its catalogue requests.
      if (!/Test ended|closed|disposed|Route is already handled/.test(String(error))) throw error;
    }
  });
  return { problems, foreign };
}

async function open(page: Page, path: string) {
  const response = await page.goto(`${built}${path}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
  );
  return response;
}

async function signUp(page: Page) {
  await open(page, "/signup");
  await page.getByLabel("Name").fill("Sam");
  await page
    .getByLabel("Email")
    .fill(`s03-${Date.now()}-${test.info().project.name}-${visitor}@example.test`);
  await page.getByLabel("Password").fill("correct-horse-battery");
  await page.getByLabel("Password").press("Enter");
  await expect(page).toHaveURL(`${built}/onboarding`);
}

/** Screens the rendered design gate cannot reach: run with `EVIDENCE=1` to save them. */
async function evidence(page: Page, name: string) {
  if (!process.env.EVIDENCE) return;
  const file = `contact-app-${name.slice(1)}-${test.info().project.name}.png`;
  await page.screenshot({
    path: `docs/design-system/evidence/rendered/${file}`,
    animations: "disabled",
  });
}

/** Tabs through the whole page: every control is reached and shows where focus is. */
async function keyboard(page: Page, path: string) {
  const expected = await page.evaluate(() => {
    let n = 0;
    for (const el of document.querySelectorAll<HTMLElement>(
      "a[href], button, input, select, textarea, [tabindex]",
    )) {
      if (
        el.tabIndex >= 0 &&
        el.checkVisibility({ visibilityProperty: true }) &&
        !el.matches("[data-base-ui-focus-guard]") &&
        // Tab enters a radio group once, on the chosen one; arrows do the rest.
        !el.matches("input[type=radio]:not(:checked)")
      )
        el.dataset.tab = String(n++);
    }
    (document.activeElement as HTMLElement | null)?.blur();
    return n;
  });
  const reached = new Set<string>();
  for (let i = 0; i < expected + 5 && reached.size < expected; i++) {
    await page.keyboard.press("Tab");
    const focus = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const style = getComputedStyle(el);
      return {
        id: el.dataset.tab,
        text: (el.textContent || el.getAttribute("aria-label") || el.id).trim(),
        visible:
          (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 2) ||
          style.boxShadow !== "none",
      };
    });
    if (i === 0) expect(focus.text, `${path}: first stop`).toBe("Skip to content");
    if (focus.id === undefined) continue;
    expect(focus.visible, `${path}: no visible focus on "${focus.text}"`).toBe(true);
    reached.add(focus.id);
  }
  expect(reached.size, `${path}: controls reached by Tab`).toBe(expected);
}

async function axe(page: Page, path: string, skip: string[] = []) {
  const results = await new AxeBuilder({ page }).disableRules(skip).analyze();
  expect(results.violations.map((v) => `${path} ${v.id}: ${v.nodes[0]?.target}`)).toEqual([]);
}

test("S03.1 every route passes axe and works by keyboard with visible focus and a skip link", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  for (const path of publicRoutes) {
    await open(page, path);
    await axe(page, path);
    await keyboard(page, path);
  }
  await signUp(page);
  for (const path of userRoutes) {
    await open(page, path);
    await axe(page, path);
    await evidence(page, path);
    await keyboard(page, path);
  }
  await open(page, "/no-such-page");
  await evidence(page, "/not-found");
  await open(page, "/settings");
  await page.getByRole("link", { name: "Skip to content" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();

  if (test.info().project.name === "desktop") {
    await page.getByRole("button", { name: "Your account" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Profile" })).toBeVisible();
    // Contrast measured during the fade-in is not the contrast anyone reads.
    await page.evaluate(() =>
      Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
    );
    await evidence(page, "/account-menu");
    // An open menu is portalled outside the landmarks, which is all `region` would report.
    await axe(page, "account menu", ["region"]);
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${built}/login`);
  }
});

test("S03.2 no horizontal scroll at 320 px and tap targets are at least 44 px", async ({
  page,
}) => {
  test.skip(test.info().project.name !== "phone", "phone rule");
  test.setTimeout(120_000);
  await watch(page);
  const check = async (path: string) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, path);
    const found = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      small: [
        ...document.querySelectorAll<HTMLElement>(
          "a[href], button, input, select, textarea, [role=button]",
        ),
      ]
        .filter(
          (el) =>
            el.checkVisibility({ visibilityProperty: true }) &&
            !el.matches("[data-base-ui-focus-guard], a[href='#main'], [aria-hidden=true]"),
        )
        // A checkbox or radio is tapped through its label.
        .map((el) => (el.matches("input[type=checkbox], input[type=radio]") ? (el.closest("label") ?? el) : el))
        .map((el) => ({
          box: el.getBoundingClientRect(),
          name: el.textContent || el.getAttribute("aria-label") || el.id,
        }))
        .filter(({ box }) => box.width > 1 && (box.width < 43.5 || box.height < 43.5))
        .map(({ box, name }) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`),
    }));
    expect(found.width, `${path}: page width`).toBeLessThanOrEqual(320);
    expect(found.small, `${path}: small targets`).toEqual([]);
  };
  for (const path of publicRoutes) await check(path);
  await page.setViewportSize({ width: 390, height: 844 });
  await signUp(page);
  for (const path of userRoutes) await check(path);
});

test("S03.3 no third-party requests, no CSP violations, and a fresh nonce on every page", async ({
  page,
}) => {
  const { problems, foreign } = await watch(page);
  await page.addInitScript(() => {
    addEventListener("securitypolicyviolation", (event) => {
      const { violatedDirective, blockedURI } = event as SecurityPolicyViolationEvent;
      console.error(`CSP ${violatedDirective} ${blockedURI}`);
    });
  });
  const nonces = new Set<string>();
  const check = async (path: string) => {
    const headers = (await open(page, path))?.headers() ?? {};
    const nonce = headers["content-security-policy"]?.match(/'nonce-([^']+)'/)?.[1];
    expect(nonce, `${path}: nonce`).toBeTruthy();
    nonces.add(nonce as string);
    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["content-security-policy"]).toContain(
      "img-src 'self' https://image.tmdb.org data: blob:",
    );
    expect(headers["content-security-policy"]).toContain("connect-src 'self'");
    expect(headers["permissions-policy"]).toContain("display-capture=(self)");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["cache-control"]).toBe("private, no-store");
  };
  for (const path of publicRoutes) await check(path);
  await signUp(page);
  for (const path of userRoutes) await check(path);
  expect(nonces.size).toBe(publicRoutes.length + userRoutes.length);
  expect(foreign).toEqual([]);
  expect(problems).toEqual([]);
});

test("S03.4 reduced motion is respected", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await watch(page);
  await open(page, "/");
  const moving = await page.evaluate(
    () =>
      [...document.querySelectorAll("*")].filter((el) => {
        const style = getComputedStyle(el);
        return (
          style.animationName !== "none" ||
          style.transitionDuration
            .split(",")
            .some((d) => Number.parseFloat(d) > 0 && style.transitionProperty !== "none")
        );
      }).length,
  );
  expect(moving).toBe(0);
});

test("S03.4 and W7 the production build has no devtools and no hosted fonts", async () => {
  const root = "apps/web/.output/public";
  const files = (await readdir(root, { recursive: true })).filter((file) =>
    /\.(js|css)$/.test(file),
  );
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const source = await readFile(join(root, file), "utf8");
    expect(source, file).not.toMatch(
      /TanStackRouterDevtools|TanStackRouterPanel|ReactQueryDevtools|fonts\.(googleapis|gstatic)\.com/,
    );
  }
});

test("S03.5 /credits has the TMDB notice and a logo smaller than ours; an unknown URL is 404", async ({
  page,
}) => {
  await watch(page);
  await open(page, "/credits");
  const main = page.getByRole("main");
  await expect(
    main.getByText(
      "This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.",
      { exact: true },
    ),
  ).toBeVisible();
  const ours = await page.getByRole("banner").locator("svg").first().boundingBox();
  for (const logo of await page.getByRole("img", { name: /TMDB/ }).all()) {
    await expect
      .poll(() => logo.evaluate((img) => (img as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    expect((await logo.boundingBox())?.height).toBeLessThan(ours?.height ?? 0);
  }
  const missing = await open(page, "/no-such-page");
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This page does not exist" })).toBeVisible();
});

test("W8 the landing page has no gradients, glow or playback controls", async ({ page }) => {
  await watch(page);
  await open(page, "/");
  expect(
    await page.evaluate(
      () =>
        [...document.querySelectorAll("*")].filter((el) =>
          getComputedStyle(el).backgroundImage.includes("gradient"),
        ).length,
    ),
  ).toBe(0);
  await expect(page.locator(".lucide-play, .lucide-circle-play")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /\bplay\b/i })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /\bplay\b/i })).toHaveCount(0);
});
