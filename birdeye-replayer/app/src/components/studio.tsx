"use client";

import { FeatureSwitch, PresetPicker, ProductBrand } from "@/components/product-brand";
import { useTheme } from "@/lib/use-theme";
import {
  ArrowRight, ArrowsClockwise, CaretDown, ChartLineUp, Check, CircleNotch,
  FilmStrip, Info, Moon, Pause, Play, Scissors,
  SkipBack, SlidersHorizontal, Sparkle, Sun, Tag,
} from "@phosphor-icons/react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LayerIcon, LAYER_DESCRIPTIONS, Segmented, SwitchField, TokenForm } from "./studio-controls";
import { apiFetch, readJson } from "@/lib/api-client";
import { MISSING_KEY_MESSAGE } from "@/lib/messages";
import { formatWindow, inputsToSearch, isSolanaAddress, parseWindow, resolveWindow, type ReplayInputs, type WindowInput } from "@/lib/inputs";
import { sameLookup } from "@/lib/lookup-state";
import { drawChartFrame, drawMessage, VIDEO_FORMATS, type ChartAxis, type ChartScene, type ChartStyle, type VideoShape } from "@/lib/chart-frame";
import { compactUsd, tagBursts, videoTimeline } from "@/lib/chart-scene";
import { binTagEvents, DENSITY_LIMIT, LAYER_INFO, selectEvents, TAG_LAYERS, type Density, type TagEvent, type TagLayer } from "@/lib/chart-tags";
import { autoTimeframe, formatMoment, formatSpan, fromInputValue, matchPreset, moveEdge, PRESET_LABEL, presetRange, presetRepeatsFull, RANGE_PRESETS, snapRange, targetCandles, timeframeAllowed, toInputValue, type RangePreset, type TimeRange } from "@/lib/range";
import { REPLAY_TIMEFRAMES, TIMEFRAME_SECONDS, type ReplayTimeframe } from "@/lib/replay-timeframe";
import { loadTokenLogo } from "@/lib/token-logo";
import type { BirdeyeCandle } from "@/server/birdeye/types";
import type { ApiUsage } from "@/server/birdeye/usage";
import type { TokenChart } from "@/server/services/token-chart";
import { FONT_FAMILY } from "@/lib/design-system";
import type { VideoTheme } from "@/lib/frame-kit";
import { VIDEO_BACKGROUNDS, videoBackground, type VideoBackgroundId } from "@/lib/video-background";
import { loadVideoIcons, type VideoIcons } from "@/lib/video-icons";
import { RangePicker } from "./range-picker";
import { short, TokenAvatar, UsagePanel } from "./shared";

const LOGO_SRC = "/brand/logos/Birdeye_Data_Horizontal_Light.svg";
const CLIP_DURATIONS = [6, 10, 15, 30, 60] as const;
const MIN_REPLAY_SECONDS = 5;
const MAX_REPLAY_SECONDS = 120;
const INTERVAL_LABEL: Record<ReplayTimeframe, string> = {
  "1m": "1 minute", "5m": "5 minutes", "15m": "15 minutes", "30m": "30 minutes",
  "1H": "1 hour", "4H": "4 hours", "1D": "1 day", "1W": "1 week",
};
const BIG_SIZES = ["auto", 1_000, 5_000, 10_000, 50_000, 100_000, 500_000] as const;
type BigSize = (typeof BIG_SIZES)[number];

interface TagState {
  key: string;
  events: TagEvent[];
  notes: string[];
  trackerFrame?: string;
  bigThresholdUsd?: number;
  usage?: ApiUsage;
}

function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** View 1: replay any token's chart over a window, with tagged wallets marked. */
export function Studio({ initial, inputErrors }: { initial: ReplayInputs; inputErrors: string[] }) {
  const [theme, setTheme] = useTheme();
  const [activePanel, setActivePanel] = useState("window");
  const [toolOrientation, setToolOrientation] = useState<"horizontal" | "vertical">("vertical");
  const [sourceOpen, setSourceOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [serverKey, setServerKey] = useState<boolean | null>(null);
  const [mintInput, setMintInput] = useState(initial.token);
  const [windowInput, setWindowInput] = useState(formatWindow(initial.window));
  const [error, setError] = useState(inputErrors.join(" "));
  const [chart, setChart] = useState<TokenChart | null>(null);
  const [loadingChart, setLoadingChart] = useState(false);
  const [range, setRange] = useState<TimeRange | null>(null);
  const [draft, setDraft] = useState<TimeRange | null>(null);
  const [timeframeChoice, setTimeframeChoice] = useState<ReplayTimeframe | null>(null);
  const [candleState, setCandleState] = useState<{ key: string; candles: BirdeyeCandle[] } | null>(null);
  const [candleError, setCandleError] = useState("");
  const [layers, setLayers] = useState<Set<TagLayer>>(() => new Set<TagLayer>(["big", "smart_trader", "kol"]));
  const [bigSize, setBigSize] = useState<BigSize>("auto");
  const [names, setNames] = useState(true);
  const [density, setDensity] = useState<Density>("normal");
  const [tagState, setTagState] = useState<TagState | null>(null);
  const [tagError, setTagError] = useState("");
  const [shape, setShape] = useState<VideoShape>("feed");
  const [chartStyle, setChartStyle] = useState<ChartStyle>("line");
  const [videoTheme, setVideoTheme] = useState<VideoTheme>("dark");
  const [backgroundChoice, setBackgroundChoice] = useState<VideoBackgroundId>("brand");
  const [customBackgroundColor, setCustomBackgroundColor] = useState("#C8D8CC");
  const [clipSeconds, setClipSeconds] = useState(15);
  const [axisChoice, setAxisChoice] = useState<ChartAxis>("price");
  const [effectsOn, setEffectsOn] = useState(true);
  const [markersOn, setMarkersOn] = useState(true);
  const [holdSeconds, setHoldSeconds] = useState(1.1);
  const [playing, setPlaying] = useState(false);
  const [looping, setLooping] = useState(true);
  const [playhead, setPlayhead] = useState(0);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [lightLogo, setLightLogo] = useState<HTMLImageElement | null>(null);
  const [tokenLogo, setTokenLogo] = useState<HTMLImageElement | null>(null);
  const [videoIcons, setVideoIcons] = useState<VideoIcons>({ light: {}, dark: {} });
  const [fontsReady, setFontsReady] = useState(false);
  const [canvasNode, setCanvasNode] = useState<HTMLCanvasElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const attachCanvas = useCallback((node: HTMLCanvasElement | null) => {
    canvasRef.current = node;
    setCanvasNode(node);
  }, []);
  const playheadRef = useRef(0);
  const animationRef = useRef<number | null>(null);
  const settingsRef = useRef<HTMLElement>(null);
  const bootedRef = useRef(false);
  // Guards against a slow earlier token load landing after a newer one.
  const loadRequestRef = useRef(0);
  // Bumped by "Try again" so a failed candle or tag request runs once more.
  const [retryNonce, setRetryNonce] = useState(0);
  // The preset last clicked: on a young token several presets give the same range.
  const [pickedPreset, setPickedPreset] = useState<RangePreset | null>(null);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const update = () => setToolOrientation(query.matches ? "horizontal" : "vertical");
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const mint = chart?.token.mint ?? "";
  const timeline = useMemo(() => videoTimeline(clipSeconds), [clipSeconds]);

  // ── Load a token ───────────────────────────────────────────────────────
  const loadToken = useCallback(async (target: string, window: WindowInput | null) => {
    setError("");
    const value = target.trim();
    if (!isSolanaAddress(value)) {
      setError("Paste a Solana token mint: base58, 32–44 characters.");
      return;
    }
    const request = ++loadRequestRef.current;
    setLoadingChart(true);
    setPlaying(false);
    try {
      const response = await apiFetch(`/api/chart/token?mint=${encodeURIComponent(value)}`);
      const body = await readJson<TokenChart>(response, "Token lookup failed");
      if (!response.ok) throw new Error(body.error ?? "Token lookup failed");
      if (request !== loadRequestRef.current) return;
      const next = body as TokenChart;
      setChart(next);
      setSourceOpen(false);
      setActivePanel("window");
      setMintInput(next.token.mint);
      setCandleState(null);
      setTagState(null);
      setTimeframeChoice(null);
      const young = next.bounds.to - next.bounds.from < 8 * 86_400;
      setPickedPreset(window?.kind === "range" ? null : window?.preset ?? (young ? "full" : "7d"));
      setRange(resolveWindow(window, next.bounds, next.history));
      setDraft(null);
      playheadRef.current = 0;
      setPlayhead(0);
    } catch (caught) {
      if (request === loadRequestRef.current) setError(caught instanceof Error ? caught.message : "Token lookup failed");
    } finally {
      if (request === loadRequestRef.current) setLoadingChart(false);
    }
  }, []);

  // Learn whether the server has a key, then open the inputs from the URL or preset.
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    void fetch("/api/health", { cache: "no-store" })
      .then((response) => response.json())
      .then((health) => {
        const configured = Boolean(health.configured);
        setServerKey(configured);
        if (!configured) {
          setError(MISSING_KEY_MESSAGE);
          return;
        }
        if (inputErrors.length === 0 && isSolanaAddress(initial.token)) void loadToken(initial.token, initial.window);
      })
      .catch(() => setServerKey(false));
  }, [initial, inputErrors.length, loadToken]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (loadingChart || alreadyLoaded) return;
    if (!isSolanaAddress(mintInput.trim())) {
      setError("Paste a valid Solana token mint address.");
      return;
    }
    const window = parseWindow(windowInput);
    if (windowInput.trim() && !window) {
      setError("That window is not valid. Pick one from the list.");
      return;
    }
    if (serverKey === false) {
      setError(MISSING_KEY_MESSAGE);
      return;
    }
    void loadToken(mintInput, window);
  }

  // ── Window and candles ─────────────────────────────────────────────────
  const shownRange = draft ?? range;
  const activePreset = chart && shownRange ? matchPreset(shownRange, chart.bounds, chart.history, pickedPreset) : undefined;
  const timeframe: ReplayTimeframe = range
    ? timeframeChoice && timeframeAllowed(range, timeframeChoice) ? timeframeChoice : autoTimeframe(range, targetCandles(clipSeconds))
    : "1H";
  const frame = useMemo(() => (range ? snapRange(range, timeframe) : null), [range, timeframe]);
  const candleKey = frame && mint ? `${mint}:${frame.from}:${frame.to}:${timeframe}` : null;
  const candles = candleState && candleState.key === candleKey ? candleState.candles : null;
  const loadingCandles = Boolean(candleKey && !candles && !candleError);

  useEffect(() => {
    if (!candleKey || !frame || candleState?.key === candleKey) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ mint, from: String(frame.from), to: String(frame.to), timeframe });
      setCandleError("");
      void apiFetch(`/api/ohlcv?${params}`, { signal: controller.signal })
        .then(async (response) => {
          const body = await readJson<{ candles?: BirdeyeCandle[] }>(response, "OHLCV request failed");
          if (!response.ok) throw new Error(body.error ?? "OHLCV request failed");
          if (cancelled) return;
          const list = body.candles ?? [];
          if (list.length < 2) throw new Error(`Birdeye returned too few ${timeframe} candles for this window. Pick a longer window or another token.`);
          setCandleState({ key: candleKey, candles: list });
        })
        .catch((caught) => {
          if (cancelled || (caught instanceof DOMException && caught.name === "AbortError")) return;
          setCandleError(caught instanceof Error ? caught.message : "OHLCV request failed");
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [candleKey, candleState?.key, frame, mint, retryNonce, timeframe]);

  // Keep the address bar on the current token and window, for sharing.
  useEffect(() => {
    if (!chart || !range) return;
    const window: WindowInput = activePreset ? { kind: "preset", preset: activePreset } : { kind: "range", ...range };
    const url = new URL(globalThis.location.href);
    url.search = inputsToSearch({ view: "chart", token: mint, window });
    if (url.toString() !== globalThis.location.href) globalThis.history.replaceState(null, "", url);
  }, [activePreset, chart, mint, range]);

  // ── Tag layers ─────────────────────────────────────────────────────────
  const volumeUsd = useMemo(() => (candles ?? []).reduce((sum, candle) => sum + (candle.v_usd ?? candle.v * candle.c), 0), [candles]);
  const layerList = useMemo(() => TAG_LAYERS.filter((layer) => layers.has(layer)), [layers]);
  const tagKey = candleKey && candles && layerList.length > 0 ? `${candleKey}:${layerList.join(",")}:${bigSize}:${names ? 1 : 0}` : null;
  const loadingTags = Boolean(tagKey && tagState?.key !== tagKey && !tagError);

  useEffect(() => {
    if (!tagKey || !frame || tagState?.key === tagKey) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ mint, from: String(frame.from), to: String(frame.to), timeframe, layers: layerList.join(","), volume: String(Math.round(volumeUsd)) });
      if (bigSize !== "auto") params.set("minUsd", String(bigSize));
      if (names) params.set("names", "1");
      setTagError("");
      void apiFetch(`/api/chart/tags?${params}`)
        .then(async (response) => {
          const body = await readJson<Omit<TagState, "key">>(response, "Tag lookup failed");
          if (!response.ok) throw new Error(body.error ?? "Tag lookup failed");
          if (!cancelled) setTagState({ key: tagKey, ...body });
        })
        .catch((caught) => {
          if (!cancelled) setTagError(caught instanceof Error ? caught.message : "Tag lookup failed");
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [bigSize, frame, layerList, mint, names, retryNonce, tagKey, tagState?.key, timeframe, volumeUsd]);

  const tagEvents = useMemo(() => (tagState && tagKey && tagState.key === tagKey ? tagState.events : []), [tagKey, tagState]);
  const selected = useMemo(() => selectEvents(tagEvents, layers, density), [density, layers, tagEvents]);
  const binned = useMemo(() => binTagEvents(selected, candles ?? [], TIMEFRAME_SECONDS[timeframe]), [candles, selected, timeframe]);
  const barEvents = useMemo(() => new Map(binned.bars.map((entry) => [entry.bar, entry.events])), [binned]);
  const bursts = useMemo(() => tagBursts(binned.bars, candles?.length ?? 0, timeline.replaySeconds), [binned, candles, timeline.replaySeconds]);

  // ── Assets ─────────────────────────────────────────────────────────────
  useEffect(() => {
    const image = new Image();
    image.onload = () => setLogo(image);
    image.src = LOGO_SRC;
    const lightImage = new Image();
    lightImage.onload = () => setLightLogo(lightImage);
    lightImage.src = "/brand/logos/Birdeye_Data_Horizontal_Dark.svg";
    let cancelled = false;
    void Promise.all([
      ...["400", "500", "600", "700", "800"].map((weight) => document.fonts.load(`${weight} 48px ${FONT_FAMILY}`).catch(() => document.fonts.load(`${weight} 48px Geist`))),
      loadVideoIcons().then((icons) => { if (!cancelled) setVideoIcons(icons); }),
    ]).catch(() => undefined).then(() => {
      if (!cancelled) setFontsReady(true);
    });
    return () => {
      cancelled = true;
      image.onload = null;
      lightImage.onload = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadTokenLogo(chart?.token.logo).then((image) => {
      if (!cancelled) setTokenLogo(image);
    });
    return () => {
      cancelled = true;
    };
  }, [chart?.token.logo]);

  const supplyKnown = (chart?.market?.circulatingSupply ?? 0) > 0;
  const axis: ChartAxis = supplyKnown ? axisChoice : "price";

  const scene = useMemo<ChartScene | null>(() => (chart && candles && range ? {
    shape,
    chartStyle,
    videoTheme,
    videoBackground: backgroundChoice,
    customBackgroundColor,
    symbol: chart.token.symbol ?? "TOKEN",
    name: chart.token.name?.trim() && chart.token.name.trim().toLowerCase() !== (chart.token.symbol ?? "").toLowerCase() ? chart.token.name.trim() : undefined,
    tokenLogo,
    logo: videoTheme === "light" ? lightLogo : logo,
    icons: videoIcons,
    demo: false,
    candles,
    rangeLabel: `${formatSpan(range.to - range.from).toUpperCase()} · ${timeframe} CANDLES`,
    dateLabel: `${formatMoment(candles[0]!.unixTime)} → ${formatMoment(candles.at(-1)!.unixTime)} UTC`,
    axis,
    circulatingSupply: chart.market?.circulatingSupply,
    bars: binned.bars,
    barEvents,
    bursts,
    events: tagEvents.filter((event) => layers.has(event.layer)),
    timeline,
    holdSeconds,
    effects: effectsOn,
    markers: markersOn,
  } : null), [axis, backgroundChoice, barEvents, binned.bars, bursts, candles, chart, chartStyle, customBackgroundColor, effectsOn, holdSeconds, layers, lightLogo, logo, markersOn, range, shape, tagEvents, timeframe, timeline, tokenLogo, videoIcons, videoTheme]);

  const paint = useCallback((progress: number) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    if (!scene) {
      drawMessage(ctx, loadingCandles ? `Loading ${timeframe} candles…` : candleError || "Pick a window to replay");
      return;
    }
    drawChartFrame(ctx, progress * timeline.clipSeconds, scene);
  }, [candleError, loadingCandles, scene, timeframe, timeline.clipSeconds]);

  useEffect(() => {
    paint(playhead);
  }, [canvasNode, fontsReady, paint, playhead]);

  useEffect(() => {
    if (!playing || !scene) return;
    const started = performance.now() - playheadRef.current * clipSeconds * 1_000;
    const tick = (now: number) => {
      const elapsed = (now - started) / (clipSeconds * 1_000);
      const next = looping ? elapsed % 1 : Math.min(elapsed, 1);
      playheadRef.current = next;
      setPlayhead(next);
      if (!looping && elapsed >= 1) {
        setPlaying(false);
        return;
      }
      animationRef.current = requestAnimationFrame(tick);
    };
    animationRef.current = requestAnimationFrame(tick);
    return () => {
      if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    };
  }, [clipSeconds, looping, playing, scene]);

  const toggleLayer = (layer: TagLayer, on: boolean) => {
    setLayers((current) => {
      const next = new Set(current);
      if (on) next.add(layer);
      else next.delete(layer);
      return next;
    });
  };

  const usagePasses = [
    ...(chart?.usage ? [{ label: "Token", usage: chart.usage }] : []),
    ...(tagState?.usage && tagState.key === tagKey ? [{ label: "Tags", usage: tagState.usage }] : []),
  ];
  const countsByLayer = useMemo(() => {
    const counts = new Map<TagLayer, number>();
    for (const event of tagEvents) counts.set(event.layer, (counts.get(event.layer) ?? 0) + 1);
    return counts;
  }, [tagEvents]);

  const markerCount = binned.bars.reduce((sum, entry) => sum + entry.events.length, 0);
  // The mint on screen is already loaded: pressing again only re-spends credits.
  const alreadyLoaded = sameLookup(mintInput, chart ? { address: chart.token.mint } : null) && formatWindow(parseWindow(windowInput)) === formatWindow(activePreset ? { kind: "preset", preset: activePreset } : null);
  const retryData = () => {
    setCandleError("");
    setTagError("");
    setRetryNonce((value) => value + 1);
  };
  const sourceForm = <TokenForm mint={mintInput} onMintChange={setMintInput} windowValue={windowInput} onWindowChange={setWindowInput} onSubmit={submit}
    loading={loadingChart} alreadyLoaded={alreadyLoaded} error={error} variant={chart ? "editor" : "start"} />;

  function changeRange(next: TimeRange, final: boolean) {
    if (final) {
      setRange(next); setDraft(null); setTimeframeChoice(null); setPlaying(false);
      playheadRef.current = 0; setPlayhead(0); setCandleError(""); setTagError("");
    } else setDraft(next);
  }

  function togglePlayback() {
    if (!playing && playheadRef.current >= 0.999) { playheadRef.current = 0; setPlayhead(0); }
    setPlaying((value) => !value);
  }

  function showMobileSettings() {
    if (window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() => settingsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
  }

  return (
    <main className={`app-shell ${!chart ? "start-shell" : ""}`}>
      <a href={chart ? "#preview" : "#start"} className="skip-link">{chart ? "Skip to preview" : "Skip to token form"}</a>
      <header className={`app-header ${!chart ? "start-header" : ""}`}>
        <ProductBrand />
        <FeatureSwitch active="chart" token={mint || (isSolanaAddress(mintInput) ? mintInput.trim() : undefined)} />
        {chart && <div className="project-title"><span className="header-divider" /><span>{chart.token.symbol ?? "Token"} replay</span><span className="status-badge">Live data</span></div>}
        <div className="header-actions">
          <PresetPicker value={initial.preset} />
          <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`} onClick={() => {
            setTheme((value) => value === "light" ? "dark" : "light");
          }}>{theme === "light" ? <Moon size={18} /> : <Sun size={18} />}</Button></TooltipTrigger><TooltipContent>Switch appearance</TooltipContent></Tooltip>
        </div>
      </header>

      {!chart ? <>
        <section id="start" className="start-workspace" aria-labelledby="start-title" tabIndex={-1}>
          <div className="start-content"><h1 id="start-title">Chart replay</h1><p>Paste a Solana token and pick a window. Big trades, smart money, KOLs, snipers and the dev are marked where they traded.</p>{loadingChart && <p className="field-hint" role="status"><CircleNotch size={14} className="spin" /> Loading token…</p>}{sourceForm}</div>
        </section>
        <footer className="start-footer">Powered by <a href="https://data.birdeye.so" target="_blank" rel="noreferrer">Birdeye Data</a><span>·</span>Solana</footer>
      </> : <Tabs value={activePanel} onValueChange={(value) => { setActivePanel(value); showMobileSettings(); }} orientation={toolOrientation} className="studio-layout">
        <nav className="tool-rail" aria-label="Studio tools">
          <TabsList className="tool-list" onClick={showMobileSettings}>
            <TabsTrigger value="window"><Scissors size={22} /><span>Period</span></TabsTrigger>
            <TabsTrigger value="tags"><Tag size={22} /><span>Tags</span></TabsTrigger>
            <TabsTrigger value="format"><FilmStrip size={22} /><span>Format</span></TabsTrigger>
            <TabsTrigger value="effects"><Sparkle size={22} /><span>Effects</span></TabsTrigger>
          </TabsList>
          <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label="About data and API usage" className="rail-info" onClick={() => setUsageOpen(true)}><Info size={21} /></Button></TooltipTrigger><TooltipContent side="right">About & data usage</TooltipContent></Tooltip>
        </nav>

        <aside ref={settingsRef} className="settings-panel" aria-label="Replay settings">
          <a href="#preview" className="mobile-preview-link"><Play size={14} />Back to preview</a>
          <TabsContent value="window" className="settings-content">
            <div className="panel-heading"><span className="eyebrow">01 / THE MOMENT</span><h1>Pick a replay period</h1><p>Choose the part of this token’s history to replay.</p></div>
            <section className="setting-section compact-source" aria-label="Selected token">
              <div className="source-token"><TokenAvatar key={chart.token.logo ?? mint} src={chart.token.logo} symbol={chart.token.symbol ?? "TOKEN"} size={34} /><div><strong title={chart.token.name ?? mint}>${chart.token.symbol ?? "TOKEN"}</strong><span>Solana · {short(mint)}</span></div></div>
              <Button variant="outline" size="sm" className="change-token-button" onClick={() => { setError(""); setSourceOpen(true); }}><ArrowsClockwise size={14} aria-hidden="true" />Change token</Button>
            </section>
            <section className="setting-section period-section">
              <div className="section-heading"><h2>Choose a period</h2></div>
              <div className="period-presets" role="group" aria-label="Replay period presets">
                {RANGE_PRESETS.map((preset) => <Button key={preset} type="button" variant="outline" aria-pressed={activePreset === preset} disabled={presetRepeatsFull(preset, chart.bounds)} title={presetRepeatsFull(preset, chart.bounds) ? `This token has ${formatSpan(chart.bounds.to - chart.bounds.from)} of history, so this is the same as Full history` : undefined} onClick={() => { setPickedPreset(preset); changeRange(presetRange(preset, chart.bounds, chart.history), true); }}>{PRESET_LABEL[preset]}{activePreset === preset && <Check size={14} aria-hidden="true" />}</Button>)}
              </div>
              {RANGE_PRESETS.some((preset) => presetRepeatsFull(preset, chart.bounds)) && <p className="field-hint">This token has {formatSpan(chart.bounds.to - chart.bounds.from)} of history, so longer presets would only repeat Full history.</p>}
              <div className="period-summary" role="status" aria-live="polite" aria-atomic="true">
                <strong>{activePreset ? PRESET_LABEL[activePreset] : "Custom period"}<span>{formatSpan(shownRange!.to - shownRange!.from)} · UTC</span></strong>
                <dl><div><dt>From</dt><dd>{formatMoment(shownRange!.from)}</dd></div><div><dt>To</dt><dd>{formatMoment(shownRange!.to)}</dd></div></dl>
                <span>Plays in <b>{clipSeconds} seconds.</b></span>
              </div>
              <details className="period-details">
                <summary>Set exact dates<CaretDown size={15} aria-hidden="true" /></summary>
                <div className="period-details-body">
                  <p className="field-hint">All times are in UTC. You can also drag the timeline handles to trim this period.</p>
                  {(["from", "to"] as const).map((edge) => <div className="field-stack" key={edge}><Label htmlFor={`window-${edge}`}>{edge === "from" ? "Start date & time" : "End date & time"}<span className="subtle">UTC</span></Label><Input id={`window-${edge}`} type="datetime-local" value={toInputValue(range![edge])} min={toInputValue(chart.bounds.from)} max={toInputValue(chart.bounds.to)} onChange={(event) => { const value = fromInputValue(event.target.value); if (value !== null) changeRange(moveEdge(range!, edge, value, chart.bounds), true); }} /></div>)}
                </div>
              </details>
            </section>
            <details className="period-details chart-detail">
              <summary><span>Chart detail<small>{timeframeChoice && timeframeChoice === timeframe ? "Custom" : "Automatic"} · {INTERVAL_LABEL[timeframe]}</small></span><CaretDown size={15} aria-hidden="true" /></summary>
              <div className="period-details-body">
                <div className="field-stack"><Label htmlFor="chart-detail">Time per data point</Label><div className="select-wrap"><select id="chart-detail" className="select-field" value={timeframeChoice === timeframe ? timeframeChoice : "auto"} onChange={(event) => { setTimeframeChoice(event.target.value === "auto" ? null : event.target.value as ReplayTimeframe); setPlaying(false); setCandleError(""); }}><option value="auto">Automatic (recommended)</option>{REPLAY_TIMEFRAMES.filter((option) => timeframeAllowed(range!, option)).map((option) => <option key={option} value={option}>{INTERVAL_LABEL[option]}</option>)}</select><CaretDown size={16} aria-hidden="true" /></div></div>
                <p className="field-hint">Each {chartStyle === "candles" ? "candle" : "point"} covers {INTERVAL_LABEL[timeframe]}. A shorter interval shows more detail; it doesn’t change the replay length.</p>
                <p className="field-hint">{candles ? `${candles.length.toLocaleString()} data points` : "Loading chart…"} · Available intervals fit the selected period.</p>
              </div>
            </details>
            {candleError && <p className="inline-alert danger" role="alert">{candleError}<button type="button" className="alert-action" onClick={retryData}>Try again</button></p>}
          </TabsContent>

          <TabsContent value="tags" className="settings-content">
            <div className="panel-heading"><span className="eyebrow">02 / THE MONEY</span><h1>Follow the trades</h1><p>Show who moved, and when they did.</p></div>
            <section className="setting-section">
              <div className="section-heading"><h2>Wallet layers</h2><span className="subtle">{layers.size} active</span></div>
              <div className="layer-list">{TAG_LAYERS.map((layer) => <div key={layer} className={`layer-row ${layers.has(layer) ? "on" : ""}`}>
                <span className="layer-icon"><LayerIcon layer={layer} /></span><div className="layer-copy"><Label htmlFor={`layer-${layer}`}>{LAYER_INFO[layer].label}{layers.has(layer) && countsByLayer.has(layer) && <span className="layer-count">{countsByLayer.get(layer)}</span>}</Label><p>{LAYER_DESCRIPTIONS[layer]}</p></div><Switch id={`layer-${layer}`} aria-label={LAYER_INFO[layer].label} checked={layers.has(layer)} onCheckedChange={(on) => { toggleLayer(layer, on); setTagError(""); }} />
              </div>)}</div>
            </section>
            <section className="setting-section"><div className="section-heading"><h2>Big trade threshold</h2></div>
              <div className="select-wrap"><select className="select-field" aria-label="Big trade size" value={String(bigSize)} onChange={(event) => { setBigSize(event.target.value === "auto" ? "auto" : Number(event.target.value) as BigSize); setTagError(""); }} disabled={!layers.has("big")}>
                {BIG_SIZES.map((size) => <option key={size} value={size}>{size === "auto" ? "Auto · recommended" : `${compactUsd(size)} and above`}</option>)}
              </select><CaretDown size={16} aria-hidden="true" /></div><p className="field-hint">{tagState?.bigThresholdUsd && layers.has("big") ? `Currently showing swaps of ${compactUsd(tagState.bigThresholdUsd)} or more.` : "Auto finds a threshold that keeps the important trades readable."}</p>
            </section>
            <section className="setting-section"><div className="section-heading"><h2>Marker density</h2></div><Segmented label="Marker density" options={["key", "normal", "all"] as const} value={density} onChange={setDensity} render={(value) => value === "key" ? "Key moments" : value === "normal" ? "Balanced" : "Detailed"} /><p className="field-hint">Track up to {DENSITY_LIMIT[density]} moments per layer. Pins stay on the chart after they appear.</p><SwitchField id="names" label="Show wallet names" checked={names} onChange={setNames} /></section>
            <div className="panel-tip"><Info size={18} /><p>Wallet layers show a group’s net buy or sell flow. Big trades show individual swaps.</p></div>
          </TabsContent>

          <TabsContent value="format" className="settings-content">
            <div className="panel-heading"><span className="eyebrow">03 / THE FORMAT</span><h1>How it looks</h1><p>Chart style, theme, frame and length of the replay.</p></div>
            <section className="setting-section"><div className="section-heading"><h2>Chart style</h2></div>
              <Segmented label="Chart style" options={["line", "candles"] as const} value={chartStyle} onChange={setChartStyle} render={(value) => value === "line" ? "Line" : "Candles"} />
              <p className="field-hint">{chartStyle === "line" ? "A clear view of price movement." : "Open, high, low and close for each interval."}</p>
            </section>
            <section className="setting-section"><div className="section-heading"><h2>Card theme</h2></div>
              <Segmented label="Card theme" options={["light", "dark"] as const} value={videoTheme} onChange={setVideoTheme} render={(value) => value === "light" ? "Light" : "Dark"} />
            </section>
            <section className="setting-section video-background-section"><div className="section-heading"><h2>Frame background</h2><span className="subtle">{videoBackground(backgroundChoice, videoTheme, customBackgroundColor).label}</span></div>
              {(["solid", "gradient"] as const).map((kind) => <fieldset className="background-palette" key={kind}><legend>{kind === "solid" ? "Solid colors" : "Gradients"}</legend><div className="background-swatches">
                {VIDEO_BACKGROUNDS.filter((item) => item.kind === kind).map((item) => {
                  const background = videoBackground(item.id, videoTheme);
                  return <button type="button" key={item.id} className="background-swatch" aria-label={`${item.label} ${kind} background`} aria-pressed={backgroundChoice === item.id} onClick={() => setBackgroundChoice(item.id)}>
                    <span className="background-swatch-color" style={{ background: background.swatch, color: background.ink }} aria-hidden="true">{backgroundChoice === item.id && <Check size={17} weight="bold" />}</span><span>{item.label}</span>
                  </button>;
                })}
              </div>{kind === "solid" && <div className={`custom-background ${backgroundChoice === "custom" ? "selected" : ""}`}>
                <input type="color" id="custom-frame-color" aria-label="Choose custom frame color" value={customBackgroundColor} onChange={(event) => { setCustomBackgroundColor(event.target.value); setBackgroundChoice("custom"); }} />
                <label htmlFor="custom-frame-color">Custom color<code>{customBackgroundColor.toUpperCase()}</code></label>
                <button type="button" className="custom-background-use" aria-label="Use custom solid background" aria-pressed={backgroundChoice === "custom"} onClick={() => setBackgroundChoice("custom")}>{backgroundChoice === "custom" ? <Check size={16} aria-hidden="true" /> : "Use"}</button>
              </div>}</fieldset>)}
            </section>
            <section className="setting-section"><div className="section-heading"><h2>Aspect ratio</h2></div>
              <Segmented label="Aspect ratio" options={Object.keys(VIDEO_FORMATS) as VideoShape[]} value={shape} onChange={setShape} render={(value) => VIDEO_FORMATS[value].label} />
            </section>
            <section className="setting-section"><div className="section-heading"><h2>Replay length</h2><span className="small-badge">{clock(clipSeconds)}</span></div><Segmented label="Replay length" options={CLIP_DURATIONS.map(String)} value={CLIP_DURATIONS.some((seconds) => seconds === clipSeconds) ? String(clipSeconds) : null} onChange={(value) => setClipSeconds(Number(value))} render={(value) => `${value}s`} /><Slider aria-label="Adjust replay length" min={MIN_REPLAY_SECONDS} max={MAX_REPLAY_SECONDS} step={1} value={[clipSeconds]} onValueChange={([value]) => setClipSeconds(value ?? clipSeconds)} /><p className="field-hint">Includes a {timeline.outroSeconds.toFixed(1)}s result card at the end.</p></section>
            <section className="setting-section"><div className="section-heading"><h2>Chart values</h2></div><Segmented label="Chart axis" options={["price", "mcap"] as const} value={axis} onChange={setAxisChoice} isDisabled={(value) => value === "mcap" && !supplyKnown} render={(value) => value === "price" ? "Price" : "Market cap"} /><p className="field-hint">{supplyKnown ? "Market cap uses today’s circulating supply." : "Market cap is available when supply data is known."}</p></section>
          </TabsContent>

          <TabsContent value="effects" className="settings-content">
            <div className="panel-heading"><span className="eyebrow">04 / THE FEEL</span><h1>Markers and callouts</h1><p>Let the important moments stand out.</p></div>
            <section className="setting-section"><div className="section-heading"><h2>Visuals</h2></div><SwitchField id="fx-markers" label="Trade markers" checked={markersOn} onChange={setMarkersOn} /><SwitchField id="fx-popups" label="Moment callouts" checked={effectsOn} onChange={setEffectsOn} /><div className="field-stack"><Label>Callout duration<span>{holdSeconds.toFixed(1)}s</span></Label><Slider aria-label="Popup hold" min={0.4} max={2.5} step={0.1} value={[holdSeconds]} disabled={!effectsOn} onValueChange={([value]) => setHoldSeconds(value ?? holdSeconds)} /></div></section>
          </TabsContent>
          <div className="panel-footer"><span>Powered by <a href="https://data.birdeye.so" target="_blank" rel="noreferrer">Birdeye Data</a></span><span className="small-badge">Solana</span></div>
        </aside>

        <section id="preview" className="preview-workspace has-chart" aria-label="Replay workspace" tabIndex={-1}>
          <div className="workspace-heading"><div><span className="eyebrow">CHART REPLAY</span><h2>{chart.token.symbol ?? "Token"}, in motion.</h2></div><div className="preview-meta"><span className="status-badge">Live data</span><span>{VIDEO_FORMATS[shape].label} <span className="meta-divider">/</span> {clipSeconds}s</span></div></div>
          <div className={`video-stage ${shape}`} aria-busy={loadingCandles || loadingTags}>
            <canvas ref={attachCanvas} width={VIDEO_FORMATS[shape].width} height={VIDEO_FORMATS[shape].height} aria-label="Replay: token chart with trade markers" />
            {(loadingCandles || loadingTags || loadingChart) && <div className="stage-status" role="status"><CircleNotch size={15} className="spin" />{loadingChart ? "Loading token…" : loadingCandles ? "Loading candles…" : "Finding the trades…"}</div>}
          </div>
          <div className="stage-caption"><div className="stage-layers">{layerList.map((layer) => <span key={layer}><LayerIcon layer={layer} size={13} />{LAYER_INFO[layer].label}</span>)}{layerList.length === 0 && <span>Chart only</span>}</div><span>{markerCount} tracked moments<span className="caption-desktop"> · {candles?.length ?? 0} points</span></span></div>
          {(tagError || candleError) && <p className="workspace-alert inline-alert danger" role="alert">{candleError || tagError}<button type="button" className="alert-action" onClick={retryData}>Try again</button></p>}
          {tagState?.key === tagKey && tagState.notes.length > 0 && <p className="workspace-alert inline-alert">{tagState.notes.join(" ")}</p>}
          <section className="timeline-dock" aria-label="Replay timeline">
            <div className="playback-bar"><div className="playback-options"><Button variant="ghost" size="icon" aria-label="Loop replay" aria-pressed={looping} className={looping ? "is-on" : ""} onClick={() => setLooping((value) => !value)}><ArrowsClockwise size={18} /></Button></div>
              <div className="playback-center"><Button variant="ghost" size="icon" aria-label="Restart replay" onClick={() => { setPlaying(false); playheadRef.current = 0; setPlayhead(0); }} disabled={!scene}><SkipBack size={16} weight="fill" /></Button><Button size="icon" className="play-button" aria-label={playing ? "Pause replay" : "Play replay"} onClick={togglePlayback} disabled={!scene}>{playing ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}</Button><span className="playback-time">{clock(playhead * clipSeconds)}<span> / {clock(clipSeconds)}</span></span></div>
              <div className="playback-quality"><span>{timeframe}</span></div>
            </div>
            <div className="playhead-row"><Slider aria-label="Replay playhead" min={0} max={1000} step={1} value={[Math.round(playhead * 1000)]} disabled={!scene} onValueChange={([value]) => { const next = (value ?? 0) / 1000; setPlaying(false); playheadRef.current = next; setPlayhead(next); }} /></div>
            {range ? <div className="history-timeline"><div className="timeline-heading"><strong><ChartLineUp size={15} />Trim replay period</strong><span>{formatMoment((shownRange ?? range).from, false)} — {formatMoment((shownRange ?? range).to, false)} <span className="subtle">UTC</span></span></div><RangePicker history={chart.history} bounds={chart.bounds} value={shownRange ?? range} onChange={changeRange} compact /><div className="timeline-footnote"><span>Drag the handles to adjust the selected period</span><span>{formatSpan((shownRange ?? range).to - (shownRange ?? range).from)} selected</span></div></div> : <div className="timeline-empty"><SlidersHorizontal size={17} /><span>Your history timeline will appear here.</span></div>}
          </section>
        </section>
      </Tabs>}

      <Dialog open={sourceOpen} onOpenChange={setSourceOpen}><DialogContent className="studio-dialog"><DialogHeader><DialogTitle>Replay another token</DialogTitle><DialogDescription>Paste a Solana token mint and pick a window.</DialogDescription></DialogHeader>{sourceForm}</DialogContent></Dialog>
      <Dialog open={usageOpen} onOpenChange={setUsageOpen}><DialogContent className="studio-dialog usage-dialog"><DialogHeader><DialogTitle>The data behind the replay</DialogTitle><DialogDescription>Token prices, candles and wallet tags are provided by Birdeye Data API.</DialogDescription></DialogHeader>{usagePasses.length > 0 ? <UsagePanel passes={usagePasses} keySource={chart?.keySource} /> : <p className="field-hint">Load a token to see request and compute-unit usage here.</p>}{tagState?.key === tagKey && tagState.notes.map((note) => <p key={note} className="field-hint">{note}</p>)}<p className="field-hint">Market cap is estimated from today’s circulating supply. Wallet tags may be unavailable for some tokens.</p><a className="text-link" href="https://data.birdeye.so" target="_blank" rel="noreferrer">About Birdeye Data <ArrowRight size={14} /></a></DialogContent></Dialog>
    </main>
  );
}
