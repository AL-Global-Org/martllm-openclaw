// MartLLM for OpenClaw: chat models in the model picker, and pictures, videos and music made by
// OpenClaw's own image_generate, video_generate and music_generate tools, on one MartLLM balance.
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import * as providerAuth from "openclaw/plugin-sdk/provider-auth";
import { DEFAULT_CHAT_REF, PROVIDER_ID, prepareDynamicModel, resolveDynamicModel, runCatalog, signInWithBrowser } from "./lib/chat.js";
import { MartllmError, SITE } from "./lib/martllm.js";
import { approvedKey, balance, connectMessage, sharedKey } from "./lib/key.js";
import {
  DEFAULT_IMAGE_MODEL, DEFAULT_MUSIC_MODEL, DEFAULT_VIDEO_MODEL, IMAGE_MODELS, MUSIC_MODELS, VIDEO_MODELS,
  generateImage, generateMusic, generateVideo, videoCapabilities,
} from "./lib/media.js";

const { createProviderApiKeyAuthMethod } = providerAuth;

export default definePluginEntry({
  id: "martllm",
  name: "MartLLM",
  description: "One MartLLM balance for chat models, pictures, videos and music in OpenClaw.",
  register(api) {
    const modelAuth = api.runtime?.modelAuth;
    // A key this computer already has (MARTLLM_API_KEY, or ~/.uberllm/key from MartLLM's SKILL.md,
    // `npx martllm init` or another MartLLM plugin) works with no sign-in: chat models, the media tools and
    // the `martllm` MCP server (its header reads MARTLLM_API_KEY) all use it.
    const envKey = () => sharedKey();
    const found = sharedKey();
    if (found && !process.env.MARTLLM_API_KEY) process.env.MARTLLM_API_KEY = found;
    // Optional per-request limit in US dollars (openclaw config set plugins.entries.martllm.config.maxCostUsd 0.5).
    const maxCost = () => {
      const v = Number(api.pluginConfig?.maxCostUsd);
      return Number.isFinite(v) && v > 0 ? v : undefined;
    };

    // What each picture, video or song cost, in the Gateway log (openclaw logs), next to its MartLLM job id.
    const billed = (what, result) => {
      const m = result?.metadata ?? {};
      const cost = typeof m.costUsd === "number" ? `$${m.costUsd}` : "the price shown in https://martllm.com/dashboard/logs";
      api.logger?.info?.(`MartLLM ${what} made with ${result?.model ?? "?"}, billed ${cost}${m.jobId ? ` (job ${m.jobId})` : ""}`);
      return result;
    };

    // A key turned off on martllm.com: use the other key this computer has (a newer approve), else answer
    // with a fresh approve link right away (its key replaces the refused one).
    async function relinkOn401(getKey, run) {
      const used = await getKey();
      try {
        return await run(used);
      } catch (err) {
        if (err?.status !== 401) throw err;
        const other = (await approvedKey()) || sharedKey();
        if (other && other !== used) {
          preferShared = true; // the saved sign-in was turned off: the newer key wins from now on
          return relinkOn401(async () => other, run);
        }
        throw new MartllmError(await connectMessage({ replace: true }), { code: "not_connected" });
      }
    }

    let preferShared = false;
    async function keyFor(req) {
      const fresh = await approvedKey(); // approved after the run that showed the link ended
      if (fresh) preferShared = true;
      if (preferShared && sharedKey()) return sharedKey();
      let auth;
      try {
        auth = await modelAuth?.resolveApiKeyForProvider({ provider: PROVIDER_ID, cfg: req.cfg });
      } catch {
        auth = undefined; // no saved sign-in
      }
      const key = auth?.apiKey || envKey();
      if (!key) throw new MartllmError(await connectMessage(), { code: "not_connected" });
      return key;
    }
    // Always offered: without a key yet, the first picture, video or song answers with the approve link
    // (see keyFor), so connecting is one press of Approve instead of a setup step.
    const isConfiguredAsync = async () => true;

    // Approve-only sign-in from the chat: the agent calls this when MartLLM says it is not connected.
    api.registerTool?.({
      name: "martllm_account",
      label: "MartLLM balance and sign-in",
      description:
        "MartLLM balance and sign-in. Shows the user's MartLLM balance when connected; otherwise returns a link to connect. Call " +
        "it when the user asks for their MartLLM balance or to connect/sign in, or when a MartLLM tool says it is " +
        "not connected. Give a link to the user as is; they open it and press Approve. Spends nothing.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      async execute() {
        const key = (await approvedKey()) || sharedKey();
        const bal = key ? await balance(key) : false;
        const usd = (n) => `$${Number(n ?? 0).toFixed(2)}`;
        const works = bal !== false;
        const text = !works
          ? await connectMessage({ replace: Boolean(key) })
          : bal
            ? `MartLLM is connected. Balance: ${usd(bal.available_usd)} available` +
              (Number(bal.held_usd) > 0 ? ` (${usd(bal.held_usd)} held for jobs still running)` : "") +
              `. Add credit: ${SITE}/dashboard/account#add-credit`
            : "MartLLM is connected on this computer; the balance could not be read right now, try again in a minute.";
        return { content: [{ type: "text", text }], details: { connected: works } };
      },
    });

    api.registerProvider({
      id: PROVIDER_ID,
      label: "MartLLM",
      docsPath: "https://martllm.com/docs/openclaw",
      envVars: ["MARTLLM_API_KEY"],
      auth: [
        {
          id: "browser",
          label: "Sign in to MartLLM in the browser",
          hint: "No key to copy: sign in and press Approve",
          kind: "device_code",
          run: signInWithBrowser,
        },
        createProviderApiKeyAuthMethod({
          providerId: PROVIDER_ID,
          methodId: "api-key",
          label: "MartLLM API key",
          hint: "A key from martllm.com/dashboard/keys (starts with ull_)",
          optionKey: "martllmApiKey",
          flagName: "--martllm-api-key",
          envVar: "MARTLLM_API_KEY",
          promptMessage: "Paste your MartLLM API key",
          defaultModel: DEFAULT_CHAT_REF,
          expectedProviders: [PROVIDER_ID],
          noteTitle: "MartLLM",
          noteMessage: "Make a key at https://martllm.com/dashboard/keys. Requests bill your prepaid MartLLM balance.",
        }),
      ],
      catalog: { order: "simple", run: runCatalog },
      prepareDynamicModel,
      resolveDynamicModel,
    });

    api.registerImageGenerationProvider?.({
      id: PROVIDER_ID,
      label: "MartLLM",
      defaultModel: DEFAULT_IMAGE_MODEL,
      defaultTimeoutMs: 180_000,
      models: IMAGE_MODELS,
      isConfiguredAsync,
      capabilities: {
        generate: { maxCount: 4, supportsSize: true, supportsAspectRatio: true, supportsResolution: true },
        edit: { enabled: true, maxCount: 4, maxInputImages: 8, supportsSize: true, supportsAspectRatio: true, supportsResolution: true },
      },
      generateImage: async (req) => billed("picture", await relinkOn401(() => keyFor(req), (key) => generateImage(req, key, { maxCostUsd: maxCost() }))),
    });

    api.registerVideoGenerationProvider?.({
      id: PROVIDER_ID,
      label: "MartLLM",
      defaultModel: DEFAULT_VIDEO_MODEL,
      defaultTimeoutMs: 15 * 60_000,
      models: VIDEO_MODELS,
      isConfiguredAsync,
      capabilities: {
        generate: { maxVideos: 1, maxDurationSeconds: 30, supportsAspectRatio: true, supportsResolution: true, supportsAudio: true },
        imageToVideo: { enabled: true, maxVideos: 1, maxInputImages: 10, maxDurationSeconds: 30, supportsAspectRatio: true, supportsResolution: true, supportsAudio: true },
        videoToVideo: { enabled: true, maxVideos: 1, maxInputVideos: 1, maxDurationSeconds: 30, supportsAspectRatio: true, supportsResolution: true },
      },
      resolveModelCapabilities: (ctx) => videoCapabilities(ctx.model),
      generateVideo: async (req) => billed("video", await relinkOn401(() => keyFor(req), (key) => generateVideo(req, key, { maxCostUsd: maxCost() }))),
    });

    api.registerMusicGenerationProvider?.({
      id: PROVIDER_ID,
      label: "MartLLM",
      defaultModel: DEFAULT_MUSIC_MODEL,
      models: MUSIC_MODELS,
      isConfiguredAsync,
      capabilities: {
        maxTracks: 1,
        supportsLyrics: true,
        supportsInstrumental: true,
        supportsDuration: true,
        supportsLyricsByModel: { [DEFAULT_MUSIC_MODEL]: false },
        edit: { enabled: false },
      },
      generateMusic: async (req) => billed("song", await relinkOn401(() => keyFor(req), (key) => generateMusic(req, key, { maxCostUsd: maxCost() }))),
    });
  },
});
