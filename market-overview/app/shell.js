"use strict";
// One app, several tabs. Each tab is its own app (its own engine) in tabs/<id>/, shown in the frame.
// tabs.json lists them. URL: ?tab=<id> picks a tab; every other query parameter is passed to the tab,
// so a tab opens on the same input (?address=…, ?wallet=…, ?preset=…).
(async () => {
  const $ = (id) => document.getElementById(id);
  const config = await fetch("tabs.json", { cache: "no-store" }).then((r) => r.json());
  const params = new URLSearchParams(location.search);
  // a chain written in any letter case is taken; one this app does not list (a typo) falls back to the menu's first
  if (config.input?.chains && params.has("chain")) {
    const given = params.get("chain");
    const chain = given.trim().toLowerCase();
    if (config.input.chains.includes(chain)) params.set("chain", chain);
    else params.delete("chain");
    if (params.get("chain") !== given) history.replaceState(null, "", `?${params}`);
  }
  const tabs = config.tabs;
  let active = tabs.find((t) => t.id === params.get("tab")) || tabs[0];

  document.title = `${config.app.name} · Birdeye Data`;
  $("appName").textContent = config.app.name;
  $("appTagline").textContent = config.app.tagline || "";

  // Where a tab is served: tabs/<id>/ on this same deploy (tabs.json `url`), or a full URL.
  const base = (tab) => tab.url || `tabs/${tab.id}/`;
  const entries = (value) => String(value || "").split(/[\s,]+/).filter(Boolean);
  const SOLANA_RX = /(?:^|:)[1-9A-HJ-NP-Za-km-z]{32,44}$/; // an address, or label:address
  const ADDRESS_RX = /(?:^|:)(?:[1-9A-HJ-NP-Za-km-z]{32,44}|0x[0-9a-fA-F]{40})$/;
  // the first address the tab can read, so a name typed before it ("Main <address>") is not sent in its place
  const firstFor = (tab, value) => {
    const list = entries(value);
    return list.find((e) => (tab.single === "solana" ? SOLANA_RX : ADDRESS_RX).test(e)) || list[0] || "";
  };
  const tabQuery = (tab) => {
    const q = new URLSearchParams(location.search);
    q.delete("tab");
    // the shared input reaches each tab under the parameter name that tab reads
    let shared = config.input && q.get(config.input.name);
    // a tab that reads one value (one wallet, one token) gets the first of a pasted list that it can read
    if (shared && tab.single) shared = firstFor(tab, shared);
    if (shared && tab.params?.[config.input.name]) {
      q.delete(config.input.name);
      q.set(tab.params[config.input.name], shared);
    }
    return q.toString();
  };
  function show(tab, push) {
    active = tab;
    const query = tabQuery(tab);
    $("frame").src = base(tab) + (query ? `?${query}` : "");
    const list = entries(config.input && new URLSearchParams(location.search).get(config.input.name));
    const count = list.filter((e) => ADDRESS_RX.test(e)).length || list.length; // names are not entries
    $("tabSummary").textContent = [
      tab.summary,
      tab.single && count > 1 && `This tab reads one at a time: it shows the first ${tab.single === "solana" ? "Solana one " : ""}of the ${count} entered.`,
      list.length && tab.start_note,
    ].filter(Boolean).join(" ");
    document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab.id)));
    if (push) {
      const q = new URLSearchParams(location.search);
      q.set("tab", tab.id);
      history.replaceState(null, "", `?${q}`);
    }
  }

  $("tabs").innerHTML = tabs.map((t) => `<button type="button" role="tab" data-tab="${t.id}">${t.label}</button>`).join("");
  $("tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (b) show(tabs.find((t) => t.id === b.dataset.tab), true);
  });

  if (config.input) {
    $("sharedInput").hidden = false;
    $("sharedLabel").textContent = config.input.label;
    $("sharedValue").placeholder = config.input.placeholder || "";
    $("sharedValue").value = params.get(config.input.name) || "";
    $("sharedNote").textContent = config.input.note || "";
    $("sharedNote").hidden = !config.input.note;
    // an optional chain menu next to the box (tabs.json input.chains); its value reaches every tab as ?chain=
    if (config.input.chains) {
      const select = document.createElement("select");
      select.id = "sharedChain";
      select.setAttribute("aria-label", "Chain");
      select.innerHTML = config.input.chains.map((c) => `<option value="${c}">${c}</option>`).join("");
      select.value = params.get("chain") || config.input.chains[0];
      $("sharedValue").after(select);
    }
    $("sharedInput").addEventListener("submit", (e) => {
      e.preventDefault();
      const value = $("sharedValue").value.trim();
      const q = new URLSearchParams();
      q.set("tab", active.id);
      if (value) q.set(config.input.name, value);
      const chain = document.getElementById("sharedChain");
      if (chain && chain.value !== config.input.chains[0]) q.set("chain", chain.value);
      history.replaceState(null, "", `?${q}`);
      show(active, false);
    });
  }
  show(active, false);
})();
