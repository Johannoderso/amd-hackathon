"use strict";
const $ = id => document.getElementById(id);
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
const fmt = (n, digits=0) => Number.isFinite(n) ? n.toFixed(digits) : "N/A";
const unit = (n,s,d=0) => Number.isFinite(n) ? fmt(n,d) + s : "N/A";
const titles = ["Overview","Stacks","Workloads","AI Assistant","Analytics","Energy","Alerts","Settings"];
const descriptions = {
  Overview:"Your AI compute stack at a glance", Stacks:"Connected devices and hardware details",
  Workloads:"Inference runtime visibility", "AI Assistant":"Local infrastructure analysis",
  Analytics:"Recorded CPU utilization by device", Energy:"Power readings by device",
  Alerts:"Current hardware and connectivity alerts", Settings:"Dashboard and assistant preferences"
};
const demoDevices = [[42,68,36,56,72,72,358,412],[76,92,81,88,95,87,410,683],[28,41,29,46,48,63,290,318],[55,69,52,61,66,70,362,497]].map((d,i)=>({
  id:"demo"+i,name:"Node 0"+(i+1),online:true,cpu:d[0],gpu:d[1],npu:d[2],ram:d[3],ram_used:160*d[3]/100,ram_total:160,
  vram_used:65536*d[4]/100,vram_total:65536,temperature:d[5],watts:d[6],tokens:d[7],
  warning:d[5]>=85?"High GPU temperature":null
}));
let page="Overview", real=[], demo=localStorage.getItem("stackpilot-demo")==="true", graphs={}, detailId=null, headroom=[];
let simulationTasks=[], simulationPending=false, simulationError="", readingsLoaded=false;
const joinedDevices=new Map();
let model=localStorage.getItem("stackpilot-model") || "Qwen3.5-4B-GGUF";
let theme=localStorage.getItem("stackpilot-theme") || "dark";
let connectionError=false;
document.body.classList.toggle("light",theme==="light");

function graph(values, label="CPU history") {
  if (values.length<2) return '<span class="empty" title="Waiting for history">—</span>';
  const d=values.map((v,i)=>`${i===0?"M":"L"}${i*100/(values.length-1)},${40-Math.max(0,Math.min(100,v))*.39}`).join(" ");
  return `<svg class="chart" viewBox="0 0 100 42" role="img" aria-label="${label}"><path d="${d}"/></svg>`;
}
function gauge(label,value){
  const end=Number.isFinite(value)?Math.max(0,Math.min(100,value)):0;
  return `<div class="gauge"><div class="dial"><svg viewBox="0 0 50 50" aria-hidden="true"><path d="M9 39a21 21 0 1 1 32 0" fill="none" stroke="#958e8458" stroke-width="5" stroke-linecap="round"/>${end>0?`<path d="M9 39a21 21 0 1 1 32 0" fill="none" stroke="#ed923f" stroke-width="5" stroke-linecap="round" pathLength="100" stroke-dasharray="${end} 100"/>`:""}</svg><b>${unit(value,"%")}</b></div>${label}</div>`;
}
function memory(label,used,total){
  const percent=total ? used/total*100 : null;
  return `<div class="mem"><span><b>${label}</b><b>${unit(percent,"%")}</b><span>${total?`${fmt(used,1)} / ${fmt(total)} GiB`:"N/A"}</span></span><div class="bar"><i style="width:${Math.max(0,Math.min(100,percent??0))}%"></i></div></div>`;
}
function series(node){
  if (demo) return Array.from({length:31},(_,i)=> Math.min(100,Math.max(0,node.cpu*.55+i*1.35+Math.sin(i*1.41)*8+Math.cos(i*.32)*6)));
  return (graphs[node.id] || []).map(row=>row.cpu).filter(Number.isFinite);
}
function nodeCard(node){
  return `<button class="node" data-device="${escapeHtml(node.id)}" aria-label="Details for ${escapeHtml(node.name)}">
  <div class="name">${icon("Stacks","#ffba71")}<div><b title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</b><span class="online ${node.online?"":"offline"}"><i class="dot"></i>${node.online?(joinedDevices.get(node.id)>Date.now()?"Just connected":"Online"):"Offline"}</span>${node.simulation?'<small class="node-kind">Simulated</small>':""}</div></div>
  <div class="gauges">${gauge("CPU",node.cpu)}${gauge("GPU",node.gpu)}${gauge("NPU",node.npu)}</div>
  <div>${memory("RAM",node.ram_used,node.ram_total)}${memory("VRAM",node.vram_used==null?null:node.vram_used/1024,node.vram_total==null?null:node.vram_total/1024)}</div>
  <div class="readings"><span class="${node.warning?"hot":""}" title="Maximum GPU temperature">${icon("Temp")}${unit(node.temperature," °C")}</span><span title="Whole-system power">${icon("Energy")}${unit(node.watts," W")}</span><span title="Inference throughput">${icon("Workloads")}${unit(node.tokens," tok/s")}</span></div>${graph(series(node))}</button>`;
}
function render(){
  const nodes=demo?demoDevices:real, online=nodes.filter(n=>n.online);
  const temps=online.map(n=>n.temperature).filter(Number.isFinite);
  const watts=online.map(n=>n.watts).filter(Number.isFinite);
  const warnings=nodes.filter(n=>n.warning || !n.online);
  $("title").textContent=page==="Overview"?"Infrastructure Overview":page;
  $("subtitle").textContent=descriptions[page];
  $("status").textContent=connectionError?"Controller disconnected":demo?"Simulated telemetry":"Local controller";
  $("nav").innerHTML=titles.map((name,i)=>`<button class="nav-button" data-page="${name}" title="${name}" aria-label="${name}" ${name===page?'aria-current="page"':""}>${icon(name,colors[i])}<span>${name}</span></button>`).join("");
  const stat=(name,color,value,label)=>`<div class="stat">${icon(name,color)}<div><b>${value}</b><small>${label}</small></div></div>`;
  $("summary").innerHTML=stat("Stacks","#bee577",online.length+" / "+nodes.length,"Devices online")+stat("Energy","#ffbf52",watts.length?unit(watts.reduce((a,b)=>a+b,0)/1000," kW",2):"N/A",watts.length<online.length && watts.length?"Partial system power":"Total system power")+stat("Temp","#ff9f70",temps.length?unit(Math.max(...temps)," °C"):"N/A",temps.length && temps.length<online.length?"Partial max GPU temp":"Max GPU temperature");
  $("summary").firstElementChild.querySelector("small").textContent += warnings.length ? " · " + warnings.length + " alerts" : "";
  const demoNotice=demo?'<div class="demo">Demo mode · Simulated devices. AI chat uses live telemetry.</div>':"";
  let html="";
  if (page==="Overview" || page==="Stacks") html=nodes.length?`<div class="nodes">${nodes.map(nodeCard).join("")}</div>`:'<div class="surface empty">Waiting for the first telemetry sample…</div>';
  if (page==="Workloads") html=`<div class="surface"><h2>GPU headroom</h2><p>Connected devices ranked by free VRAM and current GPU utilization. Verify model requirements before assigning a request.</p>${headroom.length?`<dl>${headroom.map(row=>`<dt>${escapeHtml(row.device)}${row.simulated?" (simulated)":""} · ${escapeHtml(row.gpu)}</dt><dd>${unit(row.free_gib," GiB free",2)} · ${unit(row.gpu_load,"% busy")}</dd>`).join("")}</dl>`:"<p>No GPU candidates with usable readings.</p>"}</div><div class="surface"><h2>Inference monitoring</h2><p>Active workloads and aggregate throughput are currently unavailable. Runtime measurement is required.</p></div>`;
  if (page==="AI Assistant") html='<div class="surface"><h2>Read-only analysis</h2><p>The assistant receives current readings and recent CPU, GPU and temperature history. Use the chat panel to ask about your connected devices.</p></div>';
  if (page==="Analytics") html=nodes.map(n=>`<div class="surface"><h2>${escapeHtml(n.name)}</h2><p>CPU utilization over selected range</p><div style="max-width:420px">${graph(series(n))}</div></div>`).join("") || '<div class="surface empty">Waiting for history</div>';
  if (page==="Energy") html=nodes.map(n=>`<div class="surface"><h2>${escapeHtml(n.name)}</h2><dl><dt>Whole system</dt><dd>${unit(n.watts," W")}</dd>${(n.gpus||[]).map(g=>`<dt>${escapeHtml(g.model)} board</dt><dd>${unit(g.gpu_watts," W",1)}</dd>`).join("")}</dl></div>`).join("") || '<div class="surface empty">Waiting for power readings</div>';
  if (page==="Alerts") html=warnings.map(n=>`<div class="surface"><strong>${escapeHtml(n.name)}</strong><p>${escapeHtml(n.online?n.warning:"Device offline")}</p></div>`).join("") || '<div class="surface">No active alerts</div>';
  if (page==="Settings") html=`<div class="surface settings"><label>Theme <select id="theme"><option value="dark">Dark</option><option value="light">Light</option></select></label><label>Assistant model <select id="model">${["Qwen3.5-4B-GGUF","Qwen3.5-2B-GGUF","Qwen3.5-2B-Text-GGUF"].map(m=>`<option>${m}</option>`).join("")}</select></label><label>Simulated demo <input id="demo" type="checkbox" ${demo?"checked":""}></label></div>`;
  $("content").innerHTML=demoNotice+html;
  if (page==="Settings"){ $("theme").value=theme; $("model").value=model; }
  if(detailId){const node=nodes.find(n=>n.id===detailId);if(node) renderDetails(node);}
}
function renderDetails(node){
  const rows=[
    ["Status",node.online?"Online":"Offline · last reported readings"],
    ["Operating system",node.os],["IP address",node.ip],["CPU model",node.cpu_model],["CPU clock",unit(node.cpu_clock," MHz")],
    ["Disk used",unit(node.disk,"%")],["Uptime",unit(node.uptime==null?null:node.uptime/3600," h",1)],["Network sent",unit(node.network_sent/2**20," MiB",1)],
    ["Network received",unit(node.network_received/2**20," MiB",1)],["NPU usage",unit(node.npu,"%")],
    ["Whole-system power",unit(node.watts," W")],["Active model",node.active_model]
  ];
  if(node.simulation) rows.push(["Device profile",node.simulation.profile],
    ["Simulated throughput",unit(node.simulation.tokens_per_second," tok/s")]);
  const details = items=>`<dl>${items.map(([key,value])=>`<dt>${key}</dt><dd>${escapeHtml(value)}</dd>`).join("")}</dl>`;
  $("detail-body").innerHTML=`<h2>${escapeHtml(node.name)}</h2>${details(rows)}${(node.gpus||[]).map((gpu,i)=>`<h3>GPU ${i+1} · ${escapeHtml(gpu.model)}</h3>${details([["Utilization",unit(gpu.gpu,"%")],["VRAM",unit(gpu.vram_used," MiB")+" / "+unit(gpu.vram_total," MiB")],["Temperature",unit(gpu.temperature," °C")],["Board power",unit(gpu.gpu_watts," W",1)],["Clock",unit(gpu.clock," MHz")],["Fan",unit(gpu.fan,"%")]])}`).join("")}`;
  renderSimulationControls(node);
}
function renderSimulationControls(node){
  $("simulation-controls").hidden=!node.simulation;
  if(!node.simulation) return;
  const task=simulationTasks.find(task=>task.device_id===node.id);
  const active=task && task.state!=="completed";
  $("simulation-run").disabled=simulationPending || !node.online || Boolean(active);
  const state=simulationError || (!node.online?"Device offline":task?`${task.tokens}-token test · ${task.state}`:"Ready");
  if($("simulation-status").textContent!==state) $("simulation-status").textContent=state;
}

$("simulation-run").addEventListener("click",async ()=>{
  const node=real.find(node=>node.id===detailId);
  if(!node?.simulation || simulationPending) return;
  simulationPending=true;
  simulationError="";
  renderSimulationControls(node);
  try{
    const response=await fetch("/api/simulation/tasks",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({device_id:node.id,tokens:480})});
    const task=await response.json();
    if(!response.ok) throw new Error(typeof task.detail==="string"?task.detail:"Could not start the test task.");
    simulationTasks=[...simulationTasks.filter(item=>item.device_id!==node.id),task];
  }catch(error){
    if(detailId===node.id) simulationError=error.message;
  }finally{
    simulationPending=false;
    const visibleDevice=real.find(device=>device.id===detailId);
    if(visibleDevice) renderSimulationControls(visibleDevice);
  }
});
async function refresh(){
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
    if(real.some(node=>node.simulation)){
      try{
        const tasks=await fetch("/api/simulation/tasks");
        if(tasks.ok) simulationTasks=await tasks.json();
      }catch{ /* Keep the last known task state when polling is interrupted. */ }
    }
    if(page==="Workloads"){
      const candidates=await fetch("/api/headroom");
      if(candidates.ok) headroom=await candidates.json();
    }
    if(!demo){
      const minutes=$("range").value;
      await Promise.allSettled(real.map(async n=>{
        const reply=await fetch(`/api/history/${encodeURIComponent(n.id)}?minutes=${minutes}`);
        if(reply.ok && minutes===$("range").value) graphs[n.id]=await reply.json();
      }));
    }
    connectionError=false;
  }catch{connectionError=true;}
  if(page!=="Settings" || !$("theme")) {
    const active=document.activeElement;
    const focusedDevice=active?.dataset.device;
    const focusedPage=active?.dataset.page;
    render();
    if(focusedDevice) $("content").querySelector(`[data-device="${CSS.escape(focusedDevice)}"]`)?.focus({preventScroll:true});
    if(focusedPage) $("nav").querySelector(`[data-page="${CSS.escape(focusedPage)}"]`)?.focus({preventScroll:true});
  }
  else $("status").textContent=connectionError?"Controller disconnected":demo?"Simulated telemetry":"Local controller";
}
$("nav").addEventListener("click",event=>{
  const button=event.target.closest("[data-page]");
  if(button){page=button.dataset.page;render();$("nav").querySelector('[aria-current="page"]').focus();if(page==="AI Assistant") $("question").focus();}
});
$("content").addEventListener("click",event=>{
  const button=event.target.closest("[data-device]");
  if(!button)return;
  detailId=button.dataset.device;
  const node=(demo?demoDevices:real).find(n=>n.id===detailId);
  if(node){renderDetails(node);$("detail").showModal();}
});
$("detail").addEventListener("close",()=>{detailId=null;simulationError="";});
$("content").addEventListener("change",event=>{
  if(event.target.id==="theme"){theme=event.target.value;document.body.classList.toggle("light",theme==="light");localStorage.setItem("stackpilot-theme",theme);}
  if(event.target.id==="model"){model=event.target.value;localStorage.setItem("stackpilot-model",model);}
  if(event.target.id==="demo"){demo=event.target.checked;localStorage.setItem("stackpilot-demo",demo);render();}
});
$("range").addEventListener("change",refresh);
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
    message(reply.ok?result.answer:(typeof result.detail==="string"?result.detail:"The assistant could not answer."),"bot",reply.ok?result.engine:null);
  }catch{pending.textContent="The controller could not be reached.";}
  finally{busy=false;$("chat").querySelector("button").disabled=false;}
});
$("analyze").addEventListener("click",()=>{
  $("question").value="Which online device has the most headroom for inference? Compare available GPU memory and recent load, and explain what remains unknown.";
  $("chat").requestSubmit();
});
render();
async function poll(){await refresh();setTimeout(poll,3000);}
poll();

