# MartLLM for OpenClaw

```
openclaw plugins install git:github.com/al-global-tech/martllm-openclaw@v1.0.1
```

Then ask: "make a 5-second video of a red fox running through fresh snow".
The first time, press **Approve** in the browser.

<details>
<summary><b>More</b></summary>

## What happens

- The install line asks twice (install it, allow what it does: answer `y`), then the running Gateway picks it up. No restart.
  (If no Gateway is running, it starts with the plugin next time.)
- Already have a MartLLM key on this computer (`MARTLLM_API_KEY`, or `~/.uberllm/key` from MartLLM's
  SKILL.md, `npx martllm init` or another MartLLM plugin)? It is used by itself: no sign-in at all.
- No key yet: the agent gives you a MartLLM link. Open it, check the code, press **Approve** (sign in with
  Google or an email code if asked), and tell the agent "done". The new key is kept in `~/.uberllm/key`, so
  the chat models and the picture, video and music tools all use it, and so do MartLLM's other tools on this
  computer.
- Signing in from the terminal works too: `openclaw models auth login --provider martllm`.

Needs OpenClaw 2026.8.1 or later (checked on 2026.8.1, 2026.9.1, 2026.10.10, 2026.11.1 and 2026.12.10).

## What you get

| Part | What it does |
| --- | --- |
| Chat models | Every MartLLM chat model that can use tools, as `martllm/<model id>` with its price per 1M tokens, for example `martllm/anthropic/claude-sonnet-5.5` or `martllm/deepseek/deepseek-v4-pro`. |
| Pictures | OpenClaw's `image_generate` tool on MartLLM: Nano Banana 3, Seedream 5.5, FLUX 3.1, Imagen 4 and more, new pictures and edits. |
| Videos | OpenClaw's `video_generate` tool on MartLLM: Seedance 2.5 and 2.0, Kling 3, Veo 3.1, Grok Imagine and more, from words, a picture or several reference pictures. |
| Music | OpenClaw's `music_generate` tool on MartLLM: Suno v6, MiniMax Music 3 (your own lyrics), Lyria 3 Pro and more. |
| `martllm-prices` tools | No account needed: list models with prices, read one model's settings, price a request without making anything. |
| `martllm_account` | Your balance, or the one-press sign-in link when MartLLM is not connected yet. |
| `martllm` tools | Your library, brand kits and running jobs. They have their own one-time browser sign-in: ask the agent to connect the martllm tools, or run `openclaw mcp login martllm`. |
| Skill `martllm` | Tells the agent to price first, pick a model, make it with OpenClaw's tools and handle a low balance. |

The model list follows MartLLM's public price catalog (the `martllm-prices` server): OpenAI's models are left
out there, so the plugin leaves them out of the chat list too and never sends a request to one. Models that
can't use tools (an agent needs them) and adult-only models are left out as well.

More to ask:

- "What would an 8-second Veo 3.1 clip cost on MartLLM? Don't start it."
- "Make 2 product photos of a perfume bottle on a beach at sunset."
- "Change the background of that photo to snow", then "turn it into a 5-second video".

Any model on [martllm.com/models](https://martllm.com/models?ref=github:martllm-openclaw) works as
`martllm/<model id>`. To make one the default for a kind of work:

```
openclaw config set agents.defaults.mediaModels.video.primary martllm/bytedance/seedance-2-5-flash-text-to-video-basic
```

(the same for `image` and `music`). Each model's own settings are read before a request goes out: a setting
it does not take (a size, a length, sound) is left out and named, and a length is set to the nearest one it
offers. Give a words-only video model a picture and the plugin uses the same model's picture version when
MartLLM has one; a model that cannot start from a picture says so before anything is charged.

Videos and songs take a minute or more. They run in the background and arrive in the chat when ready, so
keep the Gateway running (a one-off `openclaw agent --local` turn ends before a video is done). Finished
files are kept in OpenClaw's media folder; ask the agent to put a copy in your workspace.

## Costs

MartLLM is prepaid. Each request costs what its provider charged for it, and requests that fail are not
billed. Every picture, video and song is priced first (free) and sent with that price as its cap, so it is
never billed above it. To also refuse anything above your own limit per request:

```
openclaw config set plugins.entries.martllm.config.maxCostUsd 0.50
```

Each bill and its job id is in the Gateway log (`openclaw logs`), and every request is on
[martllm.com/dashboard/logs](https://martllm.com/dashboard/logs?ref=github:martllm-openclaw). For a hard cap
on everything a key can spend, set a spending limit on
[martllm.com/dashboard/keys](https://martllm.com/dashboard/keys?ref=github:martllm-openclaw). Adding credit by
card has a payment fee of 5.5% + $0.50. Requests sent through MartLLM are served by third-party providers.
Prices: [martllm.com/models](https://martllm.com/models?ref=github:martllm-openclaw).

## If something goes wrong

| You see | Do this |
| --- | --- |
| "MartLLM needs your OK once" | Open the link, press Approve, then ask again. |
| "Connect MartLLM again" | The key was turned off on martllm.com. Ask the agent to connect MartLLM: you get a new link. |
| "Add credit" | The balance is too low for this request. Nothing was made or charged. |
| "more than your limit" | It costs more than your `maxCostUsd`. Pick a cheaper model or a shorter length, or raise the limit. |
| "cannot start from a picture" | That video model takes words only today. Pick an image-to-video model. |
| "still running" | A long video keeps going on MartLLM. Ask later instead of starting a new one. |

## What the plugin sends and keeps

- To `https://api.martllm.com` only: your request (prompt, settings, any picture you give it) with your
  MartLLM key, and a note that it came from OpenClaw. Reading prices and model settings sends no key.
- The key lives in OpenClaw's own credential store and in `~/.uberllm/key` (only you can read it), or comes
  from `MARTLLM_API_KEY`. The plugin never writes it to a log and never replaces a working key.

## Updates

`openclaw plugins update martllm` gets the newest version; every release is in [CHANGELOG.md](CHANGELOG.md).

## Privacy, terms and support

- Guide: https://martllm.com/docs/openclaw
- Privacy policy: https://martllm.com/privacy
- Terms: https://martllm.com/terms
- Support: contact@martllm.com, https://martllm.com/contact

MartLLM is operated by MartLLM, Inc. This plugin is MIT licensed.

</details>
