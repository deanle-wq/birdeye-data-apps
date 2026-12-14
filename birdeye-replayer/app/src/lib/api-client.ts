/**
 * Browser calls to this app's own API routes. The Birdeye key lives on the
 * server; nothing Birdeye-related travels from the browser. A private
 * deployment (APP_ACCESS_KEY set) answers 401 `app_key_required`: the page then
 * asks for the access key once, keeps it in this browser and sends it in the
 * x-app-key header.
 */
const ACCESS_KEY_HEADER = "x-app-key";
const ACCESS_KEY_STORAGE = "birdeye-replayer:access-key";

// A header takes plain ASCII only: an accented letter would make every request fail.
const PLAIN = /^[\x20-\x7e]*$/;

let accessKey: string | null | undefined;
let asking: Promise<string | null> | null = null;

function currentAccessKey(): string | null {
  if (accessKey === undefined) {
    try {
      accessKey = globalThis.localStorage?.getItem(ACCESS_KEY_STORAGE) ?? null;
      if (accessKey && !PLAIN.test(accessKey)) {
        accessKey = null; // saved before accented letters were refused
        globalThis.localStorage?.removeItem(ACCESS_KEY_STORAGE);
      }
    } catch {
      accessKey = null;
    }
  }
  return accessKey;
}

/** Asks until the answer can be sent (or the visitor cancels). */
function promptForKey(): string | null {
  let message = "This deployment is private. Enter its access key:";
  for (;;) {
    const entered = globalThis.prompt?.(message)?.trim() || null;
    if (!entered || PLAIN.test(entered)) return entered;
    message = "Accented letters are not accepted. Turn off Vietnamese (accented) typing and enter the access key again:";
  }
}

function askForAccessKey(): Promise<string | null> {
  asking ??= Promise.resolve()
    .then(() => {
      const entered = promptForKey();
      accessKey = entered;
      try {
        if (entered) globalThis.localStorage?.setItem(ACCESS_KEY_STORAGE, entered);
        else globalThis.localStorage?.removeItem(ACCESS_KEY_STORAGE);
      } catch {
        // Storage blocked: the key lasts until the tab closes.
      }
      return entered;
    })
    .finally(() => {
      asking = null;
    });
  return asking;
}

function send(path: string, init: RequestInit, key: string | null): Promise<Response> {
  const headers = new Headers(init.headers);
  if (key) headers.set(ACCESS_KEY_HEADER, key);
  return fetch(path, { ...init, headers, cache: "no-store" });
}

async function needsAccessKey(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  try {
    const body = (await response.clone().json()) as { code?: unknown };
    return body.code === "app_key_required";
  } catch {
    return false;
  }
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const sent = currentAccessKey();
  const response = await send(path, init, sent);
  if (!(await needsAccessKey(response))) return response;
  // Another request may have just been given a new key; otherwise ask once.
  const latest = currentAccessKey();
  const key = latest && latest !== sent ? latest : await askForAccessKey();
  return key ? send(path, init, key) : response;
}

/** Read a JSON body, turning a non-JSON error page into a readable message. */
export async function readJson<T>(response: Response, fallback: string): Promise<T & { error?: string }> {
  try {
    return (await response.json()) as T & { error?: string };
  } catch {
    return { error: `${fallback} (HTTP ${response.status})` } as T & { error?: string };
  }
}
