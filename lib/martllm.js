// MartLLM REST client used by the OpenClaw plugin. Plain fetch, no dependencies.
// Endpoints and fields: https://martllm.com/SKILL.md and https://martllm.com/docs/media
import { randomUUID } from "node:crypto";

export const VERSION = "1.0.2"; // kept equal to package.json by check.mjs
export const API = "https://api.martllm.com";
export const V1 = `${API}/v1`;
export const SITE = "https://martllm.com";
// MartLLM names the calling app from these (Dashboard > Activity shows "openclaw").
export const ATTRIBUTION = { "HTTP-Referer": "https://openclaw.ai", "X-Title": "OpenClaw" };
const USER_AGENT = `openclaw-plugin-martllm/${VERSION}`;
const ADD_CREDIT = `${SITE}/dashboard/account#add-credit`;
const RECONNECT = "ask the agent to connect MartLLM (one press of Approve), or run openclaw models auth login --provider martllm";

export class MartllmError extends Error {
  constructor(message, { status, code, retryable } = {}) {
    super(message);
    this.name = "MartllmError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function errorFrom(status, json, text) {
  const err = json?.error ?? {};
  const code = typeof err.code === "string" ? err.code : typeof json?.code === "string" ? json.code : undefined;
  let message = (typeof err.message === "string" && err.message) || (typeof json?.message === "string" && json.message) || "";
  if (!message) message = text && text.length < 300 ? text.trim() : `HTTP ${status}`;
  if (status === 401) message += ` Connect MartLLM again: ${RECONNECT}`;
  if (status === 402 && code === "insufficient_credits") message += ` Add credit: ${ADD_CREDIT}`;
  return new MartllmError(`MartLLM: ${message}${code ? ` (${code})` : ""}`, {
    status,
    code,
    retryable: status === 429 || status >= 500 || err.retryable === true,
  });
}

function withTimeout(signal, timeoutMs) {
  const t = AbortSignal.timeout(Math.max(1000, timeoutMs));
  return signal ? AbortSignal.any([signal, t]) : t;
}

/** One HTTP call. Throws MartllmError on a non-2xx answer; returns { status, json, headers }. */
export async function call(path, { key, method = "GET", body, form, signal, timeoutMs = 60_000, idempotencyKey } = {}) {
  const headers = { "User-Agent": USER_AGENT, ...ATTRIBUTION, accept: "application/json" };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    method,
    headers,
    body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
    signal: withTimeout(signal, timeoutMs),
  });
  const text = await res.text();
  let json;
  try {
    json = text ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }
  if (!res.ok) throw errorFrom(res.status, json, text);
  return { status: res.status, json, headers: res.headers };
}

/** Downloads a result file (artifacts need the same key). Returns { buffer, mimeType }. */
export async function download(url, { key, signal, timeoutMs = 300_000 }) {
  const own = url.startsWith(`${API}/`);
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, ...(own && key ? { Authorization: `Bearer ${key}` } : {}) },
    signal: withTimeout(signal, timeoutMs),
  });
  if (!res.ok) throw errorFrom(res.status, undefined, await res.text().catch(() => ""));
  // ponytail: whole file in memory (videos are tens of MB); stream to disk if hosts start passing paths.
  const buffer = Buffer.from(await res.arrayBuffer());
  if (!buffer.length) throw new MartllmError("MartLLM: the finished file was empty.");
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
  return { buffer, mimeType: type && type !== "application/octet-stream" ? type : sniff(buffer) };
}

/** Picture/video/audio type from the first bytes, for inline answers without a content type. */
export function sniff(b) {
  const hex = b.subarray(0, 12).toString("hex");
  if (hex.startsWith("89504e47")) return "image/png";
  if (hex.startsWith("ffd8ff")) return "image/jpeg";
  if (hex.startsWith("52494646") && b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  if (b.subarray(4, 8).toString() === "ftyp") return "video/mp4";
  if (hex.startsWith("494433") || hex.startsWith("fff")) return "audio/mpeg";
  if (hex.startsWith("52494646") && b.subarray(8, 12).toString() === "WAVE") return "audio/wav";
  return "application/octet-stream";
}

export function extensionFor(mimeType) {
  return (
    { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4", "video/webm": "webm",
      "video/quicktime": "mov", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg" }[mimeType] ?? "bin"
  );
}

// --- model catalog (keyless reads, cached) ---------------------------------

const cache = new Map();
function cached(cacheKey, ttlMs, load) {
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = load().catch((err) => {
    if (cache.get(cacheKey)?.value === value) cache.delete(cacheKey); // failures are not cached
    throw err;
  });
  cache.set(cacheKey, { at: Date.now(), value });
  return value;
}

const modelPath = (id) => `/v1/models/${id.split("/").map(encodeURIComponent).join("/")}`;

/** One model with its request schema (`parameters`), endpoints and prices. */
export function modelInfo(id, { signal } = {}) {
  return cached(`info:${id}`, 10 * 60_000, async () => {
    const { json } = await call(modelPath(id), { signal, timeoutMs: 15_000 });
    return json?.data && !Array.isArray(json.data) ? json.data : json;
  });
}

/** Live list of one kind of model: chat, image, video, music. */
export function listModels(type, { key, signal } = {}) {
  return cached(`list:${type}`, 5 * 60_000, async () => {
    const { json } = await call(`/v1/models?type=${encodeURIComponent(type)}`, { key, signal, timeoutMs: 15_000 });
    return Array.isArray(json?.data) ? json.data : [];
  });
}

/** OpenAI models are left out, as MartLLM's public price catalog (/mcp/public) leaves them out; never offer or send one. */
export const isBlockedModel = (id) => typeof id === "string" && id.toLowerCase().startsWith("openai/");

// --- request shaping ---------------------------------------------------------

/**
 * Fits wanted fields to the model's own request schema before anything is spent.
 * kind "hint": a setting the model may not have (shape, size, sound): left out and listed in `ignored`.
 * kind "need": content the user asked for (a source picture, lyrics): refused with a plain reason.
 * Without a schema everything is sent as is; MartLLM refuses a bad request before any charge.
 */
export function fitToSchema(model, info, wants) {
  const props = info?.parameters?.properties;
  const body = {};
  const ignored = [];
  for (const [field, value, kind, label] of wants) {
    if (value === undefined || value === null || (Array.isArray(value) && !value.length)) continue;
    if (!props) {
      body[field] = value;
      continue;
    }
    const spec = props[field];
    const fitted = spec ? fitValue(spec, value) : undefined;
    if (fitted !== undefined) {
      body[field] = fitted;
    } else if (kind === "need") {
      throw new MartllmError(
        `MartLLM: ${model} does not take ${label ?? field}${spec?.maxItems ? ` (at most ${spec.maxItems})` : ""}. ` +
          `Pick another model: ${SITE}/models`,
        { code: "unsupported_input" },
      );
    } else {
      ignored.push(field);
    }
  }
  return { body, ignored };
}

function fitValue(spec, value) {
  if (Array.isArray(value)) return spec.maxItems && value.length > spec.maxItems ? undefined : value;
  const allowed = spec.enum;
  if (!Array.isArray(allowed) || !allowed.length) return value;
  if (allowed.includes(value)) return value;
  if (typeof value === "number") {
    const nums = allowed.filter((v) => typeof v === "number");
    if (!nums.length) return undefined;
    // Nearest allowed length; the longer one on a tie.
    return nums.reduce((best, v) => {
      const d = Math.abs(v - value);
      const bd = Math.abs(best - value);
      return d < bd || (d === bd && v > best) ? v : best;
    });
  }
  if (typeof value === "string") {
    return allowed.find((v) => typeof v === "string" && v.toLowerCase() === value.toLowerCase());
  }
  return undefined;
}

/** True when the model's schema takes a source picture. */
export function takesPictures(info) {
  const p = info?.parameters?.properties ?? {};
  return Boolean(p.image_url || p.input_images || p.image);
}

/** A source picture or clip as MartLLM takes it: an https link, a data: URI, or an uploaded file. */
export async function sourceUrl(asset, { key, signal, kind = "image" }) {
  if (typeof asset?.url === "string" && /^https:\/\//i.test(asset.url)) return asset.url;
  if (typeof asset?.url === "string" && /^data:/i.test(asset.url)) return asset.url;
  const buffer = asset?.buffer;
  if (!buffer?.length) throw new MartllmError(`MartLLM: a source ${kind} has no data.`);
  const mimeType = asset.mimeType || sniff(buffer);
  // Requests must stay under 10 MB, so larger files go up once through /v1/files (free, kept 24 h).
  if (kind === "image" && buffer.length <= 1_500_000) return `data:${mimeType};base64,${buffer.toString("base64")}`;
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: mimeType }), asset.fileName || `source.${extensionFor(mimeType)}`);
  const { json } = await call("/v1/files", { key, method: "POST", form, signal, timeoutMs: 120_000 });
  const ref = json?.url || json?.id;
  if (!ref) throw new MartllmError("MartLLM: the file upload gave no link.");
  return ref;
}

// --- jobs (video, music) -------------------------------------------------------

/**
 * Starts a job and waits for it. The same Idempotency-Key is reused when the start is retried,
 * so a lost answer never starts (or bills) a second job.
 */
export async function runJob(route, body, { key, signal, deadlineMs, label }) {
  const idempotencyKey = randomUUID();
  const until = Date.now() + deadlineMs;
  let started;
  for (let attempt = 1; ; attempt++) {
    try {
      started = await call(route, { key, method: "POST", body, signal, timeoutMs: 120_000, idempotencyKey });
      break;
    } catch (err) {
      const transient = err?.name === "TimeoutError" || err?.name === "TypeError" || err?.retryable;
      if (!transient || attempt >= 3 || signal?.aborted || err?.code === "insufficient_credits") throw err;
      await sleep(2000 * attempt, signal);
    }
  }
  const id = started.json?.id;
  if (!id) throw new MartllmError(`MartLLM: the ${label} job did not start.`);
  let job = started.json;
  const pollPath = typeof job.poll_url === "string" ? job.poll_url : `${route}/${encodeURIComponent(id)}`;
  while (!["succeeded", "failed", "canceled", "expired"].includes(job.status)) {
    if (Date.now() > until) {
      throw new MartllmError(
        `MartLLM: the ${label} job ${id} is still running. It keeps going and shows in ${SITE}/dashboard/logs; ` +
          "ask again later instead of starting a new one.",
        { code: "still_running" },
      );
    }
    await sleep(5000, signal);
    try {
      job = (await call(pollPath, { key, signal, timeoutMs: 30_000 })).json ?? job;
    } catch (err) {
      if (!(err?.retryable || err?.name === "TimeoutError" || err?.name === "TypeError") || signal?.aborted) throw err;
    }
  }
  if (job.status !== "succeeded") {
    const why = job.error?.message || job.status;
    throw new MartllmError(`MartLLM: the ${label} was not made (${why}). Nothing was charged.`, {
      code: job.error?.code ?? job.status,
      retryable: job.error?.retryable === true,
    });
  }
  return job;
}

export function sleep(ms, signal, { background = false } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    if (background) t.unref?.(); // does not keep the process alive on its own
    signal?.addEventListener("abort", () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });
}
