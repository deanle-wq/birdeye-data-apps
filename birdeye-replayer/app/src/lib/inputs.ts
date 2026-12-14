import presetIndex from "../../presets/index.json";
import wifChart from "../../presets/wif-chart.json";
import wifWallet from "../../presets/wif-wallet.json";
import { clampRange, presetRange, RANGE_PRESETS, type HistoryPoint, type RangePreset, type TimeRange } from "./range";

/**
 * The one place inputs come from: the URL, the form or a preset. Shared by the
 * page (browser) and the API routes (server), so both refuse the same things.
 *
 * URL parameters: ?preset= ?view=chart|wallet ?token= (alias ?mint=) ?window= ?wallet=
 * plus the original's share links ?mint=&from=&to=.
 */

export const VIEWS = ["chart", "wallet"] as const;
export type View = (typeof VIEWS)[number];

export const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isSolanaAddress(value: unknown): value is string {
  return typeof value === "string" && SOLANA_ADDRESS.test(value.trim());
}

// ── Presets ─────────────────────────────────────────────────────────────────

export interface Preset {
  id: string;
  label: string;
  view: View;
  inputs: { token?: string; window?: string; wallet?: string };
  source_tool?: string;
  reference_url?: string | null;
  reference_snapshot?: string | null;
  reference_note?: string;
}

/** Add a preset: drop its JSON in presets/, list it in presets/index.json and import it here. */
const PRESET_FILES = [wifChart, wifWallet] as Preset[];
export const PRESETS: Preset[] = presetIndex.presets
  .map((id) => PRESET_FILES.find((preset) => preset.id === id))
  .filter((preset): preset is Preset => Boolean(preset));
export const DEFAULT_PRESET = presetIndex.default;

export function findPreset(id: string | null | undefined): Preset | undefined {
  return id ? PRESETS.find((preset) => preset.id === id) : undefined;
}

// ── Window ──────────────────────────────────────────────────────────────────

/** A named period (resolved against the token's history) or exact UTC bounds. */
export type WindowInput = { kind: "preset"; preset: RangePreset } | { kind: "range"; from: number; to: number };

export const WINDOW_HELP = `one of ${RANGE_PRESETS.join(", ")}, or start..end as unix seconds or ISO dates (e.g. 2026-11-01..2026-11-08)`;

function parseMoment(value: string): number | null {
  const text = value.trim();
  if (/^\d{9,11}$/.test(text)) return Number(text);
  if (!/^\d{4}-\d{2}-\d{2}/.test(text)) return null;
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(text) || text.length === 10 ? text : `${text}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1_000) : null;
}

/** Null when the text is not a window. */
export function parseWindow(value: string | null | undefined): WindowInput | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  const named = RANGE_PRESETS.find((preset) => preset === text.toLowerCase());
  if (named) return { kind: "preset", preset: named };
  const parts = text.split("..");
  if (parts.length !== 2) return null;
  const from = parseMoment(parts[0]!);
  const to = parseMoment(parts[1]!);
  if (from === null || to === null || from <= 0 || to <= from) return null;
  return { kind: "range", from, to };
}

export function formatWindow(window: WindowInput | null): string {
  if (!window) return "";
  return window.kind === "preset" ? window.preset : `${window.from}..${window.to}`;
}

/**
 * The window as a range on this token. A missing window behaves as the
 * original did: a token younger than 8 days opens on its full history,
 * anything older on the last 7 days.
 */
export function resolveWindow(window: WindowInput | null, bounds: TimeRange, history: HistoryPoint[]): TimeRange {
  if (window?.kind === "range") return clampRange(window, bounds);
  const preset = window?.preset ?? (bounds.to - bounds.from < 8 * 86_400 ? "full" : "7d");
  return presetRange(preset, bounds, history);
}

// ── Whole input set ─────────────────────────────────────────────────────────

export interface ReplayInputs {
  view: View;
  /** The preset the values came from, if any. */
  preset: string | null;
  token: string;
  /** Chart view; null means automatic (see resolveWindow). */
  window: WindowInput | null;
  /** Wallet view. */
  wallet: string;
}

type Params = URLSearchParams | Record<string, string | string[] | undefined>;

function reader(params: Params) {
  return (key: string): string | undefined => {
    const raw = params instanceof URLSearchParams ? params.get(key) ?? undefined : params[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  };
}

/**
 * Inputs from URL parameters, on top of a preset. With no inputs at all the
 * default preset loads, so the bare URL opens on a working replay.
 */
export function resolveInputs(params: Params): { inputs: ReplayInputs; errors: string[] } {
  const get = reader(params);
  const errors: string[] = [];
  const explicit = Boolean(get("token") || get("mint") || get("wallet"));

  let preset = findPreset(get("preset"));
  if (get("preset") && !preset) {
    errors.push(`Unknown preset "${get("preset")}". Presets: ${PRESETS.map((item) => item.id).join(", ")}.`);
  }
  if (!preset && !explicit && !get("view")) preset = findPreset(DEFAULT_PRESET);
  const base = preset?.inputs ?? {};

  const requestedView = get("view");
  if (requestedView && !VIEWS.includes(requestedView as View)) errors.push(`Unknown view "${requestedView}". Use chart or wallet.`);
  const view: View = VIEWS.includes(requestedView as View)
    ? (requestedView as View)
    : preset?.view ?? (get("wallet") ? "wallet" : "chart");

  const token = get("token") ?? get("mint") ?? base.token ?? "";
  const wallet = get("wallet") ?? base.wallet ?? "";
  if (token && !isSolanaAddress(token)) errors.push(`Token "${token}" is not a Solana address (base58, 32–44 characters).`);
  if (wallet && !isSolanaAddress(wallet)) errors.push(`Wallet "${wallet}" is not a Solana address (base58, 32–44 characters).`);

  const from = get("from");
  const to = get("to");
  const windowText = get("window") ?? (from && to ? `${from}..${to}` : undefined) ?? base.window;
  const window = parseWindow(windowText);
  if (windowText && !window) errors.push(`Window "${windowText}" is not valid: use ${WINDOW_HELP}.`);

  return {
    inputs: { view, preset: preset?.id ?? null, token, window, wallet },
    errors,
  };
}

/** What a view needs before it can load; empty when ready. */
export function missingInputs(inputs: Pick<ReplayInputs, "view" | "token" | "wallet">): string[] {
  const missing: string[] = [];
  if (!isSolanaAddress(inputs.token)) missing.push("token");
  if (inputs.view === "wallet" && !isSolanaAddress(inputs.wallet)) missing.push("wallet");
  return missing;
}

/** The address-bar form of a set of inputs, so a replay can be shared. */
export function inputsToSearch(inputs: Partial<ReplayInputs>): string {
  const params = new URLSearchParams();
  if (inputs.view) params.set("view", inputs.view);
  if (inputs.token) params.set("token", inputs.token);
  if (inputs.view === "wallet" && inputs.wallet) params.set("wallet", inputs.wallet);
  if (inputs.view !== "wallet" && inputs.window) params.set("window", formatWindow(inputs.window));
  return params.toString();
}
