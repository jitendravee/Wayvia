import type { IxigoAutocompleteResult, IxigoGetBusListResponse } from "./types";

// Public, anonymous website contract; no cookies, account tokens or challenge bypass.
const headers = {
  Accept: "application/json",
  "Content-Type": "application/json",
  "X-APP-NAME": "ixibusweb",
  "User-Agent": "Wayvaya/0.2",
};
const CITY_URL = "https://www.ixigo.com/wap/abus-autocompleter/api/v1/results";
const SERVICE_URL = "https://www.ixigo.com/buslist/v3/services";
let cooldownUntil = 0;
let active = 0;
const waiting: (() => void)[] = [];
const cityCache = new Map<
  string,
  { until: number; value: IxigoAutocompleteResult[] }
>();
const cityPending = new Map<string, Promise<IxigoAutocompleteResult[]>>();
const busPending = new Map<string, Promise<IxigoGetBusListResponse>>();

async function limited<T>(task: () => Promise<T>): Promise<T> {
  const queuedAt = Date.now();
  if (active >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  else active++;
  try {
    if (Date.now() - queuedAt > 12_000)
      throw new Error("Ixigo bus request queue timed out");
    if (Date.now() < cooldownUntil)
      throw new Error(
        "Ixigo rate limit/access cooldown; bus availability is unknown.",
      );
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

async function checked(response: Response) {
  if (!response.ok) {
    if (response.status === 429 || response.status === 403) {
      const retry = response.headers.get("retry-after");
      const retryMs = retry
        ? /^\d+$/.test(retry)
          ? Number(retry) * 1000
          : Date.parse(retry) - Date.now()
        : 0;
      cooldownUntil =
        Date.now() +
        Math.max(
          response.status === 403 ? 300_000 : 30_000,
          Number.isFinite(retryMs) ? retryMs : 0,
        );
    }
    throw new Error(`Ixigo bus HTTP ${response.status}`);
  }
  if (!response.headers.get("content-type")?.includes("json"))
    throw new Error("Ixigo returned a non-JSON bus response");
  return response.json();
}

export async function ixigoAutocomplete(
  query: string,
): Promise<IxigoAutocompleteResult[]> {
  const q = query.trim(),
    key = q.toLowerCase();
  if (!q) return [];
  const cached = cityCache.get(key);
  if (cached && cached.until > Date.now()) return cached.value;
  if (cityPending.has(key)) return cityPending.get(key)!;
  const task = limited(async () => {
    const res = await fetch(`${CITY_URL}?s=${encodeURIComponent(q)}`, {
      headers,
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    const data = await checked(res);
    if (!Array.isArray(data))
      throw new Error("Invalid bus city directory response");
    const value = data.filter(
      (p) => Number.isInteger(p.id) && typeof p.label === "string",
    );
    if (cityCache.size >= 300) cityCache.delete(cityCache.keys().next().value!);
    cityCache.set(key, { until: Date.now() + 3_600_000, value });
    return value;
  })
    .catch(() => [] as IxigoAutocompleteResult[])
    .finally(() => cityPending.delete(key));
  cityPending.set(key, task);
  return task;
}

/** Only simultaneous identical calls coalesce; seat/fare snapshots are never persisted here. */
export async function ixigoGetBusList(
  body: Record<string, unknown>,
): Promise<IxigoGetBusListResponse> {
  const key = JSON.stringify(body);
  if (busPending.has(key)) return busPending.get(key)!;
  const task = limited(async () => {
    const response = await fetch(SERVICE_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    const data = await checked(response);
    if (data.status !== "success" || !Array.isArray(data.services))
      throw new Error(
        "Ixigo bus service response did not match the v3 contract",
      );
    return data as IxigoGetBusListResponse;
  }).finally(() => busPending.delete(key));
  busPending.set(key, task);
  return task;
}
