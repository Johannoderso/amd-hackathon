"use strict";

const liveWindowSeconds = 120;
const liveGapSeconds = 20;
const liveReadings = new Map();
const liveHistoryRequested = new Map();
const liveMetrics = [["cpu","CPU"],["ram","RAM"],["gpu","GPU"]];
const liveKey = node => JSON.stringify([node.id,node.name]);

async function updateLiveReadings(nodes, loadHistory) {
  const now=Date.now()/1000;
  const active=new Set();
  const requests=[];
  for(const node of nodes){
    const key=liveKey(node);
    active.add(key);
    const samples=(liveReadings.get(key)||[]).filter(row=>row.seen>=now-liveWindowSeconds);
    if(node.online && Number.isFinite(node.seen) && node.seen>(samples.at(-1)?.seen ?? 0)) samples.push(node);
    liveReadings.set(key,samples);
    if(loadHistory && node.online && samples.length<2 && now>=(liveHistoryRequested.get(key)??0)){
      liveHistoryRequested.set(key,now+15);
      requests.push(seedLiveReadings(node,key));
    }
  }
  for(const key of liveReadings.keys()){
    if(!active.has(key)) {
      liveReadings.delete(key);
      liveHistoryRequested.delete(key);
    }
  }
  await Promise.allSettled(requests);
}

async function seedLiveReadings(node,key){
  const query=new URLSearchParams({minutes:"2", name:node.name});
  const response=await fetch(`/api/history/${encodeURIComponent(node.id)}?${query}`,{
    cache:"no-store",signal:AbortSignal.timeout(2000),
  });
  if(!response.ok || !liveReadings.has(key)) return;
  const history=await response.json();
  if(!liveReadings.has(key)) return;
  const merged=new Map([...history,...liveReadings.get(key)].map(row=>[row.seen,row]));
  liveReadings.set(key,Array.from(merged.values()).sort((a,b)=>a.seen-b.seen));
}

function renderLiveChart(node){
  const now=Date.now()/1000;
  const start=now-liveWindowSeconds;
  const samples=(liveReadings.get(liveKey(node))||[]).filter(row=>row.seen>=start);
  const label=node.online?"Live load · Last 2 min":"Last recorded load · Last 2 min";
  const series=liveMetrics.map(([key,name])=>{
    let path="", latest=null, previous=null, count=0;
    for(const sample of samples){
      if(!Number.isFinite(sample[key])){previous=null;continue;}
      const x=Math.min(240,(sample.seen-start)*240/liveWindowSeconds).toFixed(1);
      const y=(58-Math.min(100,Math.max(0,sample[key]))*.56).toFixed(1);
      const move=previous===null || sample.seen-previous>liveGapSeconds;
      path+=`${move?"M":"L"}${x},${y} `;
      previous=sample.seen;
      latest={x,y,value:sample[key]};
      count++;
    }
    return {key,name,path,latest,count};
  }).filter(metric=>metric.count);
  if(!series.some(metric=>metric.count>=2)){
    return `<figure class="node-chart"><figcaption>${label}</figcaption><p class="chart-waiting">${node.online?"Collecting readings…":"No recent readings"}</p></figure>`;
  }
  const lines=series.map(({key,path,latest:{x,y}})=>`<g class="live-${key}"><path d="${path}"/><circle cx="${x}" cy="${y}" r="2.6"/></g>`).join("");
  return `<figure class="node-chart"><figcaption>${label}</figcaption>
    <div class="node-chart-body"><div class="node-axis"><span>100%</span><span>0%</span></div>
      <svg viewBox="0 0 240 60" preserveAspectRatio="none" role="img" aria-label="${series.map(metric=>metric.name).join(", ")} utilization over the last two minutes">
        <path class="live-grid" d="M0 2H240 M0 30H240 M0 58H240 M60 2V58 M120 2V58 M180 2V58"/>${lines}</svg>
    </div><div class="node-chart-key">${series.map(({key,name,latest})=>`<span class="live-${key}">${name} ${unit(latest.value,"%")}</span>`).join("")}</div></figure>`;
}

function liveTrend(node,key,unitLabel){
  if(!node.online || !Number.isFinite(node[key])) return "";
  const previous=(liveReadings.get(liveKey(node))||[]).findLast(row=>row.seen<node.seen && node.seen-row.seen<=liveGapSeconds);
  if(!previous || !Number.isFinite(previous[key])) return "";
  const delta=Math.round((node[key]-previous[key])*10)/10;
  const direction=delta>0?"up":delta<0?"down":"flat";
  const mark=delta>0?"↑":delta<0?"↓":"→";
  const value=delta?` ${number.format(Math.abs(delta))} ${unitLabel}`:"";
  const meaning=delta?`${number.format(Math.abs(delta))} ${unitLabel} ${delta>0?"higher":"lower"} than last reading`:"No change from last reading";
  return `<span class="node-trend trend-${direction}" title="${meaning}" aria-label="${meaning}">${mark}${value}</span>`;
}

function liveNodeMetrics(node){
  const boards=(node.gpus||[]).map(gpu=>gpu.gpu_watts).filter(Number.isFinite);
  const readings=[
    ["Disk used",Number.isFinite(node.disk)?unit(node.disk,"%")+(bytes(node.disk_free_bytes)?` · ${bytes(node.disk_free_bytes)} free`:""):null],
    ["GPU temp.",Number.isFinite(node.temperature)?unit(node.temperature," °C"):null,liveTrend(node,"temperature","°C")],
    ["System power",Number.isFinite(node.watts)?unit(node.watts," W",1):null],
    ["GPU board power",boards.length?unit(boards.reduce((sum,value)=>sum+value,0)," W",1):null],
    ["Network RX",node.online?bytes(node.rx_bytes_per_second,"/s"):null],
    ["Network TX",node.online?bytes(node.tx_bytes_per_second,"/s"):null],
  ].filter(([,value])=>value!==null);
  if(!readings.length) return "";
  return `<dl class="node-metrics">${readings.map(([label,value,trend=""])=>`<div><dt>${label}</dt><dd>${value}${trend}</dd></div>`).join("")}</dl>`;
}

function liveSummary(nodes,warnings){
  const online=nodes.filter(node=>node.online);
  const physical=online.filter(node=>!node.simulation);
  const ticks=key=>physical.map(node=>node[key]).filter(Number.isFinite);
  const total=list=>list.reduce((sum,value)=>sum+value,0);
  const cpu=ticks("cpu"), temps=ticks("temperature"), rx=ticks("rx_bytes_per_second"), tx=ticks("tx_bytes_per_second");
  const ram=physical.filter(node=>Number.isFinite(node.ram_used) && node.ram_total>0);
  const watts=ticks("watts");
  const boardWatts=physical.flatMap(node=>(node.gpus||[]).map(gpu=>gpu.gpu_watts)).filter(Number.isFinite);
  const onlineSimulated=online.length-physical.length;
  const stat=(symbol,color,value,label,detail="")=>`<div class="stat">${icon(symbol,color)}<div><b>${value}</b><small>${label}${detail?` · ${detail}`:""}</small></div></div>`;
  return stat("Stacks","#bee577",`${online.length} / ${nodes.length}`,"Devices online",onlineSimulated?`${onlineSimulated} simulated`:"")
    +(cpu.length?stat("Analytics","#ffba71",unit(total(cpu)/cpu.length,"%"),"Physical CPU average"):"")
    +(ram.length?stat("Stacks","#cdb1ff",`${fmt(total(ram.map(node=>node.ram_used)),1)} / ${fmt(total(ram.map(node=>node.ram_total)))} GiB`,"Physical RAM used"):"")
    +(temps.length?stat("Temp","#ff9f70",unit(Math.max(...temps)," °C"),"Highest measured GPU temp.",`${temps.length} ${temps.length===1?"device":"devices"}`):"")
    +(rx.length?stat("Analytics","#91cfff",`↓ ${bytes(total(rx),"/s")}`,"Physical network RX"):"")
    +(tx.length?stat("Analytics","#91cfff",`↑ ${bytes(total(tx),"/s")}`,"Physical network TX"):"")
    +(watts.length?stat("Energy","#ffbf52",unit(total(watts)," W",1),"Measured system power",`${watts.length} ${watts.length===1?"device":"devices"}`):"")
    +(boardWatts.length?stat("Energy","#ffbf52",unit(total(boardWatts)," W",1),"Measured GPU board power",`${boardWatts.length} ${boardWatts.length===1?"GPU":"GPUs"}`):"")
    +`<button type="button" class="stat" data-page="Alerts">${icon("Alerts","#ffc3a0")}<div><b>${warnings.length}</b><small>Active alerts</small></div></button>`;
}
