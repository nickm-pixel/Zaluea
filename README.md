# Zaluea

This repository has separate deployment approaches:

- **`custom-proxy`** — the experimental Node.js/Express page-fetch-and-rewrite implementation.
- **`base44-deploy`** — a separate Base44 edition: a private, read-only preview for exact hostnames you own or administer. It is not a full replacement for the interactive Node.js edition.

The two branches are intentionally separate. This Base44 adaptation does not change `main` or `custom-proxy`.

## Base44 edition

### What it does

- Uses Base44 account authentication.
- Restricts access to one owner email configured in Base44 secrets.
- Fetches only exact hostnames listed in `ALLOWED_HOSTS`.
- Checks every redirect against the same exact-host allowlist.
- Supports HTML, plain text, CSS, and JSON responses up to 1.5 MB.
- Displays a sanitized, read-only preview. Scripts, forms, links, images, embeds, and external resources are removed before display.

### What it does not do

- It does not act as an unrestricted proxy or a tool for getting around website/network restrictions.
- It does not provide general web search.
- It does not preserve third-party login sessions.
- It cannot submit forms or log in to other websites.
- It does not run the original long-lived Express server.

Use this only with hostnames you own or are authorized to administer.

### Set up a Base44 app

Requires Node.js 20.19 or newer.

From the repository root, first make sure you are on the `base44-deploy` branch:

```bash
git checkout base44-deploy
npm install
npx base44 login
npx base44 link --create --name zaluea-base44
```

The `link` command creates a new Base44 app and links this project to it. If you already created the Base44 app, use `npx base44 link` instead and select that app, or pass its ID with `--app-id`.

### Configure the two required secrets

Set these in Base44 Dashboard → Secrets, or with the CLI:

```bash
npx base44 secrets set OWNER_EMAIL=you@example.com ALLOWED_HOSTS=example.com,www.example.com
```

- `OWNER_EMAIL`: the exact email address of the Base44 account allowed to use the preview.
- `ALLOWED_HOSTS`: comma-separated exact hostnames you own or administer. Do not include a scheme, path, wildcard, or port. Add each subdomain separately.

Only add sites you control. A hostname not listed here will be rejected, including redirects to another host.

### Test locally

```bash
npx base44 dev
```

Use the local URL printed by the CLI. The CLI starts the local Base44 backend and the Vite frontend together.

### Deploy

```bash
npm run build
npx base44 deploy -y
```

The Base44 CLI builds the Vite site with the linked app ID injected, then deploys the frontend and backend function.

## Original Node.js edition

The `custom-proxy` branch contains the original Node.js implementation. Its local setup is:

```bash
npm install
PROXY_PASSWORD='use-a-long-unique-password' npm start
```

For local HTTP testing only, set `COOKIE_SECURE=0`. For deployment, keep secure cookies enabled and use HTTPS.

## Security notes

The original Node.js edition is experimental. It terminates the browser connection and can technically see submitted form data; proxied pages also share the viewer's origin in that experimental implementation. Do not enter sensitive passwords into it.

The Base44 edition intentionally avoids interactive page execution and form submission. It requires Base44 authentication, checks the configured owner email in the backend, restricts requests to exact allowlisted hostnames, checks redirects against that allowlist, and renders sanitized content in an empty-sandbox iframe. It is a limited development preview, not a production security scanner.
