// Run both commands in the same ADE project:
// npm run dev --prefix web -- --host 127.0.0.1 --port 4179 --strictPort
// node web/test/group-transactions.browser.mjs http://127.0.0.1:4179
// Pass the production origin after deployment. --baseline verifies the old
// behavior at 371c27cd without requiring controls introduced by the hotfix.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const [origin = "http://127.0.0.1:4179", mode] = process.argv.slice(2);
assert.ok(mode === undefined || mode === "--baseline", "Expected --baseline or no mode");
const baseline = mode === "--baseline";
const group = "/g/grp-ba-trip";
const detail = ':is([aria-label="Expense details"], dialog.ledger-sheet[open])';
const rowOpener = ":is(.ledger-entry-link, .ledger-row-open)";
const filters = 'button[aria-controls="transaction-filters"]';
const transactionSearch = 'input[aria-label="Search transactions"]';
const count = '.ledger-filter-foot [role="status"]';
const activeFilters = '[aria-label="Transaction filters"]';
const ledger = ".group-ledger";
const fixtureQuery = { demo: "1", tab: "transactions" };
const viewports = [
  { name: "desktop", width: "1280", height: "900" },
  { name: "phone", width: "393", height: "852" },
];

// These are rendered titles from the fictional Buenos Aires fixture. The two
// identically titled rides are distinguished by their rendered amounts.
const rows = {
  cleaning: "Rental cleaning fee",
  mayaUber: "Uber to Obelisco ($21.64)",
  harrisUber: "Uber to Obelisco ($18.51)",
  tigre: "Tigre Delta boat excursion",
  payment: "Payment to Harris",
  ferry: "Buquebus Ferry to Colonia",
  cafe: "Café Tortoni Breakfast",
  refund: "Seacat refund: Alex’s seat",
  dinner: "Don Julio Parrilla",
  seats: "Colonia day-trip boat seats",
  tango: "Rojo Tango Show Tickets",
  wine: "Anchoíta Wine Bar",
  firstNight: "First-night dinner",
  airbnb: "Palermo Airbnb",
  van: "Ezeiza Airport Van",
  flights: "Flights to Buenos Aires",
};
const all = Object.values(rows);

function ade(...args) {
  try {
    return execFileSync(process.env.ADE_CLI_PATH || "ade", ["browser", ...args], {
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const firstLine = error.stderr?.trim().split("\n")[0];
    throw new Error(`ADE browser ${args[0]} ${args.slice(3, 5).join(" ")}: ${firstLine || error.message}`, { cause: error });
  }
}

function browserSuite(viewport) {
  let tab;
  let scenario;
  const call = (verb, ...args) => ade(verb, "--tab", tab, ...args);
  const act = (verb, ...args) => call(verb, ...args, "--fast", "--no-observe", "--text");
  const read = (selector) => JSON.parse(call("text", "--selector", selector, "--json"));
  const click = (selector) => act("click", "--selector", selector);
  const clickText = (label) => act("click", "--text-match", label);
  const type = (value) => act("type", value);
  const key = (value) => act("key", value);
  const clear = () => click(".ledger-filter-foot button");

  function navigate(path = group, params = fixtureQuery) {
    const url = new URL(path, origin);
    url.search = new URLSearchParams(params);
    if (tab) {
      call("open", String(url), "--no-panel", "--text");
    } else {
      const output = ade("open", String(url), "--new-tab", "--isolated", "--here", "--no-panel", "--text");
      tab = output.match(/^opened: (tab-\S+)/m)?.[1];
      assert.ok(tab, "ADE must open an isolated browser tab");
    }
    call("emulate", "--width", viewport.width, "--height", viewport.height, "--text");
    call("wait", "--selector", transactionSearch, "--timeout-ms", "10000", "--text");
  }

  function assertLocation(path, filters = {}) {
    const url = new URL(read(ledger).url);
    assert.equal(url.pathname, path);
    assert.deepEqual(Object.fromEntries(url.searchParams), { ...fixtureQuery, ...filters });
  }

  function rowTitles(selector) {
    const { text } = read(selector);
    // The shared table places the date before the title at both widths.
    // The baseline table starts with the title instead.
    const dateColumn = /(?:^|\n\n)\t*[A-Z][a-z]{2} \d{1,2}(?:, \d{4})?\n+(?:\d{4}\n+)?/;
    const blocks = text.search(dateColumn) === 0 ? text.split(dateColumn).filter(Boolean) : text.split(/\n\s*\n/);
    return blocks.map((block) => {
      const title = block.split("\n")[0].trim();
      if (title !== "Uber to Obelisco") return title;
      const amount = block.match(/\$\d+\.\d{2}/)?.[0];
      assert.ok(amount, "The rendered amount must distinguish each Uber row");
      return `${title} (${amount})`;
    }).sort();
  }

  function expectRows(expected, { filtered = true, grouped = false } = {}) {
    if (filtered) {
      assert.equal(read(count).text, `${expected.length} of ${all.length} transactions`);
    } else {
      assert.equal(read(".group-ledger .txn-foot [role=status]").text, `${all.length} transactions`);
      assert.doesNotMatch(read(activeFilters).text, /Clear filters/);
    }
    if (!expected.length) {
      assert.equal(read(".group-ledger :is(.txn-empty, .ledger-rows-empty)").text, "No transactions match these filters.");
      return;
    }
    const actual = grouped
      ? [
          ...rowTitles('[aria-label="During trip"] tbody'),
          ...rowTitles('[aria-label="Post-trip"] tbody'),
        ].sort()
      : rowTitles(".group-ledger tbody");
    assert.deepEqual(actual, [...expected].sort());
  }

  function search(value) {
    act("clear-field", "--selector", transactionSearch);
    click(transactionSearch);
    type(value);
  }

  function choose(field, option, pickerQuery) {
    const label = `Filter by ${field}`;
    click(`#transaction-filters button[aria-label^="${label}:"]`);
    const popup = `[popover][aria-label="${label}"]`;
    if (pickerQuery) {
      click(`${popup} input[type="search"]`);
      type(pickerQuery);
    }
    const options = `${popup} .picker-options`;
    const labels = read(options).text.split("\n").map((line) => line.trim())
      .filter((line) => line && line !== "✓");
    const optionIndex = labels.indexOf(option);
    assert.notEqual(optionIndex, -1, `${option} must be shown in the ${field} picker`);
    click(`${options} > button:nth-of-type(${optionIndex + 1})`);
  }

  // The native Chromium date control has segmented input rather than a
  // text value ADE can fill. Pointer-focus it, then enter month/day/year.
  function enterDate(field, month, day) {
    click(`input[type="date"][name="${field}"]`);
    key("ArrowLeft");
    key("ArrowLeft");
    for (const digit of `${month}${day}2026`) key(digit);
  }

  function check(name, run) {
    scenario = name;
    run();
    console.log(`PASS ${baseline ? "baseline " : ""}${viewport.name} · ${name}`);
  }

  try {
    navigate();
    check("unfiltered fixture", () => expectRows(all, { filtered: false }));
    check("rendered settlement title", () => {
      search(rows.payment);
      expectRows(baseline ? [] : [rows.payment]);
    });

    if (!baseline) {
      check("search title, notes, category, payer, status, and refund context", () => {
        const searches = [
          [" oBeLiScO ", [rows.mayaUber, rows.harrisUber]],
          ["blue-dollar", [rows.van]],
          ["Drinks & Coffee", [rows.cafe, rows.wine]],
          ["Harris, Maya Lin", [rows.airbnb]],
          ["Pending", [rows.tigre]],
          ["of Colonia day-trip boat seats", [rows.refund]],
          ["Seacat refund: Alex’s seat", [rows.refund]],
          ["unmatched-fixture-search", []],
        ];
        for (const [term, expected] of searches) {
          search(term);
          expectRows(expected);
        }
        clear();
        expectRows(all, { filtered: false });
      });

      click(filters);
      check("all payers and split participants", () => {
        const payers = [
          ["Maya Lin", [rows.mayaUber, rows.tigre, rows.cafe, rows.tango, rows.airbnb]],
          ["Harris", [rows.cleaning, rows.harrisUber, rows.refund, rows.dinner,
            rows.seats, rows.firstNight, rows.airbnb, rows.flights]],
          ["Alex Rivera", [rows.payment, rows.ferry, rows.van]],
          ["Sam Patel", [rows.wine]],
          ["Jordan Kim", []],
        ];
        for (const [payer, expected] of payers) {
          choose("payer", payer);
          expectRows(expected);
        }
        choose("payer", "Any payer");
        const participants = [
          ["Harris", all.filter((row) => row !== rows.mayaUber && row !== rows.refund)],
          ["Maya Lin", all.filter((row) => ![rows.harrisUber, rows.payment, rows.refund].includes(row))],
          ["Alex Rivera", [rows.tigre, rows.ferry, rows.cafe, rows.refund, rows.dinner,
            rows.seats, rows.tango, rows.wine, rows.firstNight, rows.airbnb, rows.van]],
          ["Sam Patel", [rows.tigre, rows.cafe, rows.dinner, rows.seats, rows.tango,
            rows.wine, rows.firstNight, rows.airbnb, rows.van]],
          ["Jordan Kim", []],
        ];
        for (const [participant, expected] of participants) {
          choose("participant", participant);
          expectRows(expected);
        }
        choose("participant", "Any participant");
        expectRows(all, { filtered: false });
      });

      check("all fixture categories and empty categories", () => {
        const categories = [
          ["Dining", [rows.dinner, rows.firstNight]],
          ["Flights", [rows.ferry, rows.flights]],
          ["Transport", [rows.mayaUber, rows.harrisUber, rows.refund, rows.seats, rows.van]],
          ["Drinks & Coffee", [rows.cafe, rows.wine]],
          ["Activities", [rows.tango]],
          ["Entertainment", [rows.tigre]],
          ["Groceries", []],
          ["Rent & Utilities", []],
          ["Shopping", []],
          ["Other", []],
        ];
        for (const [category, expected] of categories) {
          choose("category", category, category);
          expectRows(expected);
        }
        choose("category", "All categories", "all categories");
        expectRows(all, { filtered: false });
      });

      check("category matching and retention through refinement and the drawer", () => {
        choose("category", "Lodging", "lodg");
        expectRows([rows.cleaning, rows.airbnb]);
        assertLocation(group, { cat: "Lodging" });
        choose("payer", "Maya Lin");
        expectRows([rows.airbnb]);
        click(filters);
        expectRows([rows.airbnb]);
        const airbnbRow = `[data-entry-id="e-ba-airbnb"] ${rowOpener}`;
        assert.equal(read(airbnbRow).text, rows.airbnb);
        click(airbnbRow);
        assert.equal(read(`${detail} h3`).text, rows.airbnb);
        click(`${detail} button[aria-label="Close"]`);
        expectRows([rows.airbnb]);
        search("rental");
        expectRows([]);
        clear();
        expectRows(all, { filtered: false });
        assertLocation(group);
        click(filters);
      });

      check("all type choices, including settlements and refunds", () => {
        choose("type", "Expense");
        expectRows(all.filter((row) => row !== rows.payment && row !== rows.refund));
        choose("type", "Settlement");
        expectRows([rows.payment]);
        assert.match(read(".group-ledger th.ledger-row-amount").text, /Payment/);
        choose("type", "Refund / credit");
        expectRows([rows.refund]);
        choose("type", "Any type");
        expectRows(all, { filtered: false });
      });

      check("all status choices", () => {
        const statuses = [
          ["Needs claiming", [rows.dinner, rows.cafe]],
          ["Has receipt", [rows.dinner, rows.cafe, rows.mayaUber, rows.harrisUber]],
          ["Recurring", []],
          ["Pending", [rows.tigre]],
          ["Refunds & credits", [rows.refund]],
        ];
        for (const [status, expected] of statuses) {
          choose("status", status);
          expectRows(expected);
        }
        choose("status", "Any status");
        expectRows(all, { filtered: false });
      });

      check("all trip phases and grouped rows", () => {
        choose("trip phase", "Pre-trip");
        expectRows([rows.flights]);
        choose("trip phase", "During trip");
        expectRows(all.filter((row) => ![rows.flights, rows.cleaning, rows.payment, rows.refund].includes(row)));
        choose("trip phase", "Post-trip");
        expectRows([rows.cleaning]);
        choose("trip phase", "All phases");
        expectRows(all, { filtered: false });
        choose("category", "Lodging", "lodg");
        click(".ledger-phase-toggle input");
        expectRows([rows.airbnb, rows.cleaning], { grouped: true });
        clear();
        expectRows(all, { filtered: false });
      });

      check("inclusive dates, invalid range, and reset", () => {
        const startingNov16 = [rows.cleaning, rows.mayaUber, rows.harrisUber, rows.tigre,
          rows.payment, rows.ferry, rows.cafe, rows.refund];
        enterDate("from", "11", "16");
        expectRows(startingNov16);
        enterDate("to", "11", "19");
        expectRows(startingNov16.filter((row) => row !== rows.cleaning));
        clear();
        enterDate("to", "11", "15");
        expectRows(all.filter((row) => !startingNov16.includes(row)));
        enterDate("from", "11", "16");
        assert.equal(read("#transaction-date-error").text, "The end date must be on or after the start date.");
        expectRows([]);
        if (viewport.name === "phone") {
          // The validation message puts Clear filters below the phone fold.
          call("scroll", "--x", String(Number(viewport.width) - 26),
            "--y", String(Number(viewport.height) - 110), "--dy", "420", "--no-observe", "--text");
        }
        clear();
        expectRows(all, { filtered: false });
      });

      check("quick filters and reset with multiple filters active", () => {
        clickText("I’m involved");
        expectRows(all.filter((row) => row !== rows.mayaUber));
        clickText("I owe");
        expectRows([rows.tigre, rows.ferry, rows.cafe, rows.refund, rows.tango, rows.wine, rows.van]);
        clickText("Everyone");
        expectRows(all, { filtered: false });
        clickText("I owe");
        choose("payer", "Maya Lin");
        choose("status", "Pending");
        choose("type", "Expense");
        choose("trip phase", "During trip");
        search("Tigre Delta");
        expectRows([rows.tigre]);
        clear();
        expectRows(all, { filtered: false });
      });

      check("legacy category deep link", () => {
        navigate(group, { ...fixtureQuery, cat: "Hotel" });
        expectRows([rows.cleaning, rows.airbnb]);
        clear();
        expectRows(all, { filtered: false });
        assertLocation(group);
      });
    }

    check("close expense detail back to the filtered list and preserve query", () => {
      const params = { cat: "Lodging", qa: "keep" };
      navigate(`${group}/e/e-ba-airbnb`, { ...fixtureQuery, ...params });
      assert.equal(read(`${detail} h3`).text, rows.airbnb);
      click(`${detail} button[aria-label="Close"]`);
      if (baseline) {
        expectRows(all, { filtered: false });
        assert.equal(new URL(read(ledger).url).search, "?tab=transactions");
      } else {
        expectRows([rows.cleaning, rows.airbnb]);
        assertLocation(group, params);
        click(filters);
        choose("category", "Dining", "dining");
        expectRows([rows.dinner, rows.firstNight]);
        assertLocation(group, { ...params, cat: "Dining" });
        clear();
        expectRows(all, { filtered: false });
        assertLocation(group, { qa: "keep" });
      }
    });

    if (!baseline) {
      check("Analytics perspective survives reload and remains visible in the ledger", () => {
        const url = new URL(group, origin);
        url.search = new URLSearchParams({ demo: "1", tab: "analytics" });
        call("open", String(url), "--no-panel", "--text");
        const viewAs = (name) => `button[aria-label="View as: ${name}"]`;
        const dailyFor = (name) => `button[aria-label="Daily costs for: ${name}"]`;
        call("wait", "--selector", viewAs("Everyone"), "--timeout-ms", "10000", "--text");
        click(viewAs("Everyone"));
        click('[popover][aria-label="View as"] .picker-options > button:nth-of-type(2)');
        assert.match(read(".analytics-stats").text, /Harris’s share[\s\S]*Entries\n14/);
        assert.equal(read(dailyFor("Harris")).text, "Harris");

        click(dailyFor("Harris"));
        click('[popover][aria-label="Daily costs for"] .picker-options > button:nth-of-type(3)');
        assert.match(read(viewAs("Maya Lin")).text, /Maya Lin/);
        assert.equal(new URL(read(viewAs("Maya Lin")).url).searchParams.get("viewAs"), "m-maya");
        call("reload", "--text");
        call("wait", "--selector", viewAs("Maya Lin"), "--timeout-ms", "10000", "--text");
        click(".analytics-drill a[href*='tab=transactions']");
        assertLocation(group, { viewAs: "m-maya" });
        assert.equal(read(count).text, "13 of 16 transactions · Involving Maya Lin");
        assert.ok(!rowTitles(".group-ledger tbody").includes(rows.harrisUber));
        assert.equal(read('.ledger-scopes button:first-child[aria-pressed="false"]').text, "Everyone");
        call("back", "--text");
        assert.match(read(viewAs("Maya Lin")).text, /Maya Lin/);
      });

      check("Overview spending stays signed and links the category through to detail and transactions", () => {
        const url = new URL(group, origin);
        url.search = new URLSearchParams({ demo: "1", tab: "overview" });
        call("open", String(url), "--no-panel", "--text");
        const spend = '[aria-labelledby="overview-spending-title"]';
        const chart = ".overview-stack .personal-spend-center strong";
        const total = `${spend} .personal-spend-list-total strong`;
        call("wait", "--selector", spend, "--timeout-ms", "10000", "--text");
        assert.equal(read(chart).text, read(total).text);
        assert.match(read(spend).text, /15 transactions · all time/);
        assert.doesNotMatch(read(spend).text, /Payment to Harris/);
        assert.match(read(`${spend} li[data-entry-id] .num.pos`).text, /−\$60\.00/);
        assert.match(read(".overview-ledger").text, /Payment to Harris/);
        assert.match(read(`${spend} li[data-entry-id="e-ba-uber-ars"]`).text, /ARS 64,000\.00 native/);

        click('.personal-spend-legend button:has(i[style*="var(--chart-1)"])');
        assert.equal(read("#overview-spending-title").text, "Lodging");
        assert.equal(read(chart).text, read(total).text);
        assert.match(read(spend).text, /2 transactions · all time/);
        click(`${spend} li[data-entry-id="e-ba-airbnb"] a`);
        assert.equal(read(`${detail} h3`).text, rows.airbnb);
        click(`${detail} button[aria-label="Close"]`);
        assert.equal(read("#overview-spending-title").text, "Lodging");
        click(`${spend} a.txn-all`);
        assertLocation(group, { cat: "Lodging" });
        assert.equal(read(count).text, "2 of 16 transactions");
      });

      check("Overview Daily Costs changes leave the group spending perspective in place", () => {
        const url = new URL(group, origin);
        url.search = new URLSearchParams({ demo: "1", tab: "overview", viewAs: "m-alex" });
        call("open", String(url), "--no-panel", "--text");
        const viewAs = (name) => `button[aria-label="View as: ${name}"]`;
        const dailyFor = (name) => `button[aria-label="Daily costs for: ${name}"]`;
        const ledger = ".overview-ledger";
        const lodging = `[aria-labelledby="overview-spending-title"] li[data-entry-id="e-ba-airbnb"] .personal-spend-line .num`;
        call("wait", "--selector", dailyFor("Alex Rivera"), "--timeout-ms", "10000", "--text");
        assert.equal(read(lodging).text, "$252.60");
        assert.match(read(`${ledger} a.txn-all`).text, /View full transactions/);
        assert.match(read(ledger).text, /Payment to Harris/);
        const summary = read(".overview-stack .personal-balance").text;

        click(dailyFor("Alex Rivera"));
        click('[popover][aria-label="Daily costs for"] .picker-options > button:nth-of-type(5)');
        assert.equal(read(dailyFor("Sam Patel")).text, "Sam Patel");
        assert.match(read(viewAs("Alex Rivera")).text, /Alex Rivera/);
        assert.equal(new URL(read(ledger).url).searchParams.get("viewAs"), "m-alex");
        assert.equal(read(lodging).text, "$252.60");
        assert.equal(read(".overview-stack .personal-balance").text, summary);

        click(viewAs("Alex Rivera"));
        click('[popover][aria-label="View as"] .picker-options > button:nth-of-type(2)');
        assert.equal(read(dailyFor("Harris")).text, "Harris");
        click(viewAs("Harris"));
        click('[popover][aria-label="View as"] .picker-options > button:first-child');
        assert.equal(read(dailyFor("Whole group")).text, "Whole group");
        assert.equal(new URL(read(ledger).url).searchParams.get("viewAs"), null);
        assert.equal(read(lodging).text, "$1,094.60");
        assert.equal(read(".overview-stack .personal-balance").text, summary);
      });

      check("direct perspective links validate the current group and keep existing filters", () => {
        navigate(`${group}/e/e-ba-airbnb`, { ...fixtureQuery, cat: "Lodging", viewAs: "m-harris" });
        click(`${detail} button[aria-label="Close"]`);
        assertLocation(group, { cat: "Lodging", viewAs: "m-harris" });
        assert.equal(read(count).text, "2 of 16 transactions · Involving Harris");
        clear();
        expectRows(all, { filtered: false });
        assertLocation(group);
        navigate(group, { ...fixtureQuery, cat: "Lodging", viewAs: "m-harris" });
        click('.ledger-scopes button:first-child[aria-pressed="false"]');
        expectRows([rows.cleaning, rows.airbnb]);
        assertLocation(group, { cat: "Lodging" });
        assert.equal(read('.ledger-scopes button:first-child[aria-pressed="true"]').text, "Everyone");
        for (const invalid of ["h-harris", "demo-user-harris", "m-jordan"]) {
          navigate(group, { ...fixtureQuery, viewAs: invalid });
          expectRows(all, { filtered: false });
        }
      });
    }
  } catch (error) {
    throw new Error(`${viewport.name} · ${scenario ?? "open fixture"}: ${error.message}`, { cause: error });
  } finally {
    if (tab) call("close", "--text");
  }
}

let failures = 0;
for (const viewport of viewports) {
  try {
    browserSuite(viewport);
  } catch (error) {
    console.error(error.message);
    failures++;
  }
}
process.exitCode = failures ? 1 : 0;
