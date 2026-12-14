// Calls an API route the way Vercel does, without a network server.
//   call(handler, query)                                   a GET with this query string
//   call(handler, body, { method: "POST" })                a POST of this JSON body (the page's buttons)
//   options.headers                                        extra request headers (e.g. x-forwarded-for: a visitor)
//   options.keep                                           keep the server's saved answers from earlier calls
import { forget } from "../api/_lib/memo.mjs";

export async function call(handler, input = {}, { method = "GET", headers = {}, keep = false } = {}) {
  if (!keep) forget();
  const result = { status: 0, headers: {}, body: null };
  const response = {
    setHeader(name, value) {
      result.headers[name.toLowerCase()] = value;
    },
    status(code) {
      result.status = code;
      return response;
    },
    json(body) {
      result.body = body;
      return response;
    },
  };
  const request = method === "POST"
    ? { method, query: {}, body: input, headers: { "content-type": "application/json", ...headers } }
    : { method, query: input, headers };
  await handler(request, response);
  return result;
}

/** A POST: the page's Load / Refresh buttons. */
export const post = (handler, body, options = {}) => call(handler, body, { ...options, method: "POST" });

export const hasKey = Boolean(process.env.BIRDEYE_API_KEY);
