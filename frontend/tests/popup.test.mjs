import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const file = (name) => readFileSync(new URL("../../extension/" + name, import.meta.url), "utf8");
const manifest = JSON.parse(file("manifest.json"));
const html = file(manifest.action.default_popup);

async function popup(t, tab) {
  const { window } = new JSDOM(html);
  const created = [];
  Object.assign(globalThis, {
    window,
    document: window.document,
    chrome: {
      tabs: {
        query: async (query) => {
          assert.deepEqual(query, { active: true, currentWindow: true });
          return [tab];
        },
        create: async (data) => created.push(data),
      },
    },
  });
  t.after(() => {
    window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.chrome;
  });
  const script = document.querySelector("script[type=module]").getAttribute("src");
  await import(
    new URL("../../extension/" + script + "?case=" + encodeURIComponent(t.name), import.meta.url)
  );
  return { button: document.querySelector("button"), created };
}

test("the popup opens a review tab only after user action", async (t) => {
  assert.deepEqual(manifest.permissions, ["activeTab"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  const tab = { url: "https://example.org/?a=1&b=2#test", title: "<b>Example</b>" };
  const { button, created } = await popup(t, tab);
  assert.equal(button.disabled, false);
  assert.equal(document.querySelector("strong").textContent, tab.title);
  assert.equal(document.querySelector("strong b"), null);
  assert.equal(created.length, 0);
  button.click();
  assert.equal(created.length, 1);
  const destination = new URL(created[0].url);
  assert.equal(destination.origin, "http://127.0.0.1:8030");
  assert.equal(destination.search, "");
  assert.equal(new URLSearchParams(destination.hash.slice("#capture?".length)).get("url"), tab.url);
});

test("restricted browser pages leave capture disabled", async (t) => {
  const { button, created } = await popup(t, { url: "chrome://settings/" });
  assert.equal(button.disabled, true);
  button.click();
  assert.deepEqual(created, []);
});
