const byId = id => document.getElementById(id);
const titleField = byId("title");
const bodyField = byId("body");
const query = byId("query");
const saveButton = byId("save");
const deleteButton = byId("delete");
const blank = { id: null, title: "", body: "" };
let notes = [];
let current = blank;
let busy = false;

function dirty() {
  return titleField.value !== current.title || bodyField.value !== current.body;
}

function showError(message) {
  byId("error").textContent = message;
  byId("error").hidden = !message;
}

function refreshEditor() {
  const count = bodyField.value.match(/\S+/g)?.length ?? 0;
  byId("words").textContent = count + (count === 1 ? " word" : " words");
  byId("status").textContent = busy ? "Working…" :
    dirty() ? "Unsaved changes" : current.id ? "Saved" : "New note";
  saveButton.disabled = busy || !dirty();
  deleteButton.hidden = !current.id;
  deleteButton.disabled = busy;
  titleField.disabled = bodyField.disabled = busy;
  byId("new").disabled = byId("sample").disabled = busy;
}

function renderList() {
  const list = byId("list");
  list.replaceChildren();
  const term = query.value.trim().toLowerCase();
  const results = notes.filter(n =>
    n.title.toLowerCase().includes(term) || n.body.toLowerCase().includes(term)
  );
  byId("count").textContent = results.length;
  byId("sample").hidden = notes.length > 0 || Boolean(term);
  if (!results.length) {
    const message = document.createElement("p");
    message.textContent = term ? "No matching notes." : "Your saved notes will appear here.";
    list.append(message);
  }
  for (const note of results) {
    const button = document.createElement("button");
    button.setAttribute("aria-current", String(current.id === note.id));
    const title = document.createElement("strong");
    const preview = document.createElement("span");
    title.textContent = note.title;
    preview.textContent = note.body.trim().slice(0, 120) || "Empty note";
    button.append(title, preview);
    button.onclick = () => select(note);
    list.append(button);
  }
}

function display(note) {
  current = note;
  titleField.value = note.title;
  bodyField.value = note.body;
  document.body.classList.remove("library");
  showError("");
  renderList();
  refreshEditor();
}

function select(note) {
  if (busy || (dirty() && !confirm("Discard unsaved changes?"))) return false;
  display(note);
  titleField.focus();
  return true;
}

async function request(path, method = "GET", data) {
  const response = await fetch("/api/notes" + path, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: JSON.stringify(data),
    cache: "no-store",
  });
  if (response.status === 404) throw new Error("Note missing. The server may have restarted.");
  if (!response.ok) throw new Error("Request failed (" + response.status + "). Please retry.");
  if (response.status !== 204) return response.json();
}

async function perform(action) {
  if (busy) return;
  busy = true;
  showError("");
  refreshEditor();
  try {
    await action();
  } catch (error) {
    showError(error instanceof TypeError ? "Cannot reach Cortex. Check the server and try again." : error.message);
  } finally {
    busy = false;
    refreshEditor();
  }
}

function save() {
  if (busy || !dirty()) return;
  if (!titleField.value.trim()) {
    showError("Enter a title before saving.");
    titleField.focus();
    return;
  }
  perform(async () => {
    const data = { title: titleField.value, body: bodyField.value };
    const saved = current.id
      ? await request("/" + current.id, "PUT", data)
      : await request("", "POST", data);
    if (current.id) notes = notes.map(n => n.id === saved.id ? saved : n);
    else notes.unshift(saved);
    query.value = "";
    display(saved);
  });
}

deleteButton.onclick = () => {
  if (!confirm("Delete this note and any unsaved edits?")) return;
  perform(async () => {
    await request("/" + current.id, "DELETE");
    notes = notes.filter(n => n.id !== current.id);
    query.value = "";
    display(notes[0] ?? blank);
  });
};

for (const field of [titleField, bodyField]) {
  field.oninput = () => {
    showError("");
    refreshEditor();
  };
}
query.oninput = renderList;
byId("new").onclick = () => select(blank);
byId("sample").onclick = () => {
  if (!select(blank)) return;
  titleField.value = "Graph traversal";
  bodyField.value = "How do I find the shortest path through a maze?\n\nBreadth-first search visits cells one layer at a time. If every move costs the same, the first route to the exit uses the fewest moves.\n\nTry next\nDraw a small maze and mark each cell with its distance from the start.";
  refreshEditor();
};
byId("open").onclick = () => document.body.classList.add("library");
byId("close").onclick = () => document.body.classList.remove("library");
saveButton.onclick = save;
window.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    save();
  }
});
window.addEventListener("beforeunload", event => {
  if (dirty()) {
    event.preventDefault();
    event.returnValue = true;
  }
});

perform(async () => {
  notes = await request("");
  display(notes[0] ?? blank);
});
