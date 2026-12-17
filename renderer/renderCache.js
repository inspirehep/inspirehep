const { GetObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function cacheKey(url, raw) {
  return `${raw ? "raw" : "html"}/${url.host}${url.pathname}${url.search}`;
}

function createRenderCache({
  s3Client,
  bucket,
  ttlDays,
  brokenTtlHours,
  now = Date.now,
}) {
  if (!(ttlDays > 0)) {
    throw new Error(`ttlDays must be a positive number, got ${ttlDays}`);
  }
  if (!(brokenTtlHours > 0)) {
    throw new Error(
      `brokenTtlHours must be a positive number, got ${brokenTtlHours}`
    );
  }
  const ttlMs = ttlDays * DAY_MS;
  const brokenTtlMs = brokenTtlHours * HOUR_MS;

  async function get(key) {
    let object;
    try {
      object = await s3Client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key })
      );
    } catch (err) {
      if (err.name === "NoSuchKey") return undefined;
      throw err;
    }

    const objectTtlMs = object.Metadata?.broken === "true" ? brokenTtlMs : ttlMs;
    if (now() - object.LastModified.getTime() >= objectTtlMs) {
      object.Body.destroy();
      return undefined;
    }
    return object.Body.transformToString();
  }

  async function set(key, html, { broken = false } = {}) {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: html,
        ContentType: "text/html; charset=utf-8",
        Metadata: broken ? { broken: "true" } : undefined,
      })
    );
  }

  return { get, set };
}

module.exports = { cacheKey, createRenderCache };
