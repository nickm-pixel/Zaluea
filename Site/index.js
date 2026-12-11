const loginForm = document.querySelector("#login-form");
const proxyForm = document.querySelector("#proxy-form");
const loginPanel = document.querySelector("#login-panel");
const proxyPanel = document.querySelector("#proxy-panel");
const loginError = document.querySelector("#login-error");
const proxyError = document.querySelector("#proxy-error");

async function refreshAuth() {
  try {
    const response = await fetch("/api/status", { credentials: "same-origin" });
    const data = await response.json();
    loginPanel.hidden = data.authenticated;
    proxyPanel.hidden = !data.authenticated;
  } catch {
    loginError.textContent = "Could not connect to Zaluea.";
  }
}

loginForm?.addEventListener("submit", async event => {
  event.preventDefault();
  loginError.textContent = "";
  const response = await fetch("/login", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(new FormData(loginForm)),
    credentials: "same-origin"
  });
  if (!response.ok) {
    loginError.textContent = await response.text();
    return;
  }
  loginForm.reset();
  await refreshAuth();
});

proxyForm?.addEventListener("submit", event => {
  event.preventDefault();
  proxyError.textContent = "";
  let value = document.querySelector("#url-input").value.trim();
  if (!value) return;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    value = value.includes(".") ? "https://" + value : "https://www.google.com/search?q=" + encodeURIComponent(value);
  }
  let parsed;
  try { parsed = new URL(value); }
  catch { proxyError.textContent = "Enter a valid web address or search term."; return; }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    proxyError.textContent = "Only HTTP and HTTPS addresses are supported.";
    return;
  }
  const token = btoa(unescape(encodeURIComponent(parsed.href))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  window.location.href = "/view/" + token;
});

document.querySelector("#logout-button")?.addEventListener("click", async () => {
  await fetch("/logout", { method: "POST", credentials: "same-origin" });
  await refreshAuth();
});

refreshAuth();
