"use strict";
const $ = id => document.getElementById(id);
const historyRange = $("range");
const savedRange = localStorage.getItem("stackpilot-history-range");
if (Array.from(historyRange.options).some(option => option.value === savedRange)) historyRange.value = savedRange;
const paths = {
  Overview:'<path d="M3 10 12 3l9 7v11h-6v-7H9v7H3z"/>',
  Stacks:'<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7h1m-1 9h1m7-9h3m-3 9h3"/>',
  Workloads:'<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10"/>',
  "AI Assistant":'<path d="M12 2c1 6 4 9 10 10-6 1-9 4-10 10-1-6-4-9-10-10 6-1 9-4 10-10Z"/>',
  Analytics:'<path d="M4 20v-6m5 6V7m5 13V4m5 16V10"/>',
  Energy:'<path d="m13 2-9 12h7l-1 8 10-12h-7z"/>',
  Alerts:'<path d="M18 8a6 6 0 0 0-12 0c0 8-3 8-3 10h18c0-2-3-2-3-10m-9 12a3 3 0 0 0 6 0"/>',
  Settings:'<circle cx="12" cy="12" r="4"/><path d="M10 2h4l1 3 3 1 3 3-1 3 1 3-3 3-3 1-1 3h-4l-1-3-3-1-3-3 1-3-1-3 3-3 3-1z"/>',
  Temp:'<path d="M10 14V5a2 2 0 0 1 4 0v9a5 5 0 1 1-4 0Zm2 2v3"/>'
};
const colors = ["#ffa454","#ceb0ff","#91cfff","#deaaff","#d6c1ae","#ffb65c","#ffc3a0","#ded1c2"];
const icon = (name,color="currentColor") => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const escapeHtml = value => String(value ?? "N/A").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const measurementFormats=new Map();
function fmt(n,digits=0){
  if(!Number.isFinite(n)) return "N/A";
  if(!measurementFormats.has(digits)) measurementFormats.set(digits,new Intl.NumberFormat(undefined,{
    minimumFractionDigits:digits,maximumFractionDigits:digits,
  }));
  return measurementFormats.get(digits).format(n);
}
const unit = (n,s,d=0) => Number.isFinite(n) ? fmt(n,d) + (s==="%"?"\u202f%":s) : "N/A";
function bytes(value, suffix="") {
  if(!Number.isFinite(value)) return null;
  const scale=Math.min(3,Math.max(0,Math.floor(Math.log2(Math.max(1,value))/10)));
  return `${fmt(value/1024**scale,scale?1:0)} ${["B","KiB","MiB","GiB"][scale]}${suffix}`;
}
const gib = value => Number.isFinite(value)?value/1024:null;
const navigation = {
  Devices:["Overview",colors[0]],
  "Device capacity":["Workloads",colors[2]],
  "AMD Demo":["Energy","#ff876d"],
  History:["Analytics",colors[4]],
  Alerts:["Alerts",colors[6]],
  Settings:["Settings",colors[7]]
};
const deviceNames = new Map([
  ["AMD Ryzen Laptop","Ryzen Laptop"],
  ["AMD Radeon Desktop","Radeon Desktop"],
  ["AMD Radeon Workstation","Radeon Workstation"]
]);
const deviceName = name => deviceNames.get(name) ?? name;
let page="Devices", real=[], detailId=null;
let activity=null, activityPending=false, nextActivity=0;
let simulationTasks=[], readingsLoaded=false;
const pendingTasks=new Set(), taskErrors=new Map();
const testTokens=480;
let distributedGroup=null, distributedPending=false, distributedError="";
const joinedDevices=new Map();
let model=localStorage.getItem("stackpilot-model") || "Qwen3.5-4B-GGUF";
let theme=localStorage.getItem("stackpilot-theme") || "dark";
let connectionError=false;
let analyticsData=null, analyticsRange=null, analyticsError=false, analyticsRequest=0;
let historyDevice=null, historyMetric="cpu";
document.body.classList.toggle("light",theme==="light");

const metricLabels = {
  cpu:["CPU load","%"], ram:["RAM used","%"], gpu:["Primary GPU load","%"],
  vram:["Primary VRAM used","%"], temperature:["Max GPU temperature"," °C"]
};
const clock = new Intl.DateTimeFormat(undefined,{hour:"2-digit",minute:"2-digit"});
const datedClock = new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
const dateTime = new Intl.DateTimeFormat(undefined,{dateStyle:"short",timeStyle:"medium"});
const number = new Intl.NumberFormat();

function analyticsChart(stats, report, label, suffix, threshold){
  const temperature=suffix===" °C";
  const low=temperature?Math.min(0,stats.peak,...stats.buckets.map(([,average])=>average),threshold):0;
  const high=Math.max(100,stats.peak,threshold);
  const start=new Date(report.start*1000), end=new Date(report.end*1000);
  const axis=start.toDateString()===end.toDateString()?clock:datedClock;
  const y=value=>40-(value-low)/(high-low)*40;
  const width=100/report.bucket_count;
  const bars=stats.buckets.map(([index,average])=>{
    const height=Math.max(.65,40-y(average));
    return `<rect x="${index*width}" y="${40-height}" width="${width*.85}" height="${height}"/>`;
  }).join("");
  return `<div class="analytics-plot">
    <div class="analytics-scale" aria-hidden="true"><span>${unit(high,suffix)}</span><span>${unit(low,suffix)}</span></div>
    <div><svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img"
      aria-label="${label}, average per time bucket. Gaps indicate missing readings.">
      ${bars}<line x1="0" x2="100" y1="${y(threshold)}" y2="${y(threshold)}"/>
    </svg><div class="analytics-axis"><time datetime="${start.toISOString()}" title="${dateTime.format(start)}">${axis.format(start)}</time>
      <time datetime="${end.toISOString()}" title="${dateTime.format(end)}">${axis.format(end)}</time></div></div>
  </div>`;
}

function analyticsMetric(metric, stats, report){
  const [label,suffix]=metricLabels[metric], threshold=report.thresholds[metric];
  const highShare=100*stats.high_samples/stats.samples;
  return `<div class="analytics-metric">
    <h4>${label}</h4><dl class="analytics-values">
      <div><dt>Average</dt><dd>${unit(stats.average,suffix,1)}</dd></div>
      <div><dt>Peak</dt><dd>${unit(stats.peak,suffix,1)}</dd></div>
      <div><dt>At or above ${number.format(threshold)+suffix}</dt><dd>${unit(highShare,"%",1)}</dd></div>
    </dl>${analyticsChart(stats,report,label,suffix,threshold)}
    <p class="analytics-count">${number.format(stats.high_samples)} of ${number.format(stats.samples)} readings at or above threshold</p>
  </div>`;
}

function renderAnalytics(){
  if(analyticsError) return '<div class="surface empty">Could not load history. Retrying automatically…</div>';
  if(!analyticsData || analyticsRange!==$("range").value) return '<div class="surface empty">Loading recorded readings…</div>';
  const devices=analyticsData.devices;
  const selected=devices.find(device=>historyDevice===historyKey(device)) ?? devices[0];
  if(!selected) return '<div class="surface empty">No device readings recorded in this range.</div>';
  const metrics=Object.keys(metricLabels).filter(metric=>selected.metrics[metric]);
  const metric=metrics.includes(historyMetric)?historyMetric:metrics[0];
  const group=(label,simulated)=>{
    const options=devices.filter(device=>device.simulated===simulated);
    if(!options.length) return "";
    return `<optgroup label="${label}">${options.map(device=>`<option value="${escapeHtml(historyKey(device))}" ${device===selected?"selected":""}>${escapeHtml(deviceName(device.name))}</option>`).join("")}</optgroup>`;
  };
  const missing=Object.keys(metricLabels).filter(key=>!selected.metrics[key]).map(key=>metricLabels[key][0]);
  return `<article class="surface analytics-device">
    <div class="settings">
      <label>Device <select id="history-device">${group("Measured hardware",false)}${group("Simulated agents",true)}</select></label>
      ${metrics.length?`<label>Metric <select id="history-metric">${metrics.map(key=>`<option value="${key}" ${key===metric?"selected":""}>${metricLabels[key][0]}</option>`).join("")}</select></label>`:""}
    </div>
    <p>${selected.simulated?"Simulated agent":"Measured hardware"} · Last reading ${dateTime.format(selected.last_seen*1000)}</p>
    ${metric?analyticsMetric(metric,selected.metrics[metric],analyticsData):""}
    ${metric?'<p class="analytics-key">Bars show average readings. The dashed line marks the threshold.</p>':""}
    ${missing.length?`<p>No readings in this range for ${missing.join(", ")}.</p>`:""}
  </article>`;
}

function historyKey(device){
  return JSON.stringify([device.id,device.simulated]);
}

async function refreshAnalytics(){
  const minutes=$("range").value, request=++analyticsRequest;
  try{
    const reply=await fetch(`/api/analytics?minutes=${encodeURIComponent(minutes)}`,{cache:"no-store"});
    if(!reply.ok) throw Error();
    const report=await reply.json();
    if(request!==analyticsRequest || minutes!==$("range").value) return;
    analyticsData=report;
    analyticsRange=minutes;
    analyticsError=false;
  }catch{
    if(request===analyticsRequest) analyticsError=true;
  }
}


async function insightsApi(path, body){
  const options=body===undefined?{cache:"no-store"}:{
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)
  };
  const response=await fetch(`/api/insights${path}`,options);
  const data=await response.json();
  if(!response.ok) throw new Error(typeof data.detail==="string"?data.detail:"Request failed.");
  return data;
}

const duration=value=>value>=60?unit(value/60," min",1):unit(value," s",1);
const timeRange=(start,end)=>`${dateTime.format(start*1000)} – ${dateTime.format(end*1000)}`;
let reportRequest=0, recommendationRequest=0, summaryPeriodVersion=0;

async function loadInsights(){
  const request=++reportRequest, minutes=Number($("insights-period").value);
  $("insights-report").textContent="Reading telemetry and job history…";
  try{
    const report=await insightsApi(`?minutes=${minutes}`);
    if(request!==reportRequest) return;
    const findings=(simulated)=>report.findings.filter(row=>row.simulated===simulated).map(row=>{
      const [metric,suffix]=metricLabels[row.metric];
      return `<li><strong>${escapeHtml(deviceName(row.name))} · ${metric}</strong> at or above ${unit(row.threshold,suffix)} for
        ${duration(row.seconds)} of ${duration(row.observed_seconds)} covered · ${row.episodes} ${row.episodes===1?"episode":"episodes"} · longest ${duration(row.longest)}</li>`;
    }).join("");
    const measured=findings(false), simulated=findings(true);
    const runs=report.runs.map(run=>`<li>${escapeHtml(deviceName(run.name))} · ${escapeHtml(run.model)} · ${run.kind==="benchmark"?"Text benchmark":"Assistant"}
      · ${run.succeeded} succeeded · ${run.failed} failed${run.median_seconds===null?"":` · median ${duration(run.median_seconds)}`}</li>`).join("");
    const coverage=report.measured_samples
      ?`${number.format(report.measured_samples)} measured readings · ${timeRange(report.first_reading,report.last_reading)}`
      :"No measured device readings in this period.";
    const measuredList=measured?`<ul>${measured}</ul>`:"<p>No sustained threshold crossings in the available hardware readings.</p>";
    $("insights-report").innerHTML=`<p>${timeRange(report.start,report.end)}</p><p>${coverage}</p>
      <h3>Potential bottlenecks</h3>${measuredList}
      <p>Episodes require ${report.minimum_episode_seconds} consecutive seconds at or above the threshold. Gaps in telemetry break an episode.</p>
      ${simulated?`<details><summary>Simulated device findings</summary><ul>${simulated}</ul></details>`:""}
      <h3>Measured jobs</h3>${runs?`<ul>${runs}</ul>`:"<p>No benchmark or assistant runs recorded in this period.</p>"}`;
  }catch(error){
    if(request===reportRequest) $("insights-report").textContent=`Could not load the report. ${error.message}`;
  }
}

async function loadRecommendations(){
  const request=++recommendationRequest, workload=$("insights-workload").value;
  $("insights-candidates").textContent="Checking online devices and installed models…";
  $("benchmark-form").hidden=true;
  try{
    const result=await insightsApi(`/recommendations?workload=${workload}`);
    if(request!==recommendationRequest) return;
    const candidates=result.candidates.map((row,index)=>{
      const load=[["CPU",row.cpu],["RAM",row.ram],["GPU",row.gpu]].filter(([,value])=>Number.isFinite(value))
        .map(([label,value])=>`${label} ${unit(value,"%")}`).join(" · ");
      const benchmark=row.benchmark?.median_seconds!=null
        ?`median ${duration(row.benchmark.median_seconds)} from ${row.benchmark.succeeded} text runs`
        :"No matching successful benchmark";
      return `<li><strong>${index===0?"Recommended · ":""}${escapeHtml(deviceName(row.name))} · ${escapeHtml(row.model)}</strong>
        ${load?` · ${load}`:""} · ${benchmark}${row.benchmark?.failed?` · ${row.benchmark.failed} failed`:""}</li>`;
    }).join("");
    $("insights-candidates").innerHTML=candidates
      ?`<ol>${candidates}</ol><p>Uses current load and up to ${result.history_days} days of benchmark results. Confirm model quality and memory needs for your task.</p>`
      :"<p>No online device reported an installed model for this task. Start Lemonade on a connected device and refresh.</p>";
    const select=$("benchmark-model"), selected=select.value;
    select.replaceChildren(...result.local_models.map(name=>new Option(name,name)));
    if(result.local_models.includes(selected)) select.value=selected;
    $("benchmark-form").hidden=workload!=="text" || !result.local_models.length;
  }catch(error){
    if(request===recommendationRequest) $("insights-candidates").textContent=`Could not load recommendations. ${error.message}`;
  }
}

$("insights-refresh").addEventListener("click",loadInsights);
$("insights-period").addEventListener("change",()=>{
  summaryPeriodVersion++;
  $("insights-summary").textContent="";
  loadInsights();
});
$("insights-recommend").addEventListener("click",loadRecommendations);
$("insights-workload").addEventListener("change",loadRecommendations);
$("insights-summarize").addEventListener("click",async ()=>{
  const button=$("insights-summarize"), output=$("insights-summary"), minutes=$("insights-period").value;
  const version=summaryPeriodVersion;
  button.disabled=true;
  output.textContent="Generating summary with the local assistant…";
  try{
    const result=await insightsApi("/summary",{minutes:Number(minutes),model});
    if(version!==summaryPeriodVersion) return;
    const heading=document.createElement("h3"), text=document.createElement("p"), source=document.createElement("p");
    heading.textContent=minutes==="10080"?"Weekly summary":"15-minute summary";
    source.textContent=`${result.engine} · ${timeRange(result.start,result.end)}`;
    text.textContent=result.answer;
    output.replaceChildren(heading,source,text);
  }catch(error){
    if(version===summaryPeriodVersion) output.textContent=error.message;
  }finally{button.disabled=false;}
});
$("benchmark-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector("button"), status=$("benchmark-status");
  if(button.disabled) return;
  button.disabled=true;
  status.textContent="Running the fixed text prompt on the controller…";
  try{
    const run=await insightsApi("/benchmark",{model:$("benchmark-model").value});
    status.textContent=`${run.model} ${run.success?"finished":"failed"} in ${duration(run.elapsed)}. Run recorded.`;
    await Promise.all([loadInsights(),loadRecommendations()]);
  }catch(error){status.textContent=error.message;}
  finally{button.disabled=false;}
});

function gauge(label,value){
  const end=Number.isFinite(value)?Math.max(0,Math.min(100,value)):0;
  return `<div class="gauge"><div class="dial"><svg viewBox="0 0 50 50" aria-hidden="true"><path d="M9 39a21 21 0 1 1 32 0" fill="none" stroke="#958e8458" stroke-width="5" stroke-linecap="round"/>${end>0?`<path d="M9 39a21 21 0 1 1 32 0" fill="none" stroke="#ed923f" stroke-width="5" stroke-linecap="round" pathLength="100" stroke-dasharray="${end} 100"/>`:""}</svg><b>${unit(value,"%")}</b></div>${label}</div>`;
}
function memory(label,used,total){
  if(!Number.isFinite(used) || !Number.isFinite(total) || total<=0) return "";
  const percent=used/total*100;
  return `<div class="mem"><span><b>${label}</b><span>${fmt(Math.max(0,total-used),1)} of ${fmt(total,1)} GiB free</span></span><div class="bar" title="${unit(percent,"%")} used"><i style="width:${Math.max(0,Math.min(100,percent))}%"></i></div></div>`;
}
function nodeCard(node){
  const gauges=[["CPU","cpu"],["GPU","gpu"],["NPU","npu"]]
    .filter(([,key])=>Number.isFinite(node[key])).map(([label,key])=>
      `<div class="node-gauge">${gauge(label,node[key])}${liveTrend(node,key,"pp")}</div>`).join("");
  const id=escapeHtml(node.id), name=escapeHtml(deviceName(node.name));
  const status=node.online?(joinedDevices.get(node.id)>Date.now()?"Just connected":"Online"):"Offline";
  const task=node.simulation?simulationState(node):null;
  return `<article class="node telemetry-node" aria-label="${name}">
    <div class="node-identity">
      <button type="button" class="name device-detail" data-device="${id}" aria-label="Details for ${name}">${icon("Stacks","#ffba71")}<span><b title="${escapeHtml(node.name)}">${name}</b><span class="online ${node.online?"":"offline"}"><i class="dot"></i>${status}</span>${node.simulation?'<small class="node-kind">Simulated</small>':""}</span></button>
      <div class="device-actions">
        ${node.online && node.warning?`<span class="hot">${escapeHtml(node.warning)}</span>`:""}
        ${task?`<button type="button" class="control node-test" data-run-task="${id}" aria-label="Run simulated task on ${name}" ${task.disabled?"disabled":""}><span aria-hidden="true">▷</span> Run test</button>${task.label?`<small>${escapeHtml(task.label)}</small>`:""}`:""}
      </div>
    </div>
    <div class="node-load"><div class="gauges">${gauges}</div>
      ${memory("RAM",node.ram_used,node.ram_total)}${memory("VRAM",gib(node.vram_used),gib(node.vram_total))}
    </div>
    ${renderLiveChart(node)}${liveNodeMetrics(node)}
  </article>`;
}

function render(){
  const nodes=real;
  const warnings=nodes.filter(n=>n.warning || !n.online);
  $("title").textContent=page;
  $("history-range").hidden=page!=="History";
  $("insights").hidden=page!=="History";
  $("status").textContent=connectionError?"Controller disconnected":"Local controller";
  $("amd-demo").hidden=page!=="AMD Demo";
  if(page==="AMD Demo") syncAmdWorkers();
  $("demo-open").hidden=page==="AMD Demo";
  $("content").hidden=page==="AMD Demo";
  renderMarkup("nav",Object.entries(navigation).map(([name,[symbol,color]])=>`<button class="nav-button" data-page="${name}" title="${name}" aria-label="${name}" ${name===page?'aria-current="page"':""}>${icon(symbol,color)}<span>${name}</span></button>`).join(""));
  $("summary").hidden=page!=="Devices";
  $("activity").hidden=page!=="Devices";
  if(page==="Devices") renderActivity();
  if(page==="Devices") renderMarkup("summary",liveSummary(nodes,warnings));
  let html="";
  if (page==="Devices") html=nodes.length?`<div class="nodes">${nodes.map(nodeCard).join("")}</div>`:'<div class="surface empty">Waiting for devices…</div>';
  if (page==="Device capacity") html=renderCapacity();
  if (page==="History") html=renderAnalytics();
  if (page==="Alerts") html=warnings.map(n=>`<div class="surface"><strong>${escapeHtml(deviceName(n.name))}</strong>${n.simulation?' <small class="node-kind">Simulated</small>':""}<p>${escapeHtml(n.online?n.warning:"Device offline")}</p></div>`).join("") || '<div class="surface">No active alerts</div>';
  if (page==="Settings") html=`<div class="surface settings"><label>Theme <select id="theme"><option value="dark">Dark</option><option value="light">Light</option></select></label><label>Assistant model <select id="model">${["Qwen3.5-4B-GGUF","Qwen3.5-2B-GGUF","Qwen3.5-2B-Text-GGUF"].map(m=>`<option>${m}</option>`).join("")}</select></label></div>`;
  renderMarkup("content",html);
  if (page==="Settings"){ $("theme").value=theme; $("model").value=model; }
  if(detailId){const node=nodes.find(n=>n.id===detailId);if(node) renderDetails(node);}
}
const lastMarkup=new Map();
function renderMarkup(id,html){
  if(lastMarkup.get(id)===html) return;
  $(id).innerHTML=html;
  lastMarkup.set(id,html);
}

function renderCapacity(){
  if(!real.length) return `<div class="surface">${connectionError?"Controller disconnected.":"Waiting for connected devices…"}</div>`;
  return real.map(node=>{
    const name=escapeHtml(deviceName(node.name));
    const badge=node.simulation?' <small class="node-kind">Simulated</small>':"";
    const heading=`<h2>${name}${badge}</h2>`;
    if(!node.online) return `<article class="surface">${heading}<p>Offline</p></article>`;
    const gpus=(node.gpus||[]).map(gpu=>{
      const gpuLoad=Number.isFinite(gpu.gpu)?` · ${unit(gpu.gpu,"% load")}`:"";
      return `<li><strong>${escapeHtml(gpu.model)}</strong>${gpuLoad}${memory("VRAM",gib(gpu.vram_used),gib(gpu.vram_total)) || '<small>VRAM readings unavailable</small>'}</li>`;
    }).join("");
    const models=(node.models||[]).map(model=>escapeHtml(model.id)).join(", ");
    return `<article class="surface">${heading}${node.warning?`<p class="hot">${escapeHtml(node.warning)}</p>`:""}
      ${Number.isFinite(node.cpu)?`<p>CPU load <strong>${unit(node.cpu,"%")}</strong></p>`:""}
      ${memory("System RAM",node.ram_used,node.ram_total)}
      ${gpus?`<ul class="capacity-gpus">${gpus}</ul>`:"<p>No GPU telemetry from this device</p>"}
      ${models?`<p>Available models · ${models}</p>`:""}</article>`;
  }).join("")+distributedPanel();
}

function renderActivity(){
  if(!activity){
    renderMarkup("activity-values",`<p>${activity===false?"Could not load activity. Retrying automatically…":"Loading measured activity…"}</p>`);
    return;
  }
  const valid = key => activity.map(row=>row[key]).filter(Number.isFinite);
  const sum = values => values.reduce((total,value)=>total+value,0);
  const energy = value => value>0 && value<0.01?"< 0.01 Wh":`${number.format(Math.round(value*100)/100)} Wh`;
  const powerText = key => {
    const values=valid(key);
    return values.length?`${energy(sum(values))} <small>Observed on ${values.length} ${values.length===1?"device":"devices"}</small>`:"No readings";
  };
  const tokens=valid("total_tokens"), reports=sum(valid("token_reports")), runs=sum(valid("runs"));
  const tokenText=tokens.length?number.format(sum(tokens)):"No reports";
  const identity = (id,name) => JSON.stringify([id,name]);
  const hardware=new Map(real.filter(node=>!node.simulation).map(node=>[identity(node.id,node.name),node]));
  const rows=new Map(activity.map(row=>[identity(row.device,row.name),row]));
  for(const [key,node] of hardware){
    if(!rows.has(key)) rows.set(key,{device:node.id,name:node.name});
  }
  const table=rows.size?`<div class="activity-table"><table><caption class="sr">Measured performance by device</caption>
    <thead><tr><th scope="col">Device</th><th scope="col">Live load</th><th scope="col">Successful runs</th><th scope="col">Reported tokens</th><th scope="col">Benchmark output rate</th></tr></thead>
    <tbody>${Array.from(rows.values(),row=>{
      const node=hardware.get(identity(row.device,row.name));
      const load=node?.online?[["CPU",node.cpu],["RAM",node.ram]].filter(([,value])=>Number.isFinite(value))
        .map(([label,value])=>`${label} ${unit(value,"%")}`).join(" · "):"";
      return `<tr><th scope="row">${escapeHtml(deviceName(row.name))}</th><td>${load || "—"}</td>
      <td>${row.runs?`${row.succeeded} / ${row.runs}`:"—"}</td>
      <td>${Number.isFinite(row.total_tokens)?number.format(row.total_tokens):"—"}</td>
      <td>${Number.isFinite(row.benchmark_tokens_per_second)?`${unit(row.benchmark_tokens_per_second," tok/s",1)} <small>(${row.benchmarks_with_rate} runs)</small>`:"—"}</td></tr>`;
    }).join("")}</tbody></table></div>`:'<p>Waiting for device readings.</p>';
  renderMarkup("activity-values",`<dl class="activity-metrics">
    <div><dt>Whole-system energy</dt><dd>${powerText("system_wh")}</dd></div>
    <div><dt>GPU board energy</dt><dd>${powerText("gpu_wh")}</dd></div>
    <div><dt>Tokens used</dt><dd>${tokenText}<small>${reports} of ${runs} runs reported tokens</small></dd></div>
    </dl>${table}`);
}

async function refreshActivity(){
  if(activityPending || Date.now()<nextActivity) return;
  activityPending=true;
  nextActivity=Date.now()+15000;
  try{
    const response=await fetch("/api/activity",{cache:"no-store"});
    if(!response.ok) throw Error();
    activity=await response.json();
  }catch{activity=false;}
  finally{activityPending=false;renderActivity();}
}
function renderDetails(node){
  const reading = (value,suffix="",digits=0) => Number.isFinite(value)?unit(value,suffix,digits):null;
  const rows=[
    ["Status",node.online?"Online":"Offline · last reported readings"],
    ["CPU load",reading(node.cpu,"%")],
    ["RAM",Number.isFinite(node.ram_used) && Number.isFinite(node.ram_total)?`${unit(node.ram_used," GiB",1)} used of ${unit(node.ram_total," GiB",1)}`:null],
    ["GPU temperature",reading(node.temperature," °C")],
    ["Whole-system power",reading(node.watts," W",1)]
  ];
  const technical=[
    ["Last reading",Number.isFinite(node.seen)?new Date(node.seen*1000).toLocaleTimeString():null],
    ["Operating system",node.os],["IP address",node.ip],["Processor",node.cpu_model],
    ["Logical CPUs",reading(node.cpu_logical)],["CPU clock",node.os?.startsWith("macOS")?null:reading(node.cpu_clock," MHz")],
    ["Disk used",reading(node.disk,"%")],["Disk capacity",bytes(node.disk_total_bytes)],["Free disk space",bytes(node.disk_free_bytes)],
    ["Uptime",Number.isFinite(node.uptime)?reading(node.uptime/3600," h",1):null],
    ["Network sent (total)",bytes(node.network_sent)],["Network received (total)",bytes(node.network_received)],
    ["Network send rate",node.online?bytes(node.tx_bytes_per_second,"/s"):null],
    ["Network receive rate",node.online?bytes(node.rx_bytes_per_second,"/s"):null],
    ["NPU usage",reading(node.npu,"%")],["Active model",node.active_model]
  ];
  if(node.simulation) technical.push(["Device profile",node.simulation.profile],
    ["Simulated throughput",reading(node.simulation.tokens_per_second," tok/s")]);
  const details = items=>{
    const available=items.filter(([,value])=>value!=null && value!=="");
    return available.length?`<dl>${available.map(([key,value])=>`<dt>${key}</dt><dd>${escapeHtml(value)}</dd>`).join("")}</dl>`:"";
  };
  const gpuDetails=(node.gpus||[]).map((gpu,i)=>`<h3>GPU ${i+1} · ${escapeHtml(gpu.model)}</h3>${details([
    ["Utilization",reading(gpu.gpu,"%")],["VRAM used",reading(gib(gpu.vram_used)," GiB",1)],
    ["VRAM capacity",reading(gib(gpu.vram_total)," GiB",1)],["Temperature",reading(gpu.temperature," °C")],
    ["Board power",reading(gpu.gpu_watts," W",1)],["Clock",reading(gpu.clock," MHz")],["Fan",reading(gpu.fan,"%")]
  ])}`).join("");
  $("detail-title").textContent=deviceName(node.name);
  renderMarkup("detail-body",details(rows)+gpuDetails);
  const technicalMarkup=details(technical);
  $("technical-details").hidden=!technicalMarkup;
  renderMarkup("technical-readings",technicalMarkup);
  renderSimulationControls(node);
}
const taskLabels={queued:"Queued",running:"Running",completed:"Completed"};
function simulationState(node){
  const task=simulationTasks.find(task=>task.device_id===node.id);
  const pending=pendingTasks.has(node.id);
  const label=!node.online?"Device offline":taskErrors.get(node.id) || (pending?"Starting…":task?taskLabels[task.state]:"");
  return {label,disabled:pending || !node.online || Boolean(task && task.state!=="completed")};
}

function renderSimulationControls(node){
  $("simulation-controls").hidden=!node.simulation;
  if(!node.simulation) return;
  const status=simulationState(node);
  $("simulation-run").disabled=status.disabled;
  const state=status.label || "Ready";
  if($("simulation-status").textContent!==state) $("simulation-status").textContent=state;
}

function distributedPanel(){
  const simulated=real.filter(node=>node.simulation);
  if(!simulated.length) return "";
  const busy=id=>simulationTasks.some(task=>task.device_id===id && task.state!=="completed");
  const free=simulated.filter(node=>node.online && !busy(node.id));
  const groupId=distributedGroup || simulationTasks.findLast(task=>task.group)?.group;
  const jobs=simulationTasks.filter(task=>task.group && task.group===groupId);
  const running=jobs.filter(job=>job.state!=="completed").length;
  const state=distributedError || (running?`Task running on ${running} devices`:free.length<2?"Needs at least two free simulated devices":"Ready");
  const name=id=>deviceName(real.find(node=>node.id===id)?.name || "Unknown device");
  return `<div class="surface"><h2>Distributed test task</h2><p>Send one 960-token task to every free simulated device. Each device receives a share in proportion to its simulated throughput. Hardware, timing and token counts are synthetic.</p><button id="distributed-run" class="control" type="button" ${distributedPending || free.length<2?"disabled":""}>Send task to ${free.length} devices</button><p role="status">${escapeHtml(state)}</p>${jobs.length?`<dl>${jobs.map(job=>`<dt>${escapeHtml(name(job.device_id))}</dt><dd>${job.tokens} of ${job.group_tokens} tokens · ${escapeHtml(job.state)}</dd>`).join("")}</dl>`:""}</div>`;
}
async function runDistributedTask(){
  if(distributedPending) return;
  distributedPending=true;
  distributedError="";
  render();
  try{
    const response=await fetch("/api/simulation/tasks/distributed",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({tokens:960})});
    const result=await response.json();
    if(!response.ok) throw new Error(typeof result.detail==="string"?result.detail:"Could not start the distributed task.");
    distributedGroup=result.id;
    const targets=new Set(result.jobs.map(job=>job.device_id));
    simulationTasks=[...simulationTasks.filter(task=>!targets.has(task.device_id)),...result.jobs];
  }catch(error){
    distributedError=error.message;
  }finally{
    distributedPending=false;
    render();
    $("distributed-run")?.focus({preventScroll:true});
  }
}
async function runSimulation(id){
  const node=real.find(node=>node.id===id);
  if(!node?.simulation || simulationState(node).disabled) return;
  pendingTasks.add(id);
  taskErrors.delete(id);
  render();
  try{
    const response=await fetch("/api/simulation/tasks",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({device_id:id,tokens:testTokens})});
    const task=await response.json();
    if(!response.ok) throw new Error(typeof task.detail==="string"?task.detail:"Could not start the test task.");
    simulationTasks=[...simulationTasks.filter(item=>item.device_id!==id),task];
  }catch(error){
    taskErrors.set(id,error.message);
  }finally{
    pendingTasks.delete(id);
    render();
  }
}
$("simulation-run").addEventListener("click",()=>runSimulation(detailId));
async function refresh(){
  const analyticsUpdate=page==="History"?refreshAnalytics():null;
  try{
    const response=await fetch("/api/devices");
    if(!response.ok) throw Error();
    const readings=await response.json();
    const previouslyOnline=new Set(real.filter(node=>node.online).map(node=>node.id));
    for(const node of readings){
      if(node.simulation && node.online && !previouslyOnline.has(node.id) && (readingsLoaded || node.uptime<15)) {
        joinedDevices.set(node.id, Date.now()+15000);
      }
    }
    real=readings;
    readingsLoaded=true;
    await updateLiveReadings(readings,page==="Devices");
    if(real.some(node=>node.simulation)){
      try{
        const previous=simulationTasks;
        const tasks=await fetch("/api/simulation/tasks");
        if(tasks.ok){
          const current=await tasks.json();
          if(simulationTasks===previous) simulationTasks=current;
        }
      }catch{ /* Keep the last known task state when polling is interrupted. */ }
    }
    connectionError=false;
  }catch{connectionError=true;}
  if(page==="Devices") refreshActivity();
  await analyticsUpdate;
  const active=document.activeElement;
  const editingHistory=page==="History" && ["history-device","history-metric"].includes(active?.id);
  if(!editingHistory && (page!=="Settings" || !$("theme"))) {
    const focusedDevice=active?.dataset.device;
    const focusedTask=active?.dataset.runTask;
    const focusedPage=active?.dataset.page;
    const focusedDistributed=active?.id==="distributed-run";
    render();
    if(focusedDistributed) $("distributed-run")?.focus({preventScroll:true});
    if(focusedDevice) $("content").querySelector(`[data-device="${CSS.escape(focusedDevice)}"]`)?.focus({preventScroll:true});
    if(focusedTask) $("content").querySelector(`[data-run-task="${CSS.escape(focusedTask)}"]`)?.focus({preventScroll:true});
    if(focusedPage && !active.isConnected) $("nav").querySelector(`[data-page="${CSS.escape(focusedPage)}"]`)?.focus({preventScroll:true});
  }
  else $("status").textContent=connectionError?"Controller disconnected":"Local controller";
}
function navigate(event){
  const button=event.target.closest("[data-page]");
  if(!button) return;
  page=button.dataset.page;
  render();
  $("nav").querySelector('[aria-current="page"]').focus();
  if(page==="History" || page==="Devices") refresh();
  if(page==="AMD Demo") loadAmdDemo();
  if(page==="History"){
    if(!$("insights-report").textContent) loadInsights();
    if(!$("insights-candidates").textContent) loadRecommendations();
  }
}
$("nav").addEventListener("click",navigate);
$("summary").addEventListener("click",navigate);
$("demo-open").addEventListener("click",navigate);
$("demo-history").addEventListener("click",navigate);
$("content").addEventListener("click",event=>{
  const runButton=event.target.closest("[data-run-task]");
  if(runButton){runSimulation(runButton.dataset.runTask);return;}
  if(event.target.closest("#distributed-run")){runDistributedTask();return;}
  const button=event.target.closest("[data-device]");
  if(!button)return;
  detailId=button.dataset.device;
  const node=real.find(n=>n.id===detailId);
  if(node){$("technical-details").open=false;renderDetails(node);$("detail").showModal();}
});
$("detail").addEventListener("close",()=>{
  const button=$("content").querySelector(`[data-device="${CSS.escape(detailId)}"]`);
  detailId=null;
  button?.focus();
});
$("content").addEventListener("change",event=>{
  if(event.target.id==="theme"){theme=event.target.value;document.body.classList.toggle("light",theme==="light");localStorage.setItem("stackpilot-theme",theme);}
  if(event.target.id==="model"){model=event.target.value;localStorage.setItem("stackpilot-model",model);}
  if(["history-device","history-metric"].includes(event.target.id)){
    if(event.target.id==="history-device") historyDevice=event.target.value;
    else historyMetric=event.target.value;
    render();
    $(event.target.id)?.focus();
  }
});
$("range").addEventListener("change",()=>{
  localStorage.setItem("stackpilot-history-range",historyRange.value);
  analyticsError=false;
  render();
  refresh();
});
function message(text,type,source){
  const el=document.createElement("div");el.className="message "+type;
  if(source){const small=document.createElement("small");small.textContent=source;el.append(small);}
  el.append(document.createTextNode(text));$("messages").append(el);el.scrollIntoView({block:"nearest"});
  return el;
}
let busy=false;
$("chat").addEventListener("submit",async event=>{
  event.preventDefault();
  const question=$("question").value.trim();
  if(!question || busy)return;
  busy=true;$("question").value="";$("chat").querySelector("button").disabled=true;
  message(question,"user");const pending=message("Analyzing live telemetry…","bot");
  try{
    const reply=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({question,model})});
    const result=await reply.json();pending.remove();
    message(reply.ok?result.answer:(typeof result.detail==="string"?result.detail:"The assistant could not answer."),"bot",reply.ok?[result.engine,result.model].filter(Boolean).join(" · "):null);
  }catch{pending.textContent="The controller could not be reached.";}
  finally{busy=false;nextActivity=0;$("chat").querySelector("button").disabled=false;}
});
$("analyze").addEventListener("click",()=>{
  $("question").value="Compare available RAM, CPU load and GPU headroom on connected devices. Ask what my task needs before recommending a device.";
  $("chat").requestSubmit();
});
render();
async function poll(){await refresh();setTimeout(poll,3000);}
poll();

