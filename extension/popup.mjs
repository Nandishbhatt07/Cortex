import { captureTarget } from "./handoff.mjs";

const preview = document.querySelector("#preview");
const button = document.querySelector("button");
try {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const capture = captureTarget(tab);
  document.querySelector("#title").textContent = capture.title;
  preview.textContent = capture.url;
  button.disabled = false;
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      await chrome.tabs.create({ url: capture.target });
      window.close();
    } catch {
      preview.textContent = "Could not open Cortex. Check the local app and try again.";
      button.disabled = false;
    }
  });
} catch {
  preview.textContent =
    "Select an HTTP or HTTPS page with a URL under 2,084 characters and no embedded credentials.";
}
