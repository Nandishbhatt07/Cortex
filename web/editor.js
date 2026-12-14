"use strict";
const $ = id => document.getElementById(id);
const spaces = "/api/workspaces";
const auth = "/api/auth/";
let active = null, items = [], editing = null, session = null;
let view = "All items", tag = "", registering = false, busy = false;
const collection = space => spaces + "/" + space + "/notes";

async function request(path, method = "GET", data) {
  const response = await fetch(path, {
    method, headers: data ? {"Content-Type":"application/json"} : {},
    body: JSON.stringify(data), cache:"no-store"
  });
  if (response.status === 204) return;
  const result = await response.json();
  if (response.status === 401 && path === auth + "me") return null;
  if (response.status === 404 && path === auth + "me") {
    throw new Error("This is the old notes server. Open the new library at http://127.0.0.1:8020/.");
  }
  if (response.status === 401 && path.startsWith(spaces)) {
    throw new Error("Session expired. Copy any unsaved text before reloading to sign in.");
  }
  if (!response.ok) throw new Error(result.detail || "Please retry.");
  return result;
}

async function run(errorId, action) {
  if (busy) return;
  busy = true;
  $(errorId).textContent = "";
  const panel = document.querySelector("dialog[open]") || document.body;
  panel.inert = true;
  try {
    await action();
  } catch (error) {
    $(errorId).textContent = error instanceof TypeError
      ? "Cannot reach Cortex. Check the server and try again." : error.message;
  } finally {
    panel.inert = false;
    busy = false;
  }
}

function node(type, text, name) {
  const element = document.createElement(type);
  if (text !== undefined) element.textContent = text;
  if (name) element.className = name;
  return element;
}

async function load(space) {
  const rows = await request(collection(space));
  active = space;
  items = rows;
  $("space").value = active;
  reset();
}

async function start() {
  session = await request(auth + "me");
  if (session) {
    const workspaces = await request(spaces);
    $("space").replaceChildren(...workspaces.map(w => new Option(w.name, w.id)));
    $("account").textContent = session.demo ? "Demo session" : session.username;
    await load(workspaces[0].id);
  }
  $("loading").hidden = true;
  $("welcome").hidden = Boolean(session);
  $("shell").hidden = !session;
}

$("switch").onclick = () => {
  registering = !registering;
  $("authError").textContent = "";
  $("greeting").textContent = registering ? "Create account" : "Welcome back";
  $("hint").textContent = registering ? "Choose a local username and password." : "Sign in to your private library.";
  $("switch").textContent = registering ? "I already have an account" : "Create a local account";
  $("enter").textContent = registering ? "Create account" : "Sign in";
  $("password").autocomplete = registering ? "new-password" : "current-password";
  $("password").value = "";
};

$("auth").onsubmit = event => {
  event.preventDefault();
  run("authError", async () => {
    await request(auth + (registering ? "register" : "login"), "POST",
      {username:$("username").value, password:$("password").value});
    $("auth").reset();
    await start();
  });
};

$("demo").onclick = () => run("authError", async () => {
  await request(auth + "demo", "POST");
  $("auth").reset();
  await start();
});

$("logout").onclick = () => run("error", async () => {
  await request(auth + "logout", "POST");
  location.reload();
});

function sidebar(open) {
  $("shell").classList.toggle("open", open);
}
$("menu").onclick = () => sidebar(true);
document.addEventListener("click", event => {
  if ($("shell").classList.contains("open") && !event.target.closest("aside,dialog,#menu")) {
    event.preventDefault();
    event.stopPropagation();
    sidebar(false);
  }
}, true);

$("space").onchange = () => run("error", async () => {
  const next = Number($("space").value);
  $("space").value = active;
  await load(next);
});
$("addSpace").onclick = () => {
  sidebar(false);
  $("spaceForm").reset();
  $("spaceError").textContent = "";
  $("workspace").showModal();
};
$("cancelSpace").onclick = () => $("workspace").close();
$("spaceForm").onsubmit = event => {
  event.preventDefault();
  run("spaceError", async () => {
    const w = await request(spaces, "POST", {name:$("spaceName").value});
    $("space").add(new Option(w.name, w.id));
    active = w.id;
    $("space").value = active;
    items = [];
    reset();
    $("workspace").close();
  });
};

function reset() {
  tag = "";
  view = "All items";
  $("query").value = "";
  sidebar(false);
  render();
}

function card(item) {
  const button = node("button", undefined, "card");
  const info = node("span", undefined, item.source_url ? "info link" : "info");
  const icon = document.querySelector(item.source_url ? '[data-view="Bookmarks"] svg' : '[data-view="Notes"] svg');
  const stamp = new Date(item.updated_at).toLocaleDateString(undefined, {month:"short", day:"numeric"});
  info.append(icon.cloneNode(true), item.source_url ? "Bookmark" : "Note", node("time", stamp));
  const chips = node("span", undefined, "chips");
  for (const name of item.tags) chips.append(node("span", "#" + name));
  button.append(info, node("strong", item.title),
    node("span", item.body || item.source_url || "Empty note", "preview"), chips);
  button.onclick = () => edit(item);
  return button;
}

const type = item => item.source_url ? "Bookmarks" : "Notes";
function render() {
  const counts = new Map();
  for (const item of items) {
    for (const name of item.tags) counts.set(name, (counts.get(name) || 0) + 1);
  }
  $("scope").textContent = session.demo ? "Sample workspace · 24h demo" : "Private workspace";
  const links = items.filter(item => item.source_url).length;
  const total = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  $("summary").textContent = [total(items.length - links,"note"),total(links,"bookmark"),total(counts.size,"tag")].join("  ·  ");
  for (const button of $("views").children) {
    const target = button.dataset.view;
    button.setAttribute("aria-pressed", String(view === target));
    button.querySelector("span").textContent = target === "All items" ? items.length : items.filter(n => type(n) === target).length;
    button.onclick = () => {
      view = target;
      tag = "";
      sidebar(false);
      render();
    };
  }
  $("tags").replaceChildren();
  for (const [name, count] of [...counts].sort(([a],[b]) => a.localeCompare(b))) {
    const button = node("button", name);
    button.setAttribute("aria-pressed", String(tag === name));
    button.append(node("span", count));
    button.onclick = () => {
      tag = tag === name ? "" : name;
      sidebar(false);
      render();
    };
    $("tags").append(button);
  }
  if (!counts.size) $("tags").append(node("small","Tags appear when you save an item."));
  drawItems();
}

function drawItems() {
  const term = $("query").value.trim().toLowerCase();
  const results = items.filter(item =>
    (view === "All items" || view === type(item)) &&
    (!tag || item.tags.includes(tag)) &&
    [item.title,item.body,item.source_url,...item.tags].some(text => text?.toLowerCase().includes(term))
  );
  if ($("sort").selectedIndex) results.sort((a,b) => a.title.localeCompare(b.title));
  $("view").textContent = view + (tag ? " · #" + tag : "");
  $("clear").hidden = !tag && !term && view === "All items";
  $("list").replaceChildren(...results.map(card));
  $("empty").hidden = results.length > 0;
  $("empty").textContent = items.length ? "No matches. Try clearing the filters." : "Add your first note or bookmark to this workspace.";
}

$("clear").onclick = reset;
$("query").oninput = drawItems;
$("sort").onchange = drawItems;
$("new").onclick = () => edit(null);

function values() {
  return {title:$("title").value, body:$("body").value, source_url:$("url").value.trim() || null,
    tags:$("labels").value.split(",").map(t => t.trim()).filter(Boolean)};
}
let initial;
const dirty = () => $("editor").open && JSON.stringify(values()) !== initial;
const discard = () => !dirty() || confirm("Discard unsaved changes?");

function edit(item) {
  editing = item;
  const bookmark = !item && view === "Bookmarks";
  $("editorTitle").textContent = item ? "Edit item" : bookmark ? "Add bookmark" : "Add item";
  $("url").required = bookmark;
  $("urlHint").textContent = bookmark ? "Required" : "Optional � adds a bookmark";
  $("title").value = item?.title ?? "";
  $("body").value = item?.body ?? "";
  $("url").value = item?.source_url ?? "";
  $("labels").value = item ? item.tags.join(", ") : tag;
  $("delete").hidden = !item;
  $("visit").hidden = !item?.source_url;
  if (item?.source_url) $("visit").href = item.source_url;
  $("status").textContent = "";
  $("itemError").textContent = "";
  $("related").replaceChildren();
  if (item) {
    const related = items.filter(n => n.id !== item.id && n.tags.some(t => item.tags.includes(t)));
    if (related.length) $("related").append(node("div","Related by shared tags"));
    for (const other of related.slice(0, 4)) {
      const button = node("button", other.title + " ↗");
      button.type = "button";
      button.onclick = () => { if (discard()) edit(other); };
      $("related").append(button);
    }
  }
  initial = JSON.stringify(values());
  if (!$("editor").open) $("editor").showModal();
  $("title").focus();
}

$("itemForm").oninput = () => {
  $("itemError").textContent = "";
  $("status").textContent = dirty() ? "Unsaved changes" : "";
  $("visit").hidden = !editing?.source_url || $("url").value !== editing.source_url;
};
$("close").onclick = () => { if (discard()) $("editor").close(); };
$("editor").oncancel = event => { if (busy || !discard()) event.preventDefault(); };
$("workspace").oncancel = event => { if (busy) event.preventDefault(); };

$("itemForm").onsubmit = event => {
  event.preventDefault();
  run("itemError", async () => {
    const data = values();
    if (!data.title.trim()) throw new Error("Enter a title.");
    if (data.tags.length > 12 || data.tags.some(t => t.length > 32)) {
      throw new Error("Use up to 12 tags, each at most 32 characters.");
    }
    if (!editing && view === "Bookmarks" && !data.source_url) {
      throw new Error("Add the source URL to save a bookmark.");
    }
    const saved = editing ? await request(collection(active) + "/" + editing.id, "PUT", data)
                          : await request(collection(active), "POST", data);
    items = [saved, ...items.filter(item => item.id !== saved.id)];
    $("editor").close();
    reset();
  });
};

$("delete").onclick = () => {
  if (!confirm("Permanently delete this item?")) return;
  run("itemError", async () => {
    await request(collection(active) + "/" + editing.id, "DELETE");
    items = items.filter(n => n.id !== editing.id);
    $("editor").close();
    reset();
  });
};
window.addEventListener("keydown", event => {
  if (event.key === "Escape") sidebar(false);
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && $("editor").open) {
    event.preventDefault();
    if (!busy) $("itemForm").requestSubmit();
  }
});
window.addEventListener("beforeunload", event => {
  if (dirty()) {
    event.preventDefault();
    event.returnValue = true;
  }
});
run("loading", start);
