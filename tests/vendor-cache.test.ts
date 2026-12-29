import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";

type FetchEvent = {
  request: Request;
  response?: Promise<Response>;
  background?: Promise<unknown>;
  respondWith: (response: Promise<Response>) => void;
  waitUntil: (work: Promise<unknown>) => void;
};

function worker(cached: Response | undefined, fetcher: () => Promise<Response>) {
  let handler: ((event: FetchEvent) => void) | undefined;
  let saved: Response | undefined;
  const cache = {
    match: async () => cached,
    put: async (_key: unknown, response: Response) => { saved = response; },
    keys: async () => [],
    delete: async () => true,
  };
  runInNewContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), {
    self: {
      location: { origin: "https://example.test" },
      addEventListener: (name: string, callback: (event: FetchEvent) => void) => {
        if (name === "fetch") handler = callback;
      },
    },
    caches: { open: async () => cache },
    fetch: fetcher, URL, Request, Response, Headers, Promise, Date, console,
  });
  const event: FetchEvent = {
    request: new Request("https://example.test/api/vendors?lat=1&lng=2"),
    respondWith(response) { this.response = response; },
    waitUntil(work) { this.background = work; },
  };
  assert.ok(handler);
  handler(event);
  return { event, saved: () => saved };
}

test("cached vendor data is labelled and background refresh stays alive", async () => {
  let resolve!: (response: Response) => void;
  const network = new Promise<Response>((done) => { resolve = done; });
  const cached = Response.json({ vendors: ["old"] });
  const { event, saved } = worker(cached, () => network);
  assert.ok(event.response);
  assert.ok(event.background);
  const response = await event.response;
  assert.equal(response.headers.get("x-get-it-cache"), "stale");
  assert.deepEqual(await response.json(), { vendors: ["old"] });
  resolve(Response.json({ vendors: ["new"] }));
  await event.background;
  assert.deepEqual(await saved()?.json(), { vendors: ["new"] });
});

test("uncached vendor data reports an offline error instead of pretending success", async () => {
  const { event } = worker(undefined, async () => { throw new Error("offline"); });
  assert.ok(event.response);
  const response = await event.response;
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "offline_no_cached_vendors" });
  await event.background;
});
