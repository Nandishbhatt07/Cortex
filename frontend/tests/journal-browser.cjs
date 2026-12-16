// Optional local smoke test. Run from the project root with the app on port 8030.
const { chromium } = require("playwright");
const fs = require("node:fs");
fs.mkdirSync(".local/ui-test", { recursive: true });
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:8030";
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1360, height: 920 },
      reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.warn(e.message);
    });
    page.on("response", (r) => {
      if (r.status() >= 400 && !(r.status() === 401 && r.url().endsWith("/me")))
        errors.push(r.url() + " " + r.status());
    });
    const shot = async (name) => {
      await page.mouse.move(0, 0);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(180);
      await page.screenshot({ path: ".local/ui-test/" + name + ".png", animations: "disabled" });
      const widths = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        window.innerWidth,
      ]);
      console.log(name, ...widths);
      assert.ok(widths[0] <= widths[1] + 1);
    };
    const btn = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
    const hide = () => btn("Close dialog").click();
    const resize = (width, height) => page.setViewportSize({ width, height });
    await page.goto(base, { waitUntil: "networkidle" });
    await btn("Explore a sample library").waitFor();
    await shot("cover");
    await resize(390, 844);
    await shot("phone-signin");
    await resize(1360, 920);
    await btn("Explore a sample library").click();
    await page.getByRole("button", { name: "Open Graph traversal" }).waitFor();
    await shot("today");
    await btn("Focus writing").click();
    await page.getByRole("dialog").getByLabel("Quick note").fill("Read about scheduling today");
    await page.getByText("4 words").waitFor();
    await shot("focus");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const field = page.getByLabel("Quick note", { exact: true });
    assert.equal(await field.inputValue(), "Read about scheduling today");
    await field.fill("");
    await btn("Pin Graph traversal").click();
    await btn("Unpin Graph traversal").waitFor();
    await page.reload({ waitUntil: "networkidle" });
    await btn("Unpin Graph traversal").waitFor();
    await shot("pinned");
    await btn("Open Graph traversal").click();
    await page.locator(".writing").waitFor();
    await shot("editor");
    await btn("Focus").click();
    await shot("editor-focus");
    await btn("Exit focus").click();
    await hide();
    await btn(/^Pinned/).click();
    await page.locator(".entries article").first().waitFor();
    assert.equal(await page.locator(".entries article").count(), 1);
    await btn("Unpin Graph traversal").click();
    await page.getByText("No pins yet").waitFor();
    await btn("Browse library").click();
    await shot("library");
    await btn("Grid view").click();
    await shot("grid");
    await btn("List view").click();
    await btn("Connections for Graph traversal").click();
    await page.locator(".mapFocus").waitFor();
    await shot("graph");
    await btn("Ask Cortex").click();
    await shot("ask");
    await hide();
    await btn("Conversations").click();
    await page.getByText("My notes", { exact: true }).first().waitFor();
    await shot("chat");
    await hide();
    await btn("Today").click();
    await resize(768, 950);
    await shot("tablet");
    await resize(390, 844);
    await shot("phone");
    await btn("Open sidebar").click();
    await shot("drawer");
    await btn(/^Library/).click();
    await shot("phone-library");
    await btn("Open Graph traversal").click();
    await shot("phone-editor");
    await hide();
    await resize(320, 660);
    await shot("small");
    await btn("Open sidebar").click();
    await btn("Today").click();
    await shot("small-today");
    await btn("Open sidebar").click();
    await btn("Conversations").click();
    await shot("small-chat");
    await hide();
    await resize(1440, 900);
    await btn("Add item").click();
    await page.getByPlaceholder("Give this idea a name").fill("Browser smoke test");
    await page.getByLabel("Notes", { exact: true }).fill("A temporary entry about algorithms");
    await btn("Save item").click();
    await btn("Open Browser smoke test").waitFor();
    await page.keyboard.press("Control+k");
    const search = page.getByLabel("Search library");
    assert.ok(await search.evaluate((el) => el === document.activeElement));
    await search.fill("algorithms");
    await page.locator(".entries").getByText("Browser smoke test", { exact: true }).waitFor();
    await shot("results");
    await page.keyboard.press("Escape");
    await btn("Open Browser smoke test").click();
    page.once("dialog", (dialog) => dialog.accept());
    await btn("Delete item").click();
    await btn("Open Browser smoke test").waitFor({ state: "hidden" });
    await ctx.request.post(base + "/api/auth/logout");
    assert.deepEqual(errors, []);
    console.log("Journal browser checks passed");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
