# Zaluea

This repository has two separate deployment approaches:

- **`custom-proxy`** — the original experimental Node.js/Express fetch-and-rewrite proxy. It runs as a long-lived Node server.
- **`base44-deploy`** — a separate Base44 edition. It uses Base44 authentication and a Deno serverless function. It is a private, read-only preview tool for domains you own or administer; it is not a full replacement for the interactive Node proxy.

The two branches are intentionally separate. The Base44 adaptation does not change `main` or `custom-proxy`.

## Base44 edition

### What it does

- Uses a Base44 account login.
- Restricts access to one owner email configured in Base44 secrets.
- Fetches only exact hostnames listed in the `ALLOWED_HOSTS` secret.
- Checks every redirect against the same hostname allowlist.
- Supports HTML, plain text, CSS, and JSON preview responses up to 1.5 MB.
- Displays a sanitized, read-only preview. Scripts, forms, links, images, embeds, and external resources are removed before display.

### What it does not do

- It does not provide an unrestricted web proxy or general web search.
- It does not preserve login sessions for third-party sites.
- It cannot submit forms or log in to websites.
- It does not run the Node.js Express server. Base44 functions are serverless Deno handlers, not a long-running Express process.

### Create and link the Base44 app

Requires Node.js 20.19 or newer and an account that can create a Base44 app.

From the repository root on the `base44-deploy` branch:

```bash
npm install
npx base44 login
npx base44 link --create --name zaluea-base44
```

If the CLI reports that a project is already linked, do not create another one; use the linked app.

### Configure app secrets

In the Base44 dashboard's app secrets, set:

- `OWNER_EMAIL` — the exact email address of the Base44 account that is allowed to use the preview.
- `ALLOWED_HOSTS` — a comma-separated list of exact hostnames you own or administer, for example `example.com,www.example.com`.

Do not include a scheme, path, wildcard, or port in the host list. Add each subdomain you need separately. Only put domains you control in this list.

### Deploy

```bash
npx base44 deploy --build -y
```

The Base44 CLI injects the app ID during its build. Do not substitute a plain `npm run build` for the deployment build.

### Local development

After linking the app:

```bash
npx base44 dev
```

Use the URL printed by the CLI. The CLI runs the local Base44 backend and Vite frontend together.

## Original Node.js edition

The `custom-proxy` branch contains the original Node.js implementation. Its local setup is:

```bash
npm install
PROXY_PASSWORD='use-a-long-unique-password' npm start
```

For local HTTP testing only, set `COOKIE_SECURE=0`. For deployment, keep secure cookies enabled and use HTTPS.

## Security notes

The original Node.js edition and the Base44 edition have different security and runtime models. The Node.js edition terminates the browser connection and can technically see submitted form data; proxied sites also share the viewer's origin in that experimental implementation. Do not enter sensitive passwords into it.

The Base44 edition intentionally avoids those features. It requires an owner allowlist and renders fetched content in a sandboxed preview after removing active content. Use only domains you own or administer. It is an experimental development tool, not a production security scanner.
