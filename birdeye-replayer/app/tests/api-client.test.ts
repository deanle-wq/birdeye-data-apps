import assert from "node:assert/strict";
import { test } from "node:test";
import { apiFetch } from "../src/lib/api-client";

test("a private deployment asks for the access key once and resends with it", async () => {
  const seen: Array<string | null> = [];
  const savedFetch = globalThis.fetch;
  const savedPrompt = (globalThis as { prompt?: unknown }).prompt;
  let asked = 0;
  (globalThis as { prompt?: unknown }).prompt = () => {
    asked += 1;
    return "team-key";
  };
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const key = new Headers(init?.headers).get("x-app-key");
    seen.push(key);
    return key === "team-key"
      ? new Response(JSON.stringify({ ok: true }), { status: 200 })
      : new Response(JSON.stringify({ error: "private", code: "app_key_required" }), { status: 401 });
  }) as typeof fetch;
  try {
    const [first, second] = await Promise.all([apiFetch("/api/token?mint=x"), apiFetch("/api/replay?mint=x")]);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(asked, 1, "two parallel requests share one prompt");
    const third = await apiFetch("/api/ohlcv?mint=x");
    assert.equal(third.status, 200);
    assert.equal(seen.at(-1), "team-key", "later requests send the key without asking");
    assert.equal(asked, 1);
  } finally {
    globalThis.fetch = savedFetch;
    (globalThis as { prompt?: unknown }).prompt = savedPrompt;
  }
});

test("an accented access key is asked again and never sent", async () => {
  const seen: Array<string | null> = [];
  const messages: string[] = [];
  const answers = ["mậtkhẩu", "new-key"];
  const savedFetch = globalThis.fetch;
  const savedPrompt = (globalThis as { prompt?: unknown }).prompt;
  (globalThis as { prompt?: unknown }).prompt = (message: string) => {
    messages.push(message);
    return answers.shift() ?? null;
  };
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const key = new Headers(init?.headers).get("x-app-key");
    seen.push(key);
    return key === "new-key"
      ? new Response(JSON.stringify({ ok: true }), { status: 200 })
      : new Response(JSON.stringify({ error: "private", code: "app_key_required" }), { status: 401 });
  }) as typeof fetch;
  try {
    assert.equal((await apiFetch("/api/token?mint=x")).status, 200);
    assert.equal(messages.length, 2);
    assert.match(messages[1], /Accented letters are not accepted/);
    assert.ok(!seen.includes("mậtkhẩu"));
  } finally {
    globalThis.fetch = savedFetch;
    (globalThis as { prompt?: unknown }).prompt = savedPrompt;
  }
});
