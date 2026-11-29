import assert from "node:assert/strict";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright-core";
import { createServer } from "vite";

const groupPath = "/g/grp-ba-trip";
const extraMembers = ["Avery Reed", "Casey Bell", "Morgan Fox", "Riley Chen", "Taylor Moss", "Cassidy Hart"].map((name, index) => ({
  id: `qa-seat-${index}`, name, userID: null,
}));
let server;
let origin;

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    server: { host: "127.0.0.1", hmr: false },
    plugins: [{
      name: "group-perspective-fixture",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith("/src/demo.ts")) return;
        // Extend only the in-memory demo data. Use the actual group pages and shared picker.
        const declaration = "export function createDemoState()";
        assert.ok(code.includes(declaration), "The demo fixture factory must still be exported");
        return code.replace(declaration, "function createSampleState()") + `
          export function createDemoState() {
            const state = createSampleState();
            if (new URLSearchParams(location.search).has("qaRoster")) {
              const group = state.snapshot.groups.find(group => group.id === "grp-ba-trip");
              group.members.push(...${JSON.stringify(extraMembers)});
            }
            if (new URLSearchParams(location.search).has("qaAmounts")) {
              const entry = { groupID: "grp-ba-trip", kind: "expense", paidBy: "m-alex",
                splitMode: "exact", createdAt: "2026-11-25T12:00:00Z" };
              state.snapshot.entries.push(
                { ...entry, id: "qa-no-rate", title: "Native-only expense", currency: "CAD", amount: 1001,
                  category: "Native-only", splits: [{ memberID: "m-alex", amount: 501 }, { memberID: "m-harris", amount: 500 }] },
                { ...entry, id: "qa-zero-share", title: "Paid without a share", currency: "USD", amount: 501,
                  category: "Zero share", splits: [{ memberID: "m-harris", amount: 501 }] },
              );
            }
            return state;
          }
        `;
      },
    }],
  });
  const listening = once(server.httpServer, "listening");
  server.httpServer.listen(0, "127.0.0.1");
  await listening;
  origin = `http://127.0.0.1:${server.httpServer.address().port}`;
});

after(async () => server?.close());

async function groupPage(browser, touch, large = false, tab = "overview", qaAmounts = false) {
  const context = await browser.newContext({
    locale: "en-US",
    viewport: touch ? { width: 393, height: 852 } : { width: 1280, height: 900 },
    isMobile: touch,
    hasTouch: touch,
  });
  // The demo needs no production Clerk, Worker or rates requests.
  await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(7_000);
  await page.goto(`${origin}${groupPath}?demo=1&tab=${tab}${large ? "&qaRoster=large" : ""}${qaAmounts ? "&qaAmounts=1" : ""}`);
  return page;
}

const viewAs = (page) => page.getByRole("button", { name: /^View as:/ });
const viewOptions = (page) => page.getByRole("group", { name: "View as", exact: true });
const option = (panel, name) => panel.getByRole("button", { name });

async function checkPerspective(page, name, id, lodging) {
  await page.getByRole("button", { name: `View as: ${name}`, exact: true }).waitFor({ timeout: 3_000 });
  assert.equal(new URL(page.url()).searchParams.get("viewAs"), id);
  assert.equal(await viewAs(page).getAttribute("aria-expanded"), "false");
  assert.equal(await viewOptions(page).count(), 0);
  if (lodging) {
    assert.equal(await page.locator('.overview-ledger tr[data-entry-id="e-ba-airbnb"] .ledger-value').innerText(), lodging);
    assert.equal(await page.locator('[aria-labelledby="overview-spending-title"] [data-entry-id="e-ba-airbnb"] .personal-spend-line .num').innerText(), lodging);
  }
}

async function checkPanel(page, panel, touch) {
  assert.equal(await viewAs(page).getAttribute("aria-expanded"), "true");
  const layout = await panel.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const first = element.querySelector("button").getBoundingClientRect();
    return {
      open: element.matches(":popover-open"),
      position: getComputedStyle(element).position,
      visible: rect.top >= 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
      hit: element.contains(document.elementFromPoint(first.x + first.width / 2, first.y + first.height / 2)),
      bottom: innerHeight - rect.bottom,
    };
  });
  assert.equal(layout.open, true);
  assert.equal(layout.position, "fixed");
  assert.ok(layout.visible && layout.hit, "The options must render and receive pointer input");
  if (touch) assert.ok(layout.bottom <= 20, `Expected a bottom sheet, got bottom gap ${layout.bottom}px`);
}

const focused = (locator) => locator.evaluate((element) => element === document.activeElement);

for (const [name, launch] of [
  ["WebKit", () => webkit.launch()],
  ["Google Chrome", () => chromium.launch({ channel: "chrome" })],
]) {
  test(name, async (suite) => {
    const browser = await launch();
    suite.diagnostic(`${name} ${browser.version()}`);
    try {
      for (const touch of [false, true]) {
        const activate = (locator) => touch ? locator.tap() : locator.click();
        for (const large of [false, true]) {
          await suite.test(`${touch ? "touch" : "mouse"} · ${large ? "10-member searchable" : "public sample"} Overview`, async () => {
            const page = await groupPage(browser, touch, large);
            const trigger = viewAs(page);
            const panel = viewOptions(page);
            const search = panel.getByRole("searchbox");
            try {
              await checkPerspective(page, "Everyone", null, "$1,094.60");
              await activate(trigger);
              await checkPanel(page, panel, touch);
              assert.equal(await panel.getByRole("button").count(), large ? 11 : 5);
              if (large) {
                if (touch) await search.tap();
                assert.ok(await focused(search));
                await page.keyboard.type("alex");
                assert.equal(await search.inputValue(), "alex");
                assert.equal(await panel.getByRole("button").count(), 1);
                assert.ok(await focused(search));
              }
              await activate(option(panel, "Alex Rivera"));
              await checkPerspective(page, "Alex Rivera", "m-alex", "$252.60");
              assert.ok(await focused(trigger), "Selection returns focus to the trigger");

              await activate(trigger);
              assert.equal(await option(panel, "Alex Rivera").getAttribute("aria-pressed"), "true");
              if (large) assert.equal(await search.inputValue(), "");
              // A point outside the panel also hits the dimmed page in the phone layout.
              const { y, height } = await panel.boundingBox();
              if (touch) await page.touchscreen.tap(2, y + height / 2);
              else await page.mouse.click(2, y + height / 2);
              await checkPerspective(page, "Alex Rivera", "m-alex", "$252.60");

              await activate(trigger);
              await activate(option(panel, "Everyone"));
              await checkPerspective(page, "Everyone", null, "$1,094.60");
            } finally {
              await page.context().close();
            }
          });
        }
      }

      await suite.test("keyboard, long-list scrolling and Tab dismissal", async () => {
        const page = await groupPage(browser, false, true);
        const trigger = viewAs(page);
        const panel = viewOptions(page);
        const search = panel.getByRole("searchbox");
        try {
          await trigger.focus();
          await page.keyboard.press("ArrowDown");
          assert.ok(await focused(search));
          const options = panel.locator(".picker-options");
          await options.hover();
          await page.mouse.wheel(0, 300);
          await page.waitForFunction(() => document.querySelector('[aria-label="View as"] .picker-options')?.scrollTop > 0);
          assert.equal(await trigger.getAttribute("aria-expanded"), "true");
          await page.keyboard.press("ArrowDown");
          await page.keyboard.press("End");
          assert.ok(await focused(option(panel, "Cassidy Hart")));
          await page.keyboard.press("Escape");
          await checkPerspective(page, "Everyone", null);
          assert.ok(await focused(trigger));

          await page.keyboard.press("Enter");
          await page.keyboard.type("alex");
          await page.keyboard.press("Enter");
          await checkPerspective(page, "Alex Rivera", "m-alex", "$252.60");

          await page.keyboard.press("ArrowUp");
          await page.keyboard.press("Tab");
          assert.ok(await search.evaluateAll((elements) => !elements.includes(document.activeElement)),
            "Tab moves focus away from search");
          // Browsers differ in which buttons are in the Tab order.
          for (let i = 0; i < 12 && await panel.count(); i++) await page.keyboard.press("Tab");
          await checkPerspective(page, "Alex Rivera", "m-alex", "$252.60");

          await trigger.focus();
          await page.keyboard.press("ArrowDown");
          await page.keyboard.type("maya");
          await page.keyboard.press("ArrowDown");
          assert.ok(await focused(option(panel, "Maya Lin")));
          await page.keyboard.press("Enter");
          await checkPerspective(page, "Maya Lin", "m-maya");
        } finally {
          await page.context().close();
        }
      });

      await suite.test("Overview shares, unpriced currency and payment routes on touch", async () => {
        const page = await groupPage(browser, true, false, "overview", true);
        const spending = page.getByRole("region", { name: "All spending", exact: true });
        const chartTotal = page.locator(".overview-stack .personal-spend-center strong");
        try {
          await viewAs(page).tap();
          await option(viewOptions(page), "Alex Rivera").tap();
          await checkPerspective(page, "Alex Rivera", "m-alex", "$252.60");
          const total = page.locator(".personal-spend-list-total strong");
          assert.equal(await total.innerText(), await chartTotal.innerText());
          assert.match(await spending.innerText(), /1 without a rate/);
          assert.match(await spending.locator('[data-entry-id="qa-no-rate"]').innerText(), /CAD 5\.01[\s\S]*Rate unavailable/);
          assert.match(await spending.locator('[data-entry-id="qa-zero-share"]').innerText(), /\$0\.00/);
          assert.equal(await spending.getByText("Payment to Harris").count(), 0);

          await page.getByRole("button", { name: "Native-only Rate unavailable", exact: true }).tap();
          await page.getByRole("heading", { name: "Native-only", exact: true }).waitFor();
          assert.equal(await total.innerText(), "Rate unavailable");
          assert.equal(await chartTotal.innerText(), "Rate unavailable");
          const ledger = page.getByRole("region", { name: "Group transactions", exact: true }).first();
          const payment = ledger.locator('tr[data-entry-id="e-ba-settle-1"]');
          assert.equal(await payment.locator(".ledger-value").innerText(), "$100.00");

          await page.getByRole("link", { name: "View full transactions" }).tap();
          await page.waitForURL(url => url.searchParams.get("tab") === "transactions");
          assert.equal(new URL(page.url()).searchParams.get("viewAs"), "m-alex");
          assert.equal(new URL(page.url()).searchParams.get("cat"), null);
          await page.getByRole("button", { name: "Payment to Harris" }).tap();
          assert.match(await page.getByRole("dialog").innerText(), /100\.00/);
          await page.getByRole("button", { name: "Close", exact: true }).tap();

          const section = page.getByRole("button", { name: /^Group section:/ });
          await section.tap();
          await page.getByRole("group", { name: "Group section", exact: true }).getByRole("button", { name: "Overview" }).tap();
          assert.equal(new URL(page.url()).searchParams.get("viewAs"), "m-alex");
          await page.getByRole("link", { name: "Analytics ›" }).tap();
          await page.waitForURL(url => url.searchParams.get("tab") === "analytics");
          await checkPerspective(page, "Alex Rivera", "m-alex");
          await section.tap();
          await page.getByRole("group", { name: "Group section", exact: true }).getByRole("button", { name: "Overview" }).tap();
          await page.getByRole("link", { name: /Unclaimed receipt items/ }).tap();
          await page.waitForURL(url => url.searchParams.get("tab") === "receipts");
          await page.getByRole("heading", { name: "Receipts", exact: true }).waitFor();
          await page.goBack();
          await page.getByRole("link", { name: "Open money flow" }).tap();
          await page.waitForURL(url => url.searchParams.get("tab") === "settle");
          await page.getByRole("heading", { name: "Money flow · USD" }).waitFor();
        } finally {
          await page.context().close();
        }
      });

      await suite.test("Analytics figures and shared navigation menu", async () => {
        const page = await groupPage(browser, false, false, "analytics");
        const trigger = viewAs(page);
        const panel = viewOptions(page);
        const stats = page.locator(".analytics-stats");
        try {
          assert.match(await stats.innerText(), /Total spend[\s\S]*\$3,401\.61/);
          await trigger.click();
          await option(panel, "Alex Rivera").click();
          await checkPerspective(page, "Alex Rivera", "m-alex");
          assert.match(await stats.innerText(), /Alex Rivera’s share[\s\S]*\$590\.61/);

          await trigger.click();
          await trigger.click();
          await checkPerspective(page, "Alex Rivera", "m-alex");

          const menu = page.getByRole("button", { name: /settings and tools/ });
          await menu.click();
          await page.getByRole("link", { name: /Account & avatar/ }).click();
          await page.waitForURL(`${origin}/you`);
          await page.getByRole("heading", { name: "Account & Preferences" }).waitFor();

          await menu.focus();
          await page.keyboard.press("ArrowDown");
          assert.ok(await focused(page.getByRole("link", { name: /Account & avatar/ })));
          await page.keyboard.press("Escape");
          assert.ok(await focused(menu));
          await page.keyboard.press("Enter");
          await page.keyboard.press("ArrowDown");
          assert.ok(await focused(page.getByRole("link", { name: /AI & CLI/ })));
          await page.keyboard.press("Enter");
          await page.waitForURL(`${origin}/ai`);
          await page.getByRole("heading", { name: "AI & CLI" }).waitFor();
        } finally {
          await page.context().close();
        }
      });
    } finally {
      await browser.close();
    }
  });
}
