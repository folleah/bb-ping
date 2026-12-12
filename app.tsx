import { useState, useCallback, useEffect } from "react";
import { definePluginApp, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { Run, rpcContract } from "./server";

function useReport() {
  const rpc = useRpc<typeof rpcContract>();
  const [runs, set] = useState<Run[]>([]);
  const [error, fail] = useState(false);
  const refresh = useCallback(() => {
    rpc.call("report").then(data => { set(data); fail(false); }, () => fail(true));
  }, [rpc]);
  useEffect(refresh, [refresh]);
  useRealtime("ping-update", refresh);
  return {runs, error};
}

type Sample = Run["points"][number]["main"];
const format = (m?: Sample) => !m ? "—" : m.error || m.ms + " мс";
function summary(r: Run) {
  const last = r.points.at(-1);
  const errors = r.points.filter(p => p.main?.error || p.reference.error).length;
  return <span style={{fontVariantNumeric:"tabular-nums"}}>
    <b style={{color:errors ? "#e28b36" : last ? "#20ab88" : undefined}}>PING</b>
    {r.host && " · " + r.host + " " + format(last?.main)}
    {" · Контроль " + format(last?.reference)}
    {errors > 0 && <strong style={{color:"#e28b36"}}> · ⚠ Проверок со сбоями {errors}/{r.points.length}</strong>}
    {r.end > 0 && " · " + r.outcome}
  </span>;
}
function Header({threadId}: {threadId:string}) {
  const {runs,error} = useReport();
  const r = runs.find(x => x.id === threadId);
  if (!r || error) return null;
  return <div style={{fontSize:12,padding:"3px 14px"}} title="Подробности в боковой панели PING">{summary(r)}</div>;
}
function stats(samples: Sample[]) {
  const values = samples.flatMap(m => m && !m.error ? [m.ms] : []);
  const last = samples.at(-1);
  const timeouts = samples.filter(m => /^(timeout|ETIMEDOUT)$/.test(m?.error ?? "")).length;
  return <div>
    {values.length ? "Среднее " + Math.round(values.reduce((a,b)=>a+b,0)/values.length) +
      " мс · Макс. " + Math.max(...values) + " мс" : "Нет успешных замеров"}
    {" · Таймауты " + timeouts + " · Прочие ошибки " + (samples.length-values.length-timeouts)}
    {last && !last.error && <div>Последний замер, мс · DNS {last.dns} · TCP {last.tcp} · TLS {last.tls}</div>}
  </div>;
}
function Chart({points}: Pick<Run,"points">) {
  const max = Math.max(100,...points.flatMap(p=>[p.main?.ms||0,p.reference.ms]));
  return <svg viewBox="0 0 600 90" style={{width:"100%",background:"rgba(128,128,128,.08)"}}>
    {(["main","reference"] as const).map((key,i) => points.map((p,j)=>{
      const m = p[key];
      if (!m) return null;
      const x = 5+590*(p.at-points[0].at)/Math.max(1,points.at(-1)!.at-points[0].at)+i*2;
      return <line key={key+j} x1={x} x2={x} y1={88} y2={86-82*m.ms/max}
        strokeWidth={2} stroke={m.error?"#e28b36":i?"#769df2":"#20ab88"}>
        <title>{new Date(p.at).toLocaleTimeString()} · {i?"Контроль":"Провайдер"} · {format(m)}</title>
      </line>;
    }))}
  </svg>;
}
function Page() {
  const {runs,error} = useReport();
  return <div style={{height:"100%",overflow:"auto",padding:20,lineHeight:1.6,fontSize:13}}>
    <h1 style={{fontSize:20,fontWeight:600}}>PING · Диагностика сети</h1>
    <p>Проверки TLS с сервера BB каждые 2 с во время работы агента. Таймаут 5 с. Сбой проверки сам по себе не доказывает сбой запроса модели.</p>
    {error ? "Не удалось получить данные PING" : !runs.length && "Ожидаю активности чата…"}
    {runs.map((r,i)=><details key={r.id+r.start} open={i===0 || !r.end}
      style={{paddingBlock:14,borderBottom:"1px solid #8884"}}>
      <summary style={{cursor:"pointer"}}>{new Date(r.start).toLocaleString()} · {r.provider} · {summary(r)}</summary>
      <p>{r.id} · {r.end ? ((r.end-r.start)/1000).toFixed(1)+" с" : "В работе"} · Замеров {r.points.length}</p>
      <Chart points={r.points}/>
      <b style={{color:"#20ab88"}}>{r.host || "Для этого провайдера доступен только контроль"}</b>
      {r.host && stats(r.points.map(p=>p.main))}
      <b style={{color:"#769df2"}}>Контроль · www.microsoft.com</b>
      {stats(r.points.map(p=>p.reference))}
      {r.points.filter(p=>p.main?.error || p.reference.error).map(p=>
        <div key={p.at}>{new Date(p.at).toLocaleTimeString()} · {format(p.main)} / {format(p.reference)}</div>)}
    </details>)}
  </div>;
}
export default definePluginApp(app => {
  app.slots.navPanel({id:"network",title:"PING",icon:"Activity",path:"network",component:Page});
  app.slots.experimental_threadHeaderRow({id:"ping",component:Header});
});

