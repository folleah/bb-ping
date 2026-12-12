import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import tls from "node:tls";
import plugin from "./dist/server.js";

test("shared probes, automatic stop, failures and persisted history", async t => {
  const calls = [];
  t.mock.method(tls, "connect", ({host}) => {
    calls.push(host);
    const socket = new EventEmitter();
    socket.destroy = () => {};
    queueMicrotask(() => socket.emit("secureConnect"));
    return socket;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const handlers = {};
  let data, report, pulse, dispose;
  const bb = {
    events: {on: (name, fn) => handlers[name] = fn},
    rpc: {register: (_, api) => { report = api.report; pulse = api.pulse; }},
    storage: {kv: {get: () => data, set: (_, value) => data = structuredClone(value)}},
    realtime: {publish() {}}, cli: {register() {}}, log: {error: assert.fail},
    onDispose: fn => dispose = fn
  };
  await plugin(bb);
  const event = id => ({thread: {id, providerId: "codex", status: "active"}});
  handlers["thread.active"](event("a"));
  handlers["experimental_thread.events"](event("a"));
  handlers["thread.active"](event("b"));
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.equal(calls.length, 4);
  assert.equal((await report())[1].points.length, 1);
  assert.equal(await pulse({threadId:"unknown"}), null);
  const a = () => pulse({threadId:"a"});
  assert.equal((await a()).count, 2);
  assert.equal((await a()).end, 0);
  const before = (await a()).silence;
  handlers["experimental_thread.events"](event("a"));
  assert.ok((await a()).silence < before);
  handlers["thread.idle"](event("a"));
  assert.ok((await a()).end > 0);
  handlers["thread.failed"]({...event("b"), error:"timed out"});
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.equal(calls.length, 4);
  await dispose();
  await plugin(bb);
  assert.deepEqual((await report()).map(r=>r.outcome), ["Таймаут BB", "Завершено"]);
  await dispose();
});
