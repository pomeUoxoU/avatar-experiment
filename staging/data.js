export const SERIES = ["legs_first","arms_first"];
export const STAGES = Array.from({length:11}, (_, i) => i * 10);
export const label = n => String(n).padStart(3,"0");
export const conditions = () => SERIES.flatMap(series_name => STAGES.map(n => ({series_name,target_stage:label(n)})));
export function shuffled(seed) {
  let state = seed >>> 0;
  function random() {
    state = (state + 0x6D2B79F5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), 1 | state);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  }
  const rows = conditions();
  for (let i = rows.length-1; i > 0; --i) {
    const j = Math.floor(random() * (i + 1));
    [rows[i],rows[j]] = [rows[j],rows[i]];
  }
  return rows;
}
const TIME = () => new Date().toISOString();
function randomHex(bytes) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), n => n.toString(16).padStart(2,"0")).join("");
}
export const newParticipantCode = () => "QA-STG-"+randomHex(6).toUpperCase();
export function createSession(participant_id, mode, config) {
  const words = crypto.getRandomValues(new Uint32Array(5));
  const random_seed = words[0], session_id = Array.from(words.slice(1), n => n.toString(16).padStart(8,"0")).join("");
  return {experiment_version:config.version, execution_environment:"web_image", mode, participant_id, session_id,
    random_seed, consent_version:config.consentVersion, consent_time:TIME(), order:shuffled(random_seed),
    responses:[], interruptions:[], free_comment:"", completed_at:null, attempt:null, revision:0,
    upload_token:randomHex(32), receipt:null, start_registered:false, environment_checks:[],
    post_environment:null};
}
// An IndexedDB read/write transaction also serializes two tabs updating the same code.
let dbPromise;
function database() {
  if (!dbPromise) dbPromise = new Promise((resolve,reject) => {
    const request = indexedDB.open("avatar-observation-c11-staging",1);
    request.onupgradeneeded = () => request.result.createObjectStore("sessions");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  }).catch(error => {dbPromise = null; throw error;});
  return dbPromise;
}
export async function readRecord(key) {
  const db = await database();
  return new Promise((resolve,reject) => {
    const r = db.transaction("sessions").objectStore("sessions").get(key);
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
}
export async function storeRecord(key, next, expectedRevision, pointer=null) {
  const db = await database();
  return new Promise((resolve,reject) => {
    const tx = db.transaction("sessions","readwrite");
    const store = tx.objectStore("sessions");
    const get = store.get(key);
    let conflict = false;
    get.onsuccess = () => {
      if ((get.result?.revision ?? -1) !== expectedRevision) {conflict=true;tx.abort();return;}
      store.put(next,key);
      if(pointer)store.put(key,pointer);
    };
    tx.oncomplete = resolve;
    tx.onabort = () => reject(new Error(conflict ? "別のタブで記録が更新されました。このページを再読み込みしてください。" : "ブラウザに保存できません。空き容量とサイトデータの設定を確認してください。"));
  });
}
export async function setActive(pointer,key,previous) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("sessions","readwrite");
    const store=tx.objectStore("sessions");
    if(previous===undefined){
      store.put(key,pointer);
    }else{
      const get=store.get(pointer);
      get.onsuccess=()=>{if(get.result===previous)store.put(key,pointer);};
    }
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
  });
}
export function exported(s) {
  const {revision,attempt,upload_token,receipt,start_registered,...result} = s;
  return result;
}
export function asCSV(data) {
  const fields = ["participant_id","session_id","trial_order","series_name","target_stage","answer","stage_seconds",
    "playback_start_time","stopped_time","response_time","random_seed","analysis_condition","experiment_version",
    "execution_environment","mode","device_type","browser","screen_size","viewport_size","avatar_region_size",
    "orientation","rendered_image_size","pixel_ratio","actual_intervals_ms","frame_trace","initial_hold_ms","display_at_start","display_at_stop",
    "consent_version","consent_time","completed_at","interruptions","free_comment","environment_checks","post_environment"];
  const cell = v => '"' + (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v)).replaceAll('"','""') + '"';
  const lines = data.responses.map(r => {
    const row = {...r,consent_version:data.consent_version,consent_time:data.consent_time,completed_at:data.completed_at,
      interruptions:data.interruptions,free_comment:data.free_comment,environment_checks:data.environment_checks,
      post_environment:data.post_environment};
    return fields.map(f=>cell(row[f])).join(",");
  });
  return "\uFEFF" + [fields.join(","),...lines].join("\r\n") + "\r\n";
}
