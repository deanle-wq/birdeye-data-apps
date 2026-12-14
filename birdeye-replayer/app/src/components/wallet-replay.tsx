"use client";

import {
  ArrowRight,
  ArrowsClockwise,
  ChartLineUp,
  Check,
  CircleNotch,
  FilmStrip,
  Info,
  ListChecks,
  Moon,
  Pause,
  Play,
  SkipBack,
  Sparkle,
  Sun,
} from "@phosphor-icons/react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { apiFetch, readJson } from "@/lib/api-client";
import { MISSING_KEY_MESSAGE } from "@/lib/messages";
import { inputsToSearch, isSolanaAddress, type ReplayInputs } from "@/lib/inputs";
import {
  candleIndexAtOrBefore,
  expectedCandleCount,
  MAX_REPLAY_CANDLES,
  WALLET_TIMEFRAMES,
  TIMEFRAME_SECONDS,
  isReplayTimeframe,
  type ReplayTimeframe,
} from "@/lib/replay-timeframe";
import {
  binEvents,
  defaultWalletTimeframe,
  PAD_BARS,
  timeframeForSpan,
  walletActivity,
  walletReplayWindow,
  type ReplayRange,
} from "@/lib/replay-window";
import { drawMessage, drawVideoFrame, VIDEO_FORMATS, type ChartAxis, type ChartStyle, type VideoScene, type VideoShape, type VideoTheme } from "@/lib/video-frame";
import { barTime, fillBursts, videoTimeline } from "@/lib/video-scene";
import { VIDEO_BACKGROUNDS, videoBackground, type VideoBackgroundId } from "@/lib/video-background";
import { loadTokenLogo } from "@/lib/token-logo";
import { useTheme } from "@/lib/use-theme";
import { walletRole, walletStory, walletTags } from "@/lib/wallet-tags";
import { walletTradeTotals, walletVideoMetrics, type QuoteUnit } from "@/lib/wallet-video-metrics";
import type { BirdeyeCandle } from "@/server/birdeye/types";
import type { LedgerEvent } from "@/server/pnl/ledger";
import type { BoardRow, TokenAnalysis } from "@/server/services/analyze-token";
import type { WalletReplay as WalletReplayResult } from "@/server/services/wallet-replay";
import { FeatureSwitch, PresetPicker, ProductBrand } from "./product-brand";
import { money, MultiplePill, short, TokenAvatar, UsagePanel } from "./shared";
import { Segmented, SwitchField } from "./studio-controls";

const CLIP_DURATIONS = [6, 10, 15, 30, 60, 120] as const;
const MIN_REPLAY_SECONDS = 5;
const MAX_REPLAY_SECONDS = 300;
const LOGO_SRC = "/brand/logos/Birdeye_Data_Horizontal_Light.svg";
const NO_EVENTS: LedgerEvent[] = [];
const NO_KEY = MISSING_KEY_MESSAGE;

type ReplayRangeKind = "wallet" | "token";

/** What the replay shows: an audited ledger, or Birdeye WAC totals with a trade path. */
interface ReplayView {
  mode: "audited" | "truncated" | "sample" | "inferred";
  row: BoardRow;
  events: LedgerEvent[];
  note?: string;
}

interface CandleSeries extends ReplayRange {
  key: string;
  range: ReplayRangeKind;
  timeframe: ReplayTimeframe;
  candles: BirdeyeCandle[];
}

function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function day(timestamp: number): string {
  return new Date(timestamp * 1_000).toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC",
  });
}

function shortDay(timestamp: number): string {
  return new Date(timestamp * 1_000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
}

function percent(value: number): string {
  return `${Math.round(value * 1_000) / 10}%`;
}

function amount(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: Math.abs(value) >= 100 ? 0 : 4 });
}

/** The same mapping the original's PnL editor applied to a replay response. */
function replayView(result: WalletReplayResult): ReplayView {
  if (result.mode === "ledger" && result.row.audit && !result.row.audit.truncated) {
    return { mode: "audited", row: result.row, events: result.row.audit.ledger.events };
  }
  if (result.mode === "ledger") {
    return {
      mode: "truncated",
      row: result.baseline,
      events: result.row.audit?.ledger.events ?? [],
      note: "The full ledger reached the event ceiling, so PnL follows Birdeye WAC. Markers use every event that was read.",
    };
  }
  if (result.mode === "sample") {
    return {
      mode: "sample",
      row: result.baseline,
      events: result.events,
      note: `${result.reason}. Markers come from ${result.sampled ? "a sample of " : ""}buy and sell pages read separately across ${result.windows} windows of this wallet's span; PnL lands on Birdeye WAC.`,
    };
  }
  return {
    mode: "inferred",
    row: result.baseline,
    events: result.events,
    note: `${result.reason}. Markers come from this wallet's balance changes instead: tokens in read as buys, tokens out as sells, priced at the OHLCV close. PnL lands on Birdeye WAC.`,
  };
}

/** View 2: one wallet's trades on one token, replayed on the chart, with a PnL audit. */
export function WalletReplay({ initial, inputErrors }: { initial: ReplayInputs; inputErrors: string[] }) {
  const [theme, setTheme] = useTheme();
  const [walletInput, setWalletInput] = useState(initial.wallet);
  const [tokenInput, setTokenInput] = useState(initial.token);
  const [error, setError] = useState(inputErrors.join(" "));
  const [serverKey, setServerKey] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [loaded, setLoaded] = useState<{ data: TokenAnalysis; result: WalletReplayResult } | null>(null);
  const requestRef = useRef(0);
  const bootedRef = useRef(false);

  const load = useCallback(async (wallet: string, token: string) => {
    setError("");
    const walletValue = wallet.trim();
    const tokenValue = token.trim();
    if (!isSolanaAddress(walletValue)) return setError("Paste a Solana wallet address: base58, 32–44 characters.");
    if (!isSolanaAddress(tokenValue)) return setError("Paste a Solana token mint: base58, 32–44 characters.");
    if (walletValue === tokenValue) return setError("The wallet and the token are the same address. Paste the wallet that traded the token.");
    const request = ++requestRef.current;
    setLoading(true);
    try {
      const [tokenResponse, replayResponse] = await Promise.all([
        apiFetch(`/api/token?mint=${encodeURIComponent(tokenValue)}`),
        apiFetch(`/api/replay?${new URLSearchParams({ mint: tokenValue, wallet: walletValue })}`),
      ]);
      const tokenBody = await readJson<TokenAnalysis>(tokenResponse, "Token lookup failed");
      if (!tokenResponse.ok) throw new Error(tokenBody.error ?? "Token lookup failed");
      const replayBody = await readJson<WalletReplayResult>(replayResponse, "Wallet replay failed");
      if (!replayResponse.ok) throw new Error(replayBody.error ?? "Wallet replay failed");
      if (request !== requestRef.current) return;
      setLoaded({ data: tokenBody as TokenAnalysis, result: replayBody as WalletReplayResult });
      setFormOpen(false);
      const url = new URL(globalThis.location.href);
      url.search = inputsToSearch({ view: "wallet", token: tokenValue, wallet: walletValue });
      if (url.toString() !== globalThis.location.href) globalThis.history.replaceState(null, "", url);
    } catch (caught) {
      if (request === requestRef.current) setError(caught instanceof Error ? caught.message : "Wallet replay failed");
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    void fetch("/api/health", { cache: "no-store" })
      .then((response) => response.json())
      .then((health) => {
        const configured = Boolean(health.configured);
        setServerKey(configured);
        if (!configured) return setError(NO_KEY);
        if (inputErrors.length === 0 && isSolanaAddress(initial.wallet) && isSolanaAddress(initial.token)) void load(initial.wallet, initial.token);
      })
      .catch(() => setServerKey(false));
  }, [initial, inputErrors.length, load]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (loading) return;
    if (serverKey === false) return setError(NO_KEY);
    void load(walletInput, tokenInput);
  }

  const same = Boolean(loaded && loaded.result.baseline.wallet === walletInput.trim() && loaded.data.token.mint === tokenInput.trim());
  const form = (
    <form onSubmit={submit} className={loaded ? "token-form" : "start-token-form"} aria-busy={loading}>
      <Label htmlFor="wallet">Solana wallet address</Label>
      <Input id="wallet" value={walletInput} onChange={(event) => setWalletInput(event.target.value)} placeholder="Paste a wallet address" spellCheck={false} autoComplete="off" required disabled={loading} />
      <Label htmlFor="token">Token it traded</Label>
      <Input id="token" value={tokenInput} onChange={(event) => setTokenInput(event.target.value)} placeholder="Paste the token mint" spellCheck={false} autoComplete="off" required disabled={loading} />
      <Button type="submit" variant="secondary" disabled={loading || same} title={same ? "Already showing this wallet and token." : undefined}>
        {loading ? <CircleNotch size={16} className="spin" aria-hidden="true" /> : null}
        {loading ? "Reading trades and balance changes…" : "Replay wallet"}
        {!loading && <ArrowRight size={16} weight="bold" aria-hidden="true" />}
      </Button>
      {error && <p className="inline-alert danger" role="alert">{error}</p>}
      {loading && <p className="field-hint">A wallet with hundreds of trades takes 10–60 s: every balance change and swap is read to rebuild its ledger.</p>}
    </form>
  );

  const token = loaded?.data.token.mint ?? (isSolanaAddress(tokenInput) ? tokenInput.trim() : undefined);
  return (
    <main className={`app-shell ${!loaded ? "start-shell" : ""}`}>
      <a href={loaded ? "#pnl-preview" : "#start"} className="skip-link">{loaded ? "Skip to replay" : "Skip to wallet form"}</a>
      <header className={`app-header ${!loaded ? "start-header" : ""}`}>
        <ProductBrand />
        <FeatureSwitch active="wallet" token={token} />
        {loaded && <div className="project-title"><span className="header-divider" /><span>${loaded.data.token.symbol ?? "TOKEN"} · {short(loaded.result.baseline.wallet)}</span></div>}
        <div className="header-actions">
          <PresetPicker value={initial.preset} />
          <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`} onClick={() => setTheme((value) => value === "light" ? "dark" : "light")}>
            {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
          </Button></TooltipTrigger><TooltipContent>Switch appearance</TooltipContent></Tooltip>
        </div>
      </header>
      {!loaded ? <>
        <section id="start" className="start-workspace" aria-labelledby="start-title" tabIndex={-1}>
          <div className="start-content"><h1 id="start-title">Wallet replay</h1><p>Paste a Solana wallet and a token it traded. Its buys and sells replay on the chart, and its PnL is rebuilt from balance changes and checked against Birdeye.</p>{form}</div>
        </section>
        <footer className="start-footer">Powered by <a href="https://data.birdeye.so" target="_blank" rel="noreferrer">Birdeye Data</a><span>·</span>Solana</footer>
      </> : <WalletReplayEditor key={`${loaded.data.token.mint}:${loaded.result.baseline.wallet}`} data={loaded.data} result={loaded.result} onChange={() => { setError(""); setFormOpen(true); }} />}
      <Dialog open={formOpen} onOpenChange={(open) => !loading && setFormOpen(open)}><DialogContent className="studio-dialog"><DialogHeader><DialogTitle>Replay another wallet</DialogTitle><DialogDescription>Paste a wallet and a token it traded.</DialogDescription></DialogHeader>{form}</DialogContent></Dialog>
    </main>
  );
}

function WalletReplayEditor({ data, result, onChange }: { data: TokenAnalysis; result: WalletReplayResult; onChange: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [activePanel, setActivePanel] = useState("audit");
  const [toolOrientation, setToolOrientation] = useState<"horizontal" | "vertical">("vertical");
  const [usageOpen, setUsageOpen] = useState(false);
  const settingsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const update = () => setToolOrientation(query.matches ? "horizontal" : "vertical");
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  function showPanel(value: string) {
    setActivePanel(value);
    if (window.matchMedia("(max-width: 760px)").matches) {
      requestAnimationFrame(() => settingsRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    }
  }

  const [canvasNode, setCanvasNode] = useState<HTMLCanvasElement | null>(null);
  const attachCanvas = useCallback((node: HTMLCanvasElement | null) => {
    canvasRef.current = node;
    setCanvasNode(node);
  }, []);
  const animationRef = useRef<number | null>(null);
  const startedRef = useRef(0);
  const playheadRef = useRef(0);

  const replay = useMemo(() => replayView(result), [result]);
  const baseRow = result.baseline;
  const baseTimeframe: ReplayTimeframe = isReplayTimeframe(data.candles[0]?.type) ? data.candles[0].type : "1H";
  const tokenRange = useMemo<ReplayRange>(
    () => ({ from: data.candles[0]?.unixTime ?? data.generatedAt, to: data.generatedAt }),
    [data],
  );
  const events = replay.events;
  const replayRow = replay.row;
  const activity = useMemo(
    () => walletActivity({ events: replay.events, holding: replay.row.holding, widenToHints: replay.mode === "sample" }),
    [replay],
  );

  const [rangeKind, setRangeKind] = useState<ReplayRangeKind>("wallet");
  const effectiveRange: ReplayRangeKind = activity ? rangeKind : "token";
  const [timeframeChoice, setTimeframeChoice] = useState<ReplayTimeframe | null>(null);
  const defaultTimeframe = useMemo<ReplayTimeframe>(() => (
    // Full history fits the token's own age, not the token chart's timeframe.
    effectiveRange === "token" || !activity
      ? timeframeForSpan(tokenRange.to - tokenRange.from)
      : defaultWalletTimeframe(activity, data.generatedAt)
  ), [activity, data.generatedAt, effectiveRange, tokenRange]);
  const timeframe = timeframeChoice ?? defaultTimeframe;
  const windowFor = useCallback(
    (kind: ReplayRangeKind, option: ReplayTimeframe): ReplayRange =>
      kind === "wallet" && activity ? walletReplayWindow(activity, option, data.generatedAt) : tokenRange,
    [activity, data.generatedAt, tokenRange],
  );
  const requestedKey = `${effectiveRange}:${timeframe}`;

  const [series, setSeries] = useState<CandleSeries | null>(null);
  const changeMomentRef = useRef<{ timestamp: number; progress: number } | null>(null);
  const resumeAfterLoadRef = useRef(false);
  const [timeframeLoading, setTimeframeLoading] = useState(false);
  const [timeframeError, setTimeframeError] = useState("");
  const [shape, setShape] = useState<VideoShape>("feed");
  const [chartStyle, setChartStyle] = useState<ChartStyle>("line");
  const [videoTheme, setVideoTheme] = useState<VideoTheme>("dark");
  const [backgroundChoice, setBackgroundChoice] = useState<VideoBackgroundId>("brand");
  const [customBackgroundColor, setCustomBackgroundColor] = useState("#C8D8CC");
  const [clipSeconds, setClipSeconds] = useState<number>(15);
  const [holdSeconds, setHoldSeconds] = useState(1.1);
  const [quoteUnit, setQuoteUnit] = useState<QuoteUnit>("USDC");
  const supplyKnown = (data.market?.circulatingSupply ?? 0) > 0;
  const [axisChoice, setAxisChoice] = useState<ChartAxis>("price");
  const axis: ChartAxis = supplyKnown ? axisChoice : "price";
  const [effectsOn, setEffectsOn] = useState(true);
  const [markersOn, setMarkersOn] = useState(true);
  const [looping, setLooping] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [playhead, setPlayhead] = useState(0);
  const [logo, setLogo] = useState<HTMLImageElement | null>(null);
  const [lightLogo, setLightLogo] = useState<HTMLImageElement | null>(null);
  const [tokenLogo, setTokenLogo] = useState<HTMLImageElement | null>(null);
  const [fontsReady, setFontsReady] = useState(false);
  const timeline = useMemo(() => videoTimeline(clipSeconds), [clipSeconds]);

  useEffect(() => {
    const image = new Image();
    image.onload = () => setLogo(image);
    image.src = LOGO_SRC;
    const lightImage = new Image();
    lightImage.onload = () => setLightLogo(lightImage);
    lightImage.src = "/brand/logos/Birdeye_Data_Horizontal_Dark.svg";
    let cancelled = false;
    void Promise.all(["500", "600", "700", "800"].map((weight) => document.fonts.load(`${weight} 48px Geist`)))
      .catch(() => undefined)
      .then(() => {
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
    void loadTokenLogo(data.token.logo).then((image) => {
      if (!cancelled) setTokenLogo(image);
    });
    return () => {
      cancelled = true;
    };
  }, [data.token.logo]);

  useEffect(() => {
    if (series?.key === requestedKey) return;
    let cancelled = false;
    const controller = new AbortController();
    const range = windowFor(effectiveRange, timeframe);
    const activate = (candles: BirdeyeCandle[]) => {
      if (cancelled) return;
      if (candles.length < 2) throw new Error(`Birdeye returned too few ${timeframe} candles for this range.`);
      const next: CandleSeries = { key: requestedKey, range: effectiveRange, timeframe, ...range, candles };
      const moment = changeMomentRef.current;
      changeMomentRef.current = null;
      const index = moment ? candleIndexAtOrBefore(candles, moment.timestamp) : 0;
      const replayShare = timeline.replaySeconds / timeline.clipSeconds;
      const progress = moment && moment.progress >= replayShare
        ? moment.progress
        : barTime(Math.max(index, 0), candles.length, timeline.replaySeconds) / timeline.clipSeconds;
      playheadRef.current = progress;
      setPlayhead(progress);
      setSeries(next);
      setTimeframeError("");
      setPlaying(resumeAfterLoadRef.current);
    };

    void (async () => {
      setTimeframeLoading(true);
      try {
        const seconds = TIMEFRAME_SECONDS[timeframe];
        if (effectiveRange === "token" && timeframe === baseTimeframe) {
          activate(data.candles.filter((candle) => candle.unixTime + seconds > range.from && candle.unixTime <= range.to));
          return;
        }
        const params = new URLSearchParams({ mint: data.token.mint, from: String(range.from), to: String(range.to), timeframe });
        const response = await apiFetch(`/api/ohlcv?${params}`, { signal: controller.signal });
        const body = await readJson<{ candles?: BirdeyeCandle[] }>(response, "OHLCV request failed");
        if (!response.ok) throw new Error(body.error ?? "OHLCV request failed.");
        activate(body.candles ?? []);
      } catch (caught) {
        if (cancelled || (caught instanceof DOMException && caught.name === "AbortError")) return;
        setTimeframeError(caught instanceof Error ? caught.message : "OHLCV request failed.");
        // Keep whatever was already showing; on a first load fall back to the
        // token chart, which is always available.
        if (series) {
          setRangeKind(series.range);
          setTimeframeChoice(series.timeframe);
        } else if (effectiveRange === "wallet") {
          setRangeKind("token");
          setTimeframeChoice(null);
        }
      } finally {
        if (!cancelled) setTimeframeLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [baseTimeframe, data, effectiveRange, requestedKey, series, timeframe, timeline, windowFor]);

  const bins = useMemo(
    () => binEvents(events, series?.candles ?? [], series?.timeframe ?? timeframe, series ?? undefined),
    [events, series, timeframe],
  );
  const bursts = useMemo(
    () => fillBursts(bins, series?.candles.length ?? 0, timeline.replaySeconds),
    [bins, series, timeline.replaySeconds],
  );

  // PnL sampled on fill bars plus a coarse grid, for the result curve.
  const pnlPath = useMemo(() => {
    const candles = series?.candles ?? [];
    if (candles.length < 2) return [];
    const sampleBars = new Set<number>(bins.fills.keys());
    const stride = Math.max(1, Math.floor(candles.length / 60));
    for (let bar = 0; bar < candles.length; bar += stride) sampleBars.add(bar);
    return [...sampleBars].filter((bar) => bar >= 0 && bar < candles.length).sort((a, b) => a - b).map((bar) => {
      const reveal = bar / (candles.length - 1);
      const currentEvents = events.filter((_, index) => (bins.bars[index] ?? -1) <= bar);
      const metrics = walletVideoMetrics({
        row: replayRow,
        events,
        currentEvents,
        currentPrice: candles[bar]!.c,
        finalPrice: candles.at(-1)!.c,
        reveal: Math.min(reveal, 0.9998),
      });
      return { t: barTime(bar, candles.length, timeline.replaySeconds), totalUsd: metrics.totalUsd };
    });
  }, [bins, events, replayRow, series, timeline.replaySeconds]);

  const basis = replay.mode === "audited" && replayRow.audit
    ? `Ledger PnL · ${replayRow.audit.confidence} confidence`
    : "Estimated PnL path · Birdeye WAC totals";
  // The card's tags read the final numbers: full cash flows, Birdeye's
  // average costs unless the replay is a complete ledger.
  const tags = useMemo(() => {
    const final = walletTradeTotals({ row: replayRow, events, currentEvents: events, reveal: 1, unit: "USDC", solPriceUsd: data.solPriceUsd });
    const story = walletStory({
      investedUsd: final.bought,
      soldUsd: final.sold,
      totalUsd: replayRow.totalUsd,
      realizedUsd: replayRow.realizedUsd,
      unrealizedUsd: replayRow.unrealizedUsd,
      events: replay.mode === "audited" ? events : NO_EVENTS,
      avgBuyPriceUsd: replayRow.avgBuyPrice,
      avgSellPriceUsd: replayRow.avgSellPrice,
      circulatingSupply: data.market?.circulatingSupply,
      buys: replayRow.buys,
      sells: replayRow.sells,
    });
    return walletTags(story, {
      holding: replayRow.holding > 0,
      currentPriceUsd: data.spotPriceUsd,
      currentMarketCapUsd: data.market?.marketCapUsd,
      birdeyeTags: baseRow.tags,
    });
  }, [baseRow.tags, data.market, data.solPriceUsd, data.spotPriceUsd, events, replay.mode, replayRow]);
  const role = walletRole(baseRow.tags);

  const scene = useMemo<VideoScene | null>(() => series ? {
    shape,
    chartStyle,
    videoTheme,
    videoBackground: backgroundChoice,
    customBackgroundColor,
    demo: false,
    symbol: data.token.symbol ?? "TOKEN",
    wallet: baseRow.wallet,
    solPriceUsd: data.solPriceUsd,
    candles: series.candles,
    timeframe: series.timeframe,
    row: replayRow,
    events,
    bins,
    bursts,
    timeline,
    holdSeconds,
    unit: quoteUnit,
    effects: effectsOn,
    markers: markersOn,
    basis,
    logo: videoTheme === "light" ? lightLogo : logo,
    pnlPath,
    tokenLogo,
    walletRole: role,
    tags,
    circulatingSupply: data.market?.circulatingSupply,
    axis,
  } : null, [axis, backgroundChoice, baseRow.wallet, basis, bins, bursts, chartStyle, customBackgroundColor, data.market, data.solPriceUsd, data.token.symbol, effectsOn, events, holdSeconds, lightLogo, logo, markersOn, pnlPath, quoteUnit, replayRow, role, series, shape, tags, timeline, tokenLogo, videoTheme]);

  const paintPreview = useCallback((progress: number) => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    if (!scene) {
      drawMessage(ctx, timeframeError || "Loading candles…");
      return;
    }
    drawVideoFrame(ctx, progress * timeline.clipSeconds, scene);
  }, [scene, timeframeError, timeline.clipSeconds]);

  useEffect(() => {
    paintPreview(playhead);
  }, [canvasNode, shape, paintPreview, playhead, fontsReady]);

  useEffect(() => {
    if (!playing || timeframeLoading || !scene) return;
    startedRef.current = performance.now() - playheadRef.current * clipSeconds * 1_000;
    const tick = (now: number) => {
      const elapsed = (now - startedRef.current) / (clipSeconds * 1_000);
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
  }, [clipSeconds, looping, playing, scene, timeframeLoading]);

  const togglePlay = () => {
    if (!playing && playheadRef.current >= 0.999) {
      playheadRef.current = 0;
      setPlayhead(0);
    }
    setPlaying((value) => !value);
  };

  const fills = events.filter((event) => event.kind === "buy" || event.kind === "sell").length;
  // Hold the playhead on the same moment while the chart is swapped.
  const rememberMoment = () => {
    if (series) {
      const reveal = Math.min(1, (playheadRef.current * timeline.clipSeconds) / timeline.replaySeconds);
      const index = Math.floor(reveal * Math.max(series.candles.length - 1, 0));
      changeMomentRef.current = { timestamp: series.candles[Math.max(index, 0)]?.unixTime ?? series.from, progress: playheadRef.current };
    }
    if (!timeframeLoading) resumeAfterLoadRef.current = playing;
    setPlaying(false);
    setTimeframeError("");
  };
  const chooseTimeframe = (next: ReplayTimeframe) => {
    if (next === timeframe) return;
    rememberMoment();
    setTimeframeChoice(next);
  };
  const chooseRange = (next: ReplayRangeKind) => {
    if (next === effectiveRange) return;
    rememberMoment();
    setRangeKind(next);
    setTimeframeChoice(null);
  };

  const audit = result.mode === "ledger" ? result.row.audit : undefined;
  const ledgerRow = result.mode === "ledger" ? result.row : null;
  const modeLabel = replay.mode === "audited"
    ? `Audited ledger · ${audit?.confidence} confidence`
    : replay.mode === "sample"
      ? "Birdeye WAC · sampled trades"
      : replay.mode === "inferred"
        ? "Birdeye WAC · fills from balance changes"
        : "Birdeye WAC · truncated ledger";
  const recent = useMemo(() => [...events].sort((a, b) => b.timestamp - a.timestamp).slice(0, 100), [events]);
  const compareRows: Array<{ label: string; birdeye: string; ledger: string }> = [
    { label: "Invested", birdeye: money(baseRow.boughtUsd), ledger: ledgerRow ? money(ledgerRow.boughtUsd) : "—" },
    { label: "Sold", birdeye: money(baseRow.soldUsd), ledger: ledgerRow ? money(ledgerRow.soldUsd) : "—" },
    { label: "Realized", birdeye: money(baseRow.realizedUsd, true), ledger: ledgerRow ? money(ledgerRow.realizedUsd, true) : "—" },
    { label: "Unrealized", birdeye: money(baseRow.unrealizedUsd, true), ledger: ledgerRow ? money(ledgerRow.unrealizedUsd, true) : "—" },
    { label: "Total PnL", birdeye: money(baseRow.totalUsd, true), ledger: ledgerRow ? money(ledgerRow.totalUsd, true) : "—" },
    { label: "Buys / sells", birdeye: `${baseRow.buys.toLocaleString()} / ${baseRow.sells.toLocaleString()}`, ledger: ledgerRow ? `${ledgerRow.buys.toLocaleString()} / ${ledgerRow.sells.toLocaleString()}` : "—" },
    { label: "Holding", birdeye: amount(baseRow.holding), ledger: ledgerRow ? amount(ledgerRow.holding) : "—" },
  ];

  return (
    <Tabs value={activePanel} onValueChange={showPanel} orientation={toolOrientation} className="studio-layout">
      <nav className="tool-rail" aria-label="Replay tools">
        <TabsList className="tool-list">
          <TabsTrigger value="audit"><ListChecks size={22} /><span>Audit</span></TabsTrigger>
          <TabsTrigger value="chart"><ChartLineUp size={22} /><span>Chart</span></TabsTrigger>
          <TabsTrigger value="format"><FilmStrip size={22} /><span>Format</span></TabsTrigger>
          <TabsTrigger value="effects"><Sparkle size={22} /><span>Effects</span></TabsTrigger>
        </TabsList>
        <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon" aria-label="About data and API usage" className="rail-info" onClick={() => setUsageOpen(true)}><Info size={21} /></Button></TooltipTrigger><TooltipContent side="right">About & data usage</TooltipContent></Tooltip>
      </nav>
      <aside ref={settingsRef} className="settings-panel" aria-label="Replay settings">
        <a href="#pnl-preview" className="mobile-preview-link"><Play size={14} />Back to replay</a>
        <TabsContent value="audit" className="settings-content">
          <div className="panel-heading"><span className="eyebrow">01 / THE AUDIT</span><h1>PnL audit</h1><p>The wallet&apos;s ledger, rebuilt from its balance changes and swaps, next to Birdeye&apos;s own PnL.</p></div>
          <section className="setting-section compact-source" aria-label="Wallet and token">
            <div className="source-token"><TokenAvatar key={data.token.logo ?? data.token.mint} src={data.token.logo} symbol={data.token.symbol ?? "TOKEN"} size={34} /><div><strong title={data.token.name ?? data.token.mint}>${data.token.symbol ?? "TOKEN"}</strong><span title={baseRow.wallet}>Wallet {short(baseRow.wallet)}</span></div></div>
            <Button variant="outline" size="sm" className="change-token-button" onClick={onChange}><ArrowsClockwise size={14} aria-hidden="true" />Change</Button>
          </section>
          <section className="setting-section">
            <div className="section-heading"><h2>Method</h2><Badge variant="outline" className={`mode-pill ${replay.mode}`}>{modeLabel}</Badge></div>
            {replay.note && <p className="field-hint">{replay.note}</p>}
            {audit && audit.reasons.length > 0 && <ul className="field-hint">{audit.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
            {audit && audit.reasons.length === 0 && <p className="field-hint"><Check size={13} aria-hidden="true" /> Quantities reconcile to Birdeye&apos;s holding and every fill has an execution price.</p>}
          </section>
          <section className="setting-section">
            <div className="section-heading"><h2>Birdeye WAC vs ledger</h2>{audit && <span className="small-badge">Δ {money(audit.deltaUsd, true)}</span>}</div>
            <div className="table-wrap"><table className="usage-table">
              <thead><tr><th></th><th className="number">Birdeye</th><th className="number">Ledger</th></tr></thead>
              <tbody>{compareRows.map((row) => <tr key={row.label}><td>{row.label}</td><td className="number">{row.birdeye}</td><td className="number">{row.ledger}</td></tr>)}</tbody>
            </table></div>
            <p className="field-hint">Multiple <MultiplePill investedUsd={replayRow.boughtUsd} totalUsd={replayRow.totalUsd} /> on the numbers the replay lands on.</p>
            {audit && <p className="field-hint">Exact execution prices on {percent(audit.exactExecutionRatio)} of traded quantity · unknown cost basis on {percent(audit.unknownBasisRatio)} of open inventory · quantity off Birdeye&apos;s holding by {amount(audit.reconciledQuantityDelta)} · {audit.eventCount.toLocaleString()} events{audit.truncated ? " (truncated)" : ""}.</p>}
            <p className="field-hint">Read: {result.coverage.birdeyeTrades.toLocaleString()} trades in Birdeye&apos;s PnL, {result.coverage.decodedFills.toLocaleString()} decoded swaps{result.coverage.balanceEvents !== undefined ? `, ${result.coverage.balanceEvents.toLocaleString()} balance events` : ""} · {(result.elapsedMs / 1_000).toFixed(1)} s.</p>
          </section>
          <section className="setting-section">
            <div className="section-heading"><h2>Trades</h2><span className="subtle">{recent.length < events.length ? `newest ${recent.length} of ${events.length.toLocaleString()}` : `${events.length.toLocaleString()}`}</span></div>
            {recent.length === 0 ? <p className="field-hint">No trades or transfers to list.</p> : <div className="table-wrap"><table className="usage-table">
              <thead><tr><th>UTC</th><th>Side</th><th className="number">Amount</th><th className="number">USD</th></tr></thead>
              <tbody>{recent.map((event, index) => <tr key={`${event.signature}:${index}`} title={event.signature}><td>{shortDay(event.timestamp)}</td><td>{event.kind.replace("_", " ")}</td><td className="number">{amount(event.quantity)}</td><td className="number">{event.valueUsd > 0 ? money(event.valueUsd) : "—"}</td></tr>)}</tbody>
            </table></div>}
          </section>
        </TabsContent>

        <TabsContent value="chart" className="settings-content">
          <div className="panel-heading"><span className="eyebrow">02 / THE MOMENT</span><h1>Follow the wallet</h1><p>Choose the history and chart detail for this replay.</p></div>
          <section className="setting-section">
            <Label className="field-label">Chart range</Label>
            <Segmented label="Chart range" options={["wallet", "token"] as const} value={effectiveRange} onChange={chooseRange} isDisabled={(option) => option === "wallet" && !activity} render={(option) => (option === "wallet" ? "Wallet window" : "Full history")} />
            <p className="field-hint">
              {series ? `${day(series.from)} → ${day(series.to)} UTC` : "Loading chart…"}
              {effectiveRange === "wallet" && activity ? ` · ${activity.holding ? "first fill → now (still holding)" : "first fill → last fill"} · ${PAD_BARS} bars of context` : ""}
            </p>
            <Label className="field-label">Chart axis</Label>
            <Segmented label="Chart axis" options={["price", "mcap"] as const} value={axis} onChange={setAxisChoice} isDisabled={(option) => option === "mcap" && !supplyKnown} render={(option) => (option === "price" ? "Price" : "Market cap")} />
            <Label className="field-label">Candles <small>{timeframeLoading ? `fetching ${timeframe}…` : series ? `${series.candles.length.toLocaleString()} × ${series.timeframe}` : ""}</small></Label>
            <Segmented label="Candle timeframe" options={WALLET_TIMEFRAMES} value={timeframe} onChange={chooseTimeframe} isDisabled={(option) => {
              const range = windowFor(effectiveRange, option);
              return expectedCandleCount(range.from, range.to, option) > MAX_REPLAY_CANDLES;
            }} />
            <p className="field-hint">Greyed timeframes would exceed {MAX_REPLAY_CANDLES.toLocaleString()} candles for this range.</p>
            {timeframeError && <p className="inline-alert danger" role="alert">{timeframeError}</p>}
          </section>
        </TabsContent>

        <TabsContent value="format" className="settings-content">
          <div className="panel-heading"><span className="eyebrow">03 / THE FORMAT</span><h1>How it looks</h1><p>Chart style, theme, frame and length of the replay.</p></div>
          <section className="setting-section">
            <Label className="field-label">Chart style</Label>
            <Segmented label="Chart style" options={["line", "candles"] as const} value={chartStyle} onChange={setChartStyle} render={(value) => value === "line" ? "Line" : "Candles"} />
            <Label className="field-label">Card theme</Label>
            <Segmented label="Card theme" options={["light", "dark"] as const} value={videoTheme} onChange={setVideoTheme} render={(value) => value === "light" ? "Light" : "Dark"} />
          </section>
          <section className="setting-section video-background-section">
            <div className="section-heading"><h2>Frame background</h2><span className="subtle">{videoBackground(backgroundChoice, videoTheme, customBackgroundColor).label}</span></div>
            {(["solid", "gradient"] as const).map((kind) => <fieldset className="background-palette" key={kind}><legend>{kind === "solid" ? "Solid colors" : "Gradients"}</legend><div className="background-swatches">
              {VIDEO_BACKGROUNDS.filter((item) => item.kind === kind).map((item) => {
                const background = videoBackground(item.id, videoTheme);
                return <button type="button" key={item.id} className="background-swatch" aria-label={`${item.label} ${kind} background`} aria-pressed={backgroundChoice === item.id} onClick={() => setBackgroundChoice(item.id)}>
                  <span className="background-swatch-color" style={{ background: background.swatch, color: background.ink }} aria-hidden="true">{backgroundChoice === item.id && <Check size={17} weight="bold" />}</span><span>{item.label}</span>
                </button>;
              })}
            </div></fieldset>)}
            <div className={`custom-background ${backgroundChoice === "custom" ? "selected" : ""}`}>
              <input type="color" id="custom-frame-color" aria-label="Choose custom frame color" value={customBackgroundColor} onChange={(event) => { setCustomBackgroundColor(event.target.value); setBackgroundChoice("custom"); }} />
              <label htmlFor="custom-frame-color">Custom color<code>{customBackgroundColor.toUpperCase()}</code></label>
              <button type="button" className="custom-background-use" aria-label="Use custom solid background" aria-pressed={backgroundChoice === "custom"} onClick={() => setBackgroundChoice("custom")}>{backgroundChoice === "custom" ? <Check size={16} aria-hidden="true" /> : "Use"}</button>
            </div>
          </section>
          <section className="setting-section">
            <Label className="field-label">Aspect ratio</Label>
            <Segmented label="Aspect ratio" options={Object.keys(VIDEO_FORMATS) as VideoShape[]} value={shape} onChange={setShape} render={(option) => VIDEO_FORMATS[option].label} />
            <Label className="field-label">Length <small>{clock(clipSeconds)} · result card {timeline.outroSeconds.toFixed(1)}s</small></Label>
            <Segmented label="Replay length" options={CLIP_DURATIONS.map(String)} value={CLIP_DURATIONS.some((seconds) => seconds === clipSeconds) ? String(clipSeconds) : null} onChange={(value) => setClipSeconds(Number(value))} render={(value) => (Number(value) < 60 ? `${value}s` : `${Number(value) / 60}m`)} />
            <Slider aria-label="Adjust replay length" min={MIN_REPLAY_SECONDS} max={MAX_REPLAY_SECONDS} step={1} value={[clipSeconds]} onValueChange={([value]) => setClipSeconds(value ?? clipSeconds)} />
            <Label className="field-label">Trade values in</Label>
            <Segmented label="Trade value unit" options={["USDC", "SOL"] as const} value={quoteUnit} onChange={setQuoteUnit} isDisabled={(unit) => unit === "SOL" && data.solPriceUsd <= 0} />
          </section>
        </TabsContent>

        <TabsContent value="effects" className="settings-content">
          <div className="panel-heading"><span className="eyebrow">04 / THE FEEL</span><h1>Markers and popups</h1><p>Let the important trades stand out.</p></div>
          <section className="setting-section">
            <SwitchField id="fx-popups" label="Trade popups" checked={effectsOn} onChange={setEffectsOn} />
            <SwitchField id="fx-markers" label="Markers + avg cost" checked={markersOn} onChange={setMarkersOn} />
            <Label className="field-label">Popup hold <small>{holdSeconds.toFixed(1)}s</small></Label>
            <Slider aria-label="Popup hold" min={0.4} max={2.5} step={0.1} value={[holdSeconds]} disabled={!effectsOn} onValueChange={([value]) => setHoldSeconds(value ?? holdSeconds)} />
            <p className="field-hint">Fills less than half a second apart share one popup, and its number climbs as they land.</p>
          </section>
        </TabsContent>
        <div className="panel-footer"><span>Powered by <a href="https://data.birdeye.so" target="_blank" rel="noreferrer">Birdeye Data</a></span><span className="small-badge">Solana</span></div>
      </aside>
      <section id="pnl-preview" className="preview-workspace has-chart" aria-label="Replay workspace" tabIndex={-1}>
        <div className="workspace-heading"><div><span className="eyebrow">WALLET REPLAY</span><h2>${data.token.symbol ?? "TOKEN"}, trade by trade.</h2></div><div className="preview-meta"><span className="status-badge">{modeLabel}</span><span>{VIDEO_FORMATS[shape].label} <span className="meta-divider">/</span> {clipSeconds}s</span></div></div>
        <div className={`video-stage ${shape}`} aria-busy={timeframeLoading}>
          <canvas ref={attachCanvas} width={VIDEO_FORMATS[shape].width} height={VIDEO_FORMATS[shape].height} aria-label="Replay: the wallet's trades on the token chart" />
          {timeframeLoading && <div className="stage-status" role="status"><CircleNotch size={15} className="spin" />Loading {timeframe} candles…</div>}
        </div>
        <div className="stage-caption">
          <div className="video-legend" aria-label="Trade marker legend">
            <span><i className="buy" aria-hidden="true">B</i>Buy</span>
            <span><i className="sell" aria-hidden="true">S</i>Sell</span>
            <b>{!series ? `${fills.toLocaleString()} trades loaded · loading chart…` : `${bins.plotted.toLocaleString()} of ${fills.toLocaleString()} trades plotted${bins.outside > 0 ? ` · ${bins.outside.toLocaleString()} outside range` : ""}`}</b>
          </div>
        </div>
        <section className="timeline-dock" aria-label="Replay timeline">
          <div className="playback-bar">
            <div className="playback-options">
              <Button variant="ghost" size="icon" aria-label="Loop replay" aria-pressed={looping} className={looping ? "is-on" : ""} onClick={() => setLooping((value) => !value)}><ArrowsClockwise size={18} /></Button>
            </div>
            <div className="playback-center">
              <Button variant="ghost" size="icon" aria-label="Restart replay" disabled={timeframeLoading || !scene} onClick={() => { setPlaying(false); playheadRef.current = 0; setPlayhead(0); }}><SkipBack size={16} weight="fill" /></Button>
              <Button size="icon" className="play-button" onClick={togglePlay} disabled={timeframeLoading || !scene} aria-label={playing ? "Pause replay" : "Play replay"}>{playing ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}</Button>
              <span className="playback-time">{clock(playhead * clipSeconds)}<span> / {clock(clipSeconds)}</span></span>
            </div>
            <div className="playback-quality"><span>{series?.timeframe ?? timeframe}</span></div>
          </div>
          <div className="playhead-row"><Slider aria-label="Replay playhead" min={0} max={1000} step={1} value={[Math.round(playhead * 1000)]} disabled={timeframeLoading || !scene} onValueChange={([value]) => { const next = (value ?? 0) / 1000; setPlaying(false); playheadRef.current = next; setPlayhead(next); }} /></div>
        </section>
      </section>
      <Dialog open={usageOpen} onOpenChange={setUsageOpen}><DialogContent className="studio-dialog usage-dialog"><DialogHeader><DialogTitle>The data behind the replay</DialogTitle><DialogDescription>Wallet PnL, trades, balance changes and candles are provided by Birdeye Data API.</DialogDescription></DialogHeader><UsagePanel passes={[...(data.usage ? [{ label: "Token", usage: data.usage }] : []), { label: "Wallet replay", usage: result.usage }]} keySource="server" /><p className="field-hint">The audited number is conservative: incoming transfers add inventory with unknown cost, outgoing transfers never invent sale proceeds. It is not tax-lot accounting.</p><a className="text-link" href="https://data.birdeye.so" target="_blank" rel="noreferrer">About Birdeye Data <ArrowRight size={14} /></a></DialogContent></Dialog>
    </Tabs>
  );
}
