// Pictures, videos and music for OpenClaw's image_generate, video_generate and music_generate tools.
import {
  MartllmError, call, download, extensionFor, fitToSchema, isBlockedModel, listModels, modelInfo,
  runJob, sniff, sourceUrl, takesPictures,
} from "./martllm.js";

// Defaults when the agent names no model. Every id is checked against the live list by check.mjs.
export const DEFAULT_IMAGE_MODEL = "google/nano-banana-3";
export const DEFAULT_VIDEO_MODEL = "bytedance/seedance-2-5-flash-text-to-video-basic";
export const DEFAULT_MUSIC_MODEL = "suno/suno-v6";

// Shown by `image_generate action=list` and friends. Any other id from martllm.com/models works too.
export const IMAGE_MODELS = [
  DEFAULT_IMAGE_MODEL, "google/nano-banana-3-edit", "google/gemini-2.5-flash-image", "bytedance/seedream-v5-5",
  "bytedance/seedream-v5-5-edit", "black-forest-labs/flux-3-1-image-fast", "black-forest-labs/flux-3-1-image-edit",
  "qwen/qwen-image-2-1-pro", "recraft/recraft-v4-1-flash", "google/imagen-4",
];
export const VIDEO_MODELS = [
  DEFAULT_VIDEO_MODEL, "bytedance/seedance-2-5-flash-image-to-video-basic",
  "bytedance/seedance-2-5-flash-reference-to-video-basic", "bytedance/seedance-2-0-text-to-video",
  "bytedance/seedance-2-0-image-to-video", "kling/kling-v3-standard-text-to-video",
  "kling/kling-v3-standard-image-to-video", "kling/kling-v3-pro-text-to-video", "google/veo-3.1-lite",
  "google/veo3-1-fast-text-to-video", "google/veo3-1-fast-image-to-video",
];
export const MUSIC_MODELS = [
  DEFAULT_MUSIC_MODEL, "minimax/minimax-music-3-0", "google-deepmind/lyria-3-pro", "mureka/mureka-v9-5-song",
  "elevenlabs/elevenlabs-music-v2-5",
];

const IMAGE_TIMEOUT_MS = 180_000;
const VIDEO_TIMEOUT_MS = 15 * 60_000;
const MUSIC_TIMEOUT_MS = 10 * 60_000;

function pickModel(requested, fallback) {
  const model = typeof requested === "string" && requested.trim() ? requested.trim() : fallback;
  if (isBlockedModel(model)) {
    throw new MartllmError(`MartLLM: ${model} is not offered in OpenClaw. Pick another model: https://martllm.com/models`);
  }
  return model;
}

const infoOrNull = (id, signal) => modelInfo(id, { signal }).catch(() => null);

/** The same model's picture-taking sibling (…-text-to-video → …-image-to-video, … → …-edit), when MartLLM lists it. */
export async function pictureSibling(model, type, { key, signal, references = false }) {
  const names =
    type === "image"
      ? [`${model}-edit`]
      : /text-to-video/.test(model)
        ? (references ? ["reference-to-video", "image-to-video"] : ["image-to-video", "reference-to-video"]).map((s) =>
            model.replace("text-to-video", s),
          )
        : /-t2v\b/.test(model)
          ? [model.replace(/-t2v\b/, "-i2v")]
          : [];
  if (!names.length) return undefined;
  const listed = new Set((await listModels(type, { key, signal }).catch(() => [])).map((m) => m.id));
  return names.find((n) => listed.has(n));
}

const MEDIA_FIELDS = ["image_url", "end_image_url", "input_images", "video_url", "reference_video_urls", "audio_url"];

/**
 * MartLLM refused the settings. When the pictures, video or sound sent with it are the reason (the same request
 * without them prices fine), say so in plain words instead of "these settings". Free: a quote makes nothing.
 */
async function explainRefusal(err, { model, prompt, body, key, signal }) {
  const sent = MEDIA_FIELDS.filter((f) => body[f] !== undefined);
  if (err?.code !== "invalid_request" || !sent.length) throw err;
  const bare = Object.fromEntries(Object.entries(body).filter(([k]) => !MEDIA_FIELDS.includes(k)));
  const ok = await call("/v1/quote", { key, method: "POST", body: { model, prompt, ...bare }, signal, timeoutMs: 30_000 })
    .then(({ json }) => json?.valid !== false && json?.available !== false)
    .catch(() => false);
  if (!ok) throw err;
  const what = sent.every((f) => /image/.test(f)) ? "a picture" : "the files you gave it";
  throw new MartllmError(
    `MartLLM: ${model} cannot start from ${what} right now (no provider takes it for this model today). Nothing was ` +
      "made or charged. Use a model made for it, for example x-ai/grok-imagine-1-5-image-to-video or " +
      "bytedance/seedance-2-5-flash-image-to-video-basic (all: https://martllm.com/models?type=video), " +
      "or make the video from words only.",
    { code: "input_not_taken" },
  );
}

// --- price first ----------------------------------------------------------------------------------

/**
 * Prices the request (POST /v1/quote: free, nothing is made) and returns it with that price as its cap
 * (`max_cost`), so it is never billed above what was quoted. With a limit set
 * (plugins.entries.martllm.config.maxCostUsd), anything that could cost more is refused here.
 */
export async function priceFirst(body, { key, signal, limit, label }) {
  const { json: q } = await call("/v1/quote", { key, method: "POST", body, signal, timeoutMs: 30_000 });
  if (q?.valid === false || q?.available === false) {
    const why = q?.error?.message || q?.message || "it cannot be made right now";
    throw new MartllmError(`MartLLM: this ${label} was not started: ${why}. Nothing was charged.`, { code: q?.error?.code });
  }
  const raw = q?.max_cost_usd ?? q?.cost_usd;
  const most = typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "") ? Number(raw) : NaN;
  // Fail closed: a job is never started without a cap it can be held to.
  if (!Number.isFinite(most) || most < 0) {
    throw new MartllmError(`MartLLM: this ${label} was not started: MartLLM could not price it right now. Nothing was charged. Try again in a minute.`, { code: "no_price", retryable: true });
  }
  if (typeof limit === "number" && most > limit) {
    throw new MartllmError(
      `MartLLM: this ${label} can cost up to ${usd(most)}, more than your limit of ${usd(limit)}. Nothing was made or ` +
        "charged. Pick a cheaper model or a shorter length, or raise the limit: " +
        "openclaw config set plugins.entries.martllm.config.maxCostUsd <dollars>",
      { code: "over_limit" },
    );
  }
  return { ...body, max_cost: most };
}
const usd = (n) => `$${n < 0.1 ? n.toFixed(3) : n.toFixed(2)}`;

// --- image_generate --------------------------------------------------------------

export async function generateImage(req, key, opts = {}) {
  const signal = req.signal;
  const images = req.inputImages ?? [];
  let model = pickModel(req.model, DEFAULT_IMAGE_MODEL);
  let info = await infoOrNull(model, signal);
  if (images.length && info && !takesPictures(info)) {
    const sibling = await pictureSibling(model, "image", { key, signal });
    if (!sibling) {
      throw new MartllmError(`MartLLM: ${model} makes new pictures only. To change a picture use an edit model, e.g. google/nano-banana-3-edit.`);
    }
    model = sibling;
    info = await infoOrNull(model, signal);
  }
  const sources = await Promise.all(images.map((img) => sourceUrl(img, { key, signal })));
  const props = info?.parameters?.properties;
  const pictureField = sources.length === 1 && props?.image_url && !props?.input_images ? "image_url" : "input_images";
  const { body, ignored } = fitToSchema(model, info, [
    [pictureField, pictureField === "image_url" ? sources[0] : sources, "need", "a source picture"],
    ["n", req.count, "hint"],
    ["size", req.size, "hint"],
    ["aspect_ratio", req.aspectRatio, "hint"],
    ["resolution", req.resolution, "hint"],
    ["quality", req.quality, "hint"],
    ["output_format", req.outputFormat, "hint"],
    ["background", req.background, "hint"],
    ["response_format", "b64_json", "hint"],
  ]);
  const route = info?.endpoints?.includes("/v1/images/edits") || (!info && sources.length) ? "/v1/images/edits" : "/v1/images/generations";
  const priced = await priceFirst({ model, prompt: req.prompt, ...body }, { key, signal, limit: opts.maxCostUsd, label: "picture" });
  const { json } = await call(route, { key, method: "POST", body: priced, signal, timeoutMs: req.timeoutMs ?? IMAGE_TIMEOUT_MS });
  const rows = Array.isArray(json?.data) ? json.data : [];
  const out = [];
  for (const [i, row] of rows.entries()) {
    let file;
    if (typeof row?.b64_json === "string" && row.b64_json) {
      const buffer = Buffer.from(row.b64_json, "base64");
      file = { buffer, mimeType: sniff(buffer) };
    } else if (typeof row?.url === "string" && row.url) {
      file = await download(row.url, { key, signal });
    } else continue;
    out.push({
      ...file,
      fileName: `martllm-image-${i + 1}.${extensionFor(file.mimeType)}`,
      ...(row.revised_prompt ? { revisedPrompt: row.revised_prompt } : {}),
    });
  }
  if (!out.length) throw new MartllmError("MartLLM: no picture came back. Nothing was charged for an empty answer.");
  return { images: out, model: json?.model ?? model, metadata: { costUsd: json?.usage?.cost_usd, ignored } };
}

// --- video_generate ------------------------------------------------------------------

export async function generateVideo(req, key, opts = {}) {
  const signal = req.signal;
  const images = req.inputImages ?? [];
  const videos = req.inputVideos ?? [];
  const audios = req.inputAudios ?? [];
  const references = images.length > 1 || images.some((a) => a?.role === "reference_image");
  let model = pickModel(req.model, DEFAULT_VIDEO_MODEL);
  let info = await infoOrNull(model, signal);
  if (images.length && info && !takesPictures(info)) {
    const sibling = await pictureSibling(model, "video", { key, signal, references });
    if (!sibling) {
      throw new MartllmError(`MartLLM: ${model} makes videos from words only. For a picture use an image-to-video model, e.g. bytedance/seedance-2-5-flash-image-to-video-basic.`);
    }
    model = sibling;
    info = await infoOrNull(model, signal);
  }
  const first = images.find((a) => a?.role === "first_frame") ?? (!references ? images[0] : undefined);
  const last = images.find((a) => a?.role === "last_frame");
  const refs = images.filter((a) => a !== first && a !== last);
  const url = (a, kind) => sourceUrl(a, { key, signal, kind });
  const [firstUrl, lastUrl, refUrls, videoUrls, audioUrls] = await Promise.all([
    first ? url(first, "image") : undefined,
    last ? url(last, "image") : undefined,
    Promise.all(refs.map((a) => url(a, "image"))),
    Promise.all(videos.map((a) => url(a, "video"))),
    Promise.all(audios.map((a) => url(a, "audio"))),
  ]);
  const props = info?.parameters?.properties ?? {};
  const options = Object.entries(req.providerOptions ?? {}).map(([k, v]) => [k, v, "hint"]);
  const { body, ignored } = fitToSchema(model, info, [
    ["image_url", firstUrl, "need", "a first-frame picture"],
    ["end_image_url", lastUrl, "need", "a last-frame picture"],
    ["input_images", refUrls, "need", "reference pictures"],
    [props.video_url || !info ? "video_url" : "reference_video_urls", props.video_url || !info ? videoUrls[0] : videoUrls, "need", "a source video"],
    ["audio_url", audioUrls.length ? (props.audio_url?.type === "string" ? audioUrls[0] : audioUrls) : undefined, "need", "reference audio"],
    ["duration_seconds", req.durationSeconds, "hint"],
    ["aspect_ratio", req.aspectRatio, "hint"],
    ["resolution", req.resolution, "hint"],
    ["size", req.size, "hint"],
    ["audio", req.audio, "hint"],
    ["watermark", req.watermark, "hint"],
    ...options,
  ]);
  const priced = await priceFirst({ model, prompt: req.prompt, ...body }, { key, signal, limit: opts.maxCostUsd, label: "video" }).catch(
    (err) => explainRefusal(err, { model, prompt: req.prompt, body, key, signal }),
  );
  const job = await runJob("/v1/video/generations", priced, {
    key, signal, deadlineMs: req.timeoutMs ?? VIDEO_TIMEOUT_MS, label: "video",
  });
  const results = Array.isArray(job.results) ? job.results : [];
  const files = [];
  for (const r of results) {
    if (typeof r?.url !== "string") continue;
    const file = await download(r.url, { key, signal });
    files.push({ ...file, fileName: `martllm-${job.id}-${files.length + 1}.${extensionFor(file.mimeType)}` });
  }
  if (!files.length) throw new MartllmError(`MartLLM: video job ${job.id} finished without a file.`);
  return { videos: files, model: job.model ?? model, metadata: { jobId: job.id, costUsd: job.usage?.cost_usd, ignored } };
}

/** Exact lengths, shapes and sizes the model takes, from its schema (keeps video_generate's own checks right). */
export async function videoCapabilities(model) {
  if (!model || isBlockedModel(model)) return undefined;
  const props = (await infoOrNull(model))?.parameters?.properties;
  if (!props) return undefined;
  const nums = (props.duration_seconds?.enum ?? []).filter((v) => typeof v === "number").sort((a, b) => a - b);
  const block = {
    maxVideos: 1,
    ...(nums.length ? { supportedDurationSeconds: nums, maxDurationSeconds: nums.at(-1) } : {}),
    ...(props.aspect_ratio?.enum ? { aspectRatios: props.aspect_ratio.enum, supportsAspectRatio: true } : { supportsAspectRatio: Boolean(props.aspect_ratio) }),
    ...(props.resolution?.enum ? { resolutions: props.resolution.enum.map((r) => String(r).toUpperCase()), supportsResolution: true } : { supportsResolution: Boolean(props.resolution) }),
    supportsSize: Boolean(props.size),
    supportsAudio: Boolean(props.audio),
    supportsWatermark: Boolean(props.watermark),
  };
  return {
    ...block,
    generate: block,
    imageToVideo: { ...block, enabled: true, maxInputImages: props.input_images?.maxItems ?? (props.image_url ? 2 : 10) },
    videoToVideo: { ...block, enabled: Boolean(props.video_url || props.reference_video_urls), maxInputVideos: props.reference_video_urls?.maxItems ?? 1 },
  };
}

// --- music_generate -------------------------------------------------------------------

export async function generateMusic(req, key, opts = {}) {
  const model = pickModel(req.model, DEFAULT_MUSIC_MODEL);
  const info = await infoOrNull(model);
  const pictures = await Promise.all((req.inputImages ?? []).map((img) => sourceUrl(img, { key })));
  const { body, ignored } = fitToSchema(model, info, [
    ["lyrics", req.lyrics, "need", "lyrics"],
    ["image_url", pictures[0], "need", "a picture"],
    ["instrumental", req.instrumental, "hint"],
    ["duration_seconds", req.durationSeconds, "hint"],
    ["output_format", req.format, "hint"],
  ]);
  const priced = await priceFirst({ model, prompt: req.prompt, ...body }, { key, limit: opts.maxCostUsd, label: "song" });
  const job = await runJob("/v1/music/generations", priced, {
    key, deadlineMs: req.timeoutMs ?? MUSIC_TIMEOUT_MS, label: "music",
  });
  const tracks = [];
  for (const r of Array.isArray(job.results) ? job.results : []) {
    if (typeof r?.url !== "string") continue;
    const file = await download(r.url, { key });
    tracks.push({ ...file, fileName: `martllm-${job.id}-${tracks.length + 1}.${extensionFor(file.mimeType)}` });
  }
  if (!tracks.length) throw new MartllmError(`MartLLM: music job ${job.id} finished without a file.`);
  return { tracks, model: job.model ?? model, metadata: { jobId: job.id, costUsd: job.usage?.cost_usd, ignored } };
}
