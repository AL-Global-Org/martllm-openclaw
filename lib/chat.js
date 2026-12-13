// MartLLM chat models for OpenClaw's model picker, and the browser sign-in that links a key.
import { ATTRIBUTION, MartllmError, SITE, V1, isBlockedModel, listModels, modelInfo } from "./martllm.js";
import { saveSharedKey, sharedKey, startLink, waitForApprove } from "./key.js";

export const PROVIDER_ID = "martllm";
export const DEFAULT_CHAT_MODEL = "anthropic/claude-sonnet-5.5";
export const DEFAULT_CHAT_REF = `${PROVIDER_ID}/${DEFAULT_CHAT_MODEL}`;
// Used only when MartLLM's list gives no number for a model.
const FALLBACK_CONTEXT = 128_000;
const FALLBACK_MAX_TOKENS = 8_192;

const usd = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);

/** One /v1/models row as an OpenClaw model. Agents need tools, so models without tools are left out. */
export function toModelDefinition(row) {
  if (!row || typeof row.id !== "string" || !row.id.trim()) return undefined;
  if (isBlockedModel(row.id) || row.nsfw === true || row.available === false || row.supports_tools === false) return undefined;
  const p = row.pricing ?? {};
  const inputs = row.input_modalities ?? row.architecture?.input_modalities ?? [];
  return {
    id: row.id,
    name: row.display_name || row.id,
    reasoning: row.supports_reasoning === true,
    input: inputs.includes("image") ? ["text", "image"] : ["text"],
    // US dollars per 1M tokens: what buyers paid on average in 7 days, else the cheapest offer now.
    cost: { input: usd(p.input_usd), output: usd(p.output_usd), cacheRead: usd(p.cache_read_usd), cacheWrite: usd(p.cache_write_usd) },
    contextWindow: row.context_length || row.top_provider?.context_length || FALLBACK_CONTEXT,
    maxTokens: row.max_output_tokens || row.top_provider?.max_completion_tokens || FALLBACK_MAX_TOKENS,
  };
}

let lastGood; // the last listing that worked, kept for a short network failure

/** `catalog.run`: the account's live chat list from MartLLM. */
export async function runCatalog(ctx) {
  const apiKey = ctx.resolveProviderApiKey(PROVIDER_ID)?.apiKey || sharedKey();
  if (!apiKey) return null;
  const configured = Object.entries(ctx.config?.models?.providers ?? {}).find(([id]) => id.trim().toLowerCase() === PROVIDER_ID)?.[1];
  const baseUrl = configured?.baseUrl?.trim() || V1;
  let models;
  try {
    models = (await listModels("chat", { key: apiKey })).map(toModelDefinition).filter(Boolean);
    if (models.length) lastGood = models;
  } catch {
    models = lastGood;
  }
  if (!models?.length) return null;
  return { provider: { api: "openai-completions", baseUrl, apiKey, headers: { ...ATTRIBUTION }, models } };
}

const prepared = new Map(); // model id -> its real definition, read once from MartLLM (no key needed)

/** Reads a model OpenClaw has no catalog row for (keyless GET /v1/models/<id>), so its limits and price are right. */
export async function prepareDynamicModel({ modelId }) {
  if (typeof modelId !== "string" || !modelId.includes("/") || isBlockedModel(modelId) || prepared.has(modelId)) return;
  try {
    const def = toModelDefinition(await modelInfo(modelId));
    if (def) prepared.set(modelId, def);
  } catch {
    // unknown here: resolveDynamicModel still answers with safe defaults, MartLLM says if the id is wrong
  }
}

/** A model typed by hand that the list did not carry (new, or hidden from the picker). */
export function resolveDynamicModel({ modelId }) {
  if (typeof modelId !== "string" || !modelId.includes("/") || isBlockedModel(modelId)) return undefined;
  const known = prepared.get(modelId);
  if (known) return { ...known, provider: PROVIDER_ID, api: "openai-completions", baseUrl: V1, headers: { ...ATTRIBUTION } };
  return {
    id: modelId,
    name: modelId,
    provider: PROVIDER_ID,
    api: "openai-completions",
    baseUrl: V1,
    headers: { ...ATTRIBUTION },
    reasoning: false,
    input: ["text"],
    // ponytail: price unknown until the list carries the model; the bill is in martllm.com/dashboard/logs.
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: FALLBACK_CONTEXT,
    maxTokens: FALLBACK_MAX_TOKENS,
  };
}

/**
 * Browser sign-in: MartLLM's approve link (POST /api/v1/cli/link/start, then /poll). The person signs in,
 * checks the code and presses Approve; the new key is stored by OpenClaw and kept in ~/.uberllm/key so the
 * media tools, the `martllm` MCP server and MartLLM's other tools on this computer use it too.
 */
export async function signInWithBrowser(ctx) {
  const existing = sharedKey();
  if (existing) return connected(ctx, existing);
  const link = await startLink(ctx.signal);
  const minutes = Math.ceil((link.expiresAt - Date.now()) / 60_000);
  const message = "Sign in (Google, or a 6-digit code sent to your email), check the code matches, and press Approve.";
  if (ctx.prompter.deviceCode) {
    await ctx.openUrl(link.href).catch(() => {});
    await ctx.prompter.deviceCode({ title: "Sign in to MartLLM", code: link.code, expiresInMinutes: minutes, message });
  } else {
    await ctx.prompter.note(`Open ${link.href}\n${message}\nCode: ${link.code}`, "Sign in to MartLLM");
    if (!ctx.isRemote) await ctx.openUrl(link.href).catch(() => {});
  }
  ctx.assertCurrent?.();
  const progress = ctx.prompter.progress("Waiting for you to press Approve in the browser…");
  let key;
  try {
    key = await waitForApprove(link, { signal: ctx.signal, onTick: () => ctx.assertCurrent?.() });
  } finally {
    progress.stop(key ? "Connected to MartLLM." : undefined);
  }
  if (!key) throw new MartllmError("MartLLM: the sign-in was not approved in time. Start it again.");
  await saveSharedKey(key);
  return connected(ctx, key);
}

function connected(ctx, key) {
  ctx.assertCurrent?.();
  return {
    profiles: [
      {
        profileId: `${PROVIDER_ID}:default`,
        credential: { type: "api_key", provider: PROVIDER_ID, key },
        secretStorage: { kind: "store", namePrefix: "MARTLLM_API_KEY" },
      },
    ],
    ...(ctx.credentialOnly ? {} : { defaultModel: DEFAULT_CHAT_REF }),
    notes: [
      "MartLLM is connected. Pictures, videos and music now bill your MartLLM balance.",
      `Balance and every request: ${SITE}/dashboard/logs`,
    ],
  };
}
