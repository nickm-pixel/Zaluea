import { createClientFromRequest } from "npm:@base44/sdk@0.8.65";
import { secrets } from "base44:runtime";

const MAX_REQUEST_CHARS = 4096;
const MAX_RESPONSE_BYTES = 1_500_000;
const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 12_000;
const ALLOWED_CONTENT_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "text/plain",
  "text/css",
  "application/json"
]);

function json(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function getAllowedHosts() {
  const raw = String(secrets.get("ALLOWED_HOSTS") ?? "");
  return new Set(
    raw.split(",")
      .map((host) => host.trim().toLowerCase().replace(/^\.+|\.+$/g, ""))
      .filter(Boolean)
  );
}

function isIpLiteral(host) {
  return host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

function validateTarget(input, allowedHosts) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error("Enter a valid full web address.");
  }

  if (url.protocol !== "https:") {
    throw new Error("Only HTTPS addresses are supported.");
  }
  if (url.username || url.password) {
    throw new Error("Addresses containing embedded credentials are not allowed.");
  }
  if (url.port && url.port !== "443") {
    throw new Error("Only the standard HTTPS port is supported.");
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    isIpLiteral(host) ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".test") ||
    host.endsWith(".home.arpa")
  ) {
    throw new Error("Local, private, and IP-address destinations are blocked.");
  }

  if (!allowedHosts.has(host)) {
    throw new Error("That exact hostname is not on this app's allowlist.");
  }

  url.hash = "";
  return url;
}

async function readLimitedText(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("The page is larger than the 1.5 MB preview limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(output);
}

export default async function (req) {
  if (req.method !== "POST") {
    return json({ error: "Use POST for this endpoint." }, 405);
  }

  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((error) =>
      error.status === 401 ? null : Promise.reject(error)
    );
    if (!user?.email) {
      return json({ error: "Sign in to your Base44 app first." }, 401);
    }

    const ownerEmail = String(secrets.get("OWNER_EMAIL") ?? "").trim().toLowerCase();
    if (!ownerEmail || user.email.toLowerCase() !== ownerEmail) {
      return json({ error: "This private preview is restricted to its configured owner." }, 403);
    }

    const allowedHosts = getAllowedHosts();
    if (allowedHosts.size === 0) {
      return json({ error: "No allowed hostnames are configured. Set ALLOWED_HOSTS in Base44 secrets." }, 503);
    }

    const rawBody = await req.text();
    if (rawBody.length > MAX_REQUEST_CHARS) {
      return json({ error: "Request is too large." }, 413);
    }

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return json({ error: "Request body must be valid JSON." }, 400);
    }

    if (typeof payload?.url !== "string" || payload.url.length > 2048) {
      return json({ error: "Provide a web address up to 2048 characters long." }, 400);
    }

    let target;
    try {
      target = validateTarget(payload.url, allowedHosts);
    } catch (error) {
      return json({ error: error.message }, 400);
    }

    let upstream = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      upstream = await fetch(target, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: {
          "Accept": "text/html, application/xhtml+xml, text/plain, text/css, application/json",
          "User-Agent": "Zaluea-Base44-Preview/1.0"
        }
      });

      if (![301, 302, 303, 307, 308].includes(upstream.status)) break;

      const location = upstream.headers.get("location");
      if (!location) break;

      if (hop === MAX_REDIRECTS) {
        await upstream.body?.cancel();
        return json({ error: "The site redirected too many times." }, 502);
      }

      const nextUrl = new URL(location, target);
      try {
        target = validateTarget(nextUrl.href, allowedHosts);
      } catch {
        await upstream.body?.cancel();
        return json({ error: "The redirect points to a hostname that is not allowlisted." }, 403);
      }
      await upstream.body?.cancel();
    }

    if (!upstream) {
      return json({ error: "The upstream site did not return a response." }, 502);
    }

    const contentType = (upstream.headers.get("content-type") ?? "text/plain")
      .split(";")[0]
      .trim()
      .toLowerCase();

    if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
      await upstream.body?.cancel();
      return json({
        error: "This preview only supports HTML, plain text, CSS, and JSON responses.",
        status: upstream.status,
        contentType
      }, 415);
    }

    const content = await readLimitedText(upstream);
    return json({
      url: target.href,
      status: upstream.status,
      contentType,
      content
    });
  } catch (error) {
    console.error("fetchOwnedSite failed:", error);
    return json({ error: "The preview request failed. Check the hostname and try again." }, 502);
  }
}
