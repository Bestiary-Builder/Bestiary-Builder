import type { AvraeRuntime, RunPayload } from "./avraeRunner";
import type { CombatPayload } from "./combatTypes";
import { version } from "pyodide";
import { loadAvrae } from "./avraeRunner";

export type WorkerRequest
	= | { id: number; type: "init"; bundleUrl: string; indexURL?: string }
		| { id: number; type: "run"; payload: RunPayload }
		| { id: number; type: "combat"; payload: CombatPayload };

export interface WorkerResponse {
	id: number;
	result?: unknown;
	error?: string;
}

/** Pyodide looks next to its own script by default, but its other files are not there once this worker is bundled. */
const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${version}/full/`;

let runtime: AvraeRuntime | null = null;

const reply = (response: WorkerResponse) => globalThis.postMessage(response);

globalThis.onmessage = async (event: MessageEvent<WorkerRequest>) => {
	const message = event.data;
	try {
		if (message.type === "init") {
			runtime = await loadAvrae({ bundleUrl: message.bundleUrl, indexURL: message.indexURL ?? PYODIDE_URL });
			reply({ id: message.id, result: { avraeCommit: runtime.avraeCommit } });
			return;
		}
		if (!runtime)
			throw new Error("Avrae runtime has not been initialised yet.");
		const result
			= message.type === "combat" ? await runtime.runCombat(message.payload) : await runtime.run(message.payload);
		reply({ id: message.id, result });
	}
	catch (error) {
		reply({ id: message.id, error: error instanceof Error ? error.message : String(error) });
	}
};
