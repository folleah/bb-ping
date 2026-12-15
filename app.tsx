import { createPortal } from "react-dom";
import { useState, useRef, useCallback, useEffect } from "react";
import { definePluginApp, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { Run, Pulse, rpcContract } from "./server";

import * as Tip from "@radix-ui/react-tooltip";
import { useSyncExternalStore } from "react";

const languageKey = "bb-plugin-ping:language";
function subscribe(notify: () => void) {
  window.addEventListener(languageKey, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(languageKey, notify);
    window.removeEventListener("storage", notify);
  };
}
function language() {
  const saved = localStorage.getItem(languageKey);
  if (saved === "ru" || saved === "en") return saved;
  return navigator.language.startsWith("ru") ? "ru" : "en";
}
function useLocale() {
  const lang = useSyncExternalStore(subscribe, language);
  const t = (ru:string, en:string) => lang === "ru" ? ru : en;
  const outcomes: Record<string,string> = {
    "Завершено":"Completed", "Ошибка BB":"BB error", "Таймаут BB":"BB timeout",
    "Архив":"Archived", "Удалено":"Deleted"
  };
  const ms = t(" мс"," ms");
  const format = (m?:Sample) => !m ? "—" : /^(timeout|ETIMEDOUT)$/.test(m.error)
    ? t("Таймаут","Timeout") : m.error || m.ms + ms;
  return {lang, t, ms, format, sec:t(" с"," s"), control:t("Контроль","Control"),
    outcome:(value:string) => t(value, outcomes[value] ?? value)};
}
type Locale = ReturnType<typeof useLocale>;

const paths = {
  activity:"M2 12h5l3-9 4 18 3-9h5",
  warning:"M12 3 2 21h20Z M12 9v4 M12 17v.2",
  done:"M4 12l5 5L20 6",
  clock:"M12 7v5l3 2 M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0"
};
function Indicator({icon,color,lines}: {icon:keyof typeof paths,color:string,lines:string[]}) {
  return <Tip.Root>
    <Tip.Trigger aria-label={lines.join(". ")}
      style={{width:24,height:22,display:"grid",placeItems:"center",color,cursor:"help",background:"none",border:0,padding:0}}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={paths[icon]}/>
      </svg>
    </Tip.Trigger>
    <Tip.Portal>
      <Tip.Content side="bottom" align="start" sideOffset={4} collisionPadding={8}
        style={{zIndex:10000,background:"#20242b",color:"#f6f7fa",border:"1px solid #ffffff24",
          boxShadow:"0 3px 14px #0003",padding:"8px 11px",borderRadius:8,fontSize:12,
          lineHeight:1.55,maxWidth:"min(310px, 90vw)",fontVariantNumeric:"tabular-nums"}}>
        {lines.map((text,i)=><div key={i} style={{fontWeight:i?400:600,opacity:i ? 0.84 : 1}}>{text}</div>)}
      </Tip.Content>
    </Tip.Portal>
  </Tip.Root>;
}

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
function summary(r: Run, {t,format,control,outcome}:Locale) {
  const last = r.points.at(-1);
  const errors = r.points.filter(p => p.main?.error || p.reference.error).length;
  return <span style={{fontVariantNumeric:"tabular-nums"}}>
    <b style={{color:errors ? "#e28b36" : last ? "#20ab88" : undefined}}>PING</b>
    {r.host && " · " + r.host + " " + format(last?.main)}
    {" · " + control + " " + format(last?.reference)}
    {errors > 0 && <strong style={{color:"#e28b36"}}> · ⚠ {t("Проверок со сбоями","Failed checks")} {errors}/{r.points.length}</strong>}
    {r.end > 0 && " · " + outcome(r.outcome)}
  </span>;
}
// The title-provider slot disables native double-click rename. Keep BB's
// title and place a portal before the adjacent thread actions menu.
function TitleStatus({threadId}: {threadId:string}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [target,setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const row = anchor.current?.closest("[data-thread-header-rows]");
    if (!row) return;
    const mount = document.createElement("span");
    mount.style.cssText = "display:inline-flex;flex:none;align-items:center;-webkit-app-region:no-drag";
    mount.dataset.pingTitle = "";
    function place() {
      let parent = row?.parentElement;
      while (parent && parent !== document.body) {
        if (parent.querySelectorAll("[data-thread-header-rows]").length !== 1) break;
        const title = parent.querySelector("div.relative.min-w-0:has(> .text-sm.font-normal.transition-colors)");
        const actions = title?.nextElementSibling === mount ? mount.nextElementSibling : title?.nextElementSibling;
        if (actions?.matches("span.flex.items-center")) {
          if (mount.nextSibling !== actions) actions.before(mount);
          setTarget(mount);
          return;
        }
        parent = parent.parentElement;
      }
      mount.remove();
      setTarget(null);
    }
    place();
    const observer = new MutationObserver(() => {
      if (!mount.isConnected || !mount.nextElementSibling?.matches('span.flex.items-center')) place();
    });
    observer.observe(mount.parentElement ?? row.parentElement ?? row,{childList:true,subtree:true});
    return () => { observer.disconnect(); mount.remove(); };
  },[threadId]);
  return <><span hidden ref={anchor}/><Heartbeat key={threadId} threadId={threadId} target={target}/></>;
}
const labels = {
  sending:["Отправка запроса","Sending request"], waiting:["Ожидание ответа","Waiting for response"],
  retry:["Переподключение","Reconnecting"], https:["Переход с WebSocket на HTTPS","Switching from WebSocket to HTTPS"],
  error:["Ошибка провайдера","Provider error"], warning:["Предупреждение провайдера","Provider warning"],
  command:["Выполнение команды","Running command"], read:["Чтение файла","Reading file"],
  search:["Поиск по проекту","Searching project"], thinking:["Модель обрабатывает запрос","Model processing"],
  writing:["Формирование ответа","Writing response"], edit:["Изменение файлов","Editing files"],
  web:["Поиск в интернете","Searching the web"], tool:["Вызов инструмента","Using tool"],
  unknown:["Нет данных о действии","Activity unavailable"]
};

// Hide only the native placeholder, never replace React-owned text nodes.
function LiveActivity({text}: {text:string}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [target,setTarget] = useState<HTMLElement|null>(null);
  useEffect(() => {
    const row = ref.current?.closest("[data-thread-header-rows]");
    let root = row?.parentElement;
    while (root && !root.querySelector("[data-thread-window]")) root = root.parentElement;
    if (!root || root.querySelectorAll("[data-thread-header-rows]").length !== 1) return;
    const pane = root.querySelector("[data-thread-window]");
    if (!pane) return;
    const mount = document.createElement("span");
    mount.style.cssText = "display:inline-flex;align-items:center;margin-inline:6px;font-size:13px";
    let label:HTMLElement|undefined;
    let previous = "";
    function restore() {
      if (label) label.style.display = previous;
      label = undefined;
      mount.remove();
    }
    function update() {
      if (label && label.isConnected && mount.isConnected && matches(label)) return;
      restore();
      label = Array.from(pane!.querySelectorAll<HTMLElement>(
        ".mt-4.flex.min-h-7.items-center.text-muted-foreground > span, [data-motion=shine]"
      )).reverse().find(el => matches(el) && el.getClientRects().length > 0 &&
        !el.closest("pre,code,[contenteditable=true],[aria-hidden=true]"));
      if (label) {
        previous = label.style.display;
        label.after(mount);
        label.style.display = "none";
      }
      setTarget(label ? mount : null);
    }
    function matches(el:HTMLElement) {
      return /^(Working|Работаю|В работе)(?:\.{3}|…)?$/i.test(el.textContent?.trim() ?? "");
    }
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; update(); });
    });
    observer.observe(pane,{subtree:true,characterData:true,childList:true});
    update();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); restore(); };
  },[]);
  const status = <span style={{fontSize:13,fontVariantNumeric:"tabular-nums",paddingInline:8}}>{text}</span>;
  return <><span hidden ref={ref}/>{target ? createPortal(status,target) : status}</>;
}
function Heartbeat({threadId,target}: {threadId:string,target:HTMLElement|null}) {
  const rpc = useRpc<typeof rpcContract>();
  const [sample, setSample] = useState<{data: Pulse | null, at:number}>();
  const [now, setNow] = useState(Date.now);
  const [failed, setFailed] = useState(false);
  const [started] = useState(Date.now);
  const sequence = useRef(0);
  const accepted = useRef(0);
  const refresh = useCallback(() => {
    const id = ++sequence.current;
    const sent = Date.now();
    rpc.call("pulse", {threadId}).then(data => {
      if (id <= accepted.current) return;
      accepted.current = id;
      setSample({data, at:sent});
      setNow(Date.now());
      setFailed(false);
    }, () => {
      if (sequence.current === id) setFailed(true);
    });
  }, [rpc, threadId]);
  useRealtime("ping-lifecycle", refresh);
  useEffect(() => {
    refresh();
    return () => { accepted.current = sequence.current; };
  }, [refresh]);
  const data = sample?.data;
  const watching = !sample || failed || (!!data && !data.end);
  useEffect(() => {
    if (!watching) return;
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(refresh, 3000);
    return () => { clearInterval(clock); clearInterval(poll); };
  }, [watching, refresh]);

  const age = Math.max(0, now - (sample?.at ?? started));
  const {t,sec,format,control,outcome} = useLocale();
  const warn = "#dc9027", ok = "#20ab88", bad = "#e25959";
  const elapsed = Math.floor(age/1000) + sec;
  let icon: keyof typeof paths = "activity";
  let color = "currentColor";
  let lines = [t("PING · Ожидание запроса","PING · Waiting for a request")];
  if (failed || (watching && age >= 8000)) {
    icon = "warning";
    color = bad;
    lines = [t("Нет ответа PING от BB","No PING response from BB"),
      t("Ожидание ","Waiting ")+elapsed];
  } else if (data) {
    const count = t("Проверок со сбоями ","Failed checks ")+data.errors+"/"+data.count;
    if (data.end) {
      const alert = data.errors || /Ошибка|Таймаут/.test(data.outcome);
      icon = alert ? "warning" : "done";
      color = alert ? warn : ok;
      lines = ["PING · "+outcome(data.outcome),count];
    } else {
      const quiet = Math.floor((data.silence+age)/1000);
      const stale = data.probeAge+age >= 10000;
      const issue = !stale && (data.main?.error || data.reference?.error);
      icon = issue ? "warning" : stale || quiet >= 60 ? "clock" : "activity";
      color = issue ? bad : icon === "clock" ? warn : ok;
      lines = [t("BB отвечает","BB is responding")+" · "+elapsed+t(" назад"," ago"),
        t("Без событий чата ","No chat events for ")+quiet+sec,
        ...(stale ? [t("Нет свежих данных TLS","No recent TLS data")] : []), count];
    }
    if (data.reference) {
      if (data.host) lines.push(data.host+" · "+format(data.main));
      lines.push(control+" · "+format(data.reference),
        t("Отдельная проверка TLS с сервера BB","Independent TLS check from the BB server"));
    }
  }
  const indicator = <Tip.Provider delayDuration={150}>
    <Indicator icon={icon} color={color} lines={lines}/>
  </Tip.Provider>;
  const live = data && !data.end;
  const activity = data?.activity;
  const [ru,en] = labels[activity?.kind as keyof typeof labels] ?? labels.waiting;
  const seconds = Math.floor(((activity?.age ?? data?.silence ?? 0)+age)/1000);
  const quiet = Math.floor(((data?.silence ?? 0)+age)/1000);
  const text = failed || age >= 8000 ? lines.join(" · ") :
    [t(ru,en),activity?.detail,seconds+sec,quiet>=60 && t("Без событий ","No events for ")+quiet+sec]
      .filter(Boolean).join(" · ");
  if (live) lines.unshift(text);
  return <>{target ? createPortal(indicator,target) : indicator}
    {live && <LiveActivity text={text}/>}</>;
}
function stats(samples: Sample[], {t,ms}:Locale) {
  const values = samples.flatMap(m => m && !m.error ? [m.ms] : []);
  const last = samples.at(-1);
  const timeouts = samples.filter(m => /^(timeout|ETIMEDOUT)$/.test(m?.error ?? "")).length;
  return <div>
    {values.length ? t("Среднее ","Average ") + Math.round(values.reduce((a,b)=>a+b,0)/values.length) +
      ms + t(" · Макс. "," · Max ") + Math.max(...values) + ms : t("Нет успешных замеров","No successful checks")}
    {t(" · Таймауты "," · Timeouts ") + timeouts + t(" · Прочие ошибки "," · Other errors ") + (samples.length-values.length-timeouts)}
    {last && !last.error && <div>{t("Последний замер, мс","Latest check, ms")} · DNS {last.dns} · TCP {last.tcp} · TLS {last.tls}</div>}
  </div>;
}
function Chart({points}: Pick<Run,"points">) {
  const {t,lang,format,control} = useLocale();
  const max = Math.max(100,...points.flatMap(p=>[p.main?.ms||0,p.reference.ms]));
  return <svg viewBox="0 0 600 90" style={{width:"100%",background:"rgba(128,128,128,.08)"}}>
    {(["main","reference"] as const).map((key,i) => points.map((p,j)=>{
      const m = p[key];
      if (!m) return null;
      const x = 5+590*(p.at-points[0].at)/Math.max(1,points.at(-1)!.at-points[0].at)+i*2;
      return <line key={key+j} x1={x} x2={x} y1={88} y2={86-82*m.ms/max}
        strokeWidth={2} stroke={m.error?"#e28b36":i?"#769df2":"#20ab88"}>
        <title>{[new Date(p.at).toLocaleTimeString(lang), i ? control : t("Провайдер","Provider"), format(m)].join(" · ")}</title>
      </line>;
    }))}
  </svg>;
}
function Page() {
  const {runs,error} = useReport();
  const locale = useLocale();
  const {lang,t,sec,control,format} = locale;
  return <div style={{height:"100%",overflow:"auto",padding:20,lineHeight:1.6,fontSize:13}}>
    <button type="button" aria-label={t("Switch to English","Переключить на русский")}
      onClick={() => {
        localStorage.setItem(languageKey, lang==="ru"?"en":"ru");
        window.dispatchEvent(new Event(languageKey));
      }} style={{float:"right",fontSize:12,cursor:"pointer",padding:"3px 8px",border:"1px solid #8886",borderRadius:6}}>
      {lang==="ru"?"EN":"RU"}
    </button>
    <h1 style={{fontSize:20,fontWeight:600}}>PING · {t("Диагностика сети","Network diagnostics")}</h1>
    <p>{t("Проверки TLS с сервера BB каждые 2 с во время работы агента. Таймаут 5 с. Сбой проверки сам по себе не доказывает сбой запроса модели.","BB checks TLS every 2 seconds while the agent is active. Checks time out after 5 seconds. A failed check does not confirm that the model request failed.")}</p>
    {error ? t("Не удалось получить данные PING","Could not load PING data") : !runs.length && t("Ожидаю активности чата…","Waiting for chat activity…")}
    {runs.map((r,i)=><details key={r.id+r.start} open={i===0 || !r.end}
      style={{paddingBlock:14,borderBottom:"1px solid #8884"}}>
      <summary style={{cursor:"pointer"}}>{new Date(r.start).toLocaleString(lang)} · {r.provider} · {summary(r,locale)}</summary>
      <p>{r.id} · {r.end ? ((r.end-r.start)/1000).toFixed(1)+sec : t("В работе","Active")} · {t("Замеров","Checks")} {r.points.length}</p>
      <Chart points={r.points}/>
      <b style={{color:"#20ab88"}}>{r.host || t("Для этого провайдера доступен только контроль","Only the control check is available for this provider")}</b>
      {r.host && stats(r.points.map(p=>p.main),locale)}
      <b style={{color:"#769df2"}}>{control} · www.microsoft.com</b>
      {stats(r.points.map(p=>p.reference),locale)}
      {r.points.filter(p=>p.main?.error || p.reference.error).map(p=>
        <div key={p.at}>{new Date(p.at).toLocaleTimeString(lang)} · {format(p.main)} / {format(p.reference)}</div>)}
    </details>)}
  </div>;
}
export default definePluginApp(app => {
  app.slots.navPanel({id:"network",title:"PING",icon:"Activity",path:"network",component:Page});
  app.slots.experimental_threadHeaderRow({id:"ping",component:TitleStatus});
});

