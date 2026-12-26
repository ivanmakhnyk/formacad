// The MCP build worker: one long-lived worker thread with Manifold WASM already loaded.
// mcp.ts sends it one tool call at a time and kills / respawns it on timeout, cancel, or memory growth.

import { handleToolCall } from './mcp_tools.js';

const proc: any = (globalThis as any).process;
const { parentPort, workerData } = proc.getBuiltinModule('worker_threads');

const rootDir: string | null = workerData?.rootDir ?? null;
const timeoutMs: number | undefined = workerData?.timeoutMs;

parentPort.on('message', (msg: { seq: number; name: string; args: Record<string, any> }) => {
  const result = handleToolCall(msg.name, msg.args, { rootDir, timeoutMs });
  parentPort.postMessage({ seq: msg.seq, result });
});
parentPort.postMessage({ ready: true });
