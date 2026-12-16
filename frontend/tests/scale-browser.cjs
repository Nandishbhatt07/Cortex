// Run through check_browsing.py only. The account and server are disposable.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:" + Number(process.argv[2]);
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1360, height: 920 },
      reducedMotion: "reduce",
    });
    const auth = await ctx.request.post(base + "/api/auth/login", {
      data: { username: "bench", password: process.env.CORTEX_TEST_PASSWORD },
    });
    assert.ok(auth.ok());
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    const calls = [],
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      const path = new URL(r.url()).pathname;
      if (r.status() >= 400) errors.push([path, r.status()]);
      if (path.startsWith("/api/")) calls.push(path);
    });
    const btn = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
    await page.goto(base);
    await btn("Open Memory 000001").waitFor();
    assert.equal(
      calls.some((p) => /\/(notes|catalog|links|browse)$/.test(p)),
      false,
    );
    const tasks = page.locator(".tasks");
    await tasks.getByText("Practice 20", { exact: true }).waitFor();
    await tasks.getByText("Next").click();
    await tasks.getByText("Practice 220", { exact: true }).waitFor();
    await page.getByLabel("Complete Practice 220", { exact: true }).click();
    await tasks.getByText("Practice 220", { exact: true }).waitFor({ state: "hidden" });
    const taskSource = await ctx.request.get(base + calls.find((p) => p.endsWith("/notes/220")));
    assert.ok((await taskSource.json()).body.endsWith("- [x] Practice 220"));
    console.log("Completed a task from the second journal page");
    await btn(/^Library/).click();
    const entries = page.locator(".entries article");
    await btn("Open Memory 000220").waitFor();
    assert.equal(await entries.count(), 40);
    await btn("Next").click();
    await btn("Open Memory 000040").waitFor();
    assert.equal(await entries.count(), 40);
    await btn("Previous").click();
    await btn("Open Memory 000220").waitFor();
    await page.getByLabel("Sort items").selectOption("alpha");
    await btn("Open Memory 000040").waitFor();
    await btn("Next").click();
    await btn("Open Memory 000041").waitFor();
    await btn("Pin Memory 000041").click();
    await btn("Unpin Memory 000041").waitFor();
    await btn(/^Pinned/).click();
    await btn("Open Memory 000041").click();
    const body = page.locator("dialog .writing textarea");
    await body.waitFor().catch(async (err) => {
      console.error(
        calls,
        errors,
        await page
          .locator("body")
          .innerText()
          .then((t) => t.slice(-420)),
      );
      throw err;
    });
    const original = await body.inputValue();
    assert.equal(original, "Reading notes on graphs and storage. ".repeat(32));
    const filter = page.getByLabel("Filter link targets");
    await filter.fill("Memory 010000");
    await page.getByRole("option", { name: /Memory 010000/ }).waitFor({ state: "attached" });
    await page.getByLabel("Link to item").selectOption("10000");
    await page.locator(".linkPicker button").click();
    await btn("Remove link to Memory 010000").waitFor();
    await body.fill(original + "End of long note");
    await btn("Save item").click();
    await btn("Open Memory 000041").click();
    assert.equal(await body.inputValue(), original + "End of long note");
    await btn("Remove link to Memory 010000").waitFor();
    await btn("Close dialog").click();
    await btn("Unpin Memory 000041").click();
    await page.getByText("No pins yet").waitFor();
    assert.ok(!calls.some((p) => p.endsWith("/notes")));
    assert.deepEqual(errors, []);
    console.log(
      "Verified 10,000 memories: navigation, sort, pin, full edit, remote link and removal of last pin",
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
