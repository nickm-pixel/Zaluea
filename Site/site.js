function settings() {
  const panel = document.getElementById("settings");
  if (panel) panel.hidden = !panel.hidden;
}
function updates() {
  const panel = document.getElementById("updates");
  if (panel) panel.hidden = !panel.hidden;
}
function titleSet(value) {
  const title = value.trim() || "Zaluea";
  document.title = title;
  localStorage.setItem("zaluea-title", title);
}
function icoSet(value) {
  const link = document.querySelector('link[rel="icon"]');
  if (link && value.trim()) link.href = value.trim();
}
function reset() {
  localStorage.removeItem("zaluea-title");
  document.title = "Zaluea";
  window.location.reload();
}
const savedTitle = localStorage.getItem("zaluea-title");
if (savedTitle) document.title = savedTitle;
function quickLink(url) {
  try {
    const parsed = new URL(url, window.location.origin);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      const token = btoa(unescape(encodeURIComponent(parsed.href))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
      window.location.href = "/view/" + token;
    }
  } catch {}
}