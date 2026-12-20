import { Buffer } from "node:buffer";
import { log } from "./logger";

interface Entry {
	html: string;
	expiresAt: number;
	bytes: number;
}

export function createDynamicHtmlCache(ttlMs: number, maxEntries = 1000, maxBytes = 16 * 1024 * 1024) {
	const entries = new Map<string, Entry>();
	const inFlight = new Map<string, Promise<string>>();
	let bytes = 0;
	let requests = 0;
	let stats = { hits: 0, misses: 0, coalesced: 0, evictions: 0 };

	function recordRequest(outcome: "hits" | "misses" | "coalesced") {
		stats[outcome]++;
		if (++requests === 1000) {
			log.info(`Dynamic HTML cache: ${JSON.stringify({ ...stats, entries: entries.size, bytes })}`);
			stats = { hits: 0, misses: 0, coalesced: 0, evictions: 0 };
			requests = 0;
		}
	}

	function remove(key: string, entry: Entry) {
		entries.delete(key);
		bytes -= entry.bytes;
	}

	return async (key: string, render: () => Promise<{ html: string; cacheable: boolean }>) => {
		const entry = entries.get(key);
		if (entry) {
			if (entry.expiresAt > Date.now()) {
				entries.delete(key);
				entries.set(key, entry);
				recordRequest("hits");
				return entry.html;
			}
			remove(key, entry);
		}

		const pending = inFlight.get(key);
		if (pending) {
			recordRequest("coalesced");
			return pending;
		}
		recordRequest("misses");
		if (inFlight.size >= maxEntries)
			return (await render()).html;

		const result = Promise.resolve().then(render).then(({ html, cacheable }) => {
			if (ttlMs > 0 && cacheable) {
				const size = Buffer.byteLength(html) + Buffer.byteLength(key);
				if (size <= maxBytes) {
					while (entries.size >= maxEntries || bytes + size > maxBytes) {
						const [oldestKey, oldestEntry] = entries.entries().next().value!;
						remove(oldestKey, oldestEntry);
						stats.evictions++;
					}
					entries.set(key, { html, bytes: size, expiresAt: Date.now() + ttlMs });
					bytes += size;
				}
			}
			return html;
		}).finally(() => inFlight.delete(key));
		inFlight.set(key, result);
		return result;
	};
}
