// Requires Playwright WebKit, Google Chrome, and Poppler (pdftotext).
// Optionally pass SPLIT_EXPORT_ORIGIN to check the deployed public demo.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright-core";
import { createServer } from "vite";

let origin = process.env.SPLIT_EXPORT_ORIGIN;
let server;

before(async () => {
  if (origin) {
    origin = new URL(origin).origin;
    return;
  }
  server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    server: { host: "127.0.0.1", port: 0, hmr: false },
  });
  await server.listen();
  origin = server.resolvedUrls.local[0].replace(/\/$/, "");
});

after(async () => server?.close());

for (const [name, launch, touch] of [
  ["WebKit touch", () => webkit.launch(), true],
  ["Chrome desktop", () => chromium.launch({ channel: "chrome" }), false],
]) {
  test(`${name} exports a readable report from Group actions`, async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage({
        locale: "en-US",
        acceptDownloads: true,
        viewport: touch ? { width: 402, height: 874 } : { width: 1280, height: 900 },
        isMobile: touch,
        hasTouch: touch,
      });
      page.setDefaultTimeout(8_000);
      // The fictional demo and PDF generation need only same-origin assets.
      await page.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await page.addInitScript(() => {
        window.print = () => document.documentElement.setAttribute("data-qa-printed", "");
      });
      await page.goto(`${origin}/g/grp-ba-trip?demo=1`);
      const activate = (element) => touch ? element.tap() : element.click();
      await activate(page.locator(".group-actions summary"));
      const link = page.getByRole("link", { name: "Export PDF", exact: true });
      const bounds = await link.boundingBox();
      await activate(link);
      await page.waitForURL("**/g/grp-ba-trip/summary");
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width,
        "The entire Export PDF link should be on screen");
      await page.getByRole("heading", { name: "Buenos Aires Trip" }).waitFor();

      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 15_000 }),
        activate(page.getByRole("button", { name: "Download PDF", exact: true })),
      ]);
      assert.equal(download.suggestedFilename(), "Buenos Aires Trip – Expense summary – Group.pdf");
      const path = await download.path();
      assert.equal((await readFile(path)).subarray(0, 5).toString(), "%PDF-");
      const report = execFileSync("pdftotext", ["-layout", path, "-"], { encoding: "utf8" });
      assert.match(report, /Buenos Aires Trip/);
      assert.match(report, /Payments recorded/);
      assert.match(report, /Palermo Airbnb.*\$1,094\.60/);

      await activate(page.getByRole("button", { name: "Personal", exact: true }));
      await page.locator(".sum-for").waitFor();
      await activate(page.getByRole("button", { name: "Detailed ledger", exact: true }));
      await page.locator(".sum-kicker").filter({ hasText: "Detailed ledger" }).waitFor();
      await activate(page.getByText("Customize report", { exact: true }));
      const titles = page.locator(".sum-entry-title b");
      assert.equal(await page.getByLabel("Sort by").inputValue(), "share");
      assert.equal(await page.getByRole("combobox", { name: "Show" }).inputValue(), "mine");
      assert.equal(await titles.first().innerText(), "Flights to Buenos Aires");
      await page.getByRole("combobox", { name: "Show" }).selectOption("all");
      await page.locator(".sum-head").getByText(/All transactions.*Your share, highest first/).waitFor();
      await page.getByLabel("Sort by").selectOption("total");
      await page.locator(".sum-head").getByText(/All transactions.*Total cost, highest first/).waitFor();
      assert.equal(await titles.first().innerText(), "Palermo Airbnb");
      const [personal] = await Promise.all([
        page.waitForEvent("download", { timeout: 15_000 }),
        activate(page.getByRole("button", { name: "Download PDF", exact: true })),
      ]);
      const ledger = execFileSync("pdftotext", ["-layout", await personal.path(), "-"], { encoding: "utf8" });
      assert.match(ledger, /All transactions.*Total cost, highest first/);
      assert.match(ledger, /Palermo Airbnb[\s\S]*Your share \$252\.60[\s\S]*Flights to Buenos Aires/);

      await activate(page.getByRole("button", { name: "Print", exact: true }));
      assert.equal(await page.locator("html").getAttribute("data-qa-printed"), "");
    } finally {
      await browser.close();
    }
  });
}
