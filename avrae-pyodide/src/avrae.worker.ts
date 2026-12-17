import { loadAvrae, type AvraeRuntime, type RunPayload } from "./avraeRunner";

export type WorkerRequest =
  | { id: number; type: "init"; bundleUrl: string; indexURL?: string }
  | { id: number; type: "run"; payload: RunPayload };

export interface WorkerResponse {
  id: number;
  result?: unknown;
  error?: string;
}

let runtime: AvraeRuntime | null = null;

const reply = (response: WorkerResponse) => self.postMessage(response);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const message = event.data;
  try {
    if (message.type === "init") {
      runtime = await loadAvrae({ bundleUrl: message.bundleUrl, indexURL: message.indexURL });
      reply({ id: message.id, result: { avraeCommit: runtime.avraeCommit } });
      return;
    }
    if (!runtime) throw new Error("Avrae runtime has not been initialised yet.");
    reply({ id: message.id, result: await runtime.run(message.payload) });
  } catch (error) {
    reply({ id: message.id, error: error instanceof Error ? error.message : String(error) });
  }
};
