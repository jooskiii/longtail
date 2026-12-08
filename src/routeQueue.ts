// Background sale-route fetching: routes load while the user reviews, so
// Prepare only has to refresh the stale ones.
import type { BuildResult } from "./tx/jupiter";
import { fetchRoute, type Holding } from "./tx/plan";

/** Routes older than this are fetched again before planning: pool prices move. */
export const ROUTE_MAX_AGE_MS = 5 * 60_000;

export interface RouteEntry {
  result: BuildResult;
  at: number;
}

export class RouteQueue {
  private results = new Map<string, RouteEntry>();
  private inflight = new Set<string>();
  private wanted: string[] = [];
  private running: Promise<void> | null = null;

  constructor(
    private owner: string,
    private holdings: Map<string, Holding>,
    private skip: ReadonlySet<string>,
    private onChange: () => void,
    private concurrency = 4,
  ) {}

  get(mint: string): RouteEntry | undefined {
    return this.results.get(mint);
  }

  /** Fetch these mints in this order (earlier first); anything already fetched or in flight is left alone. */
  want(mints: string[]): void {
    this.wanted = mints;
    if (!this.running) this.running = this.run().finally(() => (this.running = null));
  }

  /** Make sure every mint has a route younger than `maxAgeMs`, fetching what's missing or stale. */
  async ensure(mints: string[], maxAgeMs = ROUTE_MAX_AGE_MS, onProgress: (done: number, total: number) => void = () => {}) {
    const now = Date.now();
    for (const m of mints) {
      const e = this.results.get(m);
      if (e && now - e.at > maxAgeMs) this.results.delete(m);
    }
    const total = mints.length;
    const ready = () => mints.filter((m) => this.results.has(m)).length;
    this.want(mints);
    while (ready() < total) {
      onProgress(ready(), total);
      if (!this.running) this.want(mints);
      await Promise.race([this.running, new Promise((r) => setTimeout(r, 300))]);
    }
    onProgress(total, total);
    return new Map(mints.map((m) => [m, this.results.get(m)!.result]));
  }

  private async run() {
    const next = () => this.wanted.find((m) => !this.results.has(m) && !this.inflight.has(m));
    const worker = async () => {
      for (let m = next(); m; m = next()) {
        this.inflight.add(m);
        try {
          const result = await fetchRoute(this.owner, this.holdings.get(m), m, this.skip);
          this.results.set(m, { result, at: Date.now() });
        } finally {
          this.inflight.delete(m);
        }
        this.onChange();
      }
    };
    await Promise.all(Array.from({ length: this.concurrency }, worker));
  }
}
