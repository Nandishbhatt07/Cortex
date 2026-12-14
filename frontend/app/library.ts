export type Account = { id: number; username: string; demo: boolean };
export type Workspace = { id: number; name: string };
export type Content = { title: string; body: string; source_url: string | null; tags: string[] };
export type Item = Content & { id: number; workspace_id: number; updated_at: string };
export type View = "Library" | "Notes" | "Bookmarks" | "Connections";

export function filterItems(items: Item[], view: View, tag: string, query: string) {
  const term = query.toLowerCase().trim();
  return items.filter(
    (item) =>
      (view !== "Notes" || !item.source_url) &&
      (view !== "Bookmarks" || !!item.source_url) &&
      (!tag || item.tags.includes(tag)) &&
      (!term ||
        [item.title, item.body, item.source_url, ...item.tags].some((text) =>
          text?.toLowerCase().includes(term),
        )),
  );
}

export function tagsOf(items: Item[]) {
  const counts = new Map<string, number>();
  for (const { tags } of items) {
    for (const name of tags) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
}

export function relatedTo(focus: Item, items: Item[]) {
  return items
    .filter((item) => item.workspace_id === focus.workspace_id && item.id !== focus.id)
    .map((item) => ({ item, shared: item.tags.filter((t) => focus.tags.includes(t)) }))
    .filter((row) => row.shared.length > 0)
    .sort((a, b) => b.shared.length - a.shared.length);
}

export const collection = (id: number) => "/api/workspaces/" + id + "/notes";

export class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      headers: data ? { "Content-Type": "application/json" } : {},
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new RequestError("Cannot reach Cortex. Check the server and try again.", 0);
  }
  if (response.status === 204) return undefined as T;
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) {
    const message =
      response.status === 401 && !path.startsWith("/api/auth/")
        ? "Session expired. Copy your draft before signing in again."
        : result?.detail || "Cortex could not complete the request. Please try again.";
    throw new RequestError(message, response.status);
  }
  return result as T;
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}
