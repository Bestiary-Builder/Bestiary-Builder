import type { WorkerRequest, WorkerResponse } from "./avrae.worker";
import type { RunOutput, RunPayload } from "./avraeRunner";
import type { CombatOutput, CombatPayload } from "./combatTypes";
import bundleUrl from "../assets/avrae-bundle.zip?url";

export interface AvraeClientOptions {
	/** URL of avrae-bundle.zip (e.g. "/avrae-bundle.zip" if it lives in your public/ folder). */
	bundleUrl: string;
	/** Optional Pyodide asset location; defaults to the CDN matching the installed pyodide package. */
	indexURL?: string;
}

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

/**
 * Runs Avrae automation in a Web Worker so Pyodide's ~3s boot and every run stay off the UI thread.
 * Works with Vite / webpack 5 (`new Worker(new URL(...), { type: "module" })`).
 */
export const createAvraeClient = async (options: AvraeClientOptions = { bundleUrl }) => {
	const worker = new Worker(new URL("./avrae.worker.ts", import.meta.url), { type: "module" });
	const pending = new Map<number, { resolve: (value: unknown) => void; reject: (reason: Error) => void }>();
	let nextId = 0;
	let terminalError: Error | null = null;

	const stop = (error: Error) => {
		if (terminalError)
			return;
		terminalError = error;
		worker.terminate();
		for (const entry of pending.values())
			entry.reject(error);
		pending.clear();
	};

	worker.onerror = (event) => {
		event.preventDefault();
		stop(new Error(`Avrae worker failed: ${event.message || "The worker script could not be loaded."}`));
	};
	worker.onmessageerror = () => stop(new Error("The Avrae worker response could not be read."));

	worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
		const { id, result, error } = event.data;
		const entry = pending.get(id);
		if (!entry)
			return;
		pending.delete(id);
		if (error)
			entry.reject(new Error(error));
		else entry.resolve(result);
	};

	const call = <T>(request: DistributiveOmit<WorkerRequest, "id">) =>
		new Promise<T>((resolve, reject) => {
			if (terminalError) {
				reject(terminalError);
				return;
			}
			const id = nextId++;
			pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
			try {
				worker.postMessage({ ...request, id });
			}
			catch (error) {
				pending.delete(id);
				reject(error);
			}
		});

	/** Resolves once Pyodide + the Avrae bundle are loaded. Await it to show a loading state. */
	const ready = call<{ avraeCommit: string }>({
		type: "init",
		bundleUrl: new URL(options.bundleUrl, globalThis.location.href).href,
		indexURL: options.indexURL,
	});

	const callWhenReady = async <T>(request: DistributiveOmit<WorkerRequest, "id">) => {
		await ready;
		return call<T>(request);
	};

	const run = async (payload: RunPayload) => callWhenReady<RunOutput>({ type: "run", payload });

	/** Applies one action to a saved combat and resolves to the updated one. See combatTypes.ts for the actions. */
	const runCombat = async (payload: CombatPayload) => callWhenReady<CombatOutput>({ type: "combat", payload });

	const terminate = () => stop(new Error("The Avrae worker has been terminated."));

	return { ready, run, runCombat, terminate };
};
