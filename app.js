import {config} from "./config.js";
import {conditions, createSession, readRecord, storeRecord, label, exported, asCSV} from "./data.js";

const $ = id => document.getElementById(id);
const mode = new URLSearchParams(location.search).get("mode") === "practice" ? "practice" : "formal";
const names = {entry:"参加手続き",ready:"試行の準備",trial:"観察と回答",debrief:"最後の質問",complete:"調査終了"};
const images = new Map(), duration = 400;
const canvas = $("avatar"), ctx = canvas.getContext("2d",{alpha:false});
let page, phase = "idle", session, recordKey, releaseTab, busy = false, loaded = false;
let raf, trace, intervals, startDisplay, stopDisplay, startTime, stopTime, hold, choice, choiceTime, tickStart;
const utc = () => new Date().toISOString();
const size = (w,h) => Math.round(w)+"x"+Math.round(h);
const target = () => session.order[session.responses.length];
const trialNumber = () => session.responses.length + 1;
function error(text="") {$("issue").textContent=text;$("issue").hidden=!text;}
function displayInfo() {
  const ua = navigator.userAgent;
  const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) || (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1)
    ? "tablet" : /iPhone|iPod|Android.*Mobile|Mobi/i.test(ua) ? "phone" : "desktop";
  const match = ua.match(/(EdgiOS|EdgA|Edg|Firefox|FxiOS|CriOS|Chrome)\/([\d.]+)/);
  const browser = match ? (({CriOS:"Chrome",FxiOS:"Firefox",Edg:"Edge",EdgiOS:"Edge",EdgA:"Edge"})[match[1]] || match[1])+" "+match[2].split(".")[0] :
    /Safari/.test(ua) ? "Safari "+(ua.match(/Version\/(\d+)/)?.[1] || "") : "other";
  const box = $("stage-area").getBoundingClientRect();
  const imageBox = canvas.getBoundingClientRect();
  const scale = Math.min(imageBox.width/canvas.width,imageBox.height/canvas.height);
  return {device_type:device,browser,screen_size:size(screen.width,screen.height),viewport_size:size(innerWidth,innerHeight),
    avatar_region_size:size(box.width,box.height),rendered_image_size:size(canvas.width*scale,canvas.height*scale),
    pixel_ratio:devicePixelRatio,orientation:matchMedia("(orientation: portrait)").matches ? "portrait" : "landscape"};
}
function show(name) {
  page=name;
  for (const key of Object.keys(names)) $(key).hidden = name!==key;
  document.body.classList.toggle("observing",name==="trial");
  $("header-state").textContent=(mode==="practice"?"練習用 · ":"")+names[name];
  if (session) {
    document.querySelectorAll(".counter").forEach(el => el.textContent="試行 "+Math.min(trialNumber(),22)+" / 22");
    document.querySelector("progress").value=session.responses.length;
  }
  window.scrollTo(0,0);
}
function ready(message="各試行では、画面に現れるアバターを観察してください。") {
  phase="idle";$("ready-note").textContent=message;show("ready");
}
async function save(changes) {
  const next={...session,...changes,revision:session.revision+1};
  await storeRecord(recordKey,next,session.revision);
  session=next;
}
async function takeTab(key) {
  if (!navigator.locks) return;
  await new Promise((resolve,reject) => {
    navigator.locks.request("observation/"+key,{ifAvailable:true},lock=>{
      if(!lock){reject(new Error("同じコードが別のタブで開いています。そのタブを閉じてください。"));return;}
      return new Promise(done=>{releaseTab=done;resolve();});
    }).catch(reject);
  });
}
function unlock(){releaseTab?.();releaseTab=null;}
function lockAction(fn){return async e=>{
  e?.preventDefault();if(busy)return;busy=true;error();
  try{await fn();}catch(ex){error(ex.message || "処理を完了できませんでした。");}finally{busy=false;}
};}
function redrawEntry(){
  $("enter").disabled=!loaded || !$("agree").checked || !(new RegExp(config.codePattern).test($("code").value));
}
config.consent.forEach(text=>{const p=document.createElement("p");p.textContent=text;$("consent-text").append(p);});
$("code-hint").textContent=config.codeHint;
$("code").addEventListener("input",redrawEntry);$("agree").addEventListener("change",redrawEntry);
async function preload() {
  let count=0;
  await Promise.all(conditions().map(async c=>{
    const base=c.series_name+"_"+c.target_stage, img = new Image();
    await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error("画像を読み込めません。通信を確認して再読み込みしてください。"));img.src="./assets/frames/"+base+".png";});
    if (img.decode) await img.decode();
    images.set(base,img);$("preload").textContent="画像を読み込み中　"+(++count)+" / 22";
  }));
  const first=images.values().next().value;
  if(!ctx || [...images.values()].some(i=>i.naturalWidth!==first.naturalWidth || i.naturalHeight!==first.naturalHeight))
    throw new Error("画像の表示条件を確認できません。研究担当者にお知らせください。");
  canvas.width=first.naturalWidth;canvas.height=first.naturalHeight;
  ctx.drawImage(first,0,0);
  const [r,g,b]=ctx.getImageData(0,0,1,1).data;
  document.documentElement.style.setProperty("--stage","rgb("+[r,g,b].join(",")+")");
  loaded=true;$("preload").textContent="画像の準備ができました";redrawEntry();
}
function afterTrials() {
  phase="idle";
  if(session.completed_at){show("complete");$("result").value=JSON.stringify(exported(session));$("copy-status").textContent="";}
  else {
    show("debrief");
    try{$("comment").value=sessionStorage.getItem("draft/"+session.session_id) || session.free_comment;}catch{$("comment").value=session.free_comment;}
  }
}
$("entry-form").addEventListener("submit",lockAction(async()=>{
  if($("enter").disabled)return;
  recordKey=[config.version,mode,$("code").value].join("/");
  try {
    await takeTab(recordKey);
    session=await readRecord(recordKey);
    if(!session){
      const initial=createSession($("code").value,mode,config);
      await storeRecord(recordKey,initial,-1);session=initial;
    }
    else if(session.attempt){
      const event={...session.attempt,reason:"unclosed_on_return",detected_at:utc()};
      await save({attempt:null,interruptions:[...session.interruptions,event]});
      ready("中断した試行を、最初の状態からもう一度提示します。");return;
    }
    if(session.responses.length===22){afterTrials();return;}
    ready(session.responses.length ? "保存した回答の続きから再開します。" : undefined);
  }catch(ex){unlock();throw ex;}
}));
function conceal(hidden){
  $("question-box").classList.toggle("concealed",hidden);
  $("question-box").setAttribute("aria-hidden",String(hidden));$("observe").hidden=!hidden;
}
function resetChoice(){
  choice=null;choiceTime=null;$("next").disabled=true;
  for(const b of ["yes","no"]) $(b).setAttribute("aria-pressed","false");
}
function setFrame(n,now) {
  const img=images.get(target().series_name+"_"+label(n));
  ctx.drawImage(img,0,0);
  if(trace.length)intervals.push(+(now-tickStart).toFixed(3));
  tickStart=now;
  trace.push({stage:label(n),offset_ms:trace.length ? +(now-traceOrigin).toFixed(3) : 0});
}
let traceOrigin;
function step(now){
  if(phase!=="playing")return;
  if(document.hidden){interrupt("visibility_hidden");return;}
  const max=Number(target().target_stage);
  if(!trace.length){
    traceOrigin=now;startTime=utc();startDisplay=displayInfo();setFrame(0,now);
  }else if(now-tickStart >= duration){
    const n=trace.length*10;
    if(n<=max)setFrame(n,now);
    if(n>=max){
      hold=max===0 ? +(now-traceOrigin).toFixed(3) : null;
      stopTime=utc();stopDisplay=displayInfo();phase="question";conceal(false);return;
    }
  }
  raf=requestAnimationFrame(step);
}
$("start").addEventListener("click",lockAction(async()=>{
  if(page!=="ready" || document.hidden)return;
  const attempt={trial_order:trialNumber(),...target(),attempted_at:utc()};
  await save({attempt});
  phase="playing";resetChoice();conceal(true);
  trace=[];intervals=[];hold=null;stopTime=startTime=null;startDisplay=stopDisplay=null;
  ctx.fillStyle=getComputedStyle($("stage-area")).backgroundColor;ctx.fillRect(0,0,canvas.width,canvas.height);
  show("trial");
  if(document.hidden){await interrupt("visibility_hidden");return;}
  raf=requestAnimationFrame(step);
}));
function interruption(reason) {
  return {...session.attempt,reason,detected_at:utc(),phase,playback_start_time:startTime,
    stopped_time:stopTime,frame_trace:trace.slice(),actual_intervals_ms:intervals.slice(),display_at_start:startDisplay};
}
async function interrupt(reason){
  if(!["playing","question"].includes(phase))return;
  const event=interruption(reason);cancelAnimationFrame(raf);phase="interrupting";conceal(true);
  $("start").disabled=true;show("ready");$("ready-note").textContent="中断した試行を、最初の状態からもう一度提示します。";
  try{await save({attempt:null,interruptions:[...session.interruptions,event]});phase="idle";$("start").disabled=false;}
  catch(ex){error(ex.message+" 再読み込みして同じコードで再開してください。");}
}
document.addEventListener("visibilitychange",()=>{if(document.hidden)interrupt("visibility_hidden");});
document.addEventListener("freeze",()=>interrupt("page_freeze"));
window.addEventListener("blur",()=>interrupt(document.hidden?"visibility_hidden":"window_blur"));
window.addEventListener("pagehide",()=>{interrupt("pagehide");});
const orientation=matchMedia("(orientation: portrait)");
if(orientation.addEventListener)orientation.addEventListener("change",()=>interrupt("orientation_change"));
else orientation.addListener(()=>interrupt("orientation_change"));
for(const [id,value] of [["yes","はい"],["no","いいえ"]]){
  $(id).addEventListener("click",()=>{
    if(phase!=="question" || document.hidden || busy)return;
    choice=value;choiceTime=utc();$("next").disabled=false;
    for(const b of ["yes","no"])$(b).setAttribute("aria-pressed",String(id===b));
  });
}
$("next").addEventListener("click",lockAction(async()=>{
  if(phase!=="question" || !choice || document.hidden)return;
  phase="saving";$("next").disabled=true;
  const {series_name,target_stage}=target();
  const row={participant_id:session.participant_id,session_id:session.session_id,trial_order:trialNumber(),series_name,target_stage,
    answer:choice,stage_seconds:duration/1000,playback_start_time:startTime,stopped_time:stopTime,response_time:choiceTime,random_seed:session.random_seed,
    analysis_condition:target_stage==="000"?"shared_stage_000":series_name+"_stage_"+target_stage,experiment_version:session.experiment_version,
    execution_environment:session.execution_environment,mode,...startDisplay,actual_intervals_ms:intervals,initial_hold_ms:hold,frame_trace:trace,
    display_at_start:startDisplay,display_at_stop:stopDisplay};
  try{await save({responses:[...session.responses,row],attempt:null});}catch(ex){phase="question";$("next").disabled=false;if(document.hidden)await interrupt("visibility_hidden");throw ex;}
  if(session.responses.length===22)afterTrials();else ready();
}));
$("comment").addEventListener("input",()=>{try{sessionStorage.setItem("draft/"+session.session_id,$("comment").value);}catch{}});
$("finish").addEventListener("click",lockAction(async()=>{
  if(page!=="debrief" || session.responses.length!==22)return;
  await save({free_comment:$("comment").value,completed_at:utc()});afterTrials();
}));
$("copy").addEventListener("click",async()=>{
  const raw=$("result").value;
  try{await navigator.clipboard.writeText(raw);$("copy-status").textContent="全22試行の回答結果をコピーしました。";}
  catch{selectResult();let ok=false;try{ok=document.execCommand("copy");}catch{}
    $("copy-status").textContent=ok?"全22試行の回答結果をコピーしました。":"欄の全文を選択しました。ブラウザの「コピー」をお使いください。";}
});
function selectResult(){$("manual").open=true;const t=$("result");t.focus();t.select();t.setSelectionRange(0,t.value.length);}
$("select").onclick=selectResult;
function download(extension,text,type){
  const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement("a");
  a.href=url;a.download="C11_"+mode+"_"+session.participant_id+"_"+session.session_id+"."+extension;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
$("csv").onclick=()=>download("csv",asCSV(exported(session)),"text/csv;charset=utf-8");
$("json").onclick=()=>download("json",$("result").value,"application/json");
$("home").onclick=()=>{unlock();session=null;$("code").value="";$("agree").checked=false;$("manual").open=false;$("result").value="";$("comment").value="";redrawEntry();show("entry");};
show("entry");preload().catch(ex=>{error(ex.message);$("preload").textContent="再読み込みしてください";});

