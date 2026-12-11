import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import { Agent } from "undici";
import { CookieJar } from "tough-cookie";
import ipaddr from "ipaddr.js";
import * as cheerio from "cheerio";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_DIR = path.join(__dirname, "Site");
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "127.0.0.1";
const PASSWORD = process.env.PROXY_PASSWORD;
const SESSION_COOKIE = "zaluea_sid";
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;

if (!PASSWORD || PASSWORD.length < 12) {
  console.error("Set PROXY_PASSWORD to a password of at least 12 characters before starting Zaluea.");
  process.exit(1);
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", process.env.TRUST_PROXY === "1");
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

const sessions = new Map();
const loginAttempts = new Map();
const sessionJars = new Map();

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function parseCookieHeader(header = "") {
  const out = {};
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function getSession(req) {
  const sid = parseCookieHeader(req.headers.cookie || "")[SESSION_COOKIE];
  const session = sid ? sessions.get(sid) : null;
  if (!session || session.expiresAt < Date.now()) {
    if (sid) sessions.delete(sid);
    return null;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return { sid, ...session };
}

function requireSession(req, res, next) {
  const session = getSession(req);
  if (!session) return res.status(401).send("Please sign in to Zaluea first.");
  req.zalueaSession = session;
  next();
}

function newSession(res) {
  const sid = crypto.randomBytes(32).toString("hex");
  sessions.set(sid, { createdAt: Date.now(), expiresAt: Date.now() + SESSION_TTL_MS });
  sessionJars.set(sid, new CookieJar());
  const secure = process.env.COOKIE_SECURE === "0" ? "" : "; Secure";
  res.setHeader("Set-Cookie", SESSION_COOKIE + "=" + sid + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200" + secure);
}

function destroySession(req, res) {
  const sid = getSession(req)?.sid;
  if (sid) {
    sessions.delete(sid);
    sessionJars.delete(sid);
  }
  const secure = process.env.COOKIE_SECURE === "0" ? "" : "; Secure";
  res.setHeader("Set-Cookie", SESSION_COOKIE + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" + secure);
}

function encodeTarget(url) {
  return Buffer.from(url, "utf8").toString("base64url");
}
function decodeTarget(value) {
  if (!/^[A-Za-z0-9_-]{1,8192}$/.test(value)) throw new Error("Invalid URL token.");
  const decoded = Buffer.from(value, "base64url").toString("utf8");
  if (decoded.length > 6000) throw new Error("URL is too long.");
  return decoded;
}
function proxyPath(url, kind = "view") {
  return "/" + kind + "/" + encodeTarget(url);
}
function isSpecialUrl(value) {
  return !value || /^(#|data:|blob:|javascript:|mailto:|tel:|about:)/i.test(value.trim());
}

function isPublicAddress(address) {
  try {
    const parsed = ipaddr.parse(address);
    return parsed.range() === "unicast";
  } catch {
    return false;
  }
}

async function validatePublicUrl(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error("Enter a valid URL."); }
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only HTTP and HTTPS URLs are supported.");
  if (url.username || url.password) throw new Error("URLs containing embedded credentials are not allowed.");
  if (!url.hostname || url.hostname.length > 253) throw new Error("Invalid hostname.");
  if (url.port && !["80", "443"].includes(url.port)) throw new Error("Only standard HTTP/HTTPS ports are allowed.");
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("Private and local network destinations are blocked.");
  }
  let records;
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("The destination hostname could not be resolved.");
  }
  if (!records.length || records.some(record => !isPublicAddress(record.address))) {
    throw new Error("Private, local, or non-public IP destinations are blocked.");
  }
  return { url, records };
}

function pinnedDispatcher(url, records) {
  const expectedHost = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return new Agent({
    connect: {
      lookup(hostname, options, callback) {
        const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
        if (normalized !== expectedHost) return callback(new Error("Unexpected DNS lookup."));
        if (options?.all) return callback(null, records.map(r => ({ address: r.address, family: r.family })));
        const selected = records[0];
        callback(null, selected.address, selected.family);
      }
    }
  });
}

async function fetchOne(url, method, headers, body, jar) {
  const validated = await validatePublicUrl(url);
  const parsed = validated.url;
  const dispatcher = pinnedDispatcher(parsed, validated.records);
  try {
    const cookie = await jar.getCookieString(parsed.href);
    const requestHeaders = new Headers();
    for (const [key, value] of Object.entries(headers)) {
      if (!["host", "connection", "cookie", "content-length", "accept-encoding", "origin", "referer"].includes(key.toLowerCase())) {
        requestHeaders.set(key, value);
      }
    }
    if (cookie) requestHeaders.set("cookie", cookie);
    requestHeaders.set("accept-encoding", "identity");
    const response = await fetch(parsed.href, {
      method,
      headers: requestHeaders,
      body: ["GET", "HEAD"].includes(method) ? undefined : body,
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
      dispatcher
    });
    const setCookies = response.headers.getSetCookie?.() || [];
    for (const cookieString of setCookies) {
      try { await jar.setCookie(cookieString, parsed.href, { ignoreError: true }); } catch {}
    }
    return { response, finalUrl: parsed.href, dispatcher };
  } catch (error) {
    try { await dispatcher.close(); } catch {}
    throw error;
  }
}

async function fetchWithRedirects(startUrl, method, headers, body, jar) {
  let url = startUrl;
  let currentMethod = method;
  let currentBody = body;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const result = await fetchOne(url, currentMethod, headers, currentBody, jar);
    const response = result.response;
    if (![301, 302, 303, 307, 308].includes(response.status)) return result;
    const location = response.headers.get("location");
    if (!location) return result;
    if (i === MAX_REDIRECTS) {
      try { await response.body?.cancel(); } catch {}
      try { await result.dispatcher.close(); } catch {}
      throw new Error("Too many redirects.");
    }
    let nextUrl;
    try {
      nextUrl = new URL(location, result.finalUrl).href;
      await validatePublicUrl(nextUrl);
    } catch (error) {
      try { await response.body?.cancel(); } catch {}
      try { await result.dispatcher.close(); } catch {}
      throw error;
    }
    try { await response.body?.cancel(); } catch {}
    await result.dispatcher.close();
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === "POST")) {
      currentMethod = "GET";
      currentBody = undefined;
    }
    url = nextUrl;
  }
  throw new Error("Redirect limit reached.");
}

function rewriteCss(css, baseUrl) {
  return css.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/gi, (whole, quote, raw) => {
    const value = raw.trim();
    if (isSpecialUrl(value)) return whole;
    try {
      const absolute = new URL(value, baseUrl).href;
      return 'url("' + proxyPath(absolute, "resource") + '")';
    } catch { return whole; }
  }).replace(/@import\s+(?!url\()(['"])(.*?)\1/gi, (whole, quote, raw) => {
    try { return '@import "' + proxyPath(new URL(raw, baseUrl).href, "resource") + '";'; }
    catch { return whole; }
  });
}

function rewriteSrcset(value, baseUrl) {
  return value.split(",").map(candidate => {
    const bits = candidate.trim().split(/\s+/);
    if (!bits[0] || isSpecialUrl(bits[0])) return candidate;
    try { bits[0] = proxyPath(new URL(bits[0], baseUrl).href, "resource"); } catch {}
    return bits.join(" ");
  }).join(", ");
}

function buildClientBridge(baseUrl) {
  const serializedBase = JSON.stringify(baseUrl).replace(/</g, "\\u003c");
  const code = [
    "(function(){",
    "const BASE=" + serializedBase + ";",
    "const special=/^(#|data:|blob:|javascript:|mailto:|tel:|about:)/i;",
    "function urlOf(value){try{const raw=value instanceof Request?value.url:String(value);if(!raw||special.test(raw)||raw.startsWith('/view/')||raw.startsWith('/resource/')||raw.startsWith('/submit/'))return null;const u=new URL(raw,BASE);if(u.origin===location.origin&&(u.pathname.startsWith('/view/')||u.pathname.startsWith('/resource/')||u.pathname.startsWith('/submit/')))return null;if(u.origin===location.origin){const base=new URL(BASE);u.protocol=base.protocol;u.host=base.host;}return ['http:','https:'].includes(u.protocol)?u.href:null;}catch(e){return null;}}",
    "function token(url){return btoa(unescape(encodeURIComponent(url))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/g,'');}",
    "function route(value,kind){const u=urlOf(value);return u?('/'+kind+'/'+token(u)):value;}",
    "const nativeFetch=window.fetch.bind(window);",
    "window.fetch=function(input,init){try{if(input instanceof Request){const mapped=route(input.url,'resource');if(mapped!==input.url)return nativeFetch(new Request(mapped,input),init);}else{const mapped=route(input,'resource');if(mapped!==input)return nativeFetch(mapped,init);}}catch(e){}return nativeFetch(input,init);};",
    "const nativeOpen=XMLHttpRequest.prototype.open;",
    "XMLHttpRequest.prototype.open=function(method,url){const args=Array.prototype.slice.call(arguments);args[1]=route(url,'resource');return nativeOpen.apply(this,args);};",
    "if(window.open){const nativeWindowOpen=window.open.bind(window);window.open=function(url){return nativeWindowOpen(route(url,'view'),...Array.prototype.slice.call(arguments,1));};}",
    "function setIfChanged(node,attr,value){if(value!==null&&value!==undefined&&node.getAttribute(attr)!==value)node.setAttribute(attr,value);}",
    "function rewriteNode(node){if(!node||node.nodeType!==1)return;const tag=node.tagName.toLowerCase();const attrs=tag==='a'||tag==='area'?['href']:tag==='form'?['action']:tag==='button'||(tag==='input'&&node.hasAttribute('formaction'))?['formaction']:tag==='link'?['href']:['src','poster','data','href','xlink:href','srcset'];for(const attr of attrs){if(!node.hasAttribute(attr))continue;const raw=node.getAttribute(attr);if(attr==='srcset'){const mapped=raw.split(',').map(part=>{const bits=part.trim().split(/\\s+/);if(bits[0])bits[0]=route(bits[0],'resource');return bits.join(' ');}).join(', ');setIfChanged(node,attr,mapped);}else if(raw&&!special.test(raw)){const kind=(tag==='a'||tag==='area')?'view':(tag==='form'||attr==='formaction')?'submit':'resource';setIfChanged(node,attr,route(raw,kind));}}if(node.hasAttribute('style')){const raw=node.getAttribute('style');const mapped=raw.replace(/url\\((['\\"]?)(.*?)\\1\\)/gi,(all,q,u)=>'url(\"'+route(u,'resource')+'\")');setIfChanged(node,'style',mapped);}}",
    "function scanAddedTree(root){rewriteNode(root);const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT);let node;while((node=walker.nextNode()))rewriteNode(node);}",
    "const observer=new MutationObserver(records=>{const roots=new Set();for(const record of records){if(record.type==='attributes')rewriteNode(record.target);for(const node of record.addedNodes){if(node.nodeType===1)roots.add(node);}}for(const root of roots){let parent=root.parentElement;let nested=false;while(parent){if(roots.has(parent)){nested=true;break;}parent=parent.parentElement;}if(!nested)scanAddedTree(root);}});",
    "observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['href','src','action','formaction','data','poster','srcset','style']});",    "const observer=new MutationObserver(records=>{for(const record of records){if(record.type==='attributes')rewriteNode(record.target);for(const node of record.addedNodes){if(node.nodeType===1){rewriteNode(node);node.querySelectorAll('a[href],area[href],form[action],button[formaction],input[formaction],link[href],img[src],script[src],iframe[src],source[src],video[src],audio[src],object[data],embed[src],[poster],[srcset]').forEach(rewriteNode);}}}});",
    "observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['href','src','action','formaction','data','poster','srcset','style']});",
    "})();"
  ].join("");
  return "<script data-zaluea-bridge>" + code + "</script>";
}

function rewriteHtml(html, baseUrl) {
  const $ = cheerio.load(html);
  $("base").remove();

  $("a[href], area[href]").each((_, el) => {
    const value = $(el).attr("href");
    if (!isSpecialUrl(value)) {
      try { $(el).attr("href", proxyPath(new URL(value, baseUrl).href, "view")); } catch {}
    }
  });

  $("button[formaction], input[formaction]").each((_, el) => {
    const value = $(el).attr("formaction");
    if (!isSpecialUrl(value)) {
      try { $(el).attr("formaction", proxyPath(new URL(value, baseUrl).href, "submit")); } catch {}
    }
  });

  $("form").each((_, el) => {
    const action = $(el).attr("action") || baseUrl;
    if (!isSpecialUrl(action)) {
      try { $(el).attr("action", proxyPath(new URL(action, baseUrl).href, "submit")); } catch {}
    }
  });

  $("img[src], script[src], iframe[src], source[src], video[src], audio[src], track[src], input[src], embed[src], object[data]").each((_, el) => {
    const attribute = el.tagName === "object" ? "data" : "src";
    const value = $(el).attr(attribute);
    if (!isSpecialUrl(value)) {
      try { $(el).attr(attribute, proxyPath(new URL(value, baseUrl).href, "resource")); } catch {}
    }
  });

  $("link[href]").each((_, el) => {
    const value = $(el).attr("href");
    if (!isSpecialUrl(value)) {
      try { $(el).attr("href", proxyPath(new URL(value, baseUrl).href, "resource")); } catch {}
    }
  });

  $("[poster]").each((_, el) => {
    try { $(el).attr("poster", proxyPath(new URL($(el).attr("poster"), baseUrl).href, "resource")); } catch {}
  });
  $("[srcset]").each((_, el) => $(el).attr("srcset", rewriteSrcset($(el).attr("srcset"), baseUrl)));
  $("[style]").each((_, el) => $(el).attr("style", rewriteCss($(el).attr("style"), baseUrl)));
  $("style").each((_, el) => $(el).text(rewriteCss($(el).text(), baseUrl)));

  $("[xlink\\:href]").each((_, el) => {
    try { $(el).attr("xlink:href", proxyPath(new URL($(el).attr("xlink:href"), baseUrl).href, "resource")); } catch {}
  });

  $('meta[http-equiv="refresh" i]').each((_, el) => {
    const content = $(el).attr("content") || "";
    const match = content.match(/^(\s*\d+\s*;\s*url\s*=\s*)(.*)$/i);
    if (match) {
      const raw = match[2].replace(/^['"]|['"]$/g, "");
      try { $(el).attr("content", match[1] + proxyPath(new URL(raw, baseUrl).href, "view")); } catch {}
    }
  });

  $("form[target]").removeAttr("target");
  const head = $("head");
  if (head.length) head.prepend(buildClientBridge(baseUrl));
  else $.root().prepend(buildClientBridge(baseUrl));
  return $.html();
}

function isHtml(contentType = "") { return /text\/html|application\/xhtml\+xml/i.test(contentType); }
function isCss(contentType = "") { return /text\/css/i.test(contentType); }

async function readLimitedBody(stream, limit) {
  if (!stream) return Buffer.alloc(0);
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new Error("The destination response is too large for this preview.");
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, total);
  } finally {
    reader.releaseLock();
  }
}

async function handleProxy(req, res, kind) {
  let target;
  try { target = decodeTarget(req.params.token); }
  catch (error) { return res.status(400).send(error.message); }

  if (kind === "submit" && req.method === "GET" && req.originalUrl.includes("?")) {
    const submitted = new URLSearchParams(req.originalUrl.split("?")[1]);
    const parsed = new URL(target);
    for (const [key, value] of submitted) parsed.searchParams.append(key, value);
    target = parsed.href;
  }

  const method = req.method.toUpperCase();
  const body = Buffer.isBuffer(req.body) ? req.body : undefined;
  if (body && body.length > MAX_REQUEST_BYTES) return res.status(413).send("Request body is too large.");
  const jar = sessionJars.get(req.zalueaSession.sid) || new CookieJar();
  sessionJars.set(req.zalueaSession.sid, jar);

  let result;
  try {
    result = await fetchWithRedirects(target, method, req.headers, body, jar);
    const upstream = result.response;
    const contentType = upstream.headers.get("content-type") || "application/octet-stream";
    const headersToSet = { "Cache-Control": "no-store", "Content-Type": contentType };
    const disposition = upstream.headers.get("content-disposition");
    if (disposition) headersToSet["Content-Disposition"] = disposition;

    let data = await readLimitedBody(upstream.body, MAX_RESPONSE_BYTES);
    if (isHtml(contentType)) {
      data = Buffer.from(rewriteHtml(data.toString("utf8"), result.finalUrl));
      headersToSet["Content-Type"] = "text/html; charset=utf-8";
    } else if (isCss(contentType)) {
      data = Buffer.from(rewriteCss(data.toString("utf8"), result.finalUrl));
      headersToSet["Content-Type"] = "text/css; charset=utf-8";
    }

    res.status(upstream.status);
    for (const [key, value] of Object.entries(headersToSet)) res.setHeader(key, value);
    if (method === "HEAD" || upstream.status === 204 || upstream.status === 304) return res.end();
    res.send(data);
  } catch (error) {
    const message = error?.message || "Proxy request failed.";
    const status = /blocked|valid URL|hostname|ports|protocol|credentials|too many redirects|redirect limit/i.test(message) ? 400 : 502;
    if (!res.headersSent) res.status(status).type("text/plain").send("Zaluea could not load this page: " + message);
  } finally {
    if (result?.dispatcher) {
      try { await result.dispatcher.close(); } catch {}
    }
  }
}

app.use("/submit", express.raw({ type: () => true, limit: MAX_REQUEST_BYTES }));
app.use("/resource", express.raw({ type: () => true, limit: MAX_REQUEST_BYTES }));
app.use("/login", express.raw({ type: () => true, limit: "16kb" }));

app.get("/", (_req, res) => res.sendFile(path.join(SITE_DIR, "index.html")));
app.get("/api/status", (req, res) => res.json({ authenticated: Boolean(getSession(req)) }));

app.post("/login", (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const current = loginAttempts.get(ip) || { count: 0, until: 0 };
  if (current.until > Date.now() && current.count >= 10) return res.status(429).send("Too many login attempts. Try again later.");
  const body = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  const password = new URLSearchParams(body).get("password") || "";
  if (!safeEqual(password, PASSWORD)) {
    current.count++;
    if (current.count >= 10) current.until = Date.now() + 15 * 60 * 1000;
    loginAttempts.set(ip, current);
    return res.status(401).send("Incorrect password.");
  }
  loginAttempts.delete(ip);
  newSession(res);
  res.json({ ok: true });
});

app.post("/logout", requireSession, (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

app.get("/view/:token", requireSession, (req, res) => handleProxy(req, res, "view"));
app.all("/resource/:token", requireSession, (req, res) => handleProxy(req, res, "resource"));
app.all("/submit/:token", requireSession, (req, res) => handleProxy(req, res, "submit"));

app.use(express.static(SITE_DIR, {
  dotfiles: "deny",
  index: false,
  fallthrough: true,
  setHeaders(res) { res.setHeader("Cache-Control", "public, max-age=300"); }
}));
app.use((_req, res) => res.status(404).send("Not found."));

setInterval(() => {
  const now = Date.now();
  for (const [sid, session] of sessions) {
    if (session.expiresAt < now) {
      sessions.delete(sid);
      sessionJars.delete(sid);
    }
  }
  for (const [ip, item] of loginAttempts) {
    if (item.until && item.until < now) loginAttempts.delete(ip);
  }
}, 10 * 60 * 1000).unref();

app.listen(PORT, HOST, () => {
  console.log("Zaluea custom proxy listening on http://" + HOST + ":" + PORT);
});
