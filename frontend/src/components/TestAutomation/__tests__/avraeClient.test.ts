import type { WorkerRequest, WorkerResponse } from "~/avrae-pyodide/src/avrae.worker";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAvraeClient } from "~/avrae-pyodide/src/avraeClient";

class TestWorker {
	onmessage: ((event: MessageEvent<WorkerResponse>) => void) | null = null;
	onerror: ((event: ErrorEvent) => void) | null = null;
	onmessageerror: (() => void) | null = null;
	postMessage = vi.fn<(request: WorkerRequest) => void>();
	terminate = vi.fn();

	reply(response: WorkerResponse) {
		this.onmessage?.({ data: response } as MessageEvent<WorkerResponse>);
	}

	fail(message: string) {
		this.onerror?.({ message, preventDefault: vi.fn() } as unknown as ErrorEvent);
	}
}

let worker: TestWorker;

beforeEach(() => {
	vi.stubGlobal("location", { href: "https://example.test/editor" });
	worker = new TestWorker();
	// Vitest 4+ calls the implementation with `new`, so it has to be a class rather than an arrow function
	vi.stubGlobal("Worker", vi.fn(class {
		constructor() {
			return worker;
		}
	}));
});

afterEach(() => vi.unstubAllGlobals());

const readyClient = async () => {
	const client = await createAvraeClient();
	worker.reply({ id: 0, result: { avraeCommit: "test" } });
	await client.ready;
	return client;
};

type AvraeClient = Awaited<ReturnType<typeof createAvraeClient>>;

const failures: { name: string; fail: (client: AvraeClient) => void; message: RegExp }[] = [
	{ name: "script error", fail: () => worker.fail("Failed to load worker script"), message: /Failed to load worker script/ },
	{ name: "message error", fail: () => worker.onmessageerror?.(), message: /response could not be read/ },
	{ name: "termination", fail: client => client.terminate(), message: /terminated/ }
];

describe("avrae worker lifecycle", () => {
	for (const failure of failures) {
		it(`rejects startup on ${failure.name}`, async () => {
			const client = await createAvraeClient();
			const rejected = expect(client.ready).rejects.toThrow(failure.message);
			failure.fail(client);
			await rejected;
			expect(worker.terminate).toHaveBeenCalledOnce();
			await expect(client.runCombat({ action: { type: "start" } })).rejects.toThrow(failure.message);
			expect(worker.postMessage).toHaveBeenCalledTimes(1);
		});

		it(`rejects all pending and future requests on ${failure.name}`, async () => {
			const client = await readyClient();
			const rejected = [1, 2].map(async () =>
				expect(client.runCombat({ action: { type: "start" } })).rejects.toThrow(failure.message));
			await Promise.resolve();
			expect(worker.postMessage).toHaveBeenCalledTimes(3);
			failure.fail(client);
			await Promise.all(rejected);
			await expect(client.runCombat({ action: { type: "view" } })).rejects.toThrow(failure.message);
			await expect(client.run({ caster: { name: "Mage" }, automation: [] })).rejects.toThrow(failure.message);
			expect(worker.postMessage).toHaveBeenCalledTimes(3);
			client.terminate();
			expect(worker.terminate).toHaveBeenCalledOnce();
		});
	}

	it("uses a readable fallback when the worker error has no message", async () => {
		const client = await createAvraeClient();
		const rejected = expect(client.ready).rejects.toThrow(/worker script could not be loaded/);
		worker.fail("");
		await rejected;
	});

	it("keeps the worker usable after a request-level error", async () => {
		const client = await readyClient();
		const rejected = expect(client.runCombat({ action: { type: "view" } })).rejects.toThrow("Invalid action");
		await Promise.resolve();
		worker.reply({ id: 1, error: "Invalid action" });
		await rejected;
		const next = client.runCombat({ action: { type: "start" } });
		await Promise.resolve();
		worker.reply({ id: 2, result: { ok: true } });
		await expect(next).resolves.toEqual({ ok: true });
		expect(worker.terminate).not.toHaveBeenCalled();
		client.terminate();
	});

	it("rejects a postMessage failure without stopping the worker", async () => {
		const client = await readyClient();
		worker.postMessage.mockImplementationOnce(() => {
			throw new Error("Could not clone payload");
		});
		await expect(client.runCombat({ action: { type: "view" } })).rejects.toThrow("Could not clone payload");
		expect(worker.terminate).not.toHaveBeenCalled();
		client.terminate();
	});
});
