# Changelog

## 1.0.2 (2026-12-14)

- On ClawHub: `openclaw plugins install clawhub:openclaw-plugin-martllm`.
- The repository moved to https://github.com/AL-Global-Org/martllm-openclaw (old links redirect).

## 1.0.1 (2026-12-13)

- Install from GitHub until the package is on ClawHub: `openclaw plugins install
  git:github.com/AL-Global-Org/martllm-openclaw@v1.0.1` (asks twice: a source outside ClawHub, then what
  the plugin may do).
- The skill uses `make_speech` for voice-overs and `upload_link` for a picture on your computer.

## 1.0.0 (2026-12-13)

First release, for OpenClaw 2026.8.1 and later (built with 2026.12.10).

- MartLLM chat models in OpenClaw's model list as `martllm/<model id>`, with each model's live price per 1M tokens.
- One install line. The first picture, video or song asks for one press of Approve in the browser (no key to
  copy); a key already on this computer (`MARTLLM_API_KEY` or `~/.uberllm/key`) is used with no sign-in, and
  an approved key is kept there for MartLLM's other tools too.
- OpenClaw's own `image_generate`, `video_generate` and `music_generate` tools can make pictures, videos and music on
  MartLLM. Each model's own settings are read first, so a setting it does not take is left out instead of failing.
- A picture given to a words-only model goes to the same model's picture version when MartLLM has one.
- Two MCP servers: `martllm-prices` (prices, no account) and `martllm` (your account, same key).
- Every request is priced first and capped at that price; an optional per-request limit
  (`plugins.entries.martllm.config.maxCostUsd`); each bill and job id in the Gateway log.
- Plain-word answers when a video model cannot start from a picture, and a fresh approve link when a key was
  turned off.
- The `martllm` skill: how to price, make and check work on MartLLM from an OpenClaw agent.
