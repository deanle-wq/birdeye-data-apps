"use client";

import { CaretDown, ChartLineUp, Wallet, type Icon } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PRESETS, type View } from "@/lib/inputs";

/** The two views of this app. Copy is shared by the header switch and the start screens. */
export const VIEW_INFO: Record<View, { label: string; short: string; input: string; icon: Icon }> = {
  chart: { label: "Chart replay", short: "Chart", input: "Token + window", icon: ChartLineUp },
  wallet: { label: "Wallet replay", short: "Wallet", input: "Wallet + token", icon: Wallet },
};

/** Birdeye Data logomark, light variant: the mark always sits on the dark brand-ink tile. */
export function ProductMark() {
  return (
    <span className="product-mark" aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG, shown unmodified */}
      <img className="product-logo" src="/brand/logos/Birdeye_Data_Logomark_Light.svg" alt="" width={19} height={22} />
    </span>
  );
}

export function ProductBrand() {
  return (
    <Link href="/" className="product-brand" aria-label="Birdeye Replayer home">
      <ProductMark />
      <span>Birdeye Replayer<span className="product-subtitle">Replay a token or a wallet.</span></span>
    </Link>
  );
}

/** Header switch between the two views; the token on screen carries over. */
export function FeatureSwitch({ active, token }: { active: View; token?: string }) {
  return (
    <nav className="feature-switch" aria-label="Replay type">
      {(Object.keys(VIEW_INFO) as View[]).map((view) => {
        const { label, short, icon: ViewIcon } = VIEW_INFO[view];
        const current = view === active;
        const query = new URLSearchParams({ view, ...(token ? { token } : {}) });
        return (
          <Link
            key={view}
            href={`/?${query}`}
            aria-label={label}
            aria-current={current ? "page" : undefined}
            onClick={(event) => {
              if (current) event.preventDefault();
            }}
          >
            <ViewIcon size={15} weight={current ? "bold" : "regular"} aria-hidden="true" />
            <span>{short}</span>
          </Link>
        );
      })}
    </nav>
  );
}

/** Preset menu: each preset reproduces one replay from the original app. */
export function PresetPicker({ value }: { value: string | null }) {
  const router = useRouter();
  return (
    <div className="select-wrap preset-picker">
      <select
        className="select-field"
        aria-label="Preset"
        value={value ?? ""}
        onChange={(event) => {
          if (event.target.value) router.push(`/?preset=${encodeURIComponent(event.target.value)}`);
        }}
      >
        <option value="">Preset…</option>
        {PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
      </select>
      <CaretDown size={14} aria-hidden="true" />
    </div>
  );
}
