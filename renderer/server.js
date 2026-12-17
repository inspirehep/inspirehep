const express = require("express");
const puppeteer = require("puppeteer");
const { S3Client } = require("@aws-sdk/client-s3");
const pLimit = require("p-limit");
const promClient = require("prom-client");
const { cacheKey, createRenderCache } = require("./renderCache");
const app = express();
const PORT = process.env.PORT || 8080;
const p_limit = process.env.PLIMIT || 1;
const CACHE_TTL_DAYS = Number(process.env.CACHE_TTL_DAYS || 7);
const BROKEN_RENDER_TTL_HOURS = Number(process.env.BROKEN_RENDER_TTL_HOURS || 1);
const promMid = require('express-prometheus-middleware');

const renderCache = createRenderCache({
  s3Client: new S3Client({
    endpoint: process.env.AWS_S3_ENDPOINT,
    region: "cern",
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
    maxAttempts: 2,
    requestHandler: {
      connectionTimeout: 1000,
      requestTimeout: 2000,
      throwOnRequestTimeout: true,
    },
  }),
  bucket: process.env.AWS_CACHE_NAMESPACE,
  ttlDays: CACHE_TTL_DAYS,
  brokenTtlHours: BROKEN_RENDER_TTL_HOURS,
});

const cacheLookups = new promClient.Counter({
  name: "renderer_cache_lookups_total",
  help: "Render cache lookups by result: hit, miss or error",
  labelNames: ["result"],
});
for (const result of ["hit", "miss", "error"]) cacheLookups.inc({ result }, 0);

async function readFromCache(key) {
  try {
    const html = await renderCache.get(key);
    cacheLookups.inc({ result: html === undefined ? "miss" : "hit" });
    return html;
  } catch (err) {
    cacheLookups.inc({ result: "error" });
    console.warn(`Cache read failed for ${key}: ${err.name}: ${err.message}`);
    return undefined;
  }
}

async function writeToCache(key, html, options) {
  try {
    await renderCache.set(key, html, options);
  } catch (err) {
    console.warn(`Cache write failed for ${key}: ${err.name}: ${err.message}`);
  }
}

function sendAndCache(res, key, html, broken) {
  res.set("Content-Type", "text/html").send(html);
  void writeToCache(key, html, { broken });
}

const MAX_BROWSER_LIFETIME = 1000 * 60 * 10;
const NAVIGATION_TIMEOUT = 20000;
const NON_HTML_PATH = /^\/assets\/|\.(js|mjs|css|map|json|xml|txt|ico|png|jpe?g|gif|svg|webp|avif|woff2?|ttf|otf|eot|pdf|zip|gz|mp4|webm)$/i;

let current = null;
let launching = null;

async function closeBrowser(entry) {
  try {
    await entry.browser.close();
  } catch (err) {
    console.warn("Error closing browser, killing it:", err.message);
  } finally {
    const proc = entry.browser.process();
    if (proc && proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGKILL");
    }
  }
}

function retire(entry) {
  entry.retired = true;
  if (entry.activePages === 0) closeBrowser(entry);
}

async function acquireBrowser() {
  const expired =
    current &&
    (Date.now() - current.startTime > MAX_BROWSER_LIFETIME ||
      !current.browser.connected);
  if (expired) {
    retire(current);
    current = null;
  }
  if (!current) {
    if (!launching) {
      launching = puppeteer
        .launch({
          headless: true,
          args: ["--disable-gpu", "--no-sandbox", "--disable-setuid-sandbox"],
        })
        .then((browser) => {
          current = { browser, startTime: Date.now(), activePages: 0 };
          return current;
        })
        .finally(() => {
          launching = null;
        });
    }
    await launching;
  }
  const entry = current;
  entry.activePages++;
  return entry;
}

function releaseBrowser(entry) {
  entry.activePages--;
  if (entry.retired && entry.activePages === 0) closeBrowser(entry);
}

const limit = pLimit.default(parseInt(p_limit));

app.use(
  promMid({
    metricsPath: "/metrics",
    collectDefaultMetrics: true,
    requestDurationBuckets: [1, 2, 3, 5, 10, 20],
    requestLengthBuckets: [512, 1024, 5120, 10240, 51200, 102400],
    responseLengthBuckets: [512, 1024, 5120, 10240, 51200, 102400],
  })
);

app.get("/healthz", (req, res) => {
  if (current && !current.browser.connected) {
    return res.status(503).send("browser disconnected");
  }
  return res.send("ok");
});

app.get("/render", async (req, res) => {
  const targetUrl = req.query.url;
  const raw = req.query.raw === "true";

  const url = parseTargetUrl(targetUrl);
  if (!url) {
    return res.status(400).send("Missing or invalid ?url= query parameter");
  }

  if (NON_HTML_PATH.test(url.pathname)) {
    return res.status(404).send("Not a renderable page");
  }

  const key = cacheKey(url, raw);
  const cached = await readFromCache(key);
  if (cached !== undefined) {
    return res.set("Content-Type", "text/html").send(cached);
  }

  return limit(() => renderPage(targetUrl, raw, key, res));
});

function parseTargetUrl(value) {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) {
    return null;
  }
  try {
    return new URL(value);
  } catch {
    return null;
  }
}
function trackBrokenRender(page, targetUrl) {
  const apiPrefix = new URL("/api/", targetUrl).href;
  const isApi = (request) => request.url().startsWith(apiPrefix);
  let pendingApi = 0;
  let apiFailed = false;

  page.on("request", (request) => {
    if (isApi(request)) pendingApi++;
  });
  page.on("requestfinished", (request) => {
    if (!isApi(request)) return;
    pendingApi--;
    if (request.response()?.status() >= 500) apiFailed = true;
  });
  page.on("requestfailed", (request) => {
    if (!isApi(request)) return;
    pendingApi--;
    apiFailed = true;
  });

  return () =>
    apiFailed ||
    pendingApi > 0 ||
    new URL(page.url()).pathname.startsWith("/errors/");
}

async function renderPage(targetUrl, raw, key, res) {
  let entry;
  let page;
  try {
    entry = await acquireBrowser();
    page = await entry.browser.newPage();
    const isBroken = trackBrokenRender(page, targetUrl);

    await page.goto(targetUrl, {
      waitUntil: "networkidle2",
      timeout: NAVIGATION_TIMEOUT,
    });

    if (raw) {
      const html = await page.content();
      return sendAndCache(res, key, html, isBroken());
    }

    const html = await page.evaluate(() => {
      let content = "";
      if (document.doctype) {
        content = new XMLSerializer().serializeToString(document.doctype);
      }

      const doc = document.documentElement.cloneNode(true);

      const scripts = doc.querySelectorAll(
        'script:not([type="application/ld+json"])'
      );
      scripts.forEach((s) => s.parentNode.removeChild(s));

      const imports = doc.querySelectorAll("link[rel=import]");
      imports.forEach((i) => i.parentNode.removeChild(i));

      const { origin, pathname } = location;
      if (!doc.querySelector("base")) {
        const base = document.createElement("base");
        base.href = origin + pathname;
        doc.querySelector("head").appendChild(base);
      }

      const absEls = doc.querySelectorAll(
        'link[href^="/"], script[src^="/"], img[src^="/"]'
      );
      absEls.forEach((el) => {
        const href = el.getAttribute("href");
        const src = el.getAttribute("src");
        if (src && /^\/[^/]/i.test(src)) el.src = origin + src;
        else if (href && /^\/[^/]/i.test(href)) el.href = origin + href;
      });

      content += doc.outerHTML;
      return content.replace(/<!--[\s\S]*?-->/g, "");
    });

    return sendAndCache(res, key, html, isBroken());
  } catch (err) {
    console.error(`Render error for ${targetUrl}:`, err.message);
    return res.status(500).send("Rendering failed");
  } finally {
    if (page && !page.isClosed()) {
      try {
        await page.close();
      } catch (err) {
        if (err.message.includes("Protocol error")) {
          console.warn("Page already closed or disconnected.");
        } else {
          console.warn("Error closing page:", err);
        }
      }
    }
    if (entry) releaseBrowser(entry);
  }
}

app.listen(PORT, () => {
  console.log(
    `Render server running at http://localhost:${PORT}/render?url=...`
  );
});

async function shutdown() {
  if (current) await closeBrowser(current);
  process.exit();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
