// Zero-dependency Forma MCP server (Model Context Protocol over stdio JSON-RPC 2.0).
// Invoked via `forma mcp [--root DIR] [--timeout SECONDS]` or `npx -y formacad mcp`.
//
// The protocol runs here; every tool call runs in one persistent worker thread (mcp_worker.ts) so that
// a model that never finishes cannot hang the server, and so Manifold WASM stays warm between calls.

import { getStdSource, listStdModules, VERSION } from '../../core/src/index.js';
import { errorResult, OVERVIEW_REF, promptMessages, PROMPTS, ToolResult, TOOLS } from './mcp_tools.js';

const proc: any = (globalThis as any).process;
const nodePath: any = proc.getBuiltinModule('path');
const { Worker } = proc.getBuiltinModule('worker_threads');

/** Protocol versions this server speaks, oldest first. */
export const SUPPORTED_PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25', '2026-07-28'];

/** The client's version when we support it, otherwise our newest (the client then decides). */
export function negotiateProtocolVersion(requested: unknown): string {
  if (typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) return requested;
  return SUPPORTED_PROTOCOL_VERSIONS[SUPPORTED_PROTOCOL_VERSIONS.length - 1];
}

export interface McpServerOptions {
  /** Every file read or written must be inside this folder (null = anywhere). */
  rootDir?: string | null;
  /** A tool call that runs longer is stopped (default 30 s). */
  timeoutMs?: number;
  /** Restart the worker after this many calls to return WASM memory (default 100). */
  maxCallsPerWorker?: number;
  /** Restart the worker when the process uses more memory than this (default 1.5 GB). */
  maxRssBytes?: number;
}

interface Job {
  seq: number;
  requestId: unknown;
  name: string;
  args: Record<string, any>;
  done: (r: ToolResult | null) => void;
}

/** One warm worker thread with a queue; killed and respawned on timeout, cancel, call count or memory. */
class BuildWorker {
  private worker: any = null;
  private queue: Job[] = [];
  private active: Job | null = null;
  private timer: any = null;
  private calls = 0;
  private seq = 0;
  private closing = false;

  constructor(private opts: Required<McpServerOptions>) {
    this.spawn();
  }

  private spawn(): void {
    const w = new Worker(new URL('./mcp_worker.js', import.meta.url), { workerData: { rootDir: this.opts.rootDir, timeoutMs: this.opts.timeoutMs } });
    w.on('message', (m: any) => this.onMessage(w, m));
    w.on('error', (e: any) => this.onCrash(w, `the build worker crashed: ${e?.message ?? e}`));
    w.on('exit', (code: number) => { if (w === this.worker && code !== 0) this.onCrash(w, `the build worker stopped (exit code ${code})`); });
    this.worker = w;
    this.calls = 0;
  }

  private respawn(): void {
    const old = this.worker;
    this.worker = null;
    if (old) old.terminate().catch(() => undefined);
    if (!this.closing || this.queue.length) this.spawn();
  }

  run(name: string, args: Record<string, any>, requestId: unknown, done: (r: ToolResult | null) => void): void {
    this.queue.push({ seq: ++this.seq, requestId, name, args, done });
    this.pump();
  }

  /** notifications/cancelled: drop a queued call, or stop the running one. No response is sent for it. */
  cancel(requestId: unknown): void {
    const i = this.queue.findIndex((j) => j.requestId === requestId);
    if (i >= 0) { this.queue.splice(i, 1); return; }
    if (this.active && this.active.requestId === requestId) {
      this.finish(null);
      this.respawn();
      this.pump();
    }
  }

  close(): void {
    this.closing = true;
    this.maybeExit();
  }

  private maybeExit(): void {
    if (this.closing && !this.active && !this.queue.length && this.worker) {
      const w = this.worker;
      this.worker = null;
      w.terminate().catch(() => undefined);
    }
  }

  private pump(): void {
    if (this.active || !this.queue.length) { this.maybeExit(); return; }
    if (!this.worker) this.spawn();
    const job = this.queue.shift()!;
    this.active = job;
    this.timer = setTimeout(() => {
      if (this.active !== job) return;
      const secs = Math.round(this.opts.timeoutMs / 100) / 10;
      this.finish(errorResult(`the model took longer than ${secs} s and was stopped (timed out) — look for an endless loop or recursion, or use quality: "draft"`, 'timeout'));
      this.respawn();
      this.pump();
    }, this.opts.timeoutMs);
    this.worker.postMessage({ seq: job.seq, name: job.name, args: job.args });
  }

  private finish(result: ToolResult | null): void {
    const job = this.active;
    clearTimeout(this.timer);
    this.active = null;
    if (job) job.done(result);
  }

  private onMessage(w: any, m: any): void {
    if (w !== this.worker || !m || m.ready || !this.active || m.seq !== this.active.seq) return;
    this.finish(m.result as ToolResult);
    this.calls++;
    if (this.calls >= this.opts.maxCallsPerWorker || proc.memoryUsage.rss() > this.opts.maxRssBytes) this.respawn();
    this.pump();
  }

  private onCrash(w: any, message: string): void {
    if (w !== this.worker) return;
    if (this.active) this.finish(errorResult(message));
    this.worker = null;
    this.pump();
  }
}

export function runMcpServer(rootDir: string | null = null, options: McpServerOptions = {}): void {
  const opts: Required<McpServerOptions> = {
    rootDir: rootDir ? nodePath.resolve(rootDir) : null,
    timeoutMs: options.timeoutMs ?? 30000,
    maxCallsPerWorker: options.maxCallsPerWorker ?? 100,
    maxRssBytes: options.maxRssBytes ?? 1.5e9,
  };
  const send = (obj: Record<string, unknown>) => {
    proc.stdout.write(JSON.stringify(obj) + '\n');
  };
  const worker = new BuildWorker(opts);

  const handleRequest = (req: any) => {
    if (!req || req.jsonrpc !== '2.0' || typeof req.method !== 'string') return;
    const id = req.id;
    const isNotification = id === undefined || id === null;
    try {
      if (req.method === 'initialize') {
        send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: negotiateProtocolVersion(req.params?.protocolVersion),
            capabilities: { tools: {}, resources: {}, prompts: {} },
            serverInfo: { name: 'formacad', title: 'Forma CAD', version: VERSION },
            instructions: 'Forma is a small language for 3D-printable models. Call forma_reference "overview" first, then iterate with forma_check (inspect: true) and forma_preview before forma_export.',
          },
        });
        return;
      }
      if (req.method === 'notifications/cancelled') {
        worker.cancel(req.params?.requestId);
        return;
      }
      if (req.method.startsWith('notifications/')) return;
      if (req.method === 'ping') {
        if (!isNotification) send({ jsonrpc: '2.0', id, result: {} });
        return;
      }
      if (req.method === 'tools/list') {
        send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
        return;
      }
      if (req.method === 'tools/call') {
        const name = String(req.params?.name ?? '');
        worker.run(name, req.params?.arguments ?? {}, id, (res) => {
          if (res && !isNotification) send({ jsonrpc: '2.0', id, result: res });
        });
        return;
      }
      if (req.method === 'prompts/list') {
        send({ jsonrpc: '2.0', id, result: { prompts: PROMPTS } });
        return;
      }
      if (req.method === 'prompts/get') {
        try {
          const messages = promptMessages(String(req.params?.name ?? ''), req.params?.arguments ?? {});
          send({ jsonrpc: '2.0', id, result: { messages } });
        } catch (e: any) {
          send({ jsonrpc: '2.0', id, error: { code: -32602, message: String(e?.message ?? e) } });
        }
        return;
      }
      if (req.method === 'resources/list') {
        const mods = listStdModules();
        const resources = [
          { uri: 'forma://reference/overview', name: 'Forma Language Overview', mimeType: 'text/markdown' },
          ...mods.map((m) => ({ uri: `forma://std/${m}`, name: `std/${m}`, mimeType: 'text/plain' })),
        ];
        send({ jsonrpc: '2.0', id, result: { resources } });
        return;
      }
      if (req.method === 'resources/read') {
        const uri = String(req.params?.uri ?? '');
        if (uri === 'forma://reference/overview') {
          send({ jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'text/markdown', text: OVERVIEW_REF }] } });
          return;
        }
        if (uri.startsWith('forma://std/')) {
          const rel = uri.slice('forma://std/'.length);
          const text = getStdSource(rel);
          if (text) {
            send({ jsonrpc: '2.0', id, result: { contents: [{ uri, mimeType: 'text/plain', text }] } });
            return;
          }
        }
        send({ jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${uri}` } });
        return;
      }
      if (!isNotification) {
        send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } });
      }
    } catch (e: any) {
      if (!isNotification) {
        send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(e?.message ?? e) } });
      }
    }
  };

  let buffer = '';
  proc.stdin.setEncoding('utf8');
  proc.stdin.on('data', (chunk: string) => {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      try {
        handleRequest(JSON.parse(line));
      } catch (e: any) {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${e?.message ?? e}` } });
      }
    }
  });
  proc.stdin.on('end', () => worker.close());
}
