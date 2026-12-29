export const MAX_ROUTE_DISTANCE_M = 200_000;
export const MAX_PICKUPS = 8;
export const SNAP_RADIUS_M = 1500;

const DIRECTIONS_BASE = "https://api.mapbox.com/directions/v5/mapbox/driving";
const MATRIX_BASE = "https://api.mapbox.com/directions-matrix/v1/mapbox/driving";

export interface Coordinate {
  latitude: number;
  longitude: number;
}

export type RoutingErrorCode =
  | "timeout"
  | "network"
  | "auth"
  | "rate_limited"
  | "upstream_status"
  | "invalid_response"
  | "no_route"
  | "out_of_range"
  | "too_many_pickups";

// Messages are static: the request URL carries the access token and must never be logged.
export class RoutingError extends Error {
  readonly code: RoutingErrorCode;
  readonly upstreamStatus: number | null;

  constructor(code: RoutingErrorCode, upstreamStatus: number | null = null) {
    super(`routing failed: ${code}`);
    this.name = "RoutingError";
    this.code = code;
    this.upstreamStatus = upstreamStatus;
  }
}

export interface RoadRoute {
  distanceM: number;
  source: string;
}

export interface MapboxOptions {
  accessToken: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

function toPair(point: Coordinate): string {
  return `${point.longitude.toFixed(6)},${point.latitude.toFixed(6)}`;
}

async function fetchMapbox(url: string, options: MapboxOptions): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const doFetch = options.fetchImpl ?? fetch;

  try {
    let response: Response;
    try {
      response = await doFetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
    } catch (error) {
      const aborted = error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
      throw new RoutingError(aborted || controller.signal.aborted ? "timeout" : "network");
    }

    let body: unknown = null;
    try {
      body = await response.json();
    } catch (error) {
      // An abort mid-body is a timeout; anything else is a malformed response handled below.
      if (controller.signal.aborted) throw new RoutingError("timeout");
      body = null;
    }
    const payload = body !== null && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;

    // Mapbox reports unroutable coordinates through `code`, sometimes with a 4xx status.
    const apiCode = typeof payload?.code === "string" ? payload.code : null;
    if (apiCode === "NoRoute" || apiCode === "NoSegment") throw new RoutingError("no_route", response.status);

    if (response.status === 401 || response.status === 403) throw new RoutingError("auth", response.status);
    if (response.status === 429) throw new RoutingError("rate_limited", response.status);
    if (!response.ok) throw new RoutingError("upstream_status", response.status);
    if (!payload || apiCode !== "Ok") throw new RoutingError("invalid_response", response.status);

    return payload;
  } finally {
    clearTimeout(timer);
  }
}

function validateDistance(meters: unknown): number {
  if (typeof meters !== "number" || !Number.isFinite(meters) || meters < 0) {
    throw new RoutingError("invalid_response");
  }
  const rounded = Math.round(meters);
  if (rounded > MAX_ROUTE_DISTANCE_M) throw new RoutingError("out_of_range");
  return rounded;
}

// Fastest driving route through the stops in the given order. `driving` (not `driving-traffic`)
// keeps the priced distance stable between a quote and its retries.
async function directionsDistance(stops: Coordinate[], options: MapboxOptions): Promise<number> {
  const coordinates = stops.map(toPair).join(";");
  const radiuses = stops.map(() => String(SNAP_RADIUS_M)).join(";");
  const params = new URLSearchParams({
    alternatives: "false",
    overview: "false",
    steps: "false",
    radiuses,
    access_token: options.accessToken,
  });

  const payload = await fetchMapbox(`${DIRECTIONS_BASE}/${coordinates}?${params.toString()}`, options);
  const routes = payload.routes;
  const first: unknown = Array.isArray(routes) ? routes[0] : undefined;
  if (first === null || typeof first !== "object") throw new RoutingError("invalid_response");
  return validateDistance((first as Record<string, unknown>).distance);
}

// Road-distance matrix over pickups + drop-off, used only to choose the shortest pickup order.
async function bestPickupOrder(
  pickups: Coordinate[],
  dropoff: Coordinate,
  options: MapboxOptions,
): Promise<number[]> {
  const coordinates = [...pickups, dropoff].map(toPair).join(";");
  const params = new URLSearchParams({ annotations: "distance", access_token: options.accessToken });
  const payload = await fetchMapbox(`${MATRIX_BASE}/${coordinates}?${params.toString()}`, options);

  const size = pickups.length + 1;
  const raw = payload.distances;
  if (!Array.isArray(raw) || raw.length !== size) throw new RoutingError("invalid_response");

  const matrix: number[][] = [];
  for (const row of raw as unknown[]) {
    if (!Array.isArray(row) || row.length !== size) throw new RoutingError("invalid_response");
    matrix.push(
      (row as unknown[]).map((cell) => {
        if (cell === null) return Number.POSITIVE_INFINITY;
        if (typeof cell !== "number" || !Number.isFinite(cell) || cell < 0) {
          throw new RoutingError("invalid_response");
        }
        return cell;
      }),
    );
  }

  const cost = (from: number, to: number): number => matrix[from]?.[to] ?? Number.POSITIVE_INFINITY;
  const dropoffIndex = pickups.length;
  let bestCost = Number.POSITIVE_INFINITY;
  let bestOrder: number[] = [];

  const search = (order: number[], used: boolean[], total: number): void => {
    if (total >= bestCost) return;
    if (order.length === pickups.length) {
      const last = order[order.length - 1] ?? 0;
      const complete = total + cost(last, dropoffIndex);
      if (complete < bestCost) {
        bestCost = complete;
        bestOrder = [...order];
      }
      return;
    }
    for (let next = 0; next < pickups.length; next++) {
      if (used[next]) continue;
      const previous = order[order.length - 1];
      used[next] = true;
      order.push(next);
      search(order, used, previous === undefined ? 0 : total + cost(previous, next));
      order.pop();
      used[next] = false;
    }
  };
  search([], new Array<boolean>(pickups.length).fill(false), 0);

  if (!Number.isFinite(bestCost)) throw new RoutingError("no_route");
  return bestOrder;
}

// True road distance for a delivery: every pickup, then the drop-off. Never falls back to
// straight-line distance; any failure is raised to the caller.
export async function getRoadRoute(
  pickups: Coordinate[],
  dropoff: Coordinate,
  options: MapboxOptions,
): Promise<RoadRoute> {
  if (pickups.length === 0) throw new RoutingError("invalid_response");
  if (pickups.length > MAX_PICKUPS) throw new RoutingError("too_many_pickups");

  if (pickups.length === 1) {
    const only = pickups[0];
    if (!only) throw new RoutingError("invalid_response");
    return { distanceM: await directionsDistance([only, dropoff], options), source: "mapbox-directions-v5" };
  }

  const order = await bestPickupOrder(pickups, dropoff, options);
  const ordered = order.map((index) => pickups[index]).filter((p): p is Coordinate => p !== undefined);
  if (ordered.length !== pickups.length) throw new RoutingError("invalid_response");

  return {
    distanceM: await directionsDistance([...ordered, dropoff], options),
    source: "mapbox-directions-v5+matrix-v1",
  };
}
