# Zaluea

Zaluea is a self-hosted, single-owner web viewer with an experimental custom server-side fetch-and-rewrite proxy. The `custom-proxy` branch replaces the original Ultraviolet/Bare Server request path with a Node.js implementation.

## Run locally

Requires a current Node.js LTS release.

```bash
npm install
export PROXY_PASSWORD='replace-this-with-a-long-random-password'
npm start
```

Open http://127.0.0.1:8080.

For local HTTP testing only, you may set `COOKIE_SECURE=0`. For an actual deployment, put the app behind HTTPS, keep secure cookies enabled, bind only to the necessary interface, and do not expose it as an unauthenticated public proxy.

## Implemented in this branch

- Password-protected homepage.
- Server-side HTTP/HTTPS page retrieval.
- HTML navigation, forms, redirects, images, stylesheets, scripts, iframes, object embeds, SVG references, and CSS URL rewriting.
- A small page-side bridge for rewriting dynamically requested URLs from `fetch`, `XMLHttpRequest`, and inserted resource elements. Its DOM observer only writes changed attributes and avoids repeatedly rescanning nested inserted trees.
- Text searches sent to DuckDuckGo's lightweight HTML results page.
- Server-side cookie jars held per signed-in session.
- Redirect limit, response/request size bounds, standard-port restriction, public-IP checks and DNS pinning intended to reduce SSRF risk.
- Existing locally hosted games.

## Limitations

This is an experimental personal project, not a production-grade general-purpose proxy. It does not fully rewrite arbitrary JavaScript APIs, dynamic imports, WebSockets, service workers, complex single-page applications, navigation through every JavaScript API, or every authentication flow. Some websites will not work. This first version buffers responses and is not suitable for large downloads or streaming video.

The server terminates the browser-to-proxy connection and fetches the destination itself. Therefore, the server can technically see proxied page contents and submitted form data. It does not intentionally log form bodies or upstream cookies, but the server operator still has technical access to data in memory. In addition, proxied pages currently execute on the same origin as the Zaluea viewer; scripts from a proxied page may inspect form fields (including passwords) and interact with same-origin viewer routes. This makes the MVP unsuitable for sensitive account logins until a separate, isolated viewer origin is implemented and tested.

## Security

- Only HTTP/HTTPS on ports 80 and 443 are accepted.
- Localhost, private and non-public destination addresses are rejected after DNS resolution; the chosen DNS result is pinned for the outgoing request.
- This does not eliminate every possible deployment risk. Keep it private, monitor use, and do not operate an unauthenticated open proxy.
- Upstream cookies are stored in memory per signed-in session and disappear when the server restarts.
- Use HTTPS in deployment. The proxy password and proxied credentials must never be sent over plain HTTP on an untrusted network.

## Main files

- `index.mjs`: Express server and proxy engine.
- `Site/index.html`, `Site/index.js`, `Site/index.css`: homepage and URL form.
- `Site/games.html`, `Site/games.js`, `Site/games/`: locally hosted games.
