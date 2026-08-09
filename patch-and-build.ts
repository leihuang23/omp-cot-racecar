#!/usr/bin/env bun
/**
 * omp race-car / CoT-hiding patch + local rebuild.
 *
 * Hides chain-of-thought by default in Oh My Pi (omp) and replaces the hidden
 * thinking indicator with a race car whose scenery speed tracks tok/s, plus a
 * live "N TPS" badge. Also adds a `/cot` slash command that toggles CoT
 * visibility back on (persisted).
 *
 * The published omp npm package ships its TypeScript source, so this script
 * patches the installed `src/` files and rebuilds `dist/cli.js` in place with
 * the package's own bundle settings (minus the monorepo-only stats step).
 * Re-run it after every `omp update`:
 *
 *     bun patch-and-build.ts
 *
 * Every replacement must match the installed source exactly once, otherwise
 * the script aborts before touching anything - a version bump that drifts the
 * source fails loudly instead of silently corrupting the bundle. Re-running
 * over an already-patched source is a no-op (final-state guard skips the patch
 * step and just rebuilds).
 *
 * What it changes:
 *   1. assistant-message.ts - the hidden-thinking indicator becomes a race car
 *      (🏎️💨) with two parallax scenery layers (near bushes, far trees) whose
 *      frame cadence scales with tok/s (SPEED_MAX = 200 tok/s ceiling), and
 *      the speed badge reads "N TPS" (whole number).
 *   2. assistant-message.ts - when the provider reports usage only at turn end
 *      (no mid-stream token deltas), the TPS gauge falls back to an estimate
 *      from the streamed thinking text (~4 chars/token). Provider deltas win
 *      when present.
 *   3. builtin-control.ts - adds a `/cot` slash command that live-toggles
 *      chain-of-thought visibility and persists the setting.
 *
 * Known side effects of the local rebuild (vs the published npm bundle):
 *   - the embedded `omp://` docs index is empty (the docs corpus lives in the
 *     monorepo); `omp://` lookups return nothing instead of docs,
 *   - the stats dashboard archive is not embedded; the dashboard may be empty.
 *   Everything else follows the published build (same externals, minify, shebang).
 *
 * Requirements: bun, omp installed via `bun install -g @oh-my-pi/pi-coding-agent`.
 * Override the package location with the OMP_PKG environment variable.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { gzipSync } from "node:zlib";

// ---------------------------------------------------------------------------
// Package location
// ---------------------------------------------------------------------------

/** Resolve the installed pi-coding-agent package dir. */
async function resolvePackageDir(): Promise<string> {
	if (process.env.OMP_PKG) return process.env.OMP_PKG;
	const bin = Bun.which("omp");
	if (!bin) {
		throw new Error(
			"omp not found on PATH. Install it with `bun install -g @oh-my-pi/pi-coding-agent` " +
				"or set OMP_PKG to the package directory.",
		);
	}
	// `omp` is a symlink into .../node_modules/@oh-my-pi/pi-coding-agent/dist/cli.js
	const real = fs.realpathSync(bin);
	return path.dirname(path.dirname(real));
}

const PKG = await resolvePackageDir();

const ASSISTANT_MESSAGE = path.join(PKG, "src/modes/components/assistant-message.ts");
const BUILTIN_CONTROL = path.join(PKG, "src/slash-commands/builtin-control.ts");
const CLI_PATH = path.join(PKG, "dist/cli.js");
const SHEBANG = "#!/usr/bin/env bun\n";

// ---------------------------------------------------------------------------
// Patch 1: race-car scene in place of the hidden-thinking starburst pulse.
// ---------------------------------------------------------------------------

/** Replaces the THINKING_DOTS_FRAMES constant block with race-car scenery. */
const RACE_CONSTANTS_OLD = `/**
 * Frames for the streaming "thinking" pulse rendered in place of a hidden
 * thinking block while the model is still producing it. A single fixed-width
 * starburst cycles through facets (✻ ✼ ❉ ❊ ✺ ✹ ✸ ✶) so the indicator animates
 * in place without shifting the line or the trailing speed badge. The dwell per
 * frame eases between {@link THINKING_DOTS_FRAME_MS_MIN} and
 * {@link THINKING_DOTS_FRAME_MS_MAX} across each revolution (see
 * {@link AssistantMessageComponent.thinkingDotsFrameDelay}).
 */
const THINKING_DOTS_FRAMES = ["✻", "✼", "❉", "❊", "✺", "✹", "✸", "✶"] as const;`;

const RACE_CONSTANTS_NEW = `/**
 * Race-car scene rendered in place of a hidden thinking block while the model
 * is still producing it. The car is fixed; two parallax scenery layers (near
 * bushes, far trees) slide past at different rates, so faster token generation
 * visibly races the scenery. Windows are fixed-width so the line never reflows.
 * Frame dwell scales with streaming speed (see
 * {@link AssistantMessageComponent.thinkingDotsFrameDelay}).
 */
const RACE_CAR = "🏎️💨";
/** Frames in the race cycle; each scenery layer's window sequence loops over it. */
const RACE_FRAMES = 8;
/** Far scenery layer: slow-scrolling tree line (fixed-width window). */
const RACE_FAR_WINDOW = 4;
/** Near scenery layer: fast-scrolling bush/tree line (fixed-width window). */
const RACE_NEAR_WINDOW = 5;
/** Far strip, period-4 over length 8: 1 glyph/frame × 8 frames loops seamlessly. */
const RACE_FAR_STRIP = "🌲🌳🌲🌳🌲🌳🌲🌳";
/** Near strip, period-8 over length 16: 2 glyphs/frame × 8 frames loops seamlessly. */
const RACE_NEAR_STRIP = "🌿🌳🌿🌲🌿🌳🌿🌲🌿🌳🌿🌲🌿🌳🌿🌲";`;

/** Reframes the cadence bounds doc (no longer a raised-cosine "breath"). */
const RACE_CADENCE_OLD = `/**
 * Pulse cadence bounds (ms). Each frame's dwell eases between these on a
 * raised-cosine "breath" — quickest at the cycle start, slowest at its midpoint —
 * so the starburst accelerates and slows instead of ticking at one fixed rate.
 * Mean ≈ 150ms, snappier than the previous flat 320ms.
 */
const THINKING_DOTS_FRAME_MS_MIN = 70;
const THINKING_DOTS_FRAME_MS_MAX = 230;`;

const RACE_CADENCE_NEW = `/**
 * Race cadence bounds (ms). Each frame's dwell scales with streaming speed:
 * 230ms at rest → 70ms at SPEED_MAX, so faster token generation visibly races
 * the scenery. Mean at mid-speed ≈ 150ms.
 */
const THINKING_DOTS_FRAME_MS_MIN = 70;
const THINKING_DOTS_FRAME_MS_MAX = 230;`;

/** Replaces the pulse label with the car + parallax scenery + TPS badge. */
const RACE_LABEL_OLD = `	#thinkingDotsLabel(): string {
		const glyph = THINKING_DOTS_FRAMES[this.#thinkingDotsFrame % THINKING_DOTS_FRAMES.length] ?? "…";
		const coloredGlyph = theme.fg("thinkingText", glyph);
		const thinkingLabel = theme.fg("muted", " Thinking");
		const rate = Math.min(SPEED_MAX, sharedSpeedTracker.getSpeed());
		// The numeric badge ("<total> · <rate> toks/s") only renders while this block
		// is genuinely streaming provider tokens. A block that has observed no token
		// delta (e.g. a provider that reports usage only at turn end) or whose rate
		// has decayed to zero (a streaming lull) drops it entirely — the persistent
		// text label keeps the pulse descriptive for terminals and screen readers.
		// The liveness flag also stops the session-wide gauge from leaking a previous
		// turn's rate onto a fresh token-less block.
		if (!this.#thinkingRateLive || rate < 0.05) return coloredGlyph + thinkingLabel;
		// Total provider tokens, dimmed, sit next to the pulse.
		const totalSpan = this.#thinkingTokens > 0 ? theme.fg("dim", \` · \${formatNumber(this.#thinkingTokens)}\`) : "";
		// Speed badge color: dim gray at rest, brightening toward the theme accent as
		// streaming speed climbs (gray → bright accent). Ease (sqrt) so typical
		// mid-stream rates already read as clearly accent-tinted instead of staying
		// gray until the rarely-hit SPEED_MAX ceiling.
		const ratio = Math.sqrt(rate / SPEED_MAX);
		const hex = lerpHex(theme.getColorHex("dim"), theme.getAccentColorHex(), ratio);
		const rateText = \` · \${rate.toFixed(1)} toks/s\`;
		const rateSpan = theme.getColorMode() === "truecolor" ? chalk.hex(hex)(rateText) : theme.fg("muted", rateText);
		return coloredGlyph + thinkingLabel + totalSpan + rateSpan;
	}`;

const RACE_LABEL_NEW = `	#thinkingDotsLabel(): string {
		const frame = this.#thinkingDotsFrame % RACE_FRAMES;
		// Glyph offsets → UTF-16 unit offsets (every glyph is 2 units) so
		// slice() never splits a surrogate pair; strips hold 3 pattern periods
		// so the widest window (offset + length) always fits. Near layer
		// advances 2 glyphs/frame, far layer 1 → parallax speed cue.
		const nearOffset = frame * 4;
		const farOffset = frame * 2;
		const scenery =
			RACE_FAR_STRIP.slice(farOffset, farOffset + RACE_FAR_WINDOW * 2) +
			RACE_NEAR_STRIP.slice(nearOffset, nearOffset + RACE_NEAR_WINDOW * 2);
		const car = theme.fg("thinkingText", RACE_CAR);
		const rate = Math.min(SPEED_MAX, sharedSpeedTracker.getSpeed());
		// The numeric badge ("· <rate> TPS") only renders while this block is
		// genuinely streaming provider tokens. A block that has observed no token
		// delta (e.g. a provider that reports usage only at turn end) or whose rate
		// has decayed to zero (a streaming lull) drops it entirely — the scenery
		// keeps the indicator descriptive for terminals and screen readers. The
		// liveness flag also stops the session-wide gauge from leaking a previous
		// turn's rate onto a fresh token-less block.
		if (!this.#thinkingRateLive || rate < 0.05) return car + " " + scenery;
		// Speed badge color: dim gray at rest, brightening toward the theme accent
		// as streaming speed climbs. Ease (sqrt) so typical mid-stream rates already
		// read as clearly accent-tinted instead of staying gray until the rarely-hit
		// SPEED_MAX ceiling.
		const ratio = Math.sqrt(rate / SPEED_MAX);
		const hex = lerpHex(theme.getColorHex("dim"), theme.getAccentColorHex(), ratio);
		const rateText = \` · \${Math.round(rate)} TPS\`;
		const rateSpan = theme.getColorMode() === "truecolor" ? chalk.hex(hex)(rateText) : theme.fg("muted", rateText);
		return car + " " + scenery + rateSpan;
	}`;

/** Speed-proportional frame dwell: 230ms at rest → 70ms at SPEED_MAX. */
const RACE_DELAY_OLD = `	/** Eased dwell (ms) for the current pulse frame: a raised cosine over the
	 *  8-frame cycle, continuous across the wrap, so the rotation breathes rather
	 *  than advancing at a fixed interval. */
	#thinkingDotsFrameDelay(): number {
		const phase = (1 - Math.cos((2 * Math.PI * this.#thinkingDotsFrame) / THINKING_DOTS_FRAMES.length)) / 2;
		return THINKING_DOTS_FRAME_MS_MIN + (THINKING_DOTS_FRAME_MS_MAX - THINKING_DOTS_FRAME_MS_MIN) * phase;
	}`;

const RACE_DELAY_NEW = `	/** Dwell (ms) for the current race frame: 230ms at rest → 70ms at SPEED_MAX,
	 *  sqrt-eased so mid-stream rates already tick briskly. */
	#thinkingDotsFrameDelay(): number {
		const rate = Math.min(SPEED_MAX, sharedSpeedTracker.getSpeed());
		const ratio = Math.sqrt(rate / SPEED_MAX);
		return THINKING_DOTS_FRAME_MS_MIN + (THINKING_DOTS_FRAME_MS_MAX - THINKING_DOTS_FRAME_MS_MIN) * (1 - ratio);
	}`;

const RACE_ADVANCE_OLD = `		this.#thinkingDotsFrame = (this.#thinkingDotsFrame + 1) % THINKING_DOTS_FRAMES.length;`;
const RACE_ADVANCE_NEW = `		this.#thinkingDotsFrame = (this.#thinkingDotsFrame + 1) % RACE_FRAMES;`;

/**
 * Strip upgrade: the original windows (4/5 glyphs) equaled the pattern period,
 * so every offset showed the same full period - the scenery degenerated to two
 * repeating frames instead of scrolling. New windows (3 glyphs) with a de
 * Bruijn far pattern give 8 distinct far windows; the near layer advances 2
 * glyphs/frame for 4 distinct windows. Periods × multiples keep every window
 * (offset + length) inside the strip in UTF-16 units.
 */
const RACE_STRIPS_SHORT = `/** Far scenery layer: slow-scrolling tree line (fixed-width window). */
const RACE_FAR_WINDOW = 4;
/** Near scenery layer: fast-scrolling bush/tree line (fixed-width window). */
const RACE_NEAR_WINDOW = 5;
/** Far strip, period-4 over length 8: 1 glyph/frame × 8 frames loops seamlessly. */
const RACE_FAR_STRIP = "🌲🌳🌲🌳🌲🌳🌲🌳";
/** Near strip, period-8 over length 16: 2 glyphs/frame × 8 frames loops seamlessly. */
const RACE_NEAR_STRIP = "🌿🌳🌿🌲🌿🌳🌿🌲🌿🌳🌿🌲🌿🌳🌿🌲";`;

const RACE_STRIPS_LONG = `/** Far scenery layer: slow-scrolling tree line (fixed 3-glyph window). */
const RACE_FAR_WINDOW = 3;
/** Near scenery layer: fast-scrolling bush/tree line (fixed 3-glyph window). */
const RACE_NEAR_WINDOW = 3;
/** Far strip: de Bruijn(2,3) period-8 pattern × 2 (16 glyphs) - all 8 windows distinct. */
const RACE_FAR_STRIP = "🌲🌲🌲🌳🌲🌳🌳🌳🌲🌲🌲🌳🌲🌳🌳🌳";
/** Near strip: period-8 pattern × 3 (24 glyphs), 2 glyphs/frame - 4 distinct windows. */
const RACE_NEAR_STRIP = "🌿🌳🌲🌿🌳🌿🌲🌳🌿🌳🌲🌿🌳🌿🌲🌳🌿🌳🌲🌿🌳🌿🌲🌳";`;

/**
 * Char-estimate TPS fallback: providers that report usage only at turn end
 * never move `message.usage.*` mid-stream, so the gauge stays at 0 (no TPS
 * badge, idle cadence). When provider token deltas are absent, estimate the
 * rate from the streamed thinking text (~4 chars/token).
 */
const GAUGE_COMMENT_OLD = `		// token count is the provider's own cumulative output — reasoning tokens when
		// reported (Gemini's thoughtsTokenCount, OpenAI's reasoning_tokens), else
		// total output tokens — never a character estimate, which undercounts when
		// the provider streams a summarized reasoning trace. An instantaneous tok/s
		// is derived from this block's delta and handed to the windowed averager.
		// Only transient renders count: the final non-transient render at
		// message_end carries the turn's end-of-stream usage, whose jump would spike
		// the gauge and pollute the next block. Providers that report usage only at
		// turn end leave the live count flat, so the rate stays 0 and the badge
		// self-suppresses (see #thinkingDotsLabel).`;

const GAUGE_COMMENT_NEW = `		// token count is the provider's own cumulative output — reasoning tokens when
		// reported (Gemini's thoughtsTokenCount, OpenAI's reasoning_tokens), else
		// total output tokens — preferred over a character estimate, which undercounts
		// when the provider streams a summarized reasoning trace. An instantaneous
		// tok/s is derived from this block's delta and handed to the windowed averager.
		// Only transient renders count: the final non-transient render at
		// message_end carries the turn's end-of-stream usage, whose jump would spike
		// the gauge and pollute the next block. Providers that report usage only at
		// turn end leave the live count flat; the char-estimate fallback below keeps
		// the gauge live in that case (see #thinkingDotsLabel).`;

const GAUGE_FIELD_OLD = `	#lastTokenCount: number | undefined;
	#lastTokenTime = 0;`;

const GAUGE_FIELD_NEW = `	#lastTokenCount: number | undefined;
	#lastTokenTime = 0;
	/** Last streamed thinking-text length (chars), for the ~4 chars/token
	 *  fallback rate when the provider reports usage only at turn end. */
	#lastThinkingChars = 0;`;

const GAUGE_OBSERVE_OLD = `			if (this.#lastTokenCount !== undefined) {
				const tokenDelta = currentTokens - this.#lastTokenCount;
				const elapsedMs = now - this.#lastTokenTime;
				if (tokenDelta > 0 && elapsedMs > 0) {
					// First live sample of this block: drop the session gauge's prior-turn
					// observations so the windowed average reflects only this block.
					if (!this.#thinkingRateLive) sharedSpeedTracker.reset();
					sharedSpeedTracker.observe((tokenDelta / elapsedMs) * 1000, now);
					this.#thinkingRateLive = true;
				}
			}
			this.#lastTokenCount = currentTokens;
			this.#lastTokenTime = now;
		} else {
			this.#lastTokenCount = undefined;
			this.#thinkingTokens = 0;
			this.#thinkingRateLive = false;
		}`;

const GAUGE_OBSERVE_NEW = `			if (this.#lastTokenCount !== undefined) {
				const tokenDelta = currentTokens - this.#lastTokenCount;
				const elapsedMs = now - this.#lastTokenTime;
				if (tokenDelta > 0 && elapsedMs > 0) {
					// First live sample of this block: drop the session gauge's prior-turn
					// observations so the windowed average reflects only this block.
					if (!this.#thinkingRateLive) sharedSpeedTracker.reset();
					sharedSpeedTracker.observe((tokenDelta / elapsedMs) * 1000, now);
					this.#thinkingRateLive = true;
				} else {
					// Fallback: providers that report usage only at turn end never move
					// currentTokens mid-stream, leaving the gauge at 0. Estimate the
					// rate from the streamed thinking text (~4 chars/token) instead;
					// provider deltas, when present, always win.
					let thinkingChars = 0;
					for (const content of message.content) {
						if (content.type === "thinking") thinkingChars = content.thinking.length;
					}
					const charDelta = thinkingChars - (this.#lastThinkingChars || thinkingChars);
					if (charDelta > 0 && elapsedMs > 0) {
						if (!this.#thinkingRateLive) sharedSpeedTracker.reset();
						sharedSpeedTracker.observe((charDelta / 4 / elapsedMs) * 1000, now);
						this.#thinkingRateLive = true;
					}
					this.#lastThinkingChars = thinkingChars;
				}
			}
			this.#lastTokenCount = currentTokens;
			this.#lastTokenTime = now;
		} else {
			this.#lastTokenCount = undefined;
			this.#thinkingTokens = 0;
			this.#thinkingRateLive = false;
			this.#lastThinkingChars = 0;
		}`;

// ---------------------------------------------------------------------------
// Patch 2: /cot slash command.
// ---------------------------------------------------------------------------

const COT_COMMAND_OLD = `	{
		name: "quit",
		aliases: ["q"],
		description: "Quit the application",
		handleTui: shutdownHandlerTui,
	},
];`;

const COT_COMMAND_NEW = `	{
		name: "cot",
		description: "Toggle chain-of-thought display (hidden ↔ visible)",
		getTuiAutocompleteDescription: runtime =>
			runtime.ctx.effectiveHideThinkingBlock ? "CoT: hidden" : "CoT: visible",
		handleTui: (_command, runtime) => {
			runtime.ctx.editor.setText("");
			runtime.ctx.toggleThinkingBlockVisibility();
		},
	},
	{
		name: "quit",
		aliases: ["q"],
		description: "Quit the application",
		handleTui: shutdownHandlerTui,
	},
];`;

// ---------------------------------------------------------------------------
// Patch runner
// ---------------------------------------------------------------------------

function applyReplacements(file: string, replacements: ReadonlyArray<[string, string]>): void {
	const original = fs.readFileSync(file, "utf8");
	let current = original;
	for (const [oldText, newText] of replacements) {
		// Idempotent: if the target text is already present, this replacement is
		// a no-op (covers re-running the script over an already-patched source).
		if (current.includes(newText)) continue;
		const occurrences = current.split(oldText).length - 1;
		if (occurrences !== 1) {
			throw new Error(
				`${path.basename(file)}: replacement matched ${occurrences} times (expected exactly 1); ` +
					`source drifted from the patched version - aborting without changes. ` +
					`Match head: ${JSON.stringify(oldText.slice(0, 60))}`,
			);
		}
		current = current.replace(oldText, newText);
	}
	fs.writeFileSync(file, current);
	console.log(`patched ${path.relative(PKG, file)}`);
}

async function ensureShebang(): Promise<void> {
	const text = await Bun.file(CLI_PATH).text();
	if (text.startsWith(SHEBANG)) return;
	const withoutExisting = text.startsWith("#!") ? text.slice(text.indexOf("\n") + 1) : text;
	await Bun.write(CLI_PATH, SHEBANG + withoutExisting);
}

async function buildBundle(): Promise<void> {
	const outDir = path.join(PKG, "dist");
	const docsPayload = `[]\n${gzipSync(Buffer.from(JSON.stringify([]))).toString("base64")}`;
	const output = await Bun.build({
		entrypoints: [path.join(PKG, "src/cli.ts")],
		outdir: outDir,
		target: "bun",
		external: [
			"mupdf",
			"@oh-my-pi/pi-natives",
			"@huggingface/transformers",
			"fastembed",
			"onnxruntime-node",
			"omp-legacy-pi-modules",
			"puppeteer-core",
			"@babel/parser",
		],
		define: {
			"process.env.PI_BUNDLED": JSON.stringify("true"),
			"process.env.PI_DOCS_EMBED": JSON.stringify(docsPayload),
		},
		minify: { whitespace: true, syntax: true, identifiers: true, keepNames: true },
		throw: false,
	});
	if (!output.success) {
		throw new Error(`CLI bundle failed:\n${output.logs.map(log => log.message).join("\n")}`);
	}
	await ensureShebang();
	const stat = fs.statSync(CLI_PATH);
	console.log(`built ${path.relative(PKG, CLI_PATH)} (${(stat.size / 1024).toFixed(1)}KB)`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

for (const required of [ASSISTANT_MESSAGE, BUILTIN_CONTROL, path.join(PKG, "src/cli.ts"), CLI_PATH]) {
	if (!fs.existsSync(required)) {
		throw new Error(`missing expected path: ${required}`);
	}
}

// Back up the pristine bundle once (keyed by file, not version).
const backupPath = `${CLI_PATH}.pristine`;
if (!fs.existsSync(backupPath)) {
	fs.copyFileSync(CLI_PATH, backupPath);
	console.log(`backed up original bundle to ${path.relative(PKG, backupPath)}`);
}

// Idempotent over the final state: re-running after an `omp update` (which
// restores pristine source) patches and rebuilds; re-running over an already
// final source skips the patch step and just rebuilds.
const srcText = fs.readFileSync(ASSISTANT_MESSAGE, "utf8");
const controlText = fs.readFileSync(BUILTIN_CONTROL, "utf8");
const alreadyFinal =
	srcText.includes(RACE_LABEL_NEW) &&
	srcText.includes(RACE_STRIPS_LONG) &&
	srcText.includes(GAUGE_OBSERVE_NEW) &&
	controlText.includes(COT_COMMAND_NEW);

if (alreadyFinal) {
	console.log("source already at final patched state; skipping patch step");
} else {
	applyReplacements(ASSISTANT_MESSAGE, [
		[RACE_CONSTANTS_OLD, RACE_CONSTANTS_NEW],
		[RACE_CADENCE_OLD, RACE_CADENCE_NEW],
		[RACE_DELAY_OLD, RACE_DELAY_NEW],
		[RACE_ADVANCE_OLD, RACE_ADVANCE_NEW],
		[RACE_STRIPS_SHORT, RACE_STRIPS_LONG],
		[GAUGE_COMMENT_OLD, GAUGE_COMMENT_NEW],
		[GAUGE_FIELD_OLD, GAUGE_FIELD_NEW],
		[GAUGE_OBSERVE_OLD, GAUGE_OBSERVE_NEW],
	]);
	applyReplacements(ASSISTANT_MESSAGE, [[RACE_LABEL_OLD, RACE_LABEL_NEW]]);
	applyReplacements(BUILTIN_CONTROL, [[COT_COMMAND_OLD, COT_COMMAND_NEW]]);
}

await buildBundle();

console.log("\nDone. Next:");
console.log(`  1. Restart omp (the running session keeps its old bundle).`);
console.log(`  2. Hidden by default:  omp config set hideThinkingBlock true`);
console.log(`  3. Toggle live with /cot inside a session (persists).`);
console.log(`  Re-run this script after every 'omp update'.`);
