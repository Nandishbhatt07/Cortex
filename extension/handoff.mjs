export function captureTarget(tab) {
  const url = new URL(tab.url);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.length > 2083
  )
    throw new Error("Unsupported URL");
  const title = Array.from(tab.title?.trim() || url.hostname)
    .slice(0, 200)
    .join("");
  const params = new URLSearchParams({ url: url.href, title });
  return { title, url: url.href, target: "http://127.0.0.1:8030/#capture?" + params };
}
