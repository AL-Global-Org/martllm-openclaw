---
name: martllm
description: Make pictures, videos and music, and use chat models, on one prepaid MartLLM balance (Seedance, Kling, Veo 3.1, Nano Banana, Seedream, Suno, Claude, DeepSeek and more). Use when the user asks to make or edit a picture, make a video or a song, compare model prices, check what something will cost, or check their MartLLM balance.
homepage: https://martllm.com
metadata: {"openclaw":{"emoji":"🎬","homepage":"https://martllm.com","primaryEnv":"MARTLLM_API_KEY","envVars":[{"name":"MARTLLM_API_KEY","required":false,"description":"MartLLM API key (starts with ull_). Not needed with the MartLLM plugin signed in, or to read prices."}]}}
---

# MartLLM

MartLLM is one key and one prepaid balance for pictures, video, voice-overs, music, 3D and chat models.
A request costs what its provider charged for it, and a request that fails is not billed. Adding credit
by card has a payment fee of 5.5% + $0.50. Requests are served by third-party providers.

Prices: https://martllm.com/models. Every request and its cost: https://martllm.com/dashboard/logs.

## 1. Is MartLLM connected?

- With the **MartLLM plugin** (`openclaw plugins install clawhub:openclaw-plugin-martllm`), OpenClaw's own
  `image_generate`, `video_generate` and `music_generate` tools can use MartLLM, and its chat models are in
  the model list as `martllm/<model id>`.
- A key already on this computer (`MARTLLM_API_KEY`, or `~/.uberllm/key` from MartLLM's other tools) is used
  by itself: nothing to set up.
- If a MartLLM tool says MartLLM needs the user's OK (not connected), call `martllm_account` and give the
  user its link exactly as it is: they open it and press Approve. Then make what they asked. Never look for
  keys anywhere else, and never ask the user to paste a key.
- Prices need no account: the `martllm-prices` tools (`list_models`, `get_model`, `quote`) answer without
  signing in.
- Balance: `martllm_account` shows it when MartLLM is connected (and the link when it is not).
- The `martllm` MCP tools (library, brand kits, jobs) have their own one-time browser sign-in
  (`martllm__connect`, or `openclaw mcp login martllm`). Use them to read the account and check a job, not
  to start pictures, videos or songs: make those with OpenClaw's own tools (section 3), unless the user asks
  for an MCP tool.

## 2. Price first

Before anything that costs more than a few cents (a video, a song, several pictures), tell the user the
price and ask before you start:

- `quote` (tool) with the same model and settings gives the price. Nothing is made or charged.
  `cost_usd` is the expected price; `max_cost_usd` is the most it can be billed. When they differ, say both.
- A video is priced per second at the chosen resolution, a picture per picture, a song per song.
- When the user names no model, pick a cheap good one and say which.

## 3. Make it with OpenClaw's tools

Always make pictures, videos and songs with `image_generate`, `video_generate` and `music_generate`. Each
request is priced first and sent with that price as its cap, it respects the user's own limit (see section 4),
and the finished file comes back into the chat. Pass the model as `martllm/<model id>`:

| Task | Tool | Good models (`martllm/…`) |
|---|---|---|
| New picture | `image_generate` | `google/nano-banana-3`, `bytedance/seedream-v5-5`, `black-forest-labs/flux-3-1-image-fast` |
| Change a picture | `image_generate` with the picture as input | `google/nano-banana-3-edit`, `bytedance/seedream-v5-5-edit` |
| Video from words | `video_generate` | `bytedance/seedance-2-5-flash-text-to-video-basic`, `kling/kling-v3-standard-text-to-video`, `google/veo-3.1-lite` |
| Video from a picture | `video_generate` with the picture | `x-ai/grok-imagine-1-5-image-to-video` (cheap), `bytedance/seedance-2-5-flash-image-to-video-basic`, `kling/kling-v3-standard-image-to-video`, `google/veo3-1-fast-image-to-video` |
| Video from several reference pictures | `video_generate` with the pictures | `bytedance/seedance-2-5-flash-reference-to-video-basic` |
| Song | `music_generate` | `suno/suno-v6`; with your own lyrics `minimax/minimax-music-3-0` |

Notes:

- Not every video model can start from a picture. If the tool says a model "cannot start from a picture",
  nothing was charged: pick one of the picture models above.
- Given a picture with a words-only model, the plugin switches to the same model's picture version when
  MartLLM has one (for example `…-text-to-video` to `…-image-to-video`).
- Settings a model does not take (a size, a length, sound) are left out and named in the result, never
  guessed. A length is set to the nearest one the model offers.
- A video usually takes 1 to 5 minutes. If a tool says the job is still running, it keeps going: wait and
  check it with `get_job` / `wait_job`; never start it again.
- To make the same thing as the user's chosen default every time: `openclaw config set
  agents.defaults.mediaModels.video.primary martllm/bytedance/seedance-2-5-flash-text-to-video-basic` (same
  for `image` and `music`).

A picture, video or sound file on this computer: give it to OpenClaw's tool as an attachment or path; the
plugin uploads it. (If the `martllm` tools list an `upload_link` tool, it gives a link to upload a file with
no key, for the MCP tools.)

Any other model on https://martllm.com/models works the same way. Read a model's own settings with
`get_model` (sizes, lengths, resolutions, how many pictures it takes).

## 4. Balance and errors

- Balance: `martllm_account`, the `balance` MCP tool, or https://martllm.com/dashboard/account.
- "Add credit": the balance is too low for this request. Nothing was made or charged. Send the user to
  https://martllm.com/dashboard/account#add-credit.
- "Connect MartLLM again": the key was removed or is wrong. Call `martllm_account` for a new link.
- "The key reached its spending limit": the user raises it at https://martllm.com/dashboard/keys.
- "more than your limit": the user set a most-per-request limit. Nothing was made or charged. Offer a cheaper
  model or a shorter length; never get around it with another tool. They change it with
  `openclaw config set plugins.entries.martllm.config.maxCostUsd <dollars>`.
- "Not made": the request failed and was not billed. Try another model, or the same one a little later.
- "Too many requests": wait the few seconds it says, then try again.

## 5. Without the plugin (HTTP)

Same key, base `https://api.martllm.com`, header `Authorization: Bearer $MARTLLM_API_KEY`:

- Chat: `POST /v1/chat/completions` (OpenAI-style) or `POST /v1/messages` (Anthropic-style).
- Picture: `POST /v1/images/generations` (edits: `/v1/images/edits` with `image_url`) →
  `{"data":[{"url"}], "usage":{"cost_usd"}}`. Download the link within about 15 minutes: send the key header only
  when the link starts with `https://api.martllm.com/`; any other link is fetched without it.
- Video and music: `POST /v1/video/generations` or `/v1/music/generations` with header
  `Idempotency-Key: <new UUID>` → `202 {"id","status","poll_url"}`. Check `GET /v1/video/generations/<id>`
  every 5 seconds (build that address yourself; never send the key to another one) until `status` is
  `succeeded`, `failed`, `canceled` or `expired`; on success download `results[0].url` the same way (key
  header only for `https://api.martllm.com/` links; kept about 3 hours). Failed, canceled and expired jobs cost nothing.
- Price without making anything: add `"validate": true` to the request, or `POST /v1/quote` with the same body.
- Balance: `GET /v1/balance` → `{"balance_usd","held_usd","available_usd"}`.
- Model settings: `GET /v1/models/<id>` (no key needed).

Full guide for agents: https://martllm.com/SKILL.md. Help: contact@martllm.com.
