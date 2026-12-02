import {config} from "./config.js";
import {conditions, createSession, newParticipantCode, readRecord, storeRecord, setActive, label, exported, asCSV} from "./data.js";

const $ = id => document.getElementById(id);
const mode = new URLSearchParams(location.search).get("mode") === "practice" ? "practice" : "formal";
const names = {entry:"参加手続き",precheck:"環境の確認",ready:"試行の準備",trial:"観察と回答",debrief:"最後の質問",pending:"回答の提出",complete:"調査終了"};
const pointer=[config.version,mode,"active-session"].join(":");
const checklist = [
  ["quiet","静かで集中できる場所で実施します。"],
  ["room_light","周囲が適切な明るさで、画面を見やすい状態です。"],
  ["screen_light","画面自体の明るさを十分に確保しました。"],
  ["color_filter","ナイトモードなど、画面の色を変えるフィルターを解除しました。"],
  ["distance","実験中は画面との距離を大きく変えません。"],
  ["other_apps","実験中は他のアプリを操作しません。"],
  ["independent","他の人と相談せず、自分自身の判断で回答します。"],
  ["visibility","アバターの全体形状や表面の色・質感を確認できる画面で実施します。"]
];
const images = new Map(), duration = 400;
const canvas = $("avatar"), ctx = canvas.getContext("2d",{alpha:false});
let page, phase = "idle", session, recordKey, releaseTab, busy = false, loaded = false, sending = false, restoring=true;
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
  phase="idle";$("start").disabled=!loaded;$("ready-note").textContent=message;show("ready");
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
  $("enter").disabled=restoring || !loaded || !$("agree").checked || !(new RegExp(config.codePattern).test($("code").value));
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
  loaded=true;$("preload").textContent="画像の準備ができました";redrawEntry();updateCheckButton();
  if(page==="ready" && phase==="idle")$("start").disabled=false;
}
function readDraft(name){
  try{return JSON.parse(localStorage.getItem(session.session_id+"/"+name)) || {};}catch{return {};}
}
function writeDraft(name,value){
  try{localStorage.setItem(session.session_id+"/"+name,JSON.stringify(value));}catch{}
}
function collectChecks(){
  return checklist.map(([id])=>{
    const input=$("env-"+id);
    return {id,checked:input.checked,checked_at:input.checked?input.dataset.time:null};
  });
}
function updateCheckButton(){
  const count=collectChecks().filter(c=>c.checked).length;
  $("check-count").textContent=count+" / "+checklist.length+" 項目を確認";
  $("confirm-env").disabled=!loaded || count!==checklist.length;
}
for(const [id,text] of checklist){
  const label=document.createElement("label"),input=document.createElement("input");
  label.className="check";input.type="checkbox";input.id="env-"+id;
  label.append(input,document.createTextNode(text));$("environment-items").append(label);
  input.addEventListener("change",()=>{
    input.dataset.time=input.checked?utc():"";writeDraft("checks",collectChecks());updateCheckButton();
  });
}
function showChecklist(){
  const stored=readDraft("checks");
  for(const [id] of checklist){
    const saved=Array.isArray(stored)?stored.find(c=>c.id===id):null;
    const input=$("env-"+id);input.checked=Boolean(saved?.checked && saved.checked_at);
    input.dataset.time=input.checked?saved.checked_at:"";
  }
  updateCheckButton();show("precheck");
}
function apiEndpoint(kind){
  if(!config.apiBase){
    if(["127.0.0.1","localhost","[::1]"].includes(location.hostname))return new URL("/api/"+kind,location.origin);
    throw new Error("研究用サーバーの送信先が設定されていません。");
  }
  const base=new URL(config.apiBase);
  if(base.protocol!=="https:" || base.username || base.password || base.pathname!=="/" || base.search || base.hash)
    throw new Error("研究用サーバーの送信先を確認できません。");
  return new URL("/api/"+kind,base);
}
async function post(kind,payload){
  const url=apiEndpoint(kind),abort=new AbortController();
  const timer=setTimeout(()=>abort.abort(),kind==="start"?3000:15000);
  try{
    const response=await fetch(url,{method:"POST",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
      cache:"no-store",signal:abort.signal,headers:{"Content-Type":"application/json","Authorization":"Bearer "+session.upload_token},
      body:JSON.stringify(payload)});
    if(!response.ok){
      if(response.status===429)throw new Error("送信が混み合っています。しばらくしてから再送信してください。");
      if([400,401,403,409,413,422].includes(response.status))
        throw new Error("サーバーでこの回答を受理できませんでした。控えのファイルを保存できます。");
      throw new Error("サーバーで保存を確認できませんでした。時間をおいて再送信してください。");
    }
    return await response.json();
  }finally{clearTimeout(timer);}
}
async function registerStart(){
  if(session.start_registered || session.responses.length)return;
  const keys=["participant_id","session_id","mode","experiment_version","execution_environment","consent_version","consent_time",
    "random_seed","order","environment_checks","device_type"];
  const payload=Object.fromEntries(keys.map(k=>[k,session[k]]));
  try{await post("start",payload);}catch{return;}
  await save({start_registered:true});
}
$("confirm-env").addEventListener("click",lockAction(async()=>{
  if(page!=="precheck" || $("confirm-env").disabled)return;
  const checks=collectChecks();
  if(!checks.every(c=>c.checked && c.checked_at))return;
  $("environment-items").disabled=true;$("confirm-env").disabled=true;
  try{
    await save({environment_checks:checks,device_type:displayInfo().device_type});await registerStart();ready();
  }finally{$("environment-items").disabled=false;updateCheckButton();}
}));
function showComplete(){
  show("complete");$("result").value=JSON.stringify(exported(session));$("copy-status").textContent="";
}
async function sendAnswers(){
  if(sending || !session?.completed_at || session.receipt)return;
  sending=true;show("pending");$("retry").hidden=true;$("send-status").textContent="回答をこの端末に保存しました。サーバーの受領を確認しています…";
  try{
    const receipt=await post("submit",exported(session));
    if(receipt?.status!=="submitted" || receipt.session_id!==session.session_id || typeof receipt.received_at!=="string" || !Number.isFinite(Date.parse(receipt.received_at)))
      throw new Error("サーバーから正しい受領確認を取得できませんでした。");
    await save({receipt:{status:"submitted",session_id:receipt.session_id,received_at:receipt.received_at}});
    showComplete();
  }catch(ex){
    const hint=/[ぁ-んァ-ヶ一-龥]/.test(ex.message)?ex.message:"通信状態を確認してください。";
    $("send-status").textContent="送信完了を確認できませんでした。"+hint+" 回答はこの端末に保存されています。この画面から再送信できます。";
    $("retry").hidden=false;
  }finally{sending=false;}
}
$("retry").onclick=sendAnswers;
window.addEventListener("online",()=>{if(page==="pending")sendAnswers();});
function afterTrials() {
  phase="idle";
  if(session.receipt){showComplete();return;}
  if(session.completed_at){return sendAnswers();}
  show("debrief");const draft=readDraft("debrief");
  $("comment").value=draft.comment || "";$("post-note").value=draft.note || "";
  $("post-visibility").value=draft.visibility || "unspecified";$("post-disruption").value=draft.disruption || "unspecified";
}
async function openSession(key,code){
  await takeTab(key);recordKey=key;
  session=await readRecord(key);
  if(!session){
    if(!code)throw new Error("保存したセッションを開けませんでした。研究用コードを入力して再開してください。");
    const initial=createSession(code,mode,config);
    await storeRecord(key,initial,-1,pointer);session=initial;
  }else{await setActive(pointer,key);}
  if(session.responses.length===22){await afterTrials();return;}
  if(session.environment_checks.length!==checklist.length){showChecklist();return;}
  if(session.attempt){
    const event={...session.attempt,reason:"unclosed_on_return",detected_at:utc()};
    await save({attempt:null,interruptions:[...session.interruptions,event]});
    ready("中断した試行を、最初の状態からもう一度提示します。");return;
  }
  await registerStart();
  ready(session.responses.length ? "保存した回答の続きから再開します。" : undefined);
}
$("entry-form").addEventListener("submit",lockAction(async()=>{
  if($("enter").disabled)return;
  const code=$("code").value;
  try{await openSession([config.version,mode,code].join("/"),code);}catch(ex){unlock();throw ex;}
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
function postEnvironment(){
  return {visibility:$("post-visibility").value,disruption:$("post-disruption").value,note:$("post-note").value};
}
for(const id of ["comment","post-note","post-visibility","post-disruption"]){
  $(id).addEventListener("input",()=>writeDraft("debrief",{comment:$("comment").value,...postEnvironment()}));
}
$("finish").addEventListener("click",lockAction(async()=>{
  if(page!=="debrief" || session.responses.length!==22)return;
  await save({free_comment:$("comment").value,post_environment:postEnvironment(),completed_at:utc()});await afterTrials();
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
for(const id of ["csv","pending-csv"])$(id).onclick=()=>download("csv",asCSV(exported(session)),"text/csv;charset=utf-8");
for(const id of ["json","pending-json"])$(id).onclick=()=>download("json",JSON.stringify(exported(session)),"application/json");
$("home").onclick=lockAction(async()=>{
  if(!session?.receipt)return;
  await setActive(pointer,null,recordKey);unlock();session=null;$("code").value=newParticipantCode();$("agree").checked=false;
  document.querySelectorAll("details[open]").forEach(d=>{d.open=false;});$("result").value="";$("comment").value="";
  redrawEntry();show("entry");if(!loaded)await loadImages();
});
async function loadImages(){
  try{await preload();}catch(ex){error(ex.message);$("preload").textContent="再読み込みしてください";}
}
async function initialize(){
  show("entry");$("code").value=newParticipantCode();
  try{
    const key=await readRecord(pointer);
    if(key){$("code").value=key.split("/").pop();await openSession(key);}
  }catch(ex){unlock();error(ex.message || "保存データを確認できません。");}
  finally{restoring=false;redrawEntry();}
  if(!["complete","pending","debrief"].includes(page))await loadImages();
}
initialize();

