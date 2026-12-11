"use strict";

let amdExample = null;
let amdPlan = null;
let amdIncident = false;
let amdLoading = false;
let amdRequest = 0;
let amdDispatching = false;
let amdPlanning = false;
let amdExecuting = false;
let amdPlanBrief = "";

async function demoRequest(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Demo controller unavailable.");
  return data;
}

function renderAmdPlan() {
  const scene = amdIncident ? amdPlan.incident : amdPlan.normal;
  const transition = $("demo-incident");
  transition.setAttribute("aria-pressed", String(amdIncident));
  transition.textContent = amdIncident ? "Restore desktop" : "Trigger heat spike";
  $("demo-results").hidden = false;
  $("demo-draft").textContent = amdPlan.draft;
  const names = new Map(scene.nodes.map(node => [node.id, node.cpu]));
  $("demo-nodes").innerHTML = scene.nodes.map(node => {
    const assigned = scene.tasks.filter(task => task.device === node.id).length;
    return `<article class="amd-node${node.blocked ? " amd-node-blocked" : ""}">
      <p class="amd-kicker">${escapeHtml(node.tier)}</p><h4>${escapeHtml(node.cpu)}</h4><p>${escapeHtml(node.gpu)}</p>
      <dl><div><dt>RAM</dt><dd>${node.ram_gib} GiB</dd></div><div><dt>GPU budget</dt><dd>${node.vram_gib} GiB</dd></div></dl>
      <div class="amd-node-status"><strong>${node.temperature} °C</strong><span>${node.blocked ? "Thermal hold" : `${assigned} ${assigned === 1 ? "task" : "tasks"} planned`}</span></div>
    </article>`;
  }).join("");

  const rerouted = scene.tasks.filter((task, index) => task.device !== amdPlan.normal.tasks[index].device).length;
  const explanation = amdIncident
    ? `Desktop at 92 °C · Limit ${amdExample.thermal_limit} °C · ${rerouted} ${rerouted === 1 ? "task" : "tasks"} rerouted`
    : "StackPilot assigns each task to the smallest eligible device with an open slot.";
  $("demo-routes").innerHTML = `<p class="amd-routing-status">${explanation}</p><ol class="amd-routes">${scene.tasks.map((task, index) => {
    const previous = amdPlan.normal.tasks[index].device;
    const changed = amdIncident && task.device !== previous;
    return `<li class="${changed ? "amd-rerouted" : ""}">
      <div><strong>${escapeHtml(task.title)}</strong><small>${task.vram_gib} GiB required${task.queued ? " · Queued behind another task" : ""}</small></div>
      <span>${changed ? `<del>${escapeHtml(names.get(previous))}</del> <span aria-label="to">→</span> ` : ""}<b>${escapeHtml(names.get(task.device) || "Waiting for capacity")}</b></span>
    </li>`;
  }).join("")}</ol>`;
  syncAmdWorkers();
}

function showAmdPlan(plan,brief=amdExample.prompt) {
  amdPlan = plan;
  amdPlanBrief = brief;
  amdIncident = false;
  $("demo-execution").hidden = true;
  $("demo-answers").hidden = true;
  $("demo-status").textContent = `Plan source · ${plan.source}`;
  renderAmdPlan();
}

function amdWorkers() {
  return new Map(real.filter(node => node.online && node.simulation).map(node => [node.simulation.profile, node]));
}

function syncAmdWorkers() {
  if (!amdPlan) return;
  const workers = amdWorkers();
  const scene = amdIncident ? amdPlan.incident : amdPlan.normal;
  const ready = scene.tasks.every(task => workers.has(task.device));
  $("demo-workers").textContent = ready
    ? "Connected agents run a 240-token simulated workload per assignment."
    : "Connect the required agents with simulate_amd.py to run this plan.";
  const busy = amdDispatching || amdPlanning || amdExecuting;
  $("demo-dispatch").disabled = !ready || busy;
  $("demo-execute").disabled = busy;
  $("demo-incident").disabled = amdDispatching || amdExecuting;
  $("demo-run").disabled = busy;
  $("demo-replay").disabled = amdDispatching || amdExecuting;
}

function appendLocalResult(container,task,device){
  const item=document.createElement("article");
  item.className="amd-local-result";
  const heading=document.createElement("h4");
  heading.textContent=task.title;
  const state=document.createElement("small");
  const answer=document.createElement("p");
  const setState=text=>{state.textContent=`${device} · ${text}`;};
  setState("Queued locally");
  item.append(heading,state,answer);
  container.append(item);
  return {setState,answer};
}

async function executeAmdPlan(){
  if(amdExecuting || amdDispatching || !amdPlan) return;
  amdExecuting=true;
  syncAmdWorkers();
  const scene=amdIncident?amdPlan.incident:amdPlan.normal;
  const deviceNames=new Map(scene.nodes.map(node=>[node.id,node.cpu]));
  const status=$("demo-local-status");
  const container=$("demo-local-results");
  container.replaceChildren();
  $("demo-answers").hidden=false;
  const items=scene.tasks.map(task=>appendLocalResult(container,task,deviceNames.get(task.device)||"Unassigned"));
  status.textContent="Starting tasks on the local model…";
  let completed=0, failed=false;
  const accept=line=>{
    if(!line.trim()) return;
    const event=JSON.parse(line);
    const item=items[event.index];
    if(!item) return;
    if(event.state==="running"){
      item.setState("Running on controller");
      status.textContent=`Local model · ${event.model} · ${completed}/${items.length} completed`;
    }else if(event.state==="completed"){
      item.setState(Number.isFinite(event.tokens)?`Completed locally · ${number.format(event.tokens)} tokens`:"Completed locally");
      item.answer.textContent=event.output;
      completed++;
    }else if(event.state==="failed"){
      item.setState("Local run failed");
      item.answer.textContent=event.message;
      failed=true;
    }
  };
  try{
    const response=await fetch("/api/demo/execute",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        question:amdPlanBrief, model, incident:amdIncident,
        tasks:scene.tasks.map(({title,profile})=>({title,profile})),
      }),
    });
    if(!response.ok){
      const error=await response.json();
      throw new Error(typeof error.detail==="string"?error.detail:"Could not start the local model.");
    }
    let remaining="";
    const chunks=response.body.pipeThrough(new TextDecoderStream());
    for await(const chunk of chunks){
      const lines=(remaining+chunk).split("\n");
      remaining=lines.pop();
      lines.forEach(accept);
    }
    accept(remaining);
    for(const item of items.slice(completed+(failed?1:0))) item.setState("Skipped");
    status.textContent=completed===items.length?`All ${completed} tasks completed locally.`:`Completed ${completed}/${items.length} locally. ${failed?"A model request failed.":"The response ended early."}`;
  }catch(error){
    for(const item of items.slice(completed)) item.setState("Interrupted");
    status.textContent=error.message;
  }finally{
    amdExecuting=false;
    syncAmdWorkers();
  }
}

$("demo-execute").addEventListener("click",executeAmdPlan);

async function runAmdTask(node, showState) {
  const job = await demoRequest("/api/simulation/tasks", {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({device_id:node.id,tokens:240}),
  });
  showState(job.state);
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 750));
    const jobs = await demoRequest("/api/simulation/tasks");
    const latest = jobs.find(item => item.id === job.id);
    if (!latest) throw new Error("This job is no longer available on the controller.");
    showState(latest.state);
    if (latest.state === "completed") return;
  }
  throw new Error("The agent did not complete the simulated workload in time.");
}

$("demo-dispatch").addEventListener("click", async () => {
  if (amdDispatching || amdExecuting || !amdPlan) return;
  const scene = amdIncident ? amdPlan.incident : amdPlan.normal;
  const workers = amdWorkers();
  if (scene.tasks.some(task => !workers.has(task.device))) return;
  amdDispatching = true;
  syncAmdWorkers();
  const groups = new Map();
  const statuses = scene.tasks.map(() => "Waiting");
  const output = $("demo-execution");
  output.hidden = false;
  const report = () => {
    const text = scene.tasks.map((task,index) => `${task.title}: ${statuses[index]}`).join("\n");
    if (output.textContent !== text) output.textContent = text;
  };
  const update = (index,state) => { statuses[index] = state; report(); };
  scene.tasks.forEach((task,index) => {
    if (!groups.has(task.device)) groups.set(task.device,[]);
    groups.get(task.device).push(index);
  });
  report();
  try {
    await Promise.all(Array.from(groups, async ([key,indexes]) => {
      for (const index of indexes) {
        try { await runAmdTask(workers.get(key), state => update(index,state)); }
        catch (error) { update(index,error.message); }
      }
    }));
  } finally {
    amdDispatching = false;
    syncAmdWorkers();
  }
});

function renderDemoWeek(week) {
  const tokens = week.reduce((total, entry) => total + entry.tokens, 0);
  const reroutes = week.filter(entry => entry.rerouted).length;
  $("demo-week-values").innerHTML = `<p>${week.length} example tasks · ${number.format(tokens)} simulated tokens · ${reroutes} rerouted</p>
    <ol class="amd-routes">${week.map(entry => `<li><div><strong>${escapeHtml(entry.task)}</strong><small>${entry.day} · ${number.format(entry.tokens)} simulated tokens</small></div><span>${escapeHtml(entry.device)}${entry.rerouted ? " · Rerouted" : ""}</span></li>`).join("")}</ol>`;
  $("demo-week").hidden = false;
}

async function loadAmdDemo() {
  if (amdExample || amdLoading) return;
  amdLoading = true;
  $("demo-run").disabled = true;
  $("demo-replay").disabled = true;
  try {
    amdExample = await demoRequest("/api/demo").catch(() => demoRequest("/festival-replay.json"));
    $("demo-prompt").value = amdExample.prompt;
    showAmdPlan(amdExample.plan);
    renderDemoWeek(amdExample.week);
  } catch (error) {
    $("demo-status").textContent = `${error.message} Reopen AMD Demo to retry.`;
  } finally {
    amdLoading = false;
    $("demo-run").disabled = !amdExample;
    $("demo-replay").disabled = !amdExample;
    $("demo-stage-open").disabled = !amdExample;
  }
}

$("demo-form").addEventListener("submit", async event => {
  event.preventDefault();
  const question = $("demo-prompt").value.trim();
  if (!question || !amdExample || amdDispatching || amdPlanning || amdExecuting) return;
  const request = ++amdRequest;
  amdPlanning = true;
  syncAmdWorkers();
  $("demo-status").textContent = "Waiting for the local model to plan…";
  try {
    const plan = await demoRequest("/api/demo/plan", {
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({question, model}),
    });
    if (request === amdRequest){
      amdPlanning=false;
      showAmdPlan(plan,question);
      await executeAmdPlan();
    }
  } catch (error) {
    if (request === amdRequest) $("demo-status").textContent = `${error.message} The displayed plan is the previous result.`;
  } finally {
    if (request === amdRequest) { amdPlanning = false; syncAmdWorkers(); }
  }
});

$("demo-replay").addEventListener("click", () => {
  if (!amdExample || amdDispatching || amdExecuting) return;
  amdRequest++;
  amdPlanning = false;
  $("demo-prompt").value = amdExample.prompt;
  showAmdPlan(amdExample.plan);
});

$("demo-incident").addEventListener("click", () => {
  amdIncident = !amdIncident;
  $("demo-execution").hidden = true;
  $("demo-answers").hidden = true;
  renderAmdPlan();
});

$("demo-fullscreen").hidden = !document.fullscreenEnabled;
$("demo-fullscreen").addEventListener("click", async () => {
  try {
    if (document.fullscreenElement === $("amd-demo")) await document.exitFullscreen();
    else await $("amd-demo").requestFullscreen();
  } catch {
    $("demo-fullscreen").textContent = "Full screen unavailable";
  }
});
document.addEventListener("fullscreenchange", () => {
  $("demo-fullscreen").textContent = document.fullscreenElement === $("amd-demo") ? "Exit full screen" : "Full screen";
});
$("demo-history").addEventListener("click", () => {
  if (document.fullscreenElement === $("amd-demo")) document.exitFullscreen().catch(() => {});
});

const stageSteps = {
  start: ["Workloads dispatched", "Three festival tasks are running across three AMD profiles."],
  ready: ["Your move. Take a device out.", "The laptop has finished. The Ryzen 7 is still comparing venues."],
  incident: ["Thermal limit exceeded", "The Ryzen 7 is on hold. The router is moving its unfinished task."],
  transferred: ["Ryzen 9 takes over", "The workstation picks up the venue comparison after finishing its own task."],
  complete: ["3 of 3 tasks completed", "The workstation finished the reassigned task. Previously completed work was kept."]
};
let stagePhase = "start";
let stageTimer;

function renderStage(phase) {
  stagePhase = phase;
  const stage = $("demo-stage");
  stage.dataset.phase = phase;
  const [headline, summary] = stageSteps[phase];
  $("stage-headline").textContent = headline;
  $("stage-summary").textContent = summary;

  const {normal, incident} = amdExample.plan;
  const alert = ["incident", "transferred", "complete"].includes(phase);
  const scene = alert ? incident : normal;
  const desktop = normal.nodes.find(node => node.id === "desktop");
  const blocked = incident.nodes.find(node => node.id === desktop.id);
  const taskIndex = normal.tasks.findIndex(task => task.device === desktop.id);
  const transferred = incident.tasks[taskIndex];
  const receiver = incident.nodes.find(node => node.id === transferred.device);
  const jobs = normal.tasks.map((task, index) => {
    if (phase === "start") return {...task, status: "running"};
    if (index === taskIndex && alert) {
      return {...transferred, status: phase === "complete" ? "done" : phase === "transferred" ? "running" : "queued"};
    }
    return {...task, status: task.device === "laptop" || phase === "transferred" || phase === "complete" ? "done" : "running"};
  });
  const labels = {running:"Running", done:"Completed", queued:"Queued"};
  $("stage-fleet").innerHTML = scene.nodes.map(node => {
    const assigned = jobs.filter(job => job.device === node.id);
    const running = assigned.some(job => job.status === "running");
    const state = node.blocked ? "blocked" : running ? "running" : "idle";
    return `<article class="stage-node" data-state="${state}">
      <div class="stage-node-heading"><div><p class="amd-kicker">${escapeHtml(node.tier)}</p><h3>${escapeHtml(node.cpu)}</h3></div><strong>${node.temperature}°</strong></div>
      <p class="stage-node-meta">${node.blocked ? "Thermal hold · " : ""}${node.vram_gib} GiB GPU budget</p>
      <ul>${assigned.map(job => `<li data-status="${job.status}"><span>${escapeHtml(job.title)}</span><b>${labels[job.status]}</b></li>`).join("")}</ul>
    </article>`;
  }).join("");

  const route = $("stage-route");
  route.hidden = !alert;
  if (alert) {
    route.innerHTML = `<div><small>${phase === "complete" ? "Rerouted task completed" : "Emergency reroute"} · ${transferred.vram_gib} GiB required</small><strong>${escapeHtml(transferred.title)}</strong></div>
      <div class="stage-hop"><span>${escapeHtml(desktop.cpu)} · ${blocked.temperature} °C</span><b aria-label="to">→</b><span>${escapeHtml(receiver.cpu)}</span></div>`;
  }
  $("stage-count").textContent = `${jobs.filter(job => job.status === "done").length} / ${jobs.length} tasks completed`;
  $("stage-trigger").hidden = alert;
  $("stage-trigger").disabled = phase !== "ready";
  $("stage-replay").hidden = phase !== "complete";
}

function startStage() {
  clearTimeout(stageTimer);
  renderStage("start");
  stageTimer = setTimeout(() => {
    renderStage("ready");
    $("stage-trigger").focus();
  }, 1600);
}

$("demo-stage-open").addEventListener("click", () => {
  if (!amdExample || $("demo-stage").open) return;
  startStage();
  $("demo-stage").showModal();
});
$("stage-trigger").addEventListener("click", () => {
  if (stagePhase !== "ready") return;
  renderStage("incident");
  stageTimer = setTimeout(() => {
    renderStage("transferred");
    stageTimer = setTimeout(() => {
      renderStage("complete");
      $("stage-replay").focus();
    }, 3300);
  }, 1800);
});
$("stage-replay").addEventListener("click", startStage);
$("demo-stage").addEventListener("close", () => clearTimeout(stageTimer));
