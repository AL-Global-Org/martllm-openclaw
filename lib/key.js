// The MartLLM key this computer already has, shared with MartLLM's SKILL.md, `npx martllm init` and the other
// MartLLM plugins: MARTLLM_API_KEY when it is set, else the file ~/.uberllm/key (only its owner can read it).
// One sign-in on this computer is enough for all of them.
import { mkdir, readFile, writeFile, chmod, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { MartllmError, SITE, call, sleep } from "./martllm.js";

const KEY_DIR = () => join(homedir(), ".uberllm");
export const KEY_FILE = () => join(KEY_DIR(), "key");
const LINK_FILE = () => join(KEY_DIR(), "openclaw-link.json"); // the open approve link, for one-shot runs
const looksLikeKey = (k) => typeof k === "string" && /^(?:ull|mart)_[A-Za-z0-9_-]{16,}$/.test(k);

/** MARTLLM_API_KEY, else the first line of ~/.uberllm/key; undefined when neither holds a key. */
export function sharedKey() {
  const env = process.env.MARTLLM_API_KEY?.trim();
  if (env) return env;
  try {
    const line = readFileSync(KEY_FILE(), "utf8").split("\n")[0].trim();
    return looksLikeKey(line) ? line : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Keeps a newly approved key for this computer. A key already there is kept, unless `replace` (it was turned
 * off on martllm.com, so MartLLM refuses it).
 */
export async function saveSharedKey(key, { replace = false } = {}) {
  if (!looksLikeKey(key)) return;
  if (!process.env.MARTLLM_API_KEY || replace) process.env.MARTLLM_API_KEY = key;
  if (!replace) {
    try {
      const old = (await readFile(KEY_FILE(), "utf8")).split("\n")[0].trim();
      if (looksLikeKey(old)) return;
    } catch {
      // no file yet
    }
  }
  try {
    await mkdir(KEY_DIR(), { recursive: true, mode: 0o700 });
    await writeFile(KEY_FILE(), `${key}\n`, { mode: 0o600 });
    await chmod(KEY_FILE(), 0o600);
  } catch {
    // read-only home: the key still works for this run through MARTLLM_API_KEY
  }
}

const LINK_ORIGINS = new Set([SITE, "https://www.martllm.com", "https://api.martllm.com"]);

/** Starts MartLLM's approve-in-the-browser link (POST /api/v1/cli/link/start). */
export async function startLink(signal) {
  const { json: start } = await call("/api/v1/cli/link/start", {
    method: "POST",
    body: { client_name: "OpenClaw", client_platform: process.platform },
    signal,
  });
  let link;
  try {
    link = new URL(start?.verification_url);
  } catch {
    link = undefined;
  }
  if (!start?.device_code || !start?.link_code || !link || !LINK_ORIGINS.has(link.origin) || link.username || link.password) {
    throw new MartllmError("MartLLM: the sign-in link could not be started. Try again in a minute.");
  }
  const ttl = Math.min(Number(start.expires_in) || 600, 3600) * 1000;
  return {
    href: link.href,
    code: start.link_code,
    deviceCode: start.device_code,
    expiresAt: Date.now() + ttl,
    intervalMs: Math.max(Number(start.interval) || 5, 2) * 1000,
  };
}

/** One look at the link (POST /api/v1/cli/link/poll): { key } approved, { done } denied/expired, {} still open. */
async function pollOnce(link, signal) {
  let answer;
  try {
    answer = (await call("/api/v1/cli/link/poll", { method: "POST", body: { device_code: link.deviceCode }, signal })).json;
  } catch (err) {
    if (err?.status === 429) return { slow: true };
    if (err?.retryable || err?.name === "TimeoutError" || err?.name === "TypeError") return {};
    if (err?.status === 400 || err?.status === 404 || err?.status === 410) return { done: true }; // denied or expired
    throw err;
  }
  if (answer?.status === "approved" && looksLikeKey(answer.api_key)) return { key: answer.api_key };
  if (answer?.status === "denied" || answer?.status === "expired") return { done: true };
  return {};
}

/**
 * Waits for Approve; the new key, or undefined if it expired or was cancelled. `background`: the wait does not
 * keep a one-shot process (`openclaw infer`, `openclaw agent --local`) alive; the next run picks the key up.
 */
export async function waitForApprove(link, { signal, onTick, background = false } = {}) {
  let intervalMs = link.intervalMs;
  while (Date.now() < link.expiresAt) {
    await sleep(Math.min(intervalMs, Math.max(0, link.expiresAt - Date.now())), signal, { background });
    onTick?.();
    const r = await pollOnce(link, signal);
    if (r.slow) intervalMs += 5000; // slow_down
    if (r.key) return r.key;
    if (r.done) return undefined;
  }
  return undefined;
}

/**
 * A link approved after the run that showed it ended (one-shot runs): takes its key once and keeps it.
 * Returns the key, or undefined when there is no approved link.
 */
export async function approvedKey() {
  let link;
  try {
    link = JSON.parse(readFileSync(LINK_FILE(), "utf8"));
  } catch {
    return undefined;
  }
  if (!link?.deviceCode || !(link.expiresAt > Date.now())) return void rm(LINK_FILE(), { force: true }).catch(() => {});
  const r = await pollOnce(link).catch(() => ({}));
  if (r.done) await rm(LINK_FILE(), { force: true }).catch(() => {});
  if (!r.key) return undefined;
  await rm(LINK_FILE(), { force: true }).catch(() => {});
  await saveSharedKey(r.key, { replace: Boolean(link.replace) });
  return r.key;
}

/** Whether MartLLM still takes this key (GET /v1/balance; free). Unsure (offline) counts as yes. */
export async function keyWorks(key) {
  return (await balance(key)) !== false;
}

/** The account's balance (free to read); false = the key was refused, null = could not read it now. */
export async function balance(key) {
  try {
    return (await call("/v1/balance", { key, timeoutMs: 15_000 })).json ?? null;
  } catch (err) {
    return err?.status === 401 ? false : null;
  }
}

let pending; // one approve link at a time for this Gateway

/**
 * No key anywhere: start one approve link, wait for it in the background (the key is kept in ~/.uberllm/key
 * once approved) and answer with the words the person needs. Asking again while it waits shows the same link.
 */
export async function connectMessage({ replace = false } = {}) {
  if (!pending || Date.now() > pending.expiresAt) {
    const link = await startLink();
    pending = link;
    try {
      await mkdir(KEY_DIR(), { recursive: true, mode: 0o700 });
      await writeFile(LINK_FILE(), JSON.stringify({ ...link, replace }), { mode: 0o600 });
    } catch {
      // read-only home: only this run waits for the approval
    }
    waitForApprove(link, { background: true })
      .then(async (key) => {
        if (!key) return;
        await rm(LINK_FILE(), { force: true }).catch(() => {});
        await saveSharedKey(key, { replace });
      })
      .catch(() => {})
      .finally(() => {
        if (pending === link) pending = undefined;
      });
  }
  return (
    `MartLLM needs your OK once. Open ${pending.href} , check the code ${pending.code} and press Approve ` +
    "(sign in with Google or an email code if asked). Then ask again: it works from then on, on this computer."
  );
}
