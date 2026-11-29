import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { webkit } from "playwright-core";

test("WebKit receipt browsing, allocations and responsive layout", async (t) => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    server: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "fictional-receipts",
      enforce: "pre",
      transform(source, id) {
        if (!id.endsWith("/src/demo.ts")) return;
        return source.replace('title: "Flan con Dulce de Leche", amount: 1200, memberIDs: []',
          'title: "Flan con Dulce de Leche", amount: 1200, memberIDs: ["m-maya"]')
          .replace('    ...["m-harris", "m-maya"].map((paidBy, index)', `
            ...Array.from({length: 18}, (_, i) => ({
              ...airbnb, id: "market-" + i, title: "Market receipt " + i, groupID: gBA.id,
              paidBy: "m-harris", bill: {...tortoniBill, closed: false}, amount: 4400,
              splits: itemSplit(tortoniBill, "m-harris"), createdAt: "2025-01-01T00:00:00Z",
            })),
    ...["m-harris", "m-maya"].map((paidBy, index)`);
      },
    }],
  });
  await server.listen();
  t.after(() => server.close());
  const origin = server.resolvedUrls.local[0];
  const browser = await webkit.launch();
  t.after(() => browser.close());
  const proof = process.env.RECEIPTS_PROOF_DIR;
  for (const width of [1280, 768, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 800 },
      ...(proof && width === 1280 ? { recordVideo: { dir: proof, size: { width, height: 800 } } } : {}),
    });
    await context.route("**/*", route => new URL(route.request().url()).origin === new URL(origin).origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.on("pageerror", e => console.error(e));
    page.on("console", msg => { if (msg.type() === "error") console.error(msg.text()); });
    page.setDefaultTimeout(5000);
    await page.goto(origin + "g/grp-ba-trip?demo=1&tab=receipts&receipt=e-ba-donjulio");
    const pane = page.locator(".receipts-list-pane");
    const search = pane.getByRole("searchbox");
    const next = pane.getByRole("button", {name: "Next"});
    const detail = page.locator(".receipts-detail-pane");
    await detail.getByRole("heading", {name: "Don Julio Parrilla"}).waitFor();
    await page.waitForFunction(() => document.querySelector(".photo-viewport img")?.naturalWidth > 0);
    await search.scrollIntoViewIfNeeded();
    const bounds = await pane.boundingBox();
    assert.ok(bounds.y + bounds.height <= 801, JSON.stringify(bounds));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const rows = pane.locator(".receipts-list-scroll");
    const pageY = await page.evaluate(() => scrollY);
    assert.ok(await rows.evaluate(el => { el.scrollTop = el.scrollHeight; return el.scrollTop > 0; }));
    assert.equal(await page.evaluate(() => scrollY), pageY);
    assert.ok(await next.isEnabled());
    await next.focus();
    await page.keyboard.press("Enter");
    assert.match(await pane.innerText(), /Page 2 of 3/);
    await search.fill("Uber to Obelisco");
    assert.equal(await pane.locator(".receipt-list-item").count(), 2);
    await detail.getByText(/Individual item assignments were not recorded/).waitFor();
    await search.fill("Market receipt 17");
    await detail.getByText("None attached").waitFor();
    await search.fill("nothing matches");
    await pane.getByText("No matching receipts.").waitFor();
    await search.fill("Don Julio");
    await detail.locator(".photo-viewport img").waitFor();
    const item = title => detail.locator(".claim-item").filter({has: page.getByText(title, {exact:true})});
    assert.match(await item("3x Catena Malbec Glasses").innerText(), /Shared[\s\S]*\$30\.67[\s\S]*\$15\.33/);
    assert.match(await item("Flan con Dulce de Leche").innerText(), /Sole[\s\S]*\$15\.33/);
    assert.match(await item("Grilled Sweetbreads (Mollejas)").innerText(), /Unassigned/);
    assert.match(await detail.locator(".receipts-total-foot").innerText(), /Unassigned[\s\S]*\$30\.67[\s\S]*\$184\.00/);
    if (proof && width === 1280) {
      await search.fill("");
      await pane.getByRole("button", {name: /Don Julio/}).click();
      await detail.scrollIntoViewIfNeeded();
      await detail.locator(".photo-stage").scrollIntoViewIfNeeded();
      await page.screenshot({ path: proof + "/receipt.png" });
      await page.waitForTimeout(1100);
      await item("3x Catena Malbec Glasses").scrollIntoViewIfNeeded();
      await page.waitForTimeout(1100);
      await detail.locator(".receipts-total-foot").scrollIntoViewIfNeeded();
      await page.waitForTimeout(1100);
    }
    await context.close();
  }
});
