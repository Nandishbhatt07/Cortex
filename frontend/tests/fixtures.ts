import { Item, tagsOf } from "../app/library";
import { Overview } from "../app/browsing";

export function journal(items: Item[]): Overview {
  const tasks = items.flatMap((i) =>
    i.body
      .split("\n")
      .flatMap((line, n) =>
        line.startsWith("- [ ] ")
          ? [{ note_id: i.id, line_no: n + 1, label: line.slice(6), updated_at: i.updated_at }]
          : [],
      ),
  );
  return {
    total: items.length,
    documents: items.filter((i) => i.filename).length,
    bookmarks: items.filter((i) => i.source_url).length,
    pins: items.filter((i) => i.pinned).length,
    tags: tagsOf(items),
    activity: [],
    tasks,
    task_count: tasks.length,
    older_count: 0,
    due_count: items.filter((i) => i.review_on).length,
    later_count: 0,
    pattern: { entries: 0, pending: 0, days: 0, names: [], tag: null },
    items: items.slice(0, 5).map(({ body, ...i }) => ({
      ...i,
      preview: body.slice(0, 230),
      shelf: i.review_on ? "due" : i.pinned ? "pinned" : "recent",
    })),
  };
}
export function graphData(path: string, rows: Item[]) {
  if (path.endsWith("/overview")) return Response.json(journal(rows));
  if (path.split("?")[0].endsWith("/catalog"))
    return Response.json(rows.map(({ body, ...rest }) => rest));
  const row = rows.find((i) => path.endsWith("/notes/" + i.id));
  if (row) return Response.json(row);
}
