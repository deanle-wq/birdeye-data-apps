// Holder Quality Scan: every Birdeye call goes through this origin's /api routes,
// so the API key stays on the server. The browser drives the holder pages and
// identity batches, so a 10,000-holder scan is never one long server call.
const APP_NAME = "Holder Quality Scan";
const HOLDER_PAGE_SIZE = 100;
const IDENTITY_BATCH_SIZE = 100;
const BIRDEYE_WALLET_URL = (address) => `https://birdeye.so/solana/wallet-analyzer/${encodeURIComponent(address)}`;

const $ = (id) => document.getElementById(id);
const els = {
  form: $("scanForm"),
  tokenAddress: $("tokenAddress"),
  presetSelect: $("presetSelect"),
  presetNote: $("presetNote"),
  scanLimit: $("scanLimit"),
  scanButton: $("scanButton"),
  depthNote: $("depthNote"),
  sourceStatus: $("sourceStatus"),
  sourceStatusLabel: $("sourceStatusLabel"),
  sampleButton: $("sampleButton"),
  heroToken: $("heroToken"),
  statusLabel: $("statusLabel"),
  statusMessage: $("statusMessage"),
  progressBar: $("progressBar"),
  progressNumber: $("progressNumber"),
  results: $("results"),
  tokenLogo: $("tokenLogo"),
  tokenMonogram: $("tokenMonogram"),
  tokenName: $("tokenName"),
  tokenSymbol: $("tokenSymbol"),
  copyAddressButton: $("copyAddressButton"),
  domainHolderCount: $("domainHolderCount"),
  holdersScanned: $("holdersScanned"),
  coverageLabel: $("coverageLabel"),
  namedRate: $("namedRate"),
  domainsOwned: $("domainsOwned"),
  identityCoverage: $("identityCoverage"),
  identityCoverageNote: $("identityCoverageNote"),
  resultSearch: $("resultSearch"),
  holderRows: $("holderRows"),
  emptyFilter: $("emptyFilter"),
  tableCount: $("tableCount"),
  jumpCertificateButton: $("jumpCertificateButton"),
  certificate: $("certificate"),
  certificateLogo: $("certificateLogo"),
  certificateMonogramText: $("certificateMonogramText"),
  certificateName: $("certificateName"),
  certificateSymbol: $("certificateSymbol"),
  certificateCount: $("certificateCount"),
  certificateCountLabel: $("certificateCountLabel"),
  certificatePayload: $("certificatePayload"),
  certificateScanned: $("certificateScanned"),
  certificateDomains: $("certificateDomains"),
  certificateCoverage: $("certificateCoverage"),
  certificateAddress: $("certificateAddress"),
  certificateTimestamp: $("certificateTimestamp"),
  downloadCertificateButton: $("downloadCertificateButton"),
  copySummaryButton: $("copySummaryButton"),
  certificateCanvas: $("certificateCanvas"),
  toast: $("toast"),
};

const state = {
  tokenAddress: "",
  token: { name: "Solana token", symbol: "TOKEN", logo: "" },
  holders: [],
  identities: [],
  scanned: 0,
  resolved: 0,
  complete: false,
  scanLimit: 200,
  observedAt: null,
  // Set when the result on screen is a preset's saved sample, not a live scan.
  sample: null,
  timeZone: null,
  presets: [],
  config: { has_key: true, max_depth: 10000 },
  scanning: false,
};

function chunk(items, size) {
  const batches = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
}

function compactAddress(address, edge = 5) {
  if (!address || address.length <= edge * 2 + 3) return address || "N/A";
  return `${address.slice(0, edge)}...${address.slice(-edge)}`;
}

function formatNumber(value, maximumFractionDigits = 0) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits }).format(Number(value) || 0);
}

function formatBalance(value) {
  const number = Number(value) || 0;
  if (number >= 1_000_000_000) return `${formatNumber(number / 1_000_000_000, 2)}B`;
  if (number >= 1_000_000) return `${formatNumber(number / 1_000_000, 2)}M`;
  if (number >= 1_000) return `${formatNumber(number / 1_000, 2)}K`;
  return formatNumber(number, 4);
}

function setProgress(percent, label, message) {
  const safePercent = Math.max(0, Math.min(100, Math.round(percent)));
  els.progressBar.style.width = `${safePercent}%`;
  els.progressNumber.textContent = `${safePercent}%`;
  els.statusLabel.textContent = label;
  els.statusMessage.textContent = message;
}

function showToast(message, type = "success") {
  els.toast.textContent = message;
  els.toast.className = `toast show${type === "error" ? " error" : ""}`;
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(() => {
    els.toast.className = "toast";
  }, 2800);
}

// Calls one of this app's API routes (relative paths: the tab is served under /tabs/holder-quality/ in the app).
// Errors carry the server's readable message. Scan steps send the scan's ticket in x-scan-ticket.
async function api(path, options = {}) {
  let response;
  const headers = { ...(options.body ? { "content-type": "application/json" } : {}), ...(options.ticket ? { "x-scan-ticket": options.ticket } : {}) };
  try {
    response = await fetch(path, {
      method: options.method || "GET",
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (HTTP ${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function fetchMetadata(address) {
  setProgress(3, "Validating token", "Loading token metadata from Birdeye Data");
  const payload = await api(`api/token?address=${encodeURIComponent(address)}`);
  return payload.token;
}

// Starts the scan on the server: checks this visitor's limits (a scan deeper than 500 holders is a large job)
// and returns the ticket the deep holder pages and the identity batches need.
async function startScan(address, depth) {
  setProgress(2, "Starting the scan", `Top ${formatNumber(depth)} holders`);
  const payload = await api("api/scan", { method: "POST", body: { address, depth } });
  return payload.ticket;
}

async function fetchHolders(address, maxHolders, ticket) {
  const owners = new Map();
  let offset = 0;
  let complete = false;

  while (offset < maxHolders) {
    const limit = Math.min(HOLDER_PAGE_SIZE, maxHolders - offset);
    const page = await api(`api/holders?address=${encodeURIComponent(address)}&offset=${offset}&limit=${limit}`, { ticket });
    page.items.forEach((item) => {
      const existing = owners.get(item.address);
      if (!existing || item.balance > existing.balance) owners.set(item.address, item);
    });
    offset += page.rows;
    setProgress(
      Math.min(45, 8 + (offset / maxHolders) * 37),
      "Reading token holders",
      `${formatNumber(owners.size)} unique holder wallets collected`,
    );
    if (page.rows < limit) {
      complete = true;
      break;
    }
    if (!page.rows) break;
  }

  return { holders: Array.from(owners.values()), complete };
}

async function resolveIdentities(holders, ticket) {
  const holderByAddress = new Map(holders.map((holder) => [holder.address, holder]));
  const identityMap = new Map();
  const batches = chunk(holders.map((holder) => holder.address), IDENTITY_BATCH_SIZE);

  for (let index = 0; index < batches.length; index += 1) {
    const payload = await api("api/identities", { method: "POST", body: { addresses: batches[index] }, ticket });
    payload.identities.forEach((identity) => {
      identityMap.set(identity.address, { ...identity, balance: holderByAddress.get(identity.address)?.balance || 0 });
    });
    const resolved = Math.min((index + 1) * IDENTITY_BATCH_SIZE, holders.length);
    setProgress(
      48 + (resolved / Math.max(holders.length, 1)) * 48,
      "Resolving wallet identities",
      `${formatNumber(resolved)} of ${formatNumber(holders.length)} holder wallets checked`,
    );
  }

  return Array.from(identityMap.values()).sort((a, b) => b.balance - a.balance);
}

function renderRows(items) {
  els.holderRows.innerHTML = items.map((item, index) => `
    <tr>
      <td class="rank">${String(index + 1).padStart(2, "0")}</td>
      <td class="identity-cell"><b>${escapeHtml(item.domain)}</b><small>${formatNumber(item.domainsTotal)} owned domain${item.domainsTotal === 1 ? "" : "s"}</small></td>
      <td class="wallet-cell">
        <a class="wallet-address-link" href="${BIRDEYE_WALLET_URL(item.address)}" target="_blank" rel="noreferrer" title="View ${escapeHtml(item.address)} on Birdeye">
          <span>${escapeHtml(compactAddress(item.address, 7))}</span>
          <span class="wallet-address-arrow" aria-hidden="true">↗</span>
        </a>
      </td>
      <td class="numeric">${formatBalance(item.balance)}</td>
      <td class="numeric">${formatNumber(item.domainsTotal)}</td>
      <td class="action-cell"><a class="wallet-link" href="${BIRDEYE_WALLET_URL(item.address)}" target="_blank" rel="noreferrer" aria-label="Open ${escapeHtml(item.domain)} in Birdeye">↗</a></td>
    </tr>
  `).join("");
  els.emptyFilter.hidden = items.length > 0;
  els.tableCount.textContent = `${formatNumber(items.length)} wallet${items.length === 1 ? "" : "s"}`;
}

// Escapes text for HTML content and for attribute values (quotes included: a domain name can contain one).
function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function coverageText() {
  if (state.sample) return "Sample data";
  return state.complete ? "Complete holder list" : `Top ${formatNumber(state.scanned)} holders`;
}

function certificateSummary() {
  const token = `${state.token.name} (${state.token.symbol})`;
  return `Birdeye Data identified ${formatNumber(state.identities.length)} .sol holder wallets among ${formatNumber(state.scanned)} scanned holders of ${token}. Coverage: ${coverageText()}.`;
}

function renderTokenArtwork(image, fallback, logo, monogram, tokenName) {
  fallback.textContent = monogram;
  fallback.hidden = false;
  image.hidden = true;
  image.alt = "";
  image.onload = null;
  image.onerror = null;
  image.dataset.source = logo || "";
  image.removeAttribute("src");

  if (!logo) return;
  image.onload = () => {
    if (image.dataset.source !== logo) return;
    image.alt = `${tokenName} token logo`;
    image.hidden = false;
    fallback.hidden = true;
  };
  image.onerror = () => {
    if (image.dataset.source !== logo) return;
    image.hidden = true;
    fallback.hidden = false;
  };
  image.src = logo;
}

function renderResult() {
  const count = state.identities.length;
  const domains = state.identities.reduce((sum, item) => sum + item.domainsTotal, 0);
  const namedRate = state.scanned ? (count / state.scanned) * 100 : 0;
  const identityCoverage = state.scanned ? (state.resolved / state.scanned) * 100 : 0;
  const monogram = (state.token.symbol || "SO").replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "SO";

  renderTokenArtwork(els.tokenLogo, els.tokenMonogram, state.token.logo, monogram, state.token.name);
  els.tokenName.textContent = state.token.name;
  els.tokenSymbol.textContent = state.token.symbol;
  els.domainHolderCount.textContent = formatNumber(count);
  els.holdersScanned.textContent = formatNumber(state.scanned);
  els.coverageLabel.textContent = coverageText();
  els.namedRate.textContent = `${formatNumber(namedRate, 1)}%`;
  els.domainsOwned.textContent = formatNumber(domains);
  els.identityCoverage.textContent = `${formatNumber(identityCoverage, 1)}%`;
  els.identityCoverageNote.textContent = `${formatNumber(state.resolved)} identities returned or checked`;
  renderRows(state.identities);

  renderTokenArtwork(
    els.certificateLogo,
    els.certificateMonogramText,
    state.token.logo,
    monogram,
    state.token.name,
  );
  els.certificateName.textContent = state.token.name;
  els.certificateSymbol.textContent = state.token.symbol;
  els.certificateCount.textContent = formatNumber(count);
  els.certificateCountLabel.textContent = walletLabel(count);
  const fitStats = () => {
    fitPreviewValue(els.certificateScanned, formatNumber(state.scanned));
    fitPreviewValue(els.certificateDomains, formatNumber(domains));
    fitPreviewValue(els.certificateCoverage, coverageText());
  };
  fitStats();
  // Measured widths are wrong until the webfont has actually landed.
  document.fonts.ready.then(fitStats);
  els.certificateAddress.textContent = certificateAddressText();
  els.certificatePayload.textContent = certificatePayloadLines().join("\n");
  els.certificateTimestamp.textContent = certificateTimestampText();

  // Page title and headline follow the token on screen.
  document.title = `${state.token.symbol || "Token"} holders · ${APP_NAME}`;
  els.heroToken.textContent = state.token.symbol || "this token";

  els.results.hidden = false;
  els.certificate.hidden = false;
}

function updateSourceStatus(mode, label) {
  els.sourceStatus.classList.toggle("live", mode === "live");
  els.sourceStatus.classList.toggle("stale", mode === "stale");
  els.sourceStatusLabel.textContent = label;
}

function formatDay(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: state.timeZone || undefined }).format(date);
}

/* -- deployment limits, presets and the saved sample ------------------- */

function renderDepthOptions() {
  const max = Number(state.config.max_depth) || 10000;
  Array.from(els.scanLimit.options).forEach((option) => {
    option.disabled = Number(option.value) > max;
  });
  if (Number(els.scanLimit.value) > max) {
    els.scanLimit.value = String(Inputs.DEPTHS.filter((depth) => depth <= max).pop() || Inputs.DEPTHS[0]);
  }
  const free = Number(state.config.free_depth) || 500;
  const deep = Number(state.config.deep_scans_per_hour) || 6;
  const batches = Number(state.config.identity_batches_per_hour) || 120;
  els.depthNote.textContent = `${max < 10000 ? `This deployment scans at most ${formatNumber(max)} holders. ` : ""}`
    + `A link scans the top ${formatNumber(Number(state.config.link_depth) || 200)}. Deeper than ${formatNumber(free)} is a large job: ${deep} an hour per visitor. `
    + `Identity lookups: ${formatNumber(batches * 100)} wallets an hour per visitor.`;
}

function setDepth(depth) {
  els.scanLimit.value = String(depth);
  renderDepthOptions();
}

function noKeyNotice() {
  updateSourceStatus("stale", "API key missing");
  setProgress(0, "Live scans are off", "This deployment has no BIRDEYE_API_KEY. Add it to the server environment to scan; saved samples still open.");
}

async function loadConfig() {
  try {
    state.config = await api("api/config");
  } catch {
    // Keep the defaults; a scan reports the real state.
  }
  renderDepthOptions();
}

function selectedPreset() {
  return state.presets.find((preset) => preset.id === els.presetSelect.value) || null;
}

function syncPresetControls() {
  const preset = selectedPreset();
  els.sampleButton.disabled = !preset?.snapshot;
  els.presetNote.textContent = preset?.snapshot
    ? `${preset.snapshot.label}, ${formatDay(preset.snapshot.observedAt)}.`
    : "Pick a saved token, or paste any token above.";
}

function renderPresets(selectedId) {
  els.presetSelect.innerHTML = [
    ...state.presets.map((preset) => `<option value="${escapeHtml(preset.id)}">${escapeHtml(preset.label)}</option>`),
    '<option value="">Custom token</option>',
  ].join("");
  els.presetSelect.value = selectedId || "";
  syncPresetControls();
}

function markPresetFor(address) {
  const preset = state.presets.find((item) => item.inputs.address === address);
  els.presetSelect.value = preset ? preset.id : "";
  syncPresetControls();
}

// Shows a preset's saved result. No API call; clearly labelled as a sample.
function showSample(preset, { scroll = true } = {}) {
  const sample = preset?.snapshot;
  if (!sample) return;
  Object.assign(state, {
    tokenAddress: preset.inputs.address,
    token: sample.token,
    identities: sample.identities,
    scanned: sample.scanned,
    resolved: sample.resolved,
    complete: sample.complete,
    holders: [],
    observedAt: new Date(sample.observedAt),
    scanLimit: sample.scanned,
    sample,
  });
  els.tokenAddress.value = preset.inputs.address;
  renderResult();
  updateSourceStatus("stale", "Sample data");
  setProgress(100, "Saved sample", `${sample.label}, ${formatDay(sample.observedAt)}. Scan holders for live data.`);
  if (scroll) els.results.scrollIntoView({ behavior: "smooth", block: "start" });
}

// Keeps the address bar shareable: the link reopens and rescans the same token.
function syncUrl(address, depth) {
  const preset = selectedPreset();
  const samePreset = preset && preset.inputs.address === address && preset.inputs.depth === depth;
  const params = new URLSearchParams(samePreset ? { preset: preset.id } : { address, depth: String(depth) });
  if (state.timeZone) params.set("tz", state.timeZone);
  window.history.replaceState(null, "", `?${params}`);
}

/* -- the scan ------------------------------------------------------------- */

// `depth` overrides the select: a link's page load scans at most the default depth.
async function runScan({ scroll = true, depth: linkDepth } = {}) {
  // One scan at a time: a second click must not start a second, identical run.
  if (state.scanning) return;

  let address;
  let depth;
  try {
    address = Inputs.validateAddress(els.tokenAddress.value);
    depth = linkDepth ?? Inputs.validateDepth(els.scanLimit.value);
  } catch (problem) {
    showToast(problem.message, "error");
    updateSourceStatus("stale", "Check the input");
    setProgress(0, "Check the address", problem.message);
    els.tokenAddress.focus();
    return;
  }
  if (!state.config.has_key) {
    noKeyNotice();
    showToast("This deployment has no BIRDEYE_API_KEY.", "error");
    return;
  }
  if (depth > state.config.max_depth) {
    showToast(`This deployment scans at most ${formatNumber(state.config.max_depth)} holders.`, "error");
    return;
  }

  state.scanning = true;
  els.scanButton.disabled = true;
  els.scanButton.querySelector("span").textContent = "Scanning";
  els.results.hidden = true;
  els.certificate.hidden = true;
  state.sample = null;
  state.tokenAddress = address;
  state.observedAt = new Date();
  state.scanLimit = depth;
  markPresetFor(address);
  updateSourceStatus("", "Scanning");

  try {
    const ticket = await startScan(address, depth);
    // Metadata first: it proves the address is a token before any holder page is read.
    state.token = await fetchMetadata(address);
    const holderResult = await fetchHolders(address, depth, ticket);
    state.holders = holderResult.holders;
    state.scanned = holderResult.holders.length;
    state.complete = holderResult.complete;

    if (!state.holders.length) {
      throw new Error("Birdeye returned no holder wallets with a positive balance. Check that the address is a token mint, not a wallet.");
    }

    state.identities = await resolveIdentities(state.holders, ticket);
    state.resolved = state.holders.length;

    renderResult();
    updateSourceStatus("live", "Birdeye live");
    setProgress(100, "Scan complete", `${formatNumber(state.identities.length)} ${walletLabel(state.identities.length)} identified`);
    syncUrl(address, depth);
    if (scroll) els.results.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    updateSourceStatus("stale", "Scan stopped");
    setProgress(0, "Scan stopped", error.message || "The scan could not be completed.");
    showToast(error.message || "The scan could not be completed.", "error");
  } finally {
    state.scanning = false;
    els.scanButton.disabled = false;
    els.scanButton.querySelector("span").textContent = "Scan holders";
  }
}

function filterResults() {
  const query = els.resultSearch.value.trim().toLowerCase();
  const filtered = state.identities.filter((item) =>
    item.domain.toLowerCase().includes(query) || item.address.toLowerCase().includes(query),
  );
  renderRows(filtered);
}

function roundedRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

function loadImage(source, crossOrigin = false) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (crossOrigin) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = source;
  });
}

function walletLabel(count) {
  return `.sol holder wallet${count === 1 ? "" : "s"}`;
}

function tokenMonogram() {
  return (state.token.symbol || "SO").replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || "SO";
}

function certificateAddressText() {
  const address = state.tokenAddress;
  if (!address) return "Token address";
  if (address.length <= 24) return address;
  return `${address.slice(0, 10)} … ${address.slice(-10)}`;
}

function certificateTimestampText() {
  if (state.sample) return `Saved sample, ${formatDay(state.sample.observedAt)}`;
  const observed = state.observedAt ? new Date(state.observedAt) : null;
  if (!observed || Number.isNaN(observed.getTime())) return "Observation pending";
  // The viewer's time zone unless ?tz= names one; the zone is printed so the card reads the same anywhere.
  // (dateStyle/timeStyle cannot be combined with timeZoneName, hence the parts.)
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: state.timeZone || undefined,
    timeZoneName: "short",
  }).format(observed);
}

// Background watermark. Only fields this scan actually measured are printed, so
// the shareable card never displays a metric the product did not resolve.
function certificatePayloadLines() {
  const count = state.identities.length;
  const domains = state.identities.reduce((sum, item) => sum + item.domainsTotal, 0);
  const observed = state.observedAt ? new Date(state.observedAt) : null;
  const observedText = observed && !Number.isNaN(observed.getTime()) ? observed.toISOString() : "pending";
  return [
    "{",
    '  "success": true,',
    '  "data": {',
    `    "token": "${state.tokenAddress || "pending"}",`,
    `    "symbol": "${state.token.symbol || "N/A"}",`,
    `    "holders_scanned": ${state.scanned},`,
    `    "identities_resolved": ${state.resolved},`,
    `    "sol_holder_wallets": ${count},`,
    `    "owned_domains": ${domains},`,
    `    "coverage": "${coverageText()}",`,
    `    "observed_at": "${observedText}"`,
    "  }",
    "}",
  ];
}

/*
 * The fit applied to the three scan facts, shared by the canvas export and the
 * DOM preview so the two cannot drift apart. Measured in export pixels.
 */
const STAT_FIT = { weight: 500, maxSize: 40, minSize: 20, maxWidth: 312 };

// 1cqw is 16px on the 1600px export, which is where STAT_FIT is measured.
const CERT_UNIT = 16;
let previewContext = null;

/*
 * CSS cannot shrink text to fit, so the preview clipped a long value to an
 * ellipsis the exported PNG never contained - the card claimed a truncation
 * that was not in the file. Running the canvas fit here keeps the preview
 * honest, and the size is written in cqw so it still scales with the card.
 */
function fitPreviewValue(element, text) {
  element.textContent = text;
  previewContext = previewContext || document.createElement("canvas").getContext("2d");
  const size = fitFont(
    previewContext, text, "Geist",
    STAT_FIT.weight, STAT_FIT.maxSize, STAT_FIT.minSize, STAT_FIT.maxWidth,
  );
  element.style.fontSize = `${size / CERT_UNIT}cqw`;
}

function fitFont(context, text, family, weight, maxSize, minSize, maxWidth) {
  let size = maxSize;
  context.font = `${weight} ${size}px ${family}`;
  while (size > minSize && context.measureText(text).width > maxWidth) {
    size -= 1;
    context.font = `${weight} ${size}px ${family}`;
  }
  return size;
}

function clampToWidth(context, text, maxWidth) {
  if (context.measureText(text).width <= maxWidth) return text;
  let value = text;
  while (value.length > 1 && context.measureText(`${value}…`).width > maxWidth) {
    value = value.slice(0, -1);
  }
  return `${value}…`;
}

// Shrink to fit first, then ellipsis. Keeps every dynamic field inside its box
// no matter how long the symbol, name, coverage label or number becomes.
function drawFittedText(context, text, x, y, options) {
  const {
    family = "Geist",
    weight = 400,
    maxSize,
    minSize = 12,
    maxWidth,
    fill,
    align = "left",
  } = options;
  fitFont(context, text, family, weight, maxSize, minSize, maxWidth);
  context.textAlign = align;
  context.fillStyle = fill;
  context.fillText(clampToWidth(context, text, maxWidth), x, y);
  context.textAlign = "left";
}

function drawGrain(context, width, height) {
  const tile = document.createElement("canvas");
  tile.width = 180;
  tile.height = 180;
  const tileContext = tile.getContext("2d");
  const noise = tileContext.createImageData(tile.width, tile.height);
  for (let index = 0; index < noise.data.length; index += 4) {
    const value = 90 + Math.random() * 165;
    noise.data[index] = value;
    noise.data[index + 1] = value;
    noise.data[index + 2] = value;
    noise.data[index + 3] = 255;
  }
  tileContext.putImageData(noise, 0, 0);
  context.save();
  context.globalAlpha = 0.05;
  context.globalCompositeOperation = "overlay";
  context.fillStyle = context.createPattern(tile, "repeat");
  context.fillRect(0, 0, width, height);
  context.restore();
}

function drawCertificateBackground(context, width, height) {
  context.fillStyle = "#000000";
  context.fillRect(0, 0, width, height);

  // Designer spec: radial gradient under a 57% black overlay, pre-composited.
  const radiusX = 2.0138 * width;
  const radiusY = 5.9253 * height;
  context.save();
  context.translate(1.6611 * width, -0.7516 * height);
  context.scale(radiusX, radiusY);
  const base = context.createRadialGradient(0, 0, 0, 0, 0, 1);
  base.addColorStop(0.0474, "#262626");
  base.addColorStop(0.5161, "#050810");
  base.addColorStop(0.6892, "#0a0d0f");
  base.addColorStop(1, "#000000");
  context.fillStyle = base;
  context.fillRect(
    (-1.6611 * width) / radiusX,
    (0.7516 * height) / radiusY,
    width / radiusX,
    height / radiusY,
  );
  context.restore();

  drawGrain(context, width, height);

  context.save();
  context.font = "400 40px 'Geist Mono'";
  context.fillStyle = "rgba(255, 255, 255, 0.055)";
  certificatePayloadLines().forEach((line, index) => {
    context.fillText(line, 540, 150 + index * 52);
  });
  context.restore();
}

async function drawCertificate() {
  const canvas = els.certificateCanvas;
  const context = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  const count = state.identities.length;
  const domains = state.identities.reduce((sum, item) => sum + item.domainsTotal, 0);

  const [brandLogo, tokenLogo] = await Promise.all([
    loadImage("assets/logos/Birdeye_Data_Horizontal_Light.svg").catch(() => null),
    state.token.logo ? loadImage(state.token.logo, true).catch(() => null) : Promise.resolve(null),
    document.fonts.ready,
  ]);

  context.clearRect(0, 0, width, height);
  drawCertificateBackground(context, width, height);

  // Token identity
  const avatarSize = 100;
  const avatarX = 66;
  const avatarY = 38;
  const avatarCx = avatarX + avatarSize / 2;
  const avatarCy = avatarY + avatarSize / 2;
  context.save();
  context.beginPath();
  context.arc(avatarCx, avatarCy, avatarSize / 2, 0, Math.PI * 2);
  context.fillStyle = "#000000";
  context.fill();
  if (tokenLogo) {
    context.clip();
    const scale = Math.max(
      avatarSize / tokenLogo.naturalWidth,
      avatarSize / tokenLogo.naturalHeight,
    );
    const drawWidth = tokenLogo.naturalWidth * scale;
    const drawHeight = tokenLogo.naturalHeight * scale;
    context.drawImage(
      tokenLogo,
      avatarCx - drawWidth / 2,
      avatarCy - drawHeight / 2,
      drawWidth,
      drawHeight,
    );
  }
  context.restore();
  if (!tokenLogo) {
    context.save();
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#ffffff";
    context.font = "600 34px Geist";
    context.fillText(tokenMonogram(), avatarCx, avatarCy);
    context.restore();
  }
  context.strokeStyle = "rgba(0, 255, 163, 0.45)";
  context.lineWidth = 2;
  context.beginPath();
  context.arc(avatarCx, avatarCy, avatarSize / 2, 0, Math.PI * 2);
  context.stroke();

  const identityX = 205;
  const identityWidth = 560;
  drawFittedText(context, state.token.symbol || "TOKEN", identityX, 108, {
    weight: 600, maxSize: 52, minSize: 26, maxWidth: identityWidth, fill: "#ffffff",
  });
  drawFittedText(context, state.token.name || "Solana token", identityX, 144, {
    weight: 400, maxSize: 26, minSize: 16, maxWidth: identityWidth, fill: "#a3a3a3",
  });

  // Scan facts
  const statX = 66;
  const statWidth = STAT_FIT.maxWidth;
  const stats = [
    ["Holders Scanned", formatNumber(state.scanned)],
    ["Owned Domains", formatNumber(domains)],
    ["Coverage", coverageText()],
  ];
  stats.forEach(([label, value], index) => {
    const top = 237 + index * 146;
    drawFittedText(context, label, statX, top, {
      weight: 400, maxSize: 26, minSize: 16, maxWidth: statWidth, fill: "#a3a3a3",
    });
    drawFittedText(context, value, statX, top + 55, { ...STAT_FIT, fill: "#00ffa3" });
    if (index < stats.length - 1) {
      context.strokeStyle = "rgba(255, 255, 255, 0.12)";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(statX, top + 93);
      context.lineTo(statX + statWidth, top + 93);
      context.stroke();
    }
  });

  // Address pill
  const pillText = certificateAddressText();
  context.font = "400 22px Geist";
  const pillTextWidth = Math.min(context.measureText(pillText).width, 420);
  const pillWidth = pillTextWidth + 48;
  const pillHeight = 46;
  const pillX = width - 66 - pillWidth;
  const pillY = 66;
  context.fillStyle = "rgba(255, 255, 255, 0.06)";
  roundedRect(context, pillX, pillY, pillWidth, pillHeight, pillHeight / 2);
  context.fill();
  context.strokeStyle = "rgba(255, 255, 255, 0.14)";
  context.lineWidth = 1;
  roundedRect(context, pillX, pillY, pillWidth, pillHeight, pillHeight / 2);
  context.stroke();
  drawFittedText(context, pillText, pillX + pillWidth / 2, pillY + 30, {
    weight: 400, maxSize: 22, minSize: 14, maxWidth: pillTextWidth, fill: "#d4d4d4", align: "center",
  });

  // Result card
  const cardX = 838;
  const cardY = 183;
  const cardWidth = 695;
  const cardHeight = 565;
  const cardCx = cardX + cardWidth / 2;
  const cardInner = cardWidth - 96;

  // Frosted glass: blur what is already painted, then tint it back down so the
  // background watermark stays visible as texture without competing with the
  // result text.
  const frost = document.createElement("canvas");
  frost.width = width;
  frost.height = height;
  const frostContext = frost.getContext("2d");
  frostContext.filter = "blur(18px)";
  frostContext.drawImage(canvas, 0, 0);
  context.save();
  roundedRect(context, cardX, cardY, cardWidth, cardHeight, 28);
  context.clip();
  context.drawImage(frost, 0, 0);
  context.fillStyle = "rgba(8, 11, 13, 0.55)";
  context.fillRect(cardX, cardY, cardWidth, cardHeight);
  context.fillStyle = "rgba(255, 255, 255, 0.035)";
  context.fillRect(cardX, cardY, cardWidth, cardHeight);
  context.restore();

  context.strokeStyle = "rgba(255, 255, 255, 0.10)";
  context.lineWidth = 1;
  roundedRect(context, cardX, cardY, cardWidth, cardHeight, 28);
  context.stroke();

  drawFittedText(context, "Birdeye Data identified", cardCx, cardY + 62, {
    weight: 400, maxSize: 28, minSize: 18, maxWidth: cardInner, fill: "#ffffff", align: "center",
  });

  const countText = formatNumber(count);
  const countSize = fitFont(context, countText, "Geist", 600, 300, 80, cardInner);
  const countWidth = context.measureText(countText).width;
  const countGradient = context.createLinearGradient(
    cardCx - countWidth / 2,
    cardY + 150,
    cardCx + countWidth / 2,
    cardY + 150 + countSize * 0.78,
  );
  countGradient.addColorStop(0, "#6fffc8");
  countGradient.addColorStop(0.5, "#1fd183");
  countGradient.addColorStop(1, "#0b6e45");
  context.save();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = countGradient;
  context.fillText(countText, cardCx, cardY + 300);
  context.restore();

  drawFittedText(context, walletLabel(count), cardCx, cardY + 528, {
    weight: 500, maxSize: 44, minSize: 20, maxWidth: cardInner, fill: "#ffffff", align: "center",
  });

  // Footer
  if (brandLogo) {
    const logoWidth = 264;
    context.drawImage(
      brandLogo,
      66,
      782,
      logoWidth,
      logoWidth * (brandLogo.naturalHeight / brandLogo.naturalWidth),
    );
  } else {
    drawFittedText(context, "birdeye data", 66, 812, {
      weight: 600, maxSize: 34, minSize: 20, maxWidth: 264, fill: "#ffffff",
    });
  }
  const supportsLetterSpacing = "letterSpacing" in context;
  if (supportsLetterSpacing) context.letterSpacing = "0.18em";
  drawFittedText(context, APP_NAME.toUpperCase(), 66, 858, {
    family: "'Geist Mono'", weight: 500, maxSize: 16, minSize: 10, maxWidth: 330, fill: "#a3a3a3",
  });
  if (supportsLetterSpacing) context.letterSpacing = "0px";

  drawFittedText(context, certificateTimestampText(), width - 66, 858, {
    weight: 400, maxSize: 24, minSize: 14, maxWidth: 460, fill: "#a3a3a3", align: "right",
  });
}

async function downloadCertificate() {
  await drawCertificate();
  const link = document.createElement("a");
  const slug = (state.token.symbol || "token").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  link.download = `${slug}-holder-quality-scan.png`;
  link.href = els.certificateCanvas.toDataURL("image/png");
  link.click();
  showToast("Certificate PNG saved.");
}

/*
 * The Clipboard API rejects in more situations than it looks: a denied
 * permission, a page that lost focus, an in-app browser. The await was
 * unguarded, so a rejection abandoned the handler - the button did nothing and
 * said nothing, which reads as a dead control.
 *
 * Try the modern API, fall back to a selection copy, and if both fail say so
 * rather than failing silently.
 */
async function copyText(value, successMessage) {
  try {
    await navigator.clipboard.writeText(value);
    showToast(successMessage);
    return;
  } catch {
    /* Falls through to the selection path. */
  }

  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.appendChild(field);
  field.select();

  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  field.remove();

  if (copied) showToast(successMessage);
  else showToast("The browser blocked the copy. Select the text and copy it manually.", "error");
}

els.form.addEventListener("submit", (event) => {
  event.preventDefault();
  runScan();
});
els.presetSelect.addEventListener("change", () => {
  const preset = selectedPreset();
  syncPresetControls();
  if (!preset) {
    els.tokenAddress.focus();
    return;
  }
  els.tokenAddress.value = preset.inputs.address;
  setDepth(preset.inputs.depth || Inputs.DEFAULT_DEPTH);
  if (preset.snapshot) showSample(preset);
});
els.tokenAddress.addEventListener("input", () => {
  const preset = selectedPreset();
  if (preset && els.tokenAddress.value.trim() !== preset.inputs.address) {
    els.presetSelect.value = "";
    syncPresetControls();
  }
});
els.sampleButton.addEventListener("click", () => showSample(selectedPreset()));
els.resultSearch.addEventListener("input", filterResults);
els.copyAddressButton.addEventListener("click", () => {
  copyText(state.tokenAddress, "Token address copied.");
});
els.jumpCertificateButton.addEventListener("click", () => {
  els.certificate.scrollIntoView({ behavior: "smooth", block: "start" });
});
els.downloadCertificateButton.addEventListener("click", downloadCertificate);
els.copySummaryButton.addEventListener("click", () => {
  copyText(certificateSummary(), "Certificate summary copied.");
});

async function init() {
  let resolved;
  try {
    resolved = await Inputs.resolve();
  } catch {
    resolved = { presets: [], config: null, error: "The preset files could not be loaded. Paste a token address to scan." };
  }
  state.presets = resolved.presets || [];
  state.timeZone = resolved.timeZone || null;
  renderPresets(resolved.config?.presetId || "");
  await loadConfig();
  if (resolved.warning) showToast(resolved.warning, "error");

  if (!resolved.config) {
    if (resolved.raw) els.tokenAddress.value = resolved.raw;
    updateSourceStatus("stale", "Check the input");
    setProgress(0, resolved.label || "Input not recognised", resolved.error);
    return;
  }

  els.tokenAddress.value = resolved.config.address;
  setDepth(resolved.config.depth);
  const preset = state.presets.find((item) => item.id === resolved.config.presetId);
  if (resolved.run === "live" && state.config.has_key) {
    // A link scans at most the default depth; a deeper scan waits for the Scan holders button.
    const linkDepth = Math.min(resolved.config.depth, Number(state.config.link_depth) || Inputs.DEFAULT_DEPTH);
    if (linkDepth < resolved.config.depth) {
      showToast(`A link scans the top ${formatNumber(linkDepth)} holders. Press Scan holders for the top ${formatNumber(resolved.config.depth)}.`);
    }
    runScan({ scroll: false, depth: linkDepth });
    return;
  }
  if (preset?.snapshot) showSample(preset, { scroll: false });
  if (!state.config.has_key) noKeyNotice();
}

init();
