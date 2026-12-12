import "./style.css";
import { base44 } from "./api/base44Client.js";

const root = document.querySelector("#app");

root.innerHTML = `
  <header class="topbar">
    <a class="brand" href="/" aria-label="Zaluea home">
      <span class="brand-mark">Z</span>
      <span>ZALUEA</span>
    </a>
    <div class="top-meta"><span class="status-dot"></span> PRIVATE BASE44 PREVIEW</div>
  </header>

  <main class="layout">
    <section class="hero">
      <p class="eyebrow">BASE44 EDITION</p>
      <h1>Inspect your<br><span>own websites.</span></h1>
      <p class="intro">A private, read-only preview tool for domains you own or administer.</p>
    </section>

    <section class="panel auth-panel" id="auth-panel">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">OWNER ACCESS</p>
          <h2>Sign in</h2>
        </div>
        <span class="pill">Base44 account</span>
      </div>
      <form id="login-form" class="login-form">
        <label>Email address<input id="email" type="email" autocomplete="username" required /></label>
        <label>Password<input id="password" type="password" autocomplete="current-password" required /></label>
        <button class="button primary" type="submit">Sign in</button>
      </form>
      <p class="notice" id="auth-message" role="status">Use the account configured as OWNER_EMAIL in Base44 secrets.</p>
    </section>

    <section class="panel preview-panel" id="preview-panel" hidden>
      <div class="panel-heading">
        <div>
          <p class="eyebrow">AUTHORIZED TARGET</p>
          <h2>Website preview</h2>
        </div>
        <button id="logout" class="button quiet" type="button">Sign out</button>
      </div>
      <form id="target-form" class="target-form">
        <label class="sr-only" for="target-url">Website address</label>
        <input id="target-url" type="url" placeholder="https://your-domain.example/page" autocomplete="url" required />
        <button class="button primary" type="submit">Preview</button>
      </form>
      <p class="notice">Only exact hostnames listed in Base44's ALLOWED_HOSTS secret can be fetched. Redirects to other hosts are blocked.</p>
      <div id="result-meta" class="result-meta" hidden></div>
      <div class="viewer-shell" id="viewer-shell" hidden>
        <iframe id="page-preview" title="Sanitized website preview" sandbox=""></iframe>
      </div>
      <pre id="error-box" class="error-box" role="alert" hidden></pre>
    </section>

    <section class="footnote">
      <strong>Read-only by design.</strong>
      Scripts, forms, links, and external resources are removed from the preview. It does not support logging into websites or submitting passwords.
    </section>
  </main>
`;

const authPanel = document.querySelector("#auth-panel");
const previewPanel = document.querySelector("#preview-panel");
const authMessage = document.querySelector("#auth-message");
const loginForm = document.querySelector("#login-form");
const resultMeta = document.querySelector("#result-meta");
const viewerShell = document.querySelector("#viewer-shell");
const pagePreview = document.querySelector("#page-preview");
const errorBox = document.querySelector("#error-box");
const targetInput = document.querySelector("#target-url");

function setSignedIn(signedIn) {
  authPanel.hidden = signedIn;
  previewPanel.hidden = !signedIn;
}

async function checkSession() {
  try {
    const user = await base44.auth.me();
    setSignedIn(Boolean(user?.email));
    if (user?.email) {
      authMessage.textContent = `Signed in as ${user.email}`;
    }
  } catch {
    setSignedIn(false);
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  authMessage.textContent = "Signing in…";
  const email = document.querySelector("#email").value.trim();
  const password = document.querySelector("#password").value;
  try {
    await base44.auth.loginViaEmailPassword(email, password);
    loginForm.reset();
    await checkSession();
  } catch (error) {
    authMessage.textContent = error?.response?.data?.message || error?.message || "Sign-in failed.";
  }
});

document.querySelector("#logout").addEventListener("click", async () => {
  try {
    await base44.auth.logout();
  } finally {
    setSignedIn(false);
  }
});

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function safePreviewDocument(content, contentType) {
  if (contentType !== "text/html" && contentType !== "application/xhtml+xml") {
    return `<!doctype html><html><head><meta charset="utf-8"><style>
      body{font:14px/1.6 ui-monospace,monospace;padding:20px;white-space:pre-wrap;overflow-wrap:anywhere;color:#202633}
    </style></head><body><pre>${escapeHtml(content)}</pre></body></html>`;
  }

  const parsed = new DOMParser().parseFromString(content, "text/html");
  parsed.querySelectorAll(
    "script,style,link,base,iframe,frame,frameset,object,embed,form,input,button,textarea,select,option,svg,math,canvas,video,audio,source,img,picture,meta,template"
  ).forEach((element) => element.remove());

  for (const element of parsed.body.querySelectorAll("*")) {
    for (const attribute of [...element.attributes]) {
      element.removeAttribute(attribute.name);
    }
  }

  const safeBody = parsed.body.innerHTML;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font:15px/1.6 system-ui,sans-serif;padding:22px;color:#202633;overflow-wrap:anywhere}
    h1,h2,h3,h4{line-height:1.25;margin:1.2em 0 .5em}p{margin:.65em 0}
    table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #ccd1d9;padding:6px}
    pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:inherit}
  </style></head><body>${safeBody}</body></html>`;
}

document.querySelector("#target-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  errorBox.hidden = true;
  resultMeta.hidden = true;
  viewerShell.hidden = true;
  pagePreview.srcdoc = "";
  const url = targetInput.value.trim();
  if (!url) return;

  try {
    const response = await base44.functions.invoke("fetchOwnedSite", { url });
    const result = response.data;
    resultMeta.textContent = `${result.status} · ${result.contentType} · ${result.url}`;
    resultMeta.hidden = false;
    pagePreview.srcdoc = safePreviewDocument(result.content, result.contentType);
    viewerShell.hidden = false;
  } catch (error) {
    const data = error?.response?.data;
    errorBox.textContent = data?.error || error?.message || "The preview request failed.";
    errorBox.hidden = false;
  }
});

checkSession();
