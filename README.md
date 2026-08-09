# omp-cot-racecar

Hide chain-of-thought in [Oh My Pi](https://github.com/oh-my-pi) (omp) by default, and replace the hidden thinking indicator with a race car whose scenery speed tracks token generation - plus a live whole-number TPS badge. A `/cot` slash command toggles the full chain-of-thought back on.

```
🏎️💨 🌲🌲🌲🌿🌳🌲 · 137 TPS
🏎️💨 🌲🌲🌳🌲🌿🌳 · 140 TPS
🏎️💨 🌲🌳🌲🌳🌿🌲 · 138 TPS
🏎️💨 🌳🌲🌳🌲🌳🌿 · 135 TPS
```

The car is fixed; two parallax scenery layers (near bushes, far trees) slide past at different rates. Frame cadence scales with tok/s (230ms at rest to 70ms at 200 TPS), so faster generation visibly races the scenery. The TPS badge fades from dim gray to the theme accent as speed climbs.

## Features

- **CoT hidden by default** - `hideThinkingBlock=true` config; thinking never renders.
- **Race-car indicator** - 8 distinct animation frames, constant width, no terminal reflow.
- **Whole-number TPS** - real provider token deltas when the provider streams usage; a ~4 chars/token estimate from the streamed thinking text when it reports usage only at turn end (many providers, e.g. DeepSeek via opencode-go, fall in the second bucket).
- **`/cot` slash command** - live toggle between the race car and the full chain-of-thought, persisted to config.
- **Todos unaffected** - the todo HUD is a separate transcript element; verified rendering with CoT hidden.

## Requirements

- [bun](https://bun.sh)
- omp installed as an npm global: `bun install -g @oh-my-pi/pi-coding-agent`
- A terminal with emoji support (WezTerm, iTerm2, kitty, Ghostty, ...)

## Install

```sh
bun patch-and-build.ts
omp config set hideThinkingBlock true   # hidden by default
```

The script:

1. Backs up your pristine bundle to `dist/cli.js.pristine` (once).
2. Patches the installed package's TypeScript source.
3. Rebuilds `dist/cli.js` in place with the package's own bundle settings.

Restart omp to pick up the new bundle (running sessions keep the old one). Toggle with `/cot` inside any session.

### After every `omp update`

The published package is replaced by the update, wiping the patches. Re-run:

```sh
bun patch-and-build.ts
```

The script is idempotent: over a fresh install it patches, over an already-patched source it skips the patch step and rebuilds. If a future omp version drifts the source so a replacement can't be applied, the script aborts loudly instead of corrupting anything - file an issue with the error text.

## How it works

The published omp npm package ships its TypeScript source, so the patch edits two files and rebuilds:

| File | Change |
|---|---|
| `src/modes/components/assistant-message.ts` | Hidden-thinking indicator becomes the race car + parallax scenery; frame dwell becomes speed-proportional; TPS badge reads whole numbers; char-estimate fallback for turn-end-only usage providers |
| `src/slash-commands/builtin-control.ts` | Adds the `/cot` command (toggles `hideThinkingBlock` through the existing Ctrl+T path, persisted via settings) |

## Known differences from the published bundle

The local rebuild skips two monorepo-only steps:

- `omp://` docs lookup returns nothing (the docs corpus is embedded at publish time).
- The stats dashboard archive is not embedded.

Everything else follows the published build (same externals, minify, shebang).

## Compatibility

Tested against omp 17.2.12 (2026-08). The script matches exact source text and aborts on drift, so an incompatible version fails safely rather than producing a broken bundle.

## License

MIT
