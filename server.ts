import { connect } from "node:tls";
import { performance } from "node:perf_hooks";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const control = "www.microsoft.com";
function target(provider: string) {
  if (/codex/i.test(provider)) return "chatgpt.com";
  if (/claude|anthropic/i.test(provider)) return "api.anthropic.com";
  if (/openai/i.test(provider)) return "api.openai.com";
  return "";
}

const measurement = z.object({
  ms: z.number(), error: z.string(), dns: z.number(), tcp: z.number(), tls: z.number()
});
type Measurement = z.infer<typeof measurement>;
const runSchema = z.object({
  id: z.string(), provider: z.string(), host: z.string(), start: z.number(), end: z.number(),
  outcome: z.string(), points: z.array(z.object({
    at: z.number(), main: measurement.nullable(), reference: measurement
  }))
});
export type Run = z.infer<typeof runSchema>;
export const rpcContract = defineRpcContract({
  report: { input: z.null(), output: z.array(runSchema) }
});

// A fresh handshake, no HTTP payload, credentials or application data.
function probe(host: string, signal: AbortSignal): Promise<Measurement> {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  return new Promise(resolve => {
    let dns = -1, tcp = -1, done = false;
    const options = {host, port: 443, servername: host, autoSelectFamilyAttemptTimeout: 2000};
    const socket = connect(options);
    const timer = setTimeout(() => finish("timeout"), 5000);
    function finish(error = "") {
      if (done) return;
      done = true;
      clearTimeout(timer); signal.removeEventListener('abort', abort);
      socket.destroy();
      const ms = elapsed();
      resolve({ms, error, dns, tcp: tcp < 0 ? -1 : tcp - Math.max(dns, 0),
        tls: error || tcp < 0 ? -1 : ms - tcp});
    }
    const abort = () => finish('cancelled'); signal.addEventListener('abort', abort);
    socket.once('lookup', () => { dns = elapsed(); });
    socket.once("connect", () => { tcp = elapsed(); });
    socket.once("secureConnect", () => finish());
    socket.once("error", (e: NodeJS.ErrnoException) => finish(e.code || "error"));
    socket.once("close", () => finish("closed"));
  });
}

export default async function plugin(bb: BbPluginApi) {
  const active = new Map<string, Run>();
  const history = (await bb.storage.kv.get<Run[]>("runs")) ?? [];
  const report = () => [...active.values(), ...history];
  const changed = () => bb.realtime.publish("ping-update", Date.now());
  let timer: ReturnType<typeof setInterval> | undefined;
  let flight: AbortController | undefined;
  let writes = Promise.resolve();
  async function tick() {
    if (flight || !active.size) return;
    const batch = [...active.values()];
    const at = Date.now();
    const controller = flight = new AbortController();
    try {
      const hosts = new Set([control, ...batch.map(r => r.host).filter(Boolean)]);
      const results = new Map(await Promise.all([...hosts].map(async h =>
        [h, await probe(h, controller.signal)] as const)));
      for (const r of batch) {
        if (active.get(r.id) !== r) continue;
        r.points.push({at, main: results.get(r.host) ?? null, reference: results.get(control)!});
        if (r.points.length > 450) r.points.shift();
      }
      if (!controller.signal.aborted) changed();
    } catch (e) {
      bb.log.error(String(e));
    } finally {
      if (flight === controller) flight = undefined;
    }
  }
  function stop() {
    clearInterval(timer);
    timer = undefined;
    flight?.abort();
    flight = undefined;
  }
  function start(thread: {id: string, providerId: string}) {
    if (active.has(thread.id)) return;
    active.set(thread.id, {id: thread.id, provider: thread.providerId,
      host: target(thread.providerId), start: Date.now(), end: 0, outcome: "", points: []});
    if (!timer) {
      timer = setInterval(tick, 2000);
      void tick();
    }
    changed();
  }
  function finish(id: string, outcome: string) {
    const run = active.get(id);
    if (!run) return;
    active.delete(id);
    if (!active.size) stop();
    run.end = Date.now();
    run.outcome = outcome;
    history.unshift(run);
    history.splice(30);
    while (Buffer.byteLength(JSON.stringify(history)) > 240000 && history.length > 1) history.pop();
    writes = writes.then(async () => { await bb.storage.kv.set("runs", history); })
      .catch(e => { bb.log.error(String(e)); });
    changed();
  }
  bb.events.on("thread.active", ({thread}) => start(thread));
  bb.events.on("experimental_thread.events", ({thread}) => {
    if (thread.status === "active") start(thread);
  });
  bb.events.on("thread.idle", ({thread}) => finish(thread.id, "Завершено"));
  bb.events.on("thread.failed", ({thread, error}) =>
    finish(thread.id, /timeout|timed out/i.test(error ?? "") ? "Таймаут BB" : "Ошибка BB"));
  bb.events.on("thread.archived", ({thread}) => finish(thread.id, "Архив"));
  bb.events.on("thread.deleted", ({thread}) => finish(thread.id, "Удалено"));
  bb.onDispose(async () => { stop(); active.clear(); await writes; });
  bb.rpc.register(rpcContract, {report: async () => report()});
  bb.cli.register({
    name: "ping", summary: "PING network diagnostics",
    commands: [{name:"list", summary:"Show active and recent runs", usage:"bb ping list"}],
    async run() { return {exitCode:0, stdout:JSON.stringify(report())}; }
  });
}



