import { supabase, authReady, ensureSupabaseReady, signUpWithEmail, signInWithEmail, sendPasswordReset, signOut, getSession, onAuthStateChange } from "./auth.js?v=20261202-perf-062b";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js?v=20261202-perf-062b";
import { createDmMediaTools } from "./dm-media.js?v=20261202-perf-062b";
import { optimizeImageFile } from "./image-optimizer.js?v=20261202-perf-062b";

const $ = (s, root=document) => root.querySelector(s);
const app = $("#app");
let data, currentGame = null;
let contentDataSource = "unavailable";
let bootDataReady = false;
let currentViewerIsBanned = false;
const VIEWER_BAN_CACHE_TTL_MS = 20000;
let viewerBanCache = {userId:null, checkedAt:0, value:false, promise:null};
const ADMIN_PERMISSION_CACHE_TTL_MS = 30000;
let adminPermissionCache = {userId:null, checkedAt:0, value:false, promise:null};
let adminDetailDataCache = {userId:null, loadedAt:0, promise:null};
const GAME_REVIEW_CACHE_TTL_MS = 20000;
const gameReviewBundleCache = new Map();
const SHOP_CATALOG_CACHE_TTL_MS = 300000;
const SHOP_CATALOG_STALE_MAX_MS = 900000;
const SHOP_VIEWER_CACHE_TTL_MS = 120000;
const PROFILE_DASHBOARD_CACHE_TTL_MS = 120000;
let shopCatalogCache = {loadedAt:0,data:null,promise:null};
let shopViewerCache = {userId:null,loadedAt:0,data:null,promise:null};
let profileDashboardCache = {userId:null,coreAt:0,core:null,corePromise:null,extrasAt:0,extras:null,extrasPromise:null};
let sessionResolutionPromise = null;
let homeCarouselTimer = null;
let homeTickerTimers = [];
let headerProfileUserId = null;
let gameReturnContext = null;
let gameSubpageReturnContext = null;
let pendingGameScrollRestore = null;
let gameDetailScrollHandler = null;
let gameServerCountdownTimer = null;
let notificationPollingTimer = null;
let notificationPollingUserId = null;
let notificationBadgeRequest = 0;
let notificationRealtimeChannel = null;
let notificationRealtimeUserId = null;
let notificationRealtimeStatus = "CLOSED";
const notificationRealtimeSeenIds = new Set();
const DESKTOP_NOTIFICATION_PREF_KEY = "qy-desktop-notifications";
const DEFAULT_NOTIFICATION_PREFERENCES = Object.freeze({
  social_enabled:true,message_enabled:true,growth_enabled:true,shop_enabled:true,system_enabled:true,
  quiet_hours_enabled:false,quiet_start:"22:00:00",quiet_end:"08:00:00"
});
let notificationPreferences = {...DEFAULT_NOTIFICATION_PREFERENCES};
let notificationPreferencesUserId = null;
let notificationPreferencesLoadPromise = null;
const safe = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const { renderDmAttachmentMarkup, hydrateDmMessageAttachments } = createDmMediaTools({ getSupabase: () => supabase, escapeHtml: safe });

const QY_REPORT_REASON_LABELS={
  spam:"垃圾广告或刷屏",scam:"诈骗、钓鱼或盗号",harassment:"骚扰、威胁或霸凌",abuse:"辱骂、仇恨或攻击性内容",
  inappropriate:"色情、暴力或其他不当内容",copyright:"版权或知识产权问题",privacy:"泄露隐私或个人资料",
  impersonation:"冒充官方、客服或其他玩家",malicious_link:"恶意链接或危险下载",other:"其他违规问题"
};
const QY_REPORT_TYPE_LABELS={
  player:"玩家账号",game:"游戏资料",announcement:"公告",redeem_code:"兑换码",community_post:"社区帖子",
  community_comment:"社区评论",game_review:"游戏测评",dm_message:"一对一私信",group_message:"群聊消息"
};
function qyReportButtonMarkup(type,id,title="举报内容"){
  if(id===undefined||id===null||String(id)==="")return "";
  return `<button type="button" class="qy-report-trigger" data-qy-report="${safe(type)}" data-qy-report-id="${safe(id)}" data-qy-report-title="${safe(title)}" aria-label="举报${safe(title)}">举报</button>`;
}
function closeQyReportDialog(overlay){
  if(!overlay)return;
  const focusTarget=overlay._returnFocus;
  document.removeEventListener("keydown",overlay._onKeydown);
  overlay.remove();
  if(focusTarget?.isConnected)focusTarget.focus({preventScroll:true});
}
function openQyReportDialog({type,id,title}={}){
  if(!activeSession?.user?.id){openAuth();return;}
  if(!supabase){toast("举报服务暂不可用，请稍后重试。");return;}
  if(!Object.prototype.hasOwnProperty.call(QY_REPORT_TYPE_LABELS,type)||String(id||"")===""){toast("举报对象无效。");return;}
  const existing=document.querySelector(".qy-report-backdrop");if(existing)return;
  const overlay=document.createElement("div");
  overlay.className="qy-report-backdrop";
  overlay._returnFocus=document.activeElement;
  overlay.innerHTML=`<section class="qy-report-dialog" role="dialog" aria-modal="true" aria-labelledby="qyReportDialogTitle">
    <header class="qy-report-dialog-head"><div><span class="profile-kicker">QINGYI CONTENT SAFETY</span><h2 id="qyReportDialogTitle">举报${safe(title||QY_REPORT_TYPE_LABELS[type])}</h2><p>请选择最符合情况的原因。举报会交由网站管理员核查，请勿提交虚假或恶意举报。</p></div><button type="button" class="ghost" data-qy-report-close aria-label="关闭举报窗口">关闭</button></header>
    <form class="qy-report-form" id="qyReportForm">
      <div class="qy-report-target"><small>举报对象</small><strong>${safe(QY_REPORT_TYPE_LABELS[type])} · ${safe(title||String(id))}</strong></div>
      <label class="admin-form-field"><span>举报原因</span><select name="reason" required>${Object.entries(QY_REPORT_REASON_LABELS).map(([value,label])=>`<option value="${value}">${safe(label)}</option>`).join("")}</select></label>
      <label class="admin-form-field"><span>补充说明（选填）</span><textarea name="details" rows="4" maxlength="1500" placeholder="请说明问题发生的位置、原因或其他有助核查的信息。"></textarea><small class="qy-report-field-note">最多 1500 字。请勿在此填写密码、验证码或支付资料。</small></label>
      <p class="qy-report-feedback" id="qyReportFeedback" role="status" aria-live="polite"></p>
      <div class="qy-report-form-actions"><button type="submit" class="primary">提交举报</button><button type="button" class="ghost" data-qy-report-close>取消</button></div>
    </form>
  </section>`;
  overlay._onKeydown=event=>{if(event.key==="Escape"){event.preventDefault();closeQyReportDialog(overlay);}};
  overlay.addEventListener("click",event=>{if(event.target===overlay||event.target.closest("[data-qy-report-close]")){event.preventDefault();closeQyReportDialog(overlay);}});
  document.addEventListener("keydown",overlay._onKeydown);
  document.body.append(overlay);
  const form=overlay.querySelector("#qyReportForm"),feedback=overlay.querySelector("#qyReportFeedback"),submit=form.querySelector('[type="submit"]');
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    const reason=form.elements.reason.value,details=String(form.elements.details.value||"").trim();
    submit.disabled=true;feedback.classList.remove("is-error");feedback.textContent="正在提交举报…";
    try{
      const {data:result,error}=await supabase.rpc("qy_submit_content_report",{
        p_target_type:type,p_target_id:String(id),p_reason:reason,p_details:details
      });
      if(error)throw error;
      if(!result?.id)throw new Error("服务器未返回举报编号，请稍后在重试前确认是否已经提交。");
      const reportId=String(result.id);
      feedback.textContent=`举报已提交（编号 #${reportId}）。请保存编号；处理结果有异议时，可在玩家服务中心 → 举报申诉中提交申诉。`;
      submit.textContent="已提交";
      const copyButton=document.createElement("button");
      copyButton.type="button";
      copyButton.className="secondary";
      copyButton.textContent="复制举报编号";
      copyButton.addEventListener("click",async()=>{
        try{
          if(!navigator.clipboard?.writeText)throw new Error("当前浏览器不支持自动复制");
          await navigator.clipboard.writeText(reportId);
          copyButton.textContent="编号已复制";
        }catch{
          feedback.textContent=`举报编号：#${reportId}。当前浏览器无法自动复制，请手动选择编号保存。`;
        }
      });
      form.querySelector(".qy-report-form-actions")?.prepend(copyButton);
    }catch(error){feedback.textContent=error?.message||"举报提交失败，请稍后重试。";feedback.classList.add("is-error");submit.disabled=false;}
  });
  form.querySelector("select")?.focus({preventScroll:true});
}
function bindQyContentReportDelegation(){
  // 使用捕获阶段，避免卡片/消息容器的点击处理提前 stopPropagation 导致举报按钮失效。
  document.addEventListener("click",event=>{
    const target=event.target instanceof Element?event.target:null;
    const button=target?.closest("[data-qy-report]");if(!button)return;
    event.preventDefault();event.stopPropagation();
    openQyReportDialog({type:button.dataset.qyReport,id:button.dataset.qyReportId,title:button.dataset.qyReportTitle||"举报内容"});
  },true);
}

const dateKey = () => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
function currentChinaAnnouncementTimestamp(now=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{
    timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",hourCycle:"h23"
  }).formatToParts(now).map(part=>[part.type,part.value]));
  return {date:`${parts.year}-${parts.month}-${parts.day}`,publishTime:`${parts.hour}:${parts.minute}`};
}
function announcementPublishedTimestamp(row){
  const date=String(row?.date||"").trim(),time=String(row?.publish_time||row?.publishTime||"").trim();
  if(/^\d{4}-\d{2}-\d{2}$/.test(date)){
    const hhmm=/^\d{1,2}:\d{2}(?::\d{2})?$/.test(time)?time:"00:00";
    const stamp=Date.parse(`${date}T${hhmm.length===5?hhmm+":00":hhmm}+08:00`);
    if(Number.isFinite(stamp))return stamp;
  }
  const created=Date.parse(String(row?.created_at||row?.createdAt||""));
  return Number.isFinite(created)?created:0;
}
function normalizeServerName(value){
  return String(value||"").trim().replace(/\s+/g,"").replace(/^第(?=\d+区)/,"").toLocaleLowerCase("zh-CN");
}
function parseAnnouncementPublishedAt(item){
  const stamp=announcementPublishedTimestamp(item);
  return Number.isFinite(stamp)?stamp:0;
}
function stripAnnouncementMarkup(value){
  return String(value||"").replace(/<[^>]*>/g," ").replace(/&nbsp;|&#160;/gi," ").replace(/&amp;/gi,"&").replace(/[０-９]/g,char=>String.fromCharCode(char.charCodeAt(0)-0xFEE0)).replace(/\s+/g," ").trim();
}
function extractServerNameFromAnnouncement(item){
  const structured=String(item?.serverName||item?.serverScheduleEntry?.server||item?.server_schedule_entry?.server||"").trim();
  if(structured)return structured;
  const title=stripAnnouncementMarkup(item?.title);
  const content=stripAnnouncementMarkup(item?.content);
  // Allow a common announcement typo/format such as "30日区" and normalize it to "30区".
  // The optional 日 is only accepted immediately before 区/服, so a date such as "11月30日 18:00"
  // cannot be mistaken for a server number.
  const pattern=/(?:第\s*)?([0-9]{1,4})\s*(?:日\s*)?(区|服)|\b(S\s*[0-9]{1,4}(?:\s*(?:区|服))?)/i;
  const match=title.match(pattern)||content.match(pattern);
  if(!match)return "";
  if(match[1]&&match[2])return `${match[1]}${match[2]}`;
  return String(match[3]||"").replace(/\s+/g,"").toUpperCase();
}
function extractAnnouncementOpenAt(item){
  const structured=item?.serverScheduleEntry?.opensAt||item?.server_schedule_entry?.opens_at||item?.serverOpenAt||item?.server_open_at||item?.opensAt||item?.openAt||item?.open_at;
  if(structured){
    const raw=String(structured).trim();
    const normalized=/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(raw)?`${raw.replace(" ","T")}${raw.length===16?":00":""}+08:00`:raw;
    const stamp=Date.parse(normalized);
    if(Number.isFinite(stamp))return {opensAt:normalized,time:new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(stamp)).replace(", "," ")};
  }
  const text=stripAnnouncementMarkup(`${item?.title||""}\n${item?.content||""}`);
  const patterns=[
    /(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*(?:日|号)?\s*(?:上午|中午|下午|晚上)?\s*(\d{1,2})\s*[:：点时]\s*(\d{2})?/, 
    /(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\s*(?:T|\s|，|,)*\s*(\d{1,2})[:：](\d{2})/,
    /(?:于|将于|开服时间|开放时间|开启时间|开服|开放)\s*[:：]?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*(?:日|号)\s*(上午|中午|下午|晚上)?\s*(\d{1,2})\s*[:：点时]\s*(\d{2})?/,
    /(\d{1,2})\s*月\s*(\d{1,2})\s*(?:日|号)[^\d]{0,24}(上午|中午|下午|晚上)?\s*(\d{1,2})\s*[:：点时]\s*(\d{2})?/
  ];
  let parts=null;
  for(let i=0;i<patterns.length&&!parts;i++){
    const match=text.match(patterns[i]);if(!match)continue;
    if(i<2)parts={year:Number(match[1]),month:Number(match[2]),day:Number(match[3]),hour:Number(match[4]),minute:Number(match[5]||0),period:""};
    else parts={year:0,month:Number(match[1]),day:Number(match[2]),period:match[3]||"",hour:Number(match[4]),minute:Number(match[5]||0)};
  }
  if(!parts)return null;
  if(!parts.year){
    const publicationDate=String(item?.date||"").match(/(20\d{2})[-/.年](\d{1,2})/);
    parts.year=publicationDate?Number(publicationDate[1]):new Date().getFullYear();
    if(publicationDate&&parts.month<Number(publicationDate[2])&&Number(publicationDate[2])-parts.month>6)parts.year+=1;
  }
  if(parts.period==="下午"||parts.period==="晚上")parts.hour=parts.hour%12+12;
  if(parts.period==="中午"&&parts.hour<11)parts.hour+=12;
  const {year,month,day,hour,minute}=parts;
  if(month<1||month>12||day<1||day>31||hour<0||hour>23||minute<0||minute>59)return null;
  const iso=`${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}T${String(hour).padStart(2,"0")}:${String(minute).padStart(2,"0")}:00+08:00`;
  const stamp=Date.parse(iso);if(!Number.isFinite(stamp))return null;
  const check=new Date(stamp+8*60*60*1000);
  if(check.getUTCFullYear()!==year||check.getUTCMonth()+1!==month||check.getUTCDate()!==day||check.getUTCHours()!==hour||check.getUTCMinutes()!==minute)return null;
  return {opensAt:iso,time:`${year}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")} ${String(hour).padStart(2,"0")}:${String(minute).padStart(2,"0")}`};
}
function getLatestGameServerSchedule(game){
  const candidates=(Array.isArray(game?.serverSchedule)?game.serverSchedule:[]).map((entry,index)=>({entry,source:0,publishedAt:0,index}));
  (Array.isArray(game?.announcements)?game.announcements:[]).forEach((item,index)=>{
    const semanticText=`${item?.category||""} ${item?.title||""} ${item?.content||""}`;
    if(!/(?:新区|新服|区服|开服|开放)/.test(semanticText))return;
    const server=extractServerNameFromAnnouncement(item);
    const opened=extractAnnouncementOpenAt(item);
    if(!server||!opened)return;
    candidates.push({entry:{server,time:opened.time,opensAt:opened.opensAt},source:1,publishedAt:parseAnnouncementPublishedAt(item),index});
  });
  const byServer=new Map();
  candidates.forEach(candidate=>{
    const name=normalizeServerName(candidate.entry?.server);
    const key=name||`__unnamed_${candidate.source}_${candidate.index}`;
    const previous=byServer.get(key);
    if(!previous||candidate.source>previous.source||(candidate.source===previous.source&&candidate.publishedAt>previous.publishedAt))byServer.set(key,candidate);
  });
  return [...byServer.values()].sort((a,b)=>{
    const aStamp=Date.parse(a.entry?.opensAt||a.entry?.time||"");
    const bStamp=Date.parse(b.entry?.opensAt||b.entry?.time||"");
    const aValid=Number.isFinite(aStamp),bValid=Number.isFinite(bStamp);
    if(aValid&&bValid&&aStamp!==bStamp)return bStamp-aStamp;
    if(aValid!==bValid)return aValid?-1:1;
    if(a.publishedAt!==b.publishedAt)return b.publishedAt-a.publishedAt;
    return b.index-a.index;
  }).slice(0,2).map(item=>item.entry);
}
function compareGameRows(a,b){
  const aOrder=Number(a?.sortOrder??a?.sort_order),bOrder=Number(b?.sortOrder??b?.sort_order);
  const orderDiff=(Number.isFinite(aOrder)?aOrder:0)-(Number.isFinite(bOrder)?bOrder:0);
  if(orderDiff)return orderDiff;
  const aId=String(a?.id||""),bId=String(b?.id||"");
  const aMatch=aId.match(/^games(\d+)$/i),bMatch=bId.match(/^games(\d+)$/i);
  if(aMatch&&bMatch)return Number(aMatch[1])-Number(bMatch[1]);
  return aId.localeCompare(bId,"en",{numeric:true,sensitivity:"base"})||String(a?.name||"").localeCompare(String(b?.name||""),"zh-CN");
}
function sortGameRows(rows){return [...(Array.isArray(rows)?rows:[])].sort(compareGameRows)}
function redeemCodePublishStamp(row){
  const raw=row?.publishedAt||row?.published_at||row?.createdAt||row?.created_at||"";
  const stamp=raw?Date.parse(raw):NaN;
  return Number.isFinite(stamp)?stamp:null;
}
function compareRedeemCodePublishOrder(a,b){
  const aStamp=redeemCodePublishStamp(a),bStamp=redeemCodePublishStamp(b);
  if(aStamp!==null&&bStamp!==null&&aStamp!==bStamp)return aStamp-bStamp;
  if(aStamp!==null&&bStamp===null)return -1;
  if(aStamp===null&&bStamp!==null)return 1;
  const aOrder=Number(a?.sortOrder??a?.sort_order),bOrder=Number(b?.sortOrder??b?.sort_order);
  if(Number.isFinite(aOrder)&&Number.isFinite(bOrder)&&aOrder!==bOrder)return aOrder-bOrder;
  const aId=Number(a?.id),bId=Number(b?.id);
  if(Number.isFinite(aId)&&Number.isFinite(bId)&&aId!==bId)return aId-bId;
  return String(a?.code||"").localeCompare(String(b?.code||""),"zh-CN");
}
let lastRemoteResourceStatus={games:false,announcements:false,redeemCodes:false,settings:false,shopCategories:false,shopProducts:false};
let lastRemoteContentMetrics=null;
const publicGameDetailCache=new Map();
const PUBLIC_GAME_DETAIL_CACHE_TTL_MS=60_000;
const PUBLIC_CONTENT_REQUEST_TIMEOUT_MS=8000;

async function fetchPublicContentTable(table,params){
  const startedAt=performance.now();
  const url=new URL(`${SUPABASE_URL}/rest/v1/${table}`);
  Object.entries(params||{}).forEach(([key,value])=>url.searchParams.set(key,String(value)));
  const controller=typeof AbortController==="function"?new AbortController():null;
  const timeoutId=controller?window.setTimeout(()=>controller.abort(),PUBLIC_CONTENT_REQUEST_TIMEOUT_MS):null;
  try{
    const response=await fetch(url.href,{
      method:"GET",
      headers:{apikey:SUPABASE_ANON_KEY,accept:"application/json"},
      cache:"no-store",
      signal:controller?.signal
    });
    if(!response.ok){
      const detail=(await response.text().catch(()=>"" )).slice(0,1200);
      const error=new Error(`${table} HTTP ${response.status}${detail?`: ${detail}`:""}`);
      error.status=response.status;
      try{error.code=JSON.parse(detail)?.code||null;}catch{error.code=null;}
      throw error;
    }
    const data=await response.json();
    return {data,elapsedMs:Math.round(performance.now()-startedAt),payloadBytes:Number(response.headers.get("content-length"))||new Blob([JSON.stringify(data)]).size,transport:"rest"};
  }catch(error){
    if(error?.name==="AbortError")throw new Error(`${table} 查询超过 ${PUBLIC_CONTENT_REQUEST_TIMEOUT_MS/1000} 秒`);
    throw error;
  }finally{
    if(timeoutId)window.clearTimeout(timeoutId);
  }
}

function normalizePublicAnnouncementRow(row){
  return {
    ...(row&&typeof row==="object"?row:{}),
    sourceKey:row?.sourceKey||row?.source_key||"",scope:row?.scope||"site",gameId:row?.gameId||row?.game_id||null,
    category:row?.category||"公告",title:row?.title||"",date:row?.date||"",publishTime:row?.publishTime||row?.publish_time||"",
    content:row?.content||"",pinned:!!row?.pinned,
    bannerImages:Array.isArray(row?.bannerImages)?row.bannerImages:(Array.isArray(row?.banner_images)?row.banner_images:[]),
    createdAt:row?.createdAt||row?.created_at||"",
    relatedGameIds:Array.isArray(row?.relatedGameIds)?row.relatedGameIds:(Array.isArray(row?.related_game_ids)?row.related_game_ids:[]),
    redeemCodes:Array.isArray(row?.redeemCodes)?row.redeemCodes:(Array.isArray(row?.redeem_codes)?row.redeem_codes:[])
  };
}
let publicSiteAnnouncementsHasMore=null;
let publicGameLaunchAnnouncementsLoadedCount=0;
let publicGameLaunchAnnouncementsHasMore=null;
async function loadContentFromSupabase(){
  const startedAt=performance.now();
  const bundleResult=await fetchPublicContentTable("rpc/qy_get_public_home_content",{});
  // fetchPublicContentTable returns the transport used for this request. Keep
  // the value local to this load so metrics never reference an undeclared name.
  const requestMode=bundleResult?.transport||"rest";
  const bundle=bundleResult.data;
  if(!bundle||typeof bundle!=="object"||!Array.isArray(bundle.games)||!Array.isArray(bundle.announcements)||!Array.isArray(bundle.gameAnnouncements)||!bundle.settings||typeof bundle.settings!=="object"){
    throw new Error("Supabase 首页摘要接口返回的数据结构不完整；请确认已执行迁移 060。");
  }
  const gameAnnouncementsById=new Map();
  bundle.gameAnnouncements.map(normalizePublicAnnouncementRow).forEach(item=>{
    const key=String(item.gameId||"");
    if(!key)return;
    if(!gameAnnouncementsById.has(key))gameAnnouncementsById.set(key,[]);
    gameAnnouncementsById.get(key).push(item);
  });
  const games=sortGameRows(bundle.games.map(row=>({
    id:String(row.id),name:row.name||"未命名游戏",status:row.status||"",statusLabel:row.statusLabel||row.status_label||"",
    isBest:!!(row.isBest??row.is_best),sortOrder:Number(row.sortOrder??row.sort_order)||0,sort_order:Number(row.sortOrder??row.sort_order)||0,
    createdAt:row.createdAt||row.created_at||"",publishedAt:row.publishedAt||row.published_at||"",
    updatedAt:row.updatedAt||row.updated_at||"",avatar:row.avatar||"",type:row.type||"",
    score:row.score??null,description:row.description||"",region:row.region||"",
    platforms:Array.isArray(row.platforms)?row.platforms:[],language:row.language||"",tags:Array.isArray(row.tags)?row.tags:[],
    announcements:gameAnnouncementsById.get(String(row.id))||[]
  })));
  const announcements=bundle.announcements.map(normalizePublicAnnouncementRow);
  publicSiteAnnouncementsHasMore=announcements.length>=30;
  publicGameLaunchAnnouncementsLoadedCount=Array.isArray(bundle.gameAnnouncements)?bundle.gameAnnouncements.length:0;
  publicGameLaunchAnnouncementsHasMore=publicGameLaunchAnnouncementsLoadedCount>=30;
  const remoteData={...(bundle.settings||{}),games,announcements,shopCatalog:null};
  const elapsedMs=Math.round(performance.now()-startedAt);
  const totalPayloadBytes=Number(bundleResult?.payloadBytes)||new Blob([JSON.stringify(bundle)]).size;
  const resourceStatus={games:true,announcements:true,settings:true,redeemCodes:null,shopCategories:null,shopProducts:null};
  lastRemoteResourceStatus={...resourceStatus};
  lastRemoteContentMetrics={
    elapsedMs,totalPayloadBytes,requestMode,resources:{homeSummary:{ms:bundleResult?.elapsedMs||elapsedMs,bytes:totalPayloadBytes,via:requestMode}},
    resourceStatus,complete:true,targetMs:1000,withinOneSecond:elapsedMs<=1000,
    errors:[],measuredAt:new Date().toISOString()
  };
  contentDataSource="supabase";
  console.info(`[青衣性能] Supabase 首页摘要 ${elapsedMs} ms（目标 ≤1000 ms，约 ${(totalPayloadBytes/1024).toFixed(1)} KB；${requestMode}）`);
  if(elapsedMs>1000)console.info("[青衣性能] 首页摘要超过 1 秒；请检查 Network RTT、数据库执行时间及响应体大小。");
  return remoteData;
}

async function loadPublicGameDetail(gameId,{force=false}={}){
  const id=String(gameId||"").trim();
  if(!id)throw new Error("游戏编号不能为空");
  const now=Date.now(),cached=publicGameDetailCache.get(id);
  if(!force&&cached?.data&&now-cached.loadedAt<PUBLIC_GAME_DETAIL_CACHE_TTL_MS)return cached.data;
  if(!force&&cached?.promise)return cached.promise;
  const entry=cached||{data:null,loadedAt:0,promise:null};
  const request=(async()=>{
    const result=await fetchPublicContentTable("rpc/qy_get_public_game_detail",{p_game_id:id});
    const payload=result.data;
    if(!payload?.game||payload.game.id!==id)throw new Error("该游戏暂不可用，可能已下架或不存在。");
    const content=payload.game.content&&typeof payload.game.content==="object"?payload.game.content:{};
    const announcements=(Array.isArray(payload.announcements)?payload.announcements:[]).map(row=>({
      ...(row.contentData&&typeof row.contentData==="object"?row.contentData:{}),
      sourceKey:row.sourceKey,scope:row.scope,gameId:row.gameId,category:row.category,title:row.title,
      date:row.date,publishTime:row.publishTime,content:row.content,pinned:!!row.pinned,
      bannerImages:Array.isArray(row.bannerImages)?row.bannerImages:[],createdAt:row.createdAt||""
    }));
    const redeemCodes=(Array.isArray(payload.redeemCodes)?payload.redeemCodes:[]).map(row=>({
      ...(row.contentData&&typeof row.contentData==="object"?row.contentData:{}),id:row.id,code:row.code,reward:row.reward,
      expiresAt:row.expiresAt,source:row.source,sortOrder:Number(row.sortOrder)||0,
      publishedAt:row.publishedAt||"",createdAt:row.createdAt||""
    }));
    const game={...content,id:payload.game.id,name:payload.game.name,status:payload.game.status,
      statusLabel:payload.game.statusLabel||payload.game.status,isBest:!!payload.game.isBest,
      sortOrder:Number(payload.game.sortOrder)||0,createdAt:payload.game.createdAt||"",publishedAt:payload.game.publishedAt||"",
      announcements,redeemCodes,announcementsHasMore:announcements.length>=30,redeemCodesHasMore:redeemCodes.length>=30};
    delete game.adminUrl;
    entry.data=game;entry.loadedAt=Date.now();
    return game;
  })();
  entry.promise=request;publicGameDetailCache.set(id,entry);
  try{return await request;}catch(error){if(publicGameDetailCache.get(id)===entry)publicGameDetailCache.delete(id);throw error;}
  finally{if(entry.promise===request)entry.promise=null;}
}

async function hydrateGameSummary(gameId){
  const id=String(gameId||"");
  const full=await loadPublicGameDetail(id);
  const index=(data.games||[]).findIndex(game=>String(game.id)===id);
  if(index>=0)data.games[index]={...data.games[index],...full};
  return index>=0?data.games[index]:full;
}
function contentImageUrl(value){
  if(typeof value!=="string"||!value.trim())return "";
  const raw=value.trim();
  if(/^images\/[\w./-]+$/.test(raw)&&!raw.includes(".."))return `./${raw}`;
  try{const url=new URL(raw,location.href);return url.protocol==="https:"?url.href:"";}catch{return "";}
}
function img(g){
  const fallback = safe((g.name || "青")[0]);
  const avatar=contentImageUrl(g.avatar);
  return avatar
    ? `<img class="cover" src="${safe(avatar)}" alt="${safe(g.name || "游戏封面")}" loading="lazy" decoding="async" data-fallback="${fallback}">`
    : `<div class="cover cover-fallback" aria-label="${safe(g.name || "游戏封面")}">${fallback}</div>`;
}
function card(g){return `<article class="game-card" data-game="${safe(g.id)}"><div class="game-top">${img(g)}<div style="min-width:0"><h3>${safe(g.name)}</h3><div class="type">${safe(g.type||"游戏")}</div></div></div><p class="game-desc">${safe(g.description)}</p><div class="meta"><span>${safe(g.statusLabel||g.status||"")}</span><span>★ ${safe(g.score??"暂无评分")}</span></div></article>`}
function section(title,sub,body,more=""){return `<section class="section"><div class="section-head"><div><h2>${title}</h2><p>${sub}</p></div>${more}</div>${body}</section>`}
function localGameImage(g){return contentImageUrl(g?.avatar)}
function gameAddedTimestamp(game){
  // “新”标签只认首次公开发布时间；created_at 可能只是批量导入时间，不能代表真实上架时间。
  const values=[game?.publishedAt,game?.published_at];
  for(const value of values){
    if(!value)continue;
    const stamp=Date.parse(String(value));
    if(Number.isFinite(stamp))return stamp;
  }
  return 0;
}
function stopHomeTimers(){
  if(homeCarouselTimer){clearInterval(homeCarouselTimer);homeCarouselTimer=null;}
  homeTickerTimers.forEach(timer=>clearInterval(timer));homeTickerTimers=[];
}
function stopGameServerCountdown(){
  if(gameServerCountdownTimer){clearInterval(gameServerCountdownTimer);gameServerCountdownTimer=null;}
}
function formatGameServerCountdown(milliseconds){
  const totalSeconds=Math.max(0,Math.floor(milliseconds/1000));
  const days=Math.floor(totalSeconds/86400);
  const hours=Math.floor((totalSeconds%86400)/3600);
  const minutes=Math.floor((totalSeconds%3600)/60);
  const seconds=totalSeconds%60;
  return `${days}天 ${String(hours).padStart(2,"0")}小时 ${String(minutes).padStart(2,"0")}分 ${String(seconds).padStart(2,"0")}秒`;
}
function updateGameServerCountdowns(){
  const rows=[...document.querySelectorAll("[data-server-opens-at]")];
  rows.forEach(row=>{
    const stamp=Number(row.dataset.serverOpensAt);
    const status=row.querySelector("[data-server-status]");
    const countdown=row.querySelector("[data-server-countdown]");
    if(!Number.isFinite(stamp)||!status||!countdown)return;
    const remaining=stamp-Date.now();
    if(remaining<=0){
      status.textContent="已开服";
      status.className="game-server-status is-open";
      countdown.textContent="新区已开放";
      row.classList.add("is-open");
      return;
    }
    status.textContent="即将开服";
    status.className="game-server-status is-upcoming";
    countdown.textContent=`开服倒计时：${formatGameServerCountdown(remaining)}`;
    row.classList.remove("is-open");
  });
}
function startGameServerCountdown(){
  stopGameServerCountdown();
  if(!document.querySelector("[data-server-opens-at]"))return;
  updateGameServerCountdowns();
  gameServerCountdownTimer=window.setInterval(updateGameServerCountdowns,1000);
}
function isNewGameAnnouncement(item){
  const raw=`${item?.category||""} ${item?.title||""}`;
  return /新游上架|新游上线|游戏上新/.test(raw);
}
function globalAnnouncementCategory(item){
  return isNewGameAnnouncement(item)?"新游上架":"青衣游戏网站公告";
}
function siteAnnouncementItems(){
  const siteItems=(data.announcements||[]).map((item,index)=>({
    item,index,category:globalAnnouncementCategory(item),source:"site",href:`#announcements/${index}`
  }));
  const newGames=(data.games||[]).flatMap(game=>(game.announcements||[]).map((item,index)=>({game,item,index})))
    .filter(({item})=>isNewGameAnnouncement(item))
    .map(({game,item,index})=>({
      item,index,gameId:game.id,category:"新游上架",source:"game-launch",
      href:`#new-game-announcement/${encodeURIComponent(game.id)}/${encodeURIComponent(`key:${item.sourceKey||item.source_key||index}`)}`
    }));
  return [...siteItems,...newGames].sort((a,b)=>
    Number(Boolean(b.item.pinned))-Number(Boolean(a.item.pinned))||
    `${b.item.date||""} ${b.item.publishTime||""}`.localeCompare(`${a.item.date||""} ${a.item.publishTime||""}`)
  );
}
function announcementBar(items,label,emptyText){
  if(!items.length)return `<div class="home-news-bar is-empty"><span class="home-news-dot" aria-hidden="true"></span><span class="home-news-label">${safe(label)}</span><strong>${safe(emptyText)}</strong></div>`;
  const first=items[0];
  return `<div class="home-news-bar" data-news-bar data-news-items="${items.length}">
    <span class="home-news-dot" aria-hidden="true"></span><span class="home-news-label">${safe(first.category)}</span>
    <a class="home-news-title" data-news-link href="${safe(first.href)}">${safe(first.item.title||"未命名公告")}</a>
    <a class="home-news-action" data-news-action href="${safe(first.href)}">快速查看 <span aria-hidden="true">→</span></a>
  </div>`;
}
function gameStatusGroup(game){
  const status=String(game?.status||"").toLowerCase();
  const label=String(game?.statusLabel||"");
  if(["public","open","launched"].includes(status))return "public";
  if(["beta","testing","internal_test"].includes(status))return "beta";
  if(["stopping","stopped","preparing_stop","prepare_stop","preparing_shutdown","shutdown_pending","closed","shutdown","offline","maintenance"].includes(status)||/准备停服|停服|下架|关闭/.test(label))return "stopped";
  if(status==="preparing"||/准备中|等待公测|即将上线/.test(label))return "preparing";
  return "other";
}
function home(){
  stopHomeTimers();
  const games=data.games||[];
  const featured=games.filter(g=>g.isBest);
  const featuredIds=new Set(featured.map(g=>String(g.id)));
  // 先取最新上架记录，再跳过已经属于编辑精选的游戏，继续向后补足 5 款。
  const latestNotFeatured=games
    .filter(g=>!featuredIds.has(String(g.id)))
    .sort((a,b)=>gameAddedTimestamp(b)-gameAddedTimestamp(a)||compareGameRows(b,a))
    .slice(0,5);
  const heroEntries=[
    ...featured.map(game=>({game,kind:"featured"})),
    ...latestNotFeatured.map(game=>({game,kind:"latest"}))
  ];
  const heroGames=heroEntries.map(entry=>entry.game);
  const best=featured;
  const announcements=siteAnnouncementItems();
  const pinned=announcements.filter(x=>x.item.pinned);
  const latest=announcements.filter(x=>!x.item.pinned);
  const filterDefs=[
    {key:"all",label:"全部"},
    {key:"public",label:"已公测"},
    {key:"beta",label:"内测中"},
    {key:"preparing",label:"准备中"},
    {key:"stopped",label:"准备停服 / 停服"}
  ];
  const availableGames=games.filter(g=>gameStatusGroup(g)!=="stopped");
  const statusCounts=Object.fromEntries(filterDefs.map(f=>[f.key,f.key==="all"?availableGames.length:games.filter(g=>gameStatusGroup(g)===f.key).length]));
  const heroSlides=heroEntries.length?heroEntries.map((entry,i)=>{
    const g=entry.game,src=localGameImage(g),isLatest=entry.kind==="latest";
    return `<article class="home-hero-slide ${i===0?"is-active":""}" data-hero-slide="${i}" aria-hidden="${i!==0}">
      ${src?`<img class="home-hero-image" src="${safe(src)}" alt="${safe(g.name)}" ${i===0?'fetchpriority="high"':'loading="lazy"'}>`:`<div class="home-hero-image home-hero-placeholder"></div>`}
      <div class="home-hero-scrim"></div>
      <div class="home-hero-copy"><span class="home-hero-kicker">青衣精选 · ${safe(g.type||"精品游戏")}</span>
        <div class="home-hero-badges"><span>${isLatest?"最新上架":"编辑精选"}</span></div>
        <h1>${safe(g.name)}</h1><p>${safe(g.description||"探索游戏世界，开启全新旅程。")}</p>
        <button class="home-hero-cta" type="button" data-enter-game="${safe(g.id)}">进入游戏 <span aria-hidden="true">→</span></button>
      </div><span class="home-hero-index">${String(i+1).padStart(2,"0")} / ${String(heroGames.length).padStart(2,"0")}</span>
    </article>`;
  }).join(""):'<div class="home-hero-slide is-active"><div class="home-hero-scrim"></div><div class="home-hero-copy"><span class="home-hero-kicker">QINGYI GAME</span><h1>发现值得体验的游戏</h1><p>持续整理游戏资讯、开服信息和玩家福利。</p><a class="home-hero-cta" href="#games">探索游戏大厅 →</a></div></div>';
  const dots=heroGames.map((g,i)=>`<button class="home-hero-dot ${i===0?"is-active":""}" type="button" data-hero-dot="${i}" aria-label="切换到第 ${i+1} 款游戏" aria-pressed="${i===0}"></button>`).join("");
  const picks=best.map(g=>{
    const src=localGameImage(g);
    return `<article class="editor-pick-card" data-game="${safe(g.id)}" tabindex="0" role="link" aria-label="查看${safe(g.name)}详情">
      <div class="editor-pick-cover">${src?`<img src="${safe(src)}" alt="${safe(g.name)}封面" loading="lazy">`:'<div class="cover-fallback">青</div>'}<span class="editor-pick-tag">编辑精选</span></div>
      <h3>${safe(g.name)}</h3><p>${safe(g.description||"游戏详情与最新资讯")}</p>
    </article>`;
  }).join("");
  const pinnedItems=pinned;
  const latestItems=latest;
  app.innerHTML=`<div class="home-page">
    <section class="home-hero" aria-label="精选游戏轮播">
      <div class="home-hero-track" id="homeHeroTrack">${heroSlides}</div>
      ${heroGames.length>1?`<button class="home-hero-arrow prev" id="homeHeroPrev" type="button" aria-label="上一款游戏">‹</button><button class="home-hero-arrow next" id="homeHeroNext" type="button" aria-label="下一款游戏">›</button>`:""}
      <div class="home-hero-controls"><div class="home-hero-dots" id="homeHeroDots">${dots}</div><span class="home-hero-hint">左右滑动发现更多游戏</span></div>
    </section>

    <section class="home-announcement-stack" aria-label="网站公告">
      <div class="home-announcement-heading"><span>青衣资讯</span><a href="#announcements">全部公告 →</a></div>
      ${announcementBar(pinnedItems,"置顶公告", "暂无置顶公告")}
      ${announcementBar(latestItems,"最新公告", "暂无公告更新")}
    </section>

    <section class="home-section editor-section">
      <div class="home-section-heading"><div><span class="home-section-eyebrow">CURATED FOR YOU</span><h2>编辑精选 <small>共 ${best.length} 款</small></h2><p>由青衣精选推荐，发现值得体验的游戏。</p></div><a href="#games" class="home-section-more">更多游戏 <span>→</span></a></div>
      <div class="editor-picks-track" aria-label="编辑精选游戏">${picks||'<div class="home-empty-card">精选游戏正在整理中。</div>'}</div>
    </section>

    <section class="home-section home-hall-section" id="homeGameHall">
      <div class="home-section-heading"><div><span class="home-section-eyebrow">EXPLORE GAMES</span><h2>游戏大厅 <small>共 ${availableGames.length} 款</small></h2><p>按游戏状态浏览，找到你感兴趣的作品。</p></div><a href="#games" class="home-section-more">全部游戏 <span>→</span></a></div>
      <div class="home-game-filters" id="homeGameFilters">${filterDefs.map((f,i)=>`<button type="button" class="home-filter ${i===0?"is-active":""}" data-home-filter="${f.key}" aria-pressed="${i===0}">${f.label}<span>${statusCounts[f.key]}</span></button>`).join("")}</div>
      <div class="home-game-grid" id="homeGameGrid"></div>
      <div class="home-hall-expand-wrap"><button type="button" class="home-hall-expand" id="homeHallExpand">展开剩余游戏 <span aria-hidden="true">⌄</span></button></div>
      <p class="home-filter-note" id="homeFilterNote" hidden>当前没有该状态的游戏，新增或调整游戏资料后会自动显示。</p>
    </section>

    <footer class="home-footer">
      <div class="home-footer-brand"><img src="./images/brand/qingyi-app-icon-512.png" alt="青衣游戏品牌图标" loading="lazy"><div><strong>青衣游戏 QINGYI GAME</strong><span>以游戏为桥 · 汇聚热爱玩家</span></div></div>
      <p>本网站所展示的游戏资料、图片、下载链接及其他文件仅供学习、交流与信息分享使用，不代表本站拥有相关内容的版权或知识产权。相关内容的版权及知识产权均归原权利人所有。若您认为本站所展示的内容侵犯了您的合法权益，请将侵权内容说明、相关权属证明及具体页面链接发送至邮箱 ${String(data.contact?.email||"").trim()?`<a href="mailto:${safe(String(data.contact.email).trim())}">${safe(String(data.contact.email).trim())}</a>`:"联系邮箱暂不可用"}。本站收到通知后将尽快核实；如确认存在侵权或收到有效权利通知，将及时删除、屏蔽或下架相关内容。</p>
      <small>© ${new Date().getFullYear()} 青衣游戏 · QINGYI GAME</small>
    </footer>
  </div>`;

  // Game carousel: auto-advance, arrows, indicator buttons and touch swipe.
  let activeSlide=0;
  const slides=[...app.querySelectorAll("[data-hero-slide]")];
  const dotsEls=[...app.querySelectorAll("[data-hero-dot]")];
  const showSlide=index=>{
    if(!slides.length)return;
    activeSlide=(index+slides.length)%slides.length;
    slides.forEach((el,i)=>{el.classList.toggle("is-active",i===activeSlide);el.setAttribute("aria-hidden",String(i!==activeSlide));});
    dotsEls.forEach((el,i)=>{el.classList.toggle("is-active",i===activeSlide);el.setAttribute("aria-pressed",String(i===activeSlide));});
  };
  app.querySelector("#homeHeroPrev")?.addEventListener("click",()=>showSlide(activeSlide-1));
  app.querySelector("#homeHeroNext")?.addEventListener("click",()=>showSlide(activeSlide+1));
  dotsEls.forEach(dot=>dot.addEventListener("click",()=>showSlide(Number(dot.dataset.heroDot))));
  const heroTrack=$("#homeHeroTrack");
  let touchStartX=null;
  heroTrack?.addEventListener("touchstart",e=>{touchStartX=e.changedTouches[0]?.clientX??null;},{passive:true});
  heroTrack?.addEventListener("touchend",e=>{if(touchStartX===null)return;const delta=e.changedTouches[0].clientX-touchStartX;if(Math.abs(delta)>45)showSlide(activeSlide+(delta<0?1:-1));touchStartX=null;},{passive:true});
  if(slides.length>1&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches)homeCarouselTimer=setInterval(()=>showSlide(activeSlide+1),5600);

  // Announcement bars rotate only when their respective list contains multiple items.
  const bindNewsBar=(bar,items)=>{
    if(!bar||items.length<2)return;
    let index=0;
    const title=bar.querySelector("[data-news-link]"),action=bar.querySelector("[data-news-action]");
    const timer=setInterval(()=>{
      index=(index+1)%items.length;
      const next=items[index];
      title.textContent=next.item.title||"未命名公告";title.href=next.href;
      const type=bar.querySelector(".home-news-label");if(type)type.textContent=next.category;
      action.href=next.href;
      bar.classList.add("is-switching");setTimeout(()=>bar.classList.remove("is-switching"),220);
    },5000);
    homeTickerTimers.push(timer);
  };
  const bars=[...app.querySelectorAll("[data-news-bar]")];
  bindNewsBar(bars[0],pinnedItems);bindNewsBar(bars[1],latestItems);

  // Game hall: filter by the source data's actual status and fold after 12 cards.
  let activeFilter="all",expanded=false;
  const grid=$("#homeGameGrid"),expandBtn=$("#homeHallExpand"),note=$("#homeFilterNote");
  const gameCard=g=>{
    const src=localGameImage(g),label=g.statusLabel||g.status||"遊戲";
    const publishedAt=gameAddedTimestamp(g),age=Date.now()-publishedAt,isRecent=publishedAt>0&&age>=0&&age<=3*24*60*60*1000;
    return `<article class="home-game-card" data-game="${safe(g.id)}" tabindex="0" role="link" aria-label="查看${safe(g.name)}详情">
      ${src?`<img class="home-game-icon cover" src="${safe(src)}" alt="${safe(g.name)}" loading="lazy" decoding="async" data-fallback="${safe((g.name||"青")[0])}">`:`<div class="home-game-icon cover cover-fallback">${safe((g.name||"青")[0])}</div>`}
      <div class="home-game-copy"><div class="home-game-title-row"><h3>${safe(g.name)}</h3>${isRecent?'<span class="home-new-badge">新</span>':""}</div><p>${safe(g.description||"暂无游戏简介")}</p><span class="home-game-status">${safe(label)}</span></div>
    </article>`;
  };
  const filteredGames=()=>activeFilter==="all"?availableGames:games.filter(g=>gameStatusGroup(g)===activeFilter);
  const renderHall=()=>{
    const filtered=filteredGames(),visible=expanded?filtered:filtered.slice(0,12);
    grid.innerHTML=visible.map(gameCard).join("")||`<div class="home-empty-card">${activeFilter==="stopped"?"目前没有准备停服或已停服的游戏。":"该分类暂时没有游戏。"}</div>`;
    expandBtn.hidden=filtered.length<=12;
    expandBtn.innerHTML=expanded?`收起游戏 <span aria-hidden="true">⌃</span>`:`展开剩余 ${filtered.length-12} 款 <span aria-hidden="true">⌄</span>`;
    note.hidden=filtered.length!==0;
  };
  app.querySelectorAll("[data-home-filter]").forEach(btn=>btn.addEventListener("click",()=>{
    activeFilter=btn.dataset.homeFilter;expanded=false;
    app.querySelectorAll("[data-home-filter]").forEach(b=>{const active=b===btn;b.classList.toggle("is-active",active);b.setAttribute("aria-pressed",String(active));});
    renderHall();
  }));
  expandBtn?.addEventListener("click",()=>{expanded=!expanded;renderHall();});
  renderHall();
}
function gamesPage(){
  const types=[...new Set((data.games||[]).map(g=>g.type).filter(Boolean))];
  const defaultVisibleCount=(data.games||[]).filter(g=>gameStatusGroup(g)!=="stopped").length;
  app.innerHTML=`<section><div class="section-head"><div><h2>游戏大厅</h2><p>按名称、类型、状态查找游戏，并查看开服与专属福利</p></div><span class="pill">${defaultVisibleCount} 款游戏</span></div>
  <div class="game-tools"><input class="search" id="gameSearch" placeholder="搜索游戏名称、类型或关键词…" aria-label="搜索游戏">
  <div class="filter-row"><select id="gameType" aria-label="游戏类型"><option value="">全部类型</option>${types.map(t=>`<option value="${safe(t)}">${safe(t)}</option>`).join("")}</select>
  <select id="gameStatus" aria-label="游戏状态"><option value="">全部状态（隐藏停服游戏）</option><option value="__stopped__">准备停服 / 停服</option>${[...new Set(data.games.filter(g=>gameStatusGroup(g)!=="stopped").map(g=>g.statusLabel||g.status).filter(Boolean))].map(s=>`<option value="${safe(s)}">${safe(s)}</option>`).join("")}</select>
  <select id="gameSort" aria-label="排序方式"><option value="default">默认排序</option><option value="score">评分优先</option><option value="name">名称排序</option><option value="newest">上架时间优先</option></select></div></div>
  <div class="filter-summary" id="gameCount"></div><div class="game-grid" id="gameGrid"></div></section>`;
  const search=$("#gameSearch"),type=$("#gameType"),status=$("#gameStatus"),sort=$("#gameSort");
  function update(){
    const q=search.value.trim().toLowerCase();
    const statusPool=data.games.filter(g=>{
      const group=gameStatusGroup(g);
      if(status.value==="__stopped__")return group==="stopped";
      if(!status.value)return group!=="stopped";
      return (g.statusLabel||g.status)===status.value;
    });
    let list=statusPool.filter(g=>(`${g.name||""} ${g.type||""} ${g.description||""} ${g.region||""} ${(Array.isArray(g.platforms)?g.platforms:[g.platforms].filter(Boolean)).join(" ")}`).toLowerCase().includes(q)
      &&(!type.value||g.type===type.value));
    if(sort.value==="score")list.sort((a,b)=>(Number(b.score)||0)-(Number(a.score)||0));
    if(sort.value==="name")list.sort((a,b)=>(a.name||"").localeCompare(b.name||"","zh-CN"));
    if(sort.value==="newest")list.sort((a,b)=>(b.newGameDate||"").localeCompare(a.newGameDate||""));
    $("#gameGrid").innerHTML=list.map(card).join("")||'<div class="empty">没有找到符合条件的游戏</div>';
    $("#gameCount").textContent=`显示 ${list.length} / ${statusPool.length} 款游戏`;
  }
  [search,type,status,sort].forEach(el=>el.addEventListener(el===search?"input":"change",update));
  update();
}
function detailSection(title,content){
  return `<section class="detail-extra"><h3>${safe(title)}</h3>${content}</section>`;
}
function formatGameText(value){
  const lines=String(value??"").replace(/\r/g,"").split("\n");
  const output=[];let listOpen=false;
  const inline=line=>safe(line).replace(/\*\*(.+?)\*\*/g,"<strong>$1</strong>");
  for(const raw of lines){
    const line=raw.trim();
    if(!line){if(listOpen){output.push("</ul>");listOpen=false;}continue;}
    const bullet=line.match(/^(?:[-*•]|\d+[.、])\s+(.+)$/);
    if(bullet){if(!listOpen){output.push('<ul class="game-rich-list">');listOpen=true;}output.push(`<li>${inline(bullet[1])}</li>`);continue;}
    if(listOpen){output.push("</ul>");listOpen=false;}
    output.push(`<p>${inline(line)}</p>`);
  }
  if(listOpen)output.push("</ul>");
  return output.join("")||'<p class="muted-note">暂无资料</p>';
}
function compactGamePreview(value,max=116){
  const text=String(value??"").replace(/\s+/g," ").trim();
  if(!text)return "点击阅读全文，查看完整资料。";
  return text.length>max?`${text.slice(0,max)}…`:text;
}
function renderFullVersionItem(item){
  return `<article class="game-content-detail-card"><h2>${safe(item.title||"版本设定")}</h2>${item.content?formatGameText(item.content):""}${Array.isArray(item.items)&&item.items.length?`<ul class="game-rich-list">${item.items.map(value=>`<li>${safe(value)}</li>`).join("")}</ul>`:""}${item.note?`<p class="muted-note">${safe(item.note)}</p>`:""}</article>`;
}
function renderFullPackageSection(section){
  return `<article class="game-content-detail-card"><h2>${safe(section.title||"礼包资料")}</h2>${section.subtitle?`<p class="game-content-detail-subtitle">${safe(section.subtitle)}</p>`:""}${Array.isArray(section.items)&&section.items.length?`<div class="game-package-list">${section.items.map(item=>`<div class="game-package-item"><strong>${safe(item.name||"礼包")}</strong><p>${safe(item.reward||"奖励内容暂未提供")}</p>${item.note?`<small>${safe(item.note)}</small>`:""}</div>`).join("")}</div>`:'<p class="muted-note">该项目暂未提供详细内容。</p>'}${section.note?`<p class="muted-note">${safe(section.note)}</p>`:""}</article>`;
}
function renderVersionSettings(items,gameId){
  if(!Array.isArray(items)||!items.length)return '<div class="game-detail-empty">该游戏暂未提供版本设定资料。</div>';
  return `<div class="game-reading-grid">${items.map((item,index)=>{
    const teaser=compactGamePreview(item.content||(item.items||[]).slice(0,2).join("；")||item.note||"");
    const count=Array.isArray(item.items)?item.items.length:0;
    return `<article class="game-reading-card"><span class="game-reading-eyebrow">VERSION GUIDE · ${String(index+1).padStart(2,"0")}</span><h3>${safe(item.title||"版本设定")}</h3><p>${safe(teaser)}</p><div class="game-reading-card-footer"><small>${count?`${count} 项设定`:"阶段说明"}</small><a href="#game-content/${encodeURIComponent(gameId)}/version-${index}">阅读全文 <span aria-hidden="true">→</span></a></div></article>`;
  }).join("")}</div>`;
}
function renderPackageSections(entries,gameId,kind){
  if(!Array.isArray(entries)||!entries.length)return "";
  const label=kind==="crown"?"冠名规则":"玩家礼包";
  return `<div class="game-reading-grid">${entries.map(({section,index})=>{
    const items=Array.isArray(section.items)?section.items:[];
    const teaser=compactGamePreview(section.subtitle||items.slice(0,2).map(item=>`${item.name||""}：${item.reward||""}`).join("；")||section.note||"");
    const token=`${kind}-${index}`;
    return `<article class="game-reading-card"><span class="game-reading-eyebrow">${safe(label)} · ${items.length} 项内容</span><h3>${safe(section.title||label)}</h3><p>${safe(teaser)}</p><div class="game-reading-card-footer"><small>${items.length?`${items.length} 项资料`:"详细说明"}</small><a href="#game-content/${encodeURIComponent(gameId)}/${token}">阅读全文 <span aria-hidden="true">→</span></a></div></article>`;
  }).join("")}</div>`;
}
function splitGamePackages(game){
  const pkg=game?.rechargePackages||{};
  const sections=Array.isArray(pkg.sections)?pkg.sections:[];
  const entries=sections.map((section,index)=>({section,index}));
  const crown=entries.filter(({section})=>/冠名/.test(String(section.title||"")));
  const gifts=entries.filter(entry=>!crown.includes(entry));
  return {intro:String(pkg.intro||""),gifts,crown};
}
function rememberGameSubpageOrigin(gameId){
  gameSubpageReturnContext={gameId,scrollY:Math.max(0,window.scrollY||0)};
}
async function gameContentDetail(gameId,token){
  const expectedHash=`#game-content/${encodeURIComponent(gameId)}/${token}`;
  let game=(data.games||[]).find(item=>item.id===gameId);
  try{game=await hydrateGameSummary(gameId);}catch(error){if(location.hash!==expectedHash)return;app.innerHTML=`<section class="game-detail-page"><div class="game-detail-empty">无法读取完整游戏资料：${safe(error.message||"请稍后重试")}<p><a href="#game/${encodeURIComponent(gameId)}">返回游戏详情</a></p></div></section>`;return;}
  if(location.hash!==expectedHash)return;
  if(!game){location.hash="games";return;}
  const pkg=game.rechargePackages||{};
  const sections=Array.isArray(pkg.sections)?pkg.sections:[];
  let category="游戏资料",title="资料详情",subtitle="",content="";
  let match;
  if((match=String(token||"").match(/^version-(\d+)$/))){
    const item=(Array.isArray(game.versionSettings)?game.versionSettings:[])[Number(match[1])];
    if(!item){location.hash=`game/${encodeURIComponent(gameId)}`;return;}
    category="版本设定";title=item.title||"版本设定";subtitle="游戏版本与成长阶段的完整说明。";content=renderFullVersionItem(item);
  }else if(token==="gift-daily"&&game.dailyBenefits){
    category="玩家礼包";title="每日福利";subtitle="该游戏提供的每日福利说明。";content=`<article class="game-content-detail-card">${formatGameText(game.dailyBenefits)}</article>`;
  }else if((match=String(token||"").match(/^(gift|crown)-(\d+)$/))){
    const index=Number(match[2]);const section=sections[index];
    if(!section||((match[1]==="crown")!==/冠名/.test(String(section.title||"")))){location.hash=`game/${encodeURIComponent(gameId)}`;return;}
    category=match[1]==="crown"?"冠名规则与奖励":"玩家礼包";title=section.title||category;subtitle=section.subtitle||pkg.intro||"查看该项目的完整资料。";content=renderFullPackageSection(section);
  }else{location.hash=`game/${encodeURIComponent(gameId)}`;return;}
  app.innerHTML=`<article class="game-detail-page game-content-detail-page">
    <div class="game-detail-backbar"><a class="game-back-button" href="#game/${encodeURIComponent(gameId)}" data-game-subpage-back><span aria-hidden="true">←</span> 返回游戏详情</a><span class="game-detail-backbar-label">${safe(game.name)}</span><span class="game-detail-backbar-spacer" aria-hidden="true"></span></div>
    <header class="game-content-detail-hero"><span class="game-reading-eyebrow">${safe(category)}</span><h1>${safe(title)}</h1><p>${safe(subtitle)}</p><div class="game-content-parent">所属游戏：${safe(game.name)}</div></header>
    <div class="game-content-detail-body">${content}</div>
  </article>
  <aside class="game-detail-actions" aria-label="游戏快捷操作"><div class="game-detail-action-inner">${gameAction("立即注册",game.registerUrl,"register","✎")}${gameAction("下载游戏",game.downloadUrl,"download","↓")}${gameAction("游戏商城",game.shopUrl,"shop","▣")}</div></aside>`;
  window.scrollTo({top:0,behavior:"auto"});
}
function codeExpiryInfo(code){
  const explicit=String(code.expiryLabel||code.expiryNote||"").trim();
  const source=String(code.source||"");
  const normalizedExpiryText=`${explicit}${source}`.replace(/[\s:：，,。]/g,"");
  const isBetaEnd=code.expiryMode==="beta_end"||code.expiry_mode==="beta_end"||/有效期至内测结束/.test(normalizedExpiryText);
  if(code.expiresAt){
    const stamp=Date.parse(code.expiresAt);
    const date=Number.isFinite(stamp)?new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(stamp)):String(code.expiresAt);
    return {label:explicit||`有效期至 ${date}`,status:Number.isFinite(stamp)&&stamp<Date.now()?"expired":"active",statusText:Number.isFinite(stamp)&&stamp<Date.now()?"已过期":"有效"};
  }
  const label=isBetaEnd?(explicit||"有效期至内测结束"):(explicit||(/永久有效|长期有效/.test(normalizedExpiryText)?"永久有效":"有效期未注明"));
  if(isBetaEnd)return {label,status:"test-period",statusText:"内测期间"};
  if(/永久有效|长期有效/.test(label))return {label,status:"active",statusText:"有效"};
  return {label,status:"unknown",statusText:"状态待确认"};
}
function renderRedeemCodes(codes){
  if(!Array.isArray(codes)||!codes.length)return '<div class="game-detail-empty">这款游戏暂时没有可展示的兑换码。</div>';
  return `<div class="redeem-code-list">${codes.map((code,index)=>{
    const expiry=codeExpiryInfo(code);
    return `<article class="redeem-code-row"><div class="redeem-code-main"><div class="redeem-code-top"><span class="redeem-code-index">${String(index+1).padStart(2,"0")}</span><code class="redeem-code-text" aria-label="兑换码，可手动选择复制">${safe(code.code||"未命名兑换码")}</code><span class="redeem-code-status is-${expiry.status}">${safe(expiry.statusText)}</span></div><p class="redeem-code-reward">${safe(code.reward||"奖励内容暂未提供").replace(/\n/g,"<br>")}</p><small class="redeem-code-expiry">${safe(expiry.label)}</small></div><div class="redeem-code-row-actions"><button type="button" class="code-chip redeem-copy-btn" data-copy="${safe(code.code||"")}">复制兑换码</button>${qyReportButtonMarkup("redeem_code",code.id,`兑换码 ${code.code||""}`)}</div></article>`;
  }).join("")}</div><p class="redeem-manual-hint">也可以长按或拖动选中兑换码文本，使用设备自带的复制功能。</p>`;
}
function validGameExternalUrl(value){
  if(typeof value!=="string"||!value.trim())return "";
  try{const url=new URL(value.trim());return ["http:","https:"].includes(url.protocol)?url.href:"";}catch{return "";}
}
function gameAction(label,url,kind,icon){
  const href=validGameExternalUrl(url);
  return href?`<a class="game-detail-action ${kind}" href="${safe(href)}" target="_blank" rel="noopener noreferrer"><span class="game-detail-action-icon" aria-hidden="true">${icon}</span><span>${label}</span><span class="game-detail-action-arrow" aria-hidden="true">↗</span></a>`:`<span class="game-detail-action is-disabled ${kind}" aria-disabled="true" title="该游戏暂未提供此链接"><span class="game-detail-action-icon" aria-hidden="true">${icon}</span><span>${label}</span><small>暂未开放</small></span>`;
}
function stopGameDetailScrollTracking(){
  if(gameDetailScrollHandler){
    window.removeEventListener("scroll",gameDetailScrollHandler);
    window.removeEventListener("resize",gameDetailScrollHandler);
    gameDetailScrollHandler=null;
  }
}
function bindGameDetailNavigation(){
  stopGameDetailScrollTracking();
  const sections=[...document.querySelectorAll("[data-game-detail-section]")];
  const tabs=[...document.querySelectorAll("[data-game-section]")];
  if(!sections.length||!tabs.length)return;
  let ticking=false;
  let lastActiveSection=null;
  const update=()=>{
    const stickyBottom=(document.querySelector(".game-detail-tabs")?.getBoundingClientRect().bottom||130)+32;
    let active=sections[0];
    for(const section of sections){if(section.getBoundingClientRect().top<=stickyBottom)active=section;else break;}
    const activeName=active.dataset.gameDetailSection;
    tabs.forEach(tab=>{
      const selected=tab.dataset.gameSection===activeName;
      tab.classList.toggle("is-active",selected);
      if(selected)tab.setAttribute("aria-current","location");else tab.removeAttribute("aria-current");
    });
    if(activeName!==lastActiveSection){
      lastActiveSection=activeName;
      const activeTab=tabs.find(tab=>tab.dataset.gameSection===activeName);
      const tabNav=activeTab?.parentElement;
      if(activeTab&&tabNav&&tabNav.scrollWidth>tabNav.clientWidth){
        const targetLeft=Math.max(0,activeTab.offsetLeft-(tabNav.clientWidth-activeTab.offsetWidth)/2);
        tabNav.scrollTo({left:targetLeft,behavior:window.matchMedia?.("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
      }
    }
  };
  gameDetailScrollHandler=()=>{
    if(ticking)return;ticking=true;
    requestAnimationFrame(()=>{update();ticking=false;});
  };
  window.addEventListener("scroll",gameDetailScrollHandler,{passive:true});
  window.addEventListener("resize",gameDetailScrollHandler,{passive:true});
  update();
}
function rememberGameNavigationOrigin(){
  const current=location.hash||"#home";
  const currentPage=current.slice(1).split("/")[0];
  if(currentPage==="game")return;
  gameReturnContext={hash:current,scrollY:window.scrollY||0};
}
function returnFromGameDetail(){
  const context=gameReturnContext;
  if(!context){location.hash="games";return;}
  gameReturnContext=null;
  const target=context.hash||"#home";
  pendingGameScrollRestore=Math.max(0,Number(context.scrollY)||0);
  if(location.hash===target){
    const y=pendingGameScrollRestore;pendingGameScrollRestore=null;window.scrollTo({top:y,behavior:"auto"});
  }else location.hash=target.startsWith("#")?target.slice(1):target;
}
async function detail(id){
  const summary=(data.games||[]).find(x=>String(x.id)===String(id));
  if(!summary){route();return;}
  const routeHash=`#game/${encodeURIComponent(id)}`;
  app.innerHTML=`<section class="game-detail-page"><div class="game-detail-empty"><span class="profile-loading">正在从 Supabase 读取游戏完整资料…</span></div></section>`;
  try{
    const g=await hydrateGameSummary(id);
    if(location.hash!==routeHash)return;
    renderGameDetail(g);
  }catch(error){
    if(location.hash!==routeHash)return;
    app.innerHTML=`<section class="game-detail-page"><div class="game-detail-empty"><strong>游戏资料暂时无法读取</strong><p>${safe(error.message||"请检查网络后重试")}</p><button class="primary" type="button" id="gameDetailRetry">重新读取</button><a class="more" href="#games">返回游戏大厅</a></div></section>`;
    $("#gameDetailRetry")?.addEventListener("click",()=>{publicGameDetailCache.delete(String(id));detail(id);});
  }
}
function renderGameDetail(g){
  currentGame=g;
  const codes=Array.isArray(g.redeemCodes)?g.redeemCodes:[];
  const servers=getLatestGameServerSchedule(g);
  const anns=Array.isArray(g.announcements)?g.announcements:[];
  const gameNewsItems=anns.map((item,index)=>({item,index})).filter(({item})=>!isNewGameAnnouncement(item))
    .sort((a,b)=>`${b.item.date||""} ${b.item.publishTime||""}`.localeCompare(`${a.item.date||""} ${a.item.publishTime||""}`));
  const packageGroups=splitGamePackages(g);
  const heroSrc=localGameImage(g);
  const introHtml=`<div class="game-intro-copy">${formatGameText(g.longDescription||g.description||"暂无介绍")}</div>${g.notice?`<aside class="game-detail-notice"><strong>温馨提示</strong><p>${safe(g.notice)}</p></aside>`:""}`;
  const serverHtml=`${g.serverScheduleNote?`<p class="game-section-note">${safe(g.serverScheduleNote)}</p>`:""}${servers.length?`<div class="game-server-list">${servers.map((server,index)=>{
    const stamp=Date.parse(server?.opensAt||server?.time||"");
    const hasValidTime=Number.isFinite(stamp);
    const isOpen=hasValidTime&&stamp<=Date.now();
    const statusLabel=hasValidTime?(isOpen?"已开服":"即将开服"):"时间待确认";
    const statusClass=hasValidTime?(isOpen?"is-open":"is-upcoming"):"is-unknown";
    return `<article class="game-server-row" ${hasValidTime?`data-server-opens-at="${stamp}"`:""}><div class="game-server-name"><span>${String(index+1).padStart(2,"0")}</span><div class="game-server-title"><div class="game-server-title-line"><strong>${safe(server.server||"新区")}</strong><span class="game-server-status ${statusClass}" ${hasValidTime?"data-server-status":""}>${statusLabel}</span></div>${server.season?`<small>${safe(server.season)}</small>`:""}</div></div><div class="game-server-time"><strong>${safe(server.time||server.opensAt||"时间待公布")}</strong><small class="game-server-countdown" ${hasValidTime?"data-server-countdown":""}>${hasValidTime?(isOpen?"新区已开放":"开服倒计时计算中…"):"开服时间待确认"}</small></div></article>`;
  }).join("")}</div>`:'<div class="game-detail-empty">暂无开服时间表，后续有新区资料时会在这里更新。</div>'}`;
  const gameNewsCategories=[...new Set(gameNewsItems.map(({item})=>String(item.category||"游戏公告").trim()||"游戏公告"))];
  const gameNewsCategoryCounts=new Map(gameNewsCategories.map(category=>[category,gameNewsItems.filter(({item})=>(String(item.category||"游戏公告").trim()||"游戏公告")===category).length]));
  const newsHtml=gameNewsItems.length?`<div class="game-announcement-browser"><div class="game-announcement-filters" id="gameAnnouncementFilters" role="group" aria-label="筛选游戏公告类型"><button type="button" class="game-news-filter is-active" data-game-news-filter="all" aria-pressed="true">全部公告 <span>${gameNewsItems.length}</span></button>${gameNewsCategories.map(category=>`<button type="button" class="game-news-filter" data-game-news-filter="${safe(category)}" aria-pressed="false">${safe(category)} <span>${gameNewsCategoryCounts.get(category)||0}</span></button>`).join("")}</div><div class="game-news-list">${gameNewsItems.map(({item,index})=>{
    const excerpt=String(item.content||"").replace(/\s+/g," ").trim();
    const banner=Array.isArray(item.bannerImages)&&item.bannerImages.length;
    const category=String(item.category||"游戏公告").trim()||"游戏公告";
    return `<article class="game-news-card" data-game-news-card data-game-news-category="${safe(category)}"><div class="announcement-meta"><span class="tag">${safe(category)}</span><span>${safe(item.date||"")}${item.publishTime?` · ${safe(item.publishTime)}`:""}</span></div><h3>${safe(item.title||"游戏公告")}</h3><p>${safe(excerpt.slice(0,138)|| (banner?"本公告包含图片内容，请进入详情查看。":"公告详情请进入阅读全文查看。"))}${excerpt.length>138?"…":""}</p><a class="more" href="#game-announcement/${encodeURIComponent(g.id)}/${index}">阅读全文 <span aria-hidden="true">→</span></a></article>`;
  }).join("")}</div>${g.announcementsHasMore?'<button type="button" class="game-detail-load-more" id="loadMoreGameNews">加载更多公告</button>':""}</div>`:'<div class="game-detail-empty">暂无游戏公告。游戏更新、活动和福利公告会显示在这里。</div>';
  const giftDailyCard=g.dailyBenefits?`<article class="game-reading-card daily-benefit-card"><span class="game-reading-eyebrow">DAILY BENEFITS</span><h3>每日福利</h3><p>${safe(compactGamePreview(g.dailyBenefits))}</p><div class="game-reading-card-footer"><small>福利说明</small><a href="#game-content/${encodeURIComponent(g.id)}/gift-daily">阅读全文 <span aria-hidden="true">→</span></a></div></article>`:"";
  const giftIntro=packageGroups.gifts.length&&packageGroups.intro?`<p class="game-section-note">${safe(packageGroups.intro)}</p>`:"";
  const giftContent=`${giftIntro}${giftDailyCard}${packageGroups.gifts.length?renderPackageSections(packageGroups.gifts,g.id,"gift"):""}`;
  const giftHtml=giftContent||'<div class="game-detail-empty">该游戏暂未提供玩家礼包资料。</div>';
  const crownIntro=packageGroups.crown.length&&!packageGroups.gifts.length&&packageGroups.intro?`<p class="game-section-note">${safe(packageGroups.intro)}</p>`:"";
  const crownHtml=packageGroups.crown.length?`${crownIntro}${renderPackageSections(packageGroups.crown,g.id,"crown")}`:'<div class="game-detail-empty">该游戏暂未提供冠名规则与奖励资料。</div>';
  const platforms=Array.isArray(g.platforms)?g.platforms.filter(Boolean):[g.platforms].filter(Boolean);
  const tags=Array.isArray(g.tags)?g.tags.filter(Boolean):[];
  const facts=[
    {label:"游戏类型",value:g.type||"暂未提供"},
    {label:"游戏标签",value:tags.length?tags.join("、"):"暂未设置标签"},
    {label:"游戏平台",value:platforms.length?platforms.join("、"):"暂未提供"},
    {label:"运营地区",value:g.region||"暂未提供"},
    {label:"游戏语言",value:(Array.isArray(g.language)?g.language.filter(Boolean).join("、"):g.language)||"暂未提供"},
    {label:"游戏状态",value:g.statusLabel||g.status||"暂未提供"}
  ];
  const infoHtml=`<div class="game-info-grid">${facts.map(f=>`<div class="game-info-item"><small>${safe(f.label)}</small><strong>${safe(f.value)}</strong></div>`).join("")}</div>${validGameExternalUrl(g.pcDownloadUrl)?`<a class="game-pc-download" href="${safe(validGameExternalUrl(g.pcDownloadUrl))}" target="_blank" rel="noopener noreferrer">PC 版本下载 ↗</a>`:""}`;
  app.innerHTML=`<article class="game-detail-page">
    <div class="game-detail-backbar"><button class="game-back-button" type="button" data-game-back><span aria-hidden="true">←</span> 返回</button><span class="game-detail-backbar-label">游戏详情</span><span class="game-detail-backbar-spacer" aria-hidden="true"></span></div>
    <header class="game-detail-hero" ${heroSrc?`style="--game-hero-art:url('${safe(heroSrc)}')"`:""}>
      <div class="game-detail-hero-content">
        <div class="game-detail-avatar">${img(g)}</div>
        <div class="game-detail-identity"><div class="game-detail-status"><span>${safe(g.statusLabel||g.status||"游戏")}</span>${g.newGameDate?`<span>上架 ${safe(g.newGameDate)}</span>`:""}</div><h1>${safe(g.name)}</h1><p>${safe(g.description||"游戏详情与最新资讯")}</p><div class="game-detail-type">${safe(g.type||"游戏")}</div><div class="game-detail-hero-rating" id="gameHeroRating">读取评分中…</div><div class="game-notification-subscription"><button type="button" class="game-notification-subscribe" id="gameNotificationSubscribe" data-game-id="${safe(g.id)}" disabled>正在读取订阅状态…</button><small id="gameNotificationSubscribeHint">订阅后，这款游戏发布新公告时会收到个人通知。</small></div><div class="game-detail-report-actions">${qyReportButtonMarkup("game",g.id,`${g.name}游戏资料`)}</div></div>
      </div>
    </header>
    <section id="gameDetailAdminTools" class="game-detail-admin-tools" aria-label="管理员游戏详情快捷管理" hidden>
      <div class="game-detail-admin-tools-heading">
        <div><span class="game-detail-admin-eyebrow">ADMIN QUICK ACTIONS</span><h2>游戏内容管理</h2><p>无需返回管理后台，可直接维护当前游戏的公告、兑换码及资料。</p></div>
        <span class="game-detail-admin-secure">管理员专用</span>
      </div>
      <div class="game-detail-admin-actions">
        <button type="button" data-game-admin-action="publish-announcement"><span>＋</span><strong>发布公告</strong><small>为当前游戏发布专属公告</small></button>
        <button type="button" data-game-admin-action="edit-announcement"><span>✎</span><strong>编辑公告</strong><small>修改或管理当前游戏公告</small></button>
        <button type="button" data-game-admin-action="add-code"><span>＋</span><strong>新增兑换码</strong><small>自动关联当前游戏</small></button>
        <button type="button" data-game-admin-action="edit-code"><span>✎</span><strong>编辑兑换码</strong><small>修改当前游戏已有兑换码</small></button>
        <button type="button" data-game-admin-action="add-version"><span>＋</span><strong>增加版本设定</strong><small>新增版本章节及要点</small></button>
        <button type="button" data-game-admin-action="add-gift"><span>＋</span><strong>增加玩家礼包</strong><small>新增礼包区块及奖励内容</small></button>
      </div>
      <p class="game-detail-admin-feedback" data-game-admin-feedback role="status" aria-live="polite"></p>
    </section>
    <div id="adminAnnouncementFormHost" class="game-detail-editor-host"></div>
    <div id="adminCodeFormHost" class="game-detail-editor-host"></div>
    <div id="adminGameFormHost" class="game-detail-editor-host"></div>
    <div id="gameAdminPickerHost" class="game-detail-editor-host"></div>
    <nav class="game-detail-tabs" aria-label="游戏详情导航">
      <button type="button" class="is-active" data-game-section="intro" aria-current="location">游戏介绍</button>
      <button type="button" data-game-section="servers">开服时间表</button>
      <button type="button" data-game-section="news">游戏公告</button>
      <button type="button" data-game-section="version">版本设定</button>
      <button type="button" data-game-section="gifts">玩家礼包</button>
      <button type="button" data-game-section="crown">冠名规则与奖励</button>
      <button type="button" data-game-section="codes">游戏兑换码</button>
    </nav>
    ${(()=>{
      const pinned=anns.map((item,index)=>({item,index}))
        .filter(({item})=>!!item.pinned)
        .sort((a,b)=>parseAnnouncementPublishedAt(b.item)-parseAnnouncementPublishedAt(a.item)||b.index-a.index)
        .slice(0,5);
      return pinned.length?`<section class="game-detail-pinned-announcements" aria-label="置顶公告">
        <div class="game-detail-pinned-heading"><span>📌 置顶公告</span><small>最多展示 5 条</small></div>
        <div class="game-detail-pinned-list">${pinned.map(({item,index})=>`<a class="game-detail-pinned-item" href="#game-announcement/${encodeURIComponent(g.id)}/${index}">
          <strong>${safe(item.title||"游戏公告")}</strong>
          <time>${safe([item.date,item.publishTime].filter(Boolean).join(" · ")||"发布时间待补充")}</time>
        </a>`).join("")}</div>
      </section>`:"";
    })()}
    <div class="game-detail-sections">
      <section class="game-detail-section" id="game-section-intro" data-game-detail-section="intro"><div class="game-section-heading"><span>01 / INTRODUCTION</span><h2>游戏介绍</h2><p>了解游戏背景与核心玩法。</p></div><div class="game-detail-panel">${introHtml}</div></section>
      <section class="game-detail-section" id="game-section-servers" data-game-detail-section="servers"><div class="game-section-heading"><span>02 / SERVER SCHEDULE</span><h2>开服时间表</h2><p>查看新区开放安排及相关说明。</p></div><div class="game-detail-panel">${serverHtml}</div></section>
      <section class="game-detail-section" id="game-section-news" data-game-detail-section="news"><div class="game-section-heading"><span>03 / GAME NEWS</span><h2>游戏公告</h2><p>查看这款游戏的更新、活动与福利通知。</p></div><div class="game-detail-panel">${newsHtml}</div></section>
      <section class="game-detail-section" id="game-section-version" data-game-detail-section="version"><div class="game-section-heading"><span>04 / VERSION GUIDE</span><h2>版本设定</h2><p>游戏版本、成长阶段及相关设定。</p></div><div class="game-detail-panel">${renderVersionSettings(g.versionSettings,g.id)}</div></section>
      <section class="game-detail-section" id="game-section-gifts" data-game-detail-section="gifts"><div class="game-section-heading"><span>05 / PLAYER BENEFITS</span><h2>玩家礼包</h2><p>查看现有礼包及福利资料。</p></div><div class="game-detail-panel">${giftHtml}</div></section>
      <section class="game-detail-section" id="game-section-crown" data-game-detail-section="crown"><div class="game-section-heading"><span>06 / SERVER NAMING</span><h2>冠名规则与奖励</h2><p>查看区服冠名条件及对应奖励。</p></div><div class="game-detail-panel">${crownHtml}</div></section>
      <section class="game-detail-section" id="game-section-codes" data-game-detail-section="codes"><div class="game-section-heading"><span>07 / REDEEM CODES</span><h2>游戏兑换码 <small>已载入 ${codes.length} 个</small></h2><p>直接选择兑换码复制，或使用右侧一键复制。</p></div><div class="game-detail-panel game-code-panel">${renderRedeemCodes(codes)}${g.redeemCodesHasMore?'<button type="button" class="game-detail-load-more" id="loadMoreGameCodes">加载更多兑换码</button>':""}</div></section>
    </div>
    <section class="game-detail-info-section"><div class="game-section-heading"><span>GAME INFORMATION</span><h2>游戏信息</h2><p>类型、标签、平台及其他游戏资料。</p></div><div class="game-detail-panel">${infoHtml}</div></section>
    <section class="game-detail-rating-section" id="gameReviewSection" aria-labelledby="gameReviewHeading">
      <div class="game-section-heading"><span>PLAYER REVIEWS</span><h2 id="gameReviewHeading">玩家评分与评价</h2><p>查看真实玩家评分，也分享你对这款游戏的体验。</p></div>
      <div class="game-detail-rating-panel">
        <div class="game-rating-summary">
          <div class="game-rating-average"><strong id="gameReviewAverage">—</strong><span>平均评分 / 5</span><small id="gameReviewCount">正在读取评价…</small></div>
          <div class="game-rating-breakdown" id="gameReviewBreakdown"></div>
        </div>
        <div class="game-rating-form-host" id="gameReviewFormHost"><div class="profile-loading">正在读取评分入口…</div></div>
        <div class="game-rating-list" id="gameReviewList"><div class="profile-loading">正在读取玩家评价…</div></div>
      </div>
    </section>
  </article>
  <aside class="game-detail-actions" aria-label="游戏快捷操作"><div class="game-detail-action-inner">${gameAction("立即注册",g.registerUrl,"register","✎")}${gameAction("下载游戏",g.downloadUrl,"download","↓")}${gameAction("游戏商城",g.shopUrl,"shop","▣")}</div></aside>`;
  if(pendingGameScrollRestore===null)window.scrollTo({top:0,behavior:"auto"});
  bindGameDetailNavigation();
  bindGameAnnouncementFilters();
  bindGameDetailPagination(g);
  bindGameNotificationSubscription(g.id);
  bindGameReviewSection(g.id);
  startGameServerCountdown();
  bindGameDetailAdminTools(g.id);
}

function bindGameDetailPagination(game){
  const id=String(game?.id||"");if(!id)return;
  const bind=(buttonId,kind)=>{
    const button=$("#"+buttonId);if(!button)return;
    button.addEventListener("click",async()=>{
      if(button.disabled)return;button.disabled=true;button.textContent="正在加载…";
      try{
        const isNews=kind==="news",current=isNews?game.announcements:game.redeemCodes;
        const {data,error}=await supabase.rpc(isNews?"qy_get_public_game_announcements_page":"qy_get_public_game_redeem_codes_page",{p_game_id:id,p_limit:30,p_offset:current.length});
        if(error)throw error;
        const rows=Array.isArray(data?.items)?data.items:[];
        const items=isNews?rows.map(row=>({
          ...(row.contentData&&typeof row.contentData==="object"?row.contentData:{}),sourceKey:row.sourceKey,scope:row.scope,gameId:row.gameId,
          category:row.category,title:row.title,date:row.date,publishTime:row.publishTime,content:row.content,pinned:!!row.pinned,
          bannerImages:Array.isArray(row.bannerImages)?row.bannerImages:[],createdAt:row.createdAt||""
        })):rows.map(row=>({
          ...(row.contentData&&typeof row.contentData==="object"?row.contentData:{}),id:row.id,code:row.code,reward:row.reward,
          expiresAt:row.expiresAt,source:row.source,sortOrder:Number(row.sortOrder)||0,publishedAt:row.publishedAt||"",createdAt:row.createdAt||""
        }));
        if(isNews){game.announcements=[...current,...items];game.announcementsHasMore=items.length>=30;}
        else{game.redeemCodes=[...current,...items];game.redeemCodesHasMore=items.length>=30;}
        const cache=publicGameDetailCache.get(id);if(cache)cache.data=game;
        const y=window.scrollY||0;renderGameDetail(game);requestAnimationFrame(()=>window.scrollTo({top:y,behavior:"auto"}));
      }catch(error){button.disabled=false;button.textContent="重试加载";toast(error.message||"读取更多资料失败");}
    });
  };
  bind("loadMoreGameNews","news");bind("loadMoreGameCodes","codes");
}

function bindGameAnnouncementFilters(){
  const filters=$("#gameAnnouncementFilters");
  if(!filters)return;
  const cards=[...app.querySelectorAll("[data-game-news-card]")];
  filters.addEventListener("click",event=>{
    const button=event.target.closest("[data-game-news-filter]");
    if(!button||!filters.contains(button))return;
    const selected=button.dataset.gameNewsFilter||"all";
    filters.querySelectorAll("[data-game-news-filter]").forEach(item=>{
      const active=item===button;
      item.classList.toggle("is-active",active);
      item.setAttribute("aria-pressed",active?"true":"false");
    });
    cards.forEach(card=>{card.hidden=selected!=="all"&&card.dataset.gameNewsCategory!==selected;});
  });
}

async function adminReturnToGameDetail(gameId){
  const restoreY=Math.max(0,window.scrollY||0);
  await adminRefreshContent();
  pendingGameScrollRestore=restoreY;
  detail(gameId);
  pendingGameScrollRestore=null;
  requestAnimationFrame(()=>window.scrollTo({top:restoreY,behavior:"auto"}));
}
async function ensureActiveSession(){
  if(activeSession?.user?.id)return activeSession;
  const client=supabase||await ensureSupabaseReady();
  if(!client)return null;
  if(!sessionResolutionPromise){
    sessionResolutionPromise=getSession().then(session=>{
      if(!activeSession?.user?.id&&session?.user?.id){
        activeSession=session;
        updateAuthUI();
      }
      return activeSession||session||null;
    }).finally(()=>{sessionResolutionPromise=null;});
  }
  return sessionResolutionPromise;
}
async function getCachedAdminPermission({force=false}={}){
  const userId=activeSession?.user?.id;
  if(!userId||!supabase)return false;
  const now=Date.now();
  if(adminPermissionCache.userId!==userId){
    adminPermissionCache={userId,checkedAt:0,value:false,promise:null};
  }
  if(!force&&adminPermissionCache.promise)return adminPermissionCache.promise;
  if(!force&&adminPermissionCache.checkedAt&&now-adminPermissionCache.checkedAt<ADMIN_PERMISSION_CACHE_TTL_MS){
    return adminPermissionCache.value;
  }
  const request=supabase.rpc("qy_is_admin").then(({data,error})=>{
    if(error)throw error;
    const value=data===true;
    if(adminPermissionCache.userId===userId){
      adminPermissionCache.value=value;
      adminPermissionCache.checkedAt=Date.now();
    }
    return value;
  }).finally(()=>{
    if(adminPermissionCache.userId===userId)adminPermissionCache.promise=null;
  });
  adminPermissionCache.promise=request;
  return request;
}
function invalidateAdminPermissionCache(){
  adminPermissionCache={userId:activeSession?.user?.id||null,checkedAt:0,value:false,promise:null};
}
async function ensureAdminDetailData(gameId){
  const userId=activeSession?.user?.id;
  if(!userId||!supabase)throw new Error("请先登录管理员账号。");
  const now=Date.now();
  if(adminDetailDataCache.userId===userId&&adminDetailDataCache.gameId===gameId&&adminDetailDataCache.loadedAt&&now-adminDetailDataCache.loadedAt<30000
    &&adminCache.games.length&&Array.isArray(adminCache.announcements)&&Array.isArray(adminCache.codes)){
    return;
  }
  if(adminDetailDataCache.userId===userId&&adminDetailDataCache.gameId===gameId&&adminDetailDataCache.promise)return adminDetailDataCache.promise;
  const request=(async()=>{
    const [gamesResult,announcementsResult,codesResult]=await Promise.all([
      supabase.from("qy_games").select("id,name,status,status_label,is_best,sort_order,is_published,content_data,updated_at").eq("id",gameId).limit(1),
      supabase.from("qy_announcements").select("source_key,scope,game_id,category,title,date,publish_time,content,pinned,banner_images,sort_order,is_published,content_data,expires_after_days,expires_at,created_at,updated_at").eq("scope","game").eq("game_id",gameId).order("date",{ascending:false}).order("publish_time",{ascending:false}).limit(50),
      supabase.from("qy_redeem_codes").select("id,game_id,code,reward,expires_at,source,sort_order,published_at,created_at,is_published,content_data,updated_at").eq("game_id",gameId).order("published_at",{ascending:false}).limit(50)
    ]);
    const failed=[gamesResult,announcementsResult,codesResult].find(result=>result.error);
    if(failed)throw failed.error;
    adminCache.games=sortGameRows(gamesResult.data||[]);
    adminCache.announcements=(announcementsResult.data||[]).sort((a,b)=>
      announcementPublishedTimestamp(b)-announcementPublishedTimestamp(a)
      ||String(b.created_at||"").localeCompare(String(a.created_at||"")));
    adminCache.codes=(codesResult.data||[]).sort((a,b)=>
      String(a.game_id||"").localeCompare(String(b.game_id||""))||compareRedeemCodePublishOrder(a,b));
    if(adminDetailDataCache.userId===userId&&adminDetailDataCache.gameId===gameId)adminDetailDataCache.loadedAt=Date.now();
  })();
  adminDetailDataCache={userId,gameId,loadedAt:0,promise:request};
  try{await request;}finally{
    if(adminDetailDataCache.userId===userId&&adminDetailDataCache.gameId===gameId)adminDetailDataCache.promise=null;
  }
}
function invalidateAdminDetailDataCache(){
  adminDetailDataCache={userId:activeSession?.user?.id||null,gameId:null,loadedAt:0,promise:null};
}
async function bindGameDetailAdminTools(gameId){
  const host=$("#gameDetailAdminTools");
  if(!host||!supabase)return;
  if(!activeSession?.user?.id){
    try{await ensureActiveSession();}catch{}
  }
  if(!host.isConnected||!activeSession?.user?.id)return;
  try{
    const isAdmin=await getCachedAdminPermission();
    if(isAdmin!==true||!host.isConnected||currentGame?.id!==gameId)return;
    // Bind actions immediately after the trusted admin check. Loading the edit-picker
    // datasets must not prevent the publish/add buttons from becoming usable.
    host.hidden=false;
    host.onclick=async event=>{
      const button=event.target.closest("[data-game-admin-action]");
      if(!button||!host.contains(button))return;
      const action=button.dataset.gameAdminAction;
      try{
        if(["edit-announcement","edit-code"].includes(action))await ensureAdminDetailData(gameId);
        if(!host.isConnected||currentGame?.id!==gameId)return;
        if(action==="publish-announcement")adminAnnouncementEditor(null,{gameId,returnToDetail:true,lockGame:true,category:"公告"});
        else if(action==="edit-announcement")adminOpenGameDetailPicker("announcement",gameId);
        else if(action==="add-code")adminCodeEditor(null,{gameId,returnToDetail:true});
        else if(action==="edit-code")adminOpenGameDetailPicker("code",gameId);
        else if(action==="add-version")adminGameEditor(gameId,{returnToDetail:true,focusSection:"version",appendVersion:true});
        else if(action==="add-gift")adminGameEditor(gameId,{returnToDetail:true,focusSection:"gifts",appendGift:true});
      }catch(error){
        toast(`管理资料暂时无法读取：${error?.message||"请稍后重试。"}`);
      }
    };
    const feedback=host.querySelector("[data-game-admin-feedback]");
    if(feedback)feedback.textContent="可直接在当前游戏详情页管理公告、兑换码、版本设定及玩家礼包。";
    // Warm the picker cache in the background; failure only affects edit-list actions.
    ensureAdminDetailData(gameId).catch(error=>{
      if(host.isConnected&&currentGame?.id===gameId){
        const node=host.querySelector("[data-game-admin-feedback]");
        if(node)node.textContent="编辑列表暂时无法读取；发布公告、新增兑换码及资料编辑入口仍可使用。";
        console.warn("读取游戏详情管理员编辑列表失败：",error?.message||error);
      }
    });
  }catch(error){
    console.warn("读取游戏详情管理员工具权限失败：",error?.message||error);
  }
}
function adminOpenGameDetailPicker(kind,gameId){
  const host=$("#gameAdminPickerHost");if(!host)return;
  const isAnnouncement=kind==="announcement";
  const rows=isAnnouncement
    ?(adminCache.announcements||[]).filter(row=>row.scope==="game"&&row.game_id===gameId)
    :(adminCache.codes||[]).filter(row=>row.game_id===gameId);
  const title=isAnnouncement?"编辑游戏公告":"编辑游戏兑换码";
  const body=rows.length?rows.map((row,index)=>{
    const identifier=isAnnouncement?row.source_key:row.id;
    const keyAttr=isAnnouncement?"data-game-admin-pick-announcement":"data-game-admin-pick-code";
    const status=row.is_published?"已发布":"已隐藏 / 草稿";
    const meta=isAnnouncement?`${row.category||"游戏公告"} · ${row.date||"日期待补充"} ${row.publish_time||""}`:`${row.reward||"奖励内容未填写"} · ${row.published_at||row.created_at||"发布时间未知"}`;
    return `<button type="button" class="game-admin-picker-row" ${keyAttr}="${safe(identifier)}"><span class="game-admin-picker-index">${String(index+1).padStart(2,"0")}</span><span class="game-admin-picker-copy"><strong>${safe(row.title||row.code||"未命名资料")}</strong><small>${safe(meta)}</small></span><span class="admin-status-pill ${row.is_published?"is-live":"is-off"}">${status}</span><span class="game-admin-picker-arrow">编辑 →</span></button>`;
  }).join(""):'<div class="game-detail-empty">当前游戏暂时没有可编辑的资料。</div>';
  host.innerHTML=`<section class="admin-crud-card admin-editor-card game-admin-picker-card"><div class="admin-section-heading"><div><h2>${title}</h2><p>只列出当前游戏的资料；隐藏或草稿也可以在这里继续编辑。</p></div><button type="button" class="admin-small-btn" id="gameAdminPickerClose">关闭</button></div><div class="game-admin-picker-list">${body}</div></section>`;
  const closeModal=adminMountEditorModal(host,"game-admin-picker-dialog");
  const onPickerClick=event=>{
    const announcement=event.target.closest("[data-game-admin-pick-announcement]");
    const code=event.target.closest("[data-game-admin-pick-code]");
    if(announcement){
      const key=announcement.dataset.gameAdminPickAnnouncement;
      close();
      adminAnnouncementEditor(key,{gameId,returnToDetail:true,lockGame:true});
    }else if(code){
      const id=Number(code.dataset.gameAdminPickCode);
      close();
      adminCodeEditor(id,{gameId,returnToDetail:true});
    }
  };
  const close=()=>{host.removeEventListener("click",onPickerClick);closeModal();};
  host.addEventListener("click",onPickerClick);
  $("#gameAdminPickerClose")?.addEventListener("click",close);
}
async function bindGameNotificationSubscription(gameId){
  const button=$("#gameNotificationSubscribe");
  const hint=$("#gameNotificationSubscribeHint");
  if(!button)return;
  const paint=(subscribed)=>{
    button.disabled=false;
    button.classList.toggle("is-subscribed",!!subscribed);
    button.setAttribute("aria-pressed",String(!!subscribed));
    button.textContent=subscribed?"✓ 已订阅 · 取消订阅":"🔔 订阅游戏通知";
    if(hint)hint.textContent=subscribed
      ?"已订阅这款游戏；有新公告时会发送到你的个人通知。"
      :"订阅后，这款游戏发布新公告时会收到个人通知。";
  };
  if(!supabase){button.disabled=true;button.textContent="订阅服务暂不可用";if(hint)hint.textContent="请稍后重试。";return;}
  if(!activeSession?.user?.id){
    try{await ensureActiveSession();}catch{}
  }
  if(!button.isConnected)return;
  if(!activeSession?.user?.id){
    button.disabled=false;
    button.textContent="登录后订阅通知";
    button.setAttribute("aria-pressed","false");
    if(hint)hint.textContent="登录后即可订阅这款游戏的更新公告。";
    button.addEventListener("click",openAuth);
    return;
  }
  const userId=activeSession.user.id;
  const {data:subscribed,error}=await supabase.rpc("qy_game_notification_subscription_status",{p_game_id:gameId});
  if(!button.isConnected||activeSession?.user?.id!==userId)return;
  if(error){
    button.disabled=true;
    button.textContent="订阅服务暂不可用";
    if(hint)hint.textContent="请确认已执行 202611300034 游戏公告订阅迁移。";
    console.warn("读取游戏公告订阅状态失败：",error.message||error);
    return;
  }
  paint(subscribed===true);
  button.addEventListener("click",async()=>{
    if(!activeSession?.user?.id){openAuth();return;}
    const currentUserId=activeSession.user.id;
    const next=!button.classList.contains("is-subscribed");
    button.disabled=true;
    button.textContent=next?"正在订阅…":"正在取消订阅…";
    const {data:result,error:saveError}=await supabase.rpc("qy_game_notification_set_subscription",{
      p_game_id:gameId,p_subscribed:next
    });
    if(!button.isConnected||activeSession?.user?.id!==currentUserId)return;
    if(saveError){
      paint(!next);
      toast(saveError.message||"订阅设置失败，请稍后重试。");
      return;
    }
    paint(result===true);
    toast(result===true?"已订阅该游戏公告通知。":"已取消该游戏公告订阅。");
  });
}

let selectedGameReviewRating=5;
let gameReviewLoadingFor=null;
async function loadGameReviewBundle(gameId,userId){
  const key=`${gameId}:${userId||"guest"}`;
  const now=Date.now();
  const cached=gameReviewBundleCache.get(key);
  if(cached&&now-cached.loadedAt<GAME_REVIEW_CACHE_TTL_MS)return cached.value;
  if(cached?.promise)return cached.promise;
  const promise=(async()=>{
    const [recentResult,mineResult,summaryResult]=await Promise.all([
      supabase.from("game_reviews")
        .select("id,game_id,user_id,display_name,rating,comment,created_at,updated_at")
        .eq("game_id",gameId).order("created_at",{ascending:false}).limit(40),
      userId
        ?supabase.from("game_reviews").select("id,game_id,user_id,display_name,rating,comment,created_at,updated_at")
          .eq("game_id",gameId).eq("user_id",userId).maybeSingle()
        :Promise.resolve({data:null,error:null}),
      supabase.rpc("qy_get_game_review_summary",{p_game_id:gameId})
    ]);
    if(recentResult.error)throw recentResult.error;
    if(mineResult.error)throw mineResult.error;
    if(summaryResult.error)throw summaryResult.error;
    const summary=summaryResult.data||{};
    const distribution=summary.distribution&&typeof summary.distribution==="object"?summary.distribution:{};
    const value={
      reviews:Array.isArray(recentResult.data)?recentResult.data:[],
      mine:mineResult.data||null,
      total:Number(summary.total)||0,
      average:summary.average===null||summary.average===undefined?null:Number(summary.average),
      distribution:{1:Number(distribution["1"])||0,2:Number(distribution["2"])||0,3:Number(distribution["3"])||0,4:Number(distribution["4"])||0,5:Number(distribution["5"])||0}
    };
    gameReviewBundleCache.set(key,{loadedAt:Date.now(),value});
    if(gameReviewBundleCache.size>30){
      const oldest=gameReviewBundleCache.keys().next().value;
      if(oldest)gameReviewBundleCache.delete(oldest);
    }
    return value;
  })();
  gameReviewBundleCache.set(key,{loadedAt:0,promise});
  try{return await promise;}catch(error){gameReviewBundleCache.delete(key);throw error;}
}
function invalidateGameReviewBundle(gameId,userId){
  gameReviewBundleCache.delete(`${gameId}:${userId||"guest"}`);
  // A rating submitted by this user also changes the aggregate seen by all visitors.
  for(const key of gameReviewBundleCache.keys())if(key.startsWith(`${gameId}:`))gameReviewBundleCache.delete(key);
}
async function bindGameReviewSection(gameId){
  const section=$("#gameReviewSection");
  if(!section||!gameId)return;
  const averageEl=$("#gameReviewAverage"),countEl=$("#gameReviewCount"),breakdown=$("#gameReviewBreakdown");
  const formHost=$("#gameReviewFormHost"),listHost=$("#gameReviewList");
  const showError=message=>{
    if(averageEl)averageEl.textContent="—";
    if(countEl)countEl.textContent="评分暂不可用";
    const heroRating=$("#gameHeroRating");if(heroRating)heroRating.textContent="评分暂不可用";
    if(breakdown)breakdown.innerHTML="";
    if(formHost)formHost.innerHTML=`<p class="game-review-feedback is-error">${safe(message)}</p>`;
    if(listHost)listHost.innerHTML='<div class="game-detail-empty">暂时无法读取玩家评价。</div>';
  };
  if(!supabase){showError("评分服务暂不可用，请稍后重试。");return;}
  if(!activeSession?.user?.id){
    try{await ensureActiveSession();}catch{}
    if(!section.isConnected)return;
  }
  gameReviewLoadingFor=gameId;
  if(averageEl)averageEl.textContent="…";
  if(countEl)countEl.textContent="正在统计玩家评分";
  if(listHost)listHost.innerHTML='<div class="profile-loading">正在读取玩家评价…</div>';
  try{
    const userId=activeSession?.user?.id||null;
    const bundle=await loadGameReviewBundle(gameId,userId);
    const reviews=bundle.reviews;
    const count=bundle.total,average=bundle.average,distribution=bundle.distribution;
    if(!section.isConnected||gameReviewLoadingFor!==gameId||currentGame?.id!==gameId)return;
    if(averageEl)averageEl.textContent=average===null||!Number.isFinite(average)?"—":average.toFixed(1);
    if(countEl)countEl.textContent=count?`${count.toLocaleString("zh-CN")} 位玩家参与评分`:"暂无玩家评分，欢迎成为第一位评价者。";
    const heroRating=$("#gameHeroRating");
    if(heroRating)heroRating.textContent=average===null?"暂无评分":`★ ${average.toFixed(1)} / 5`;
    if(breakdown){
      breakdown.innerHTML=[5,4,3,2,1].map(star=>`<div class="game-rating-breakdown-row"><span>${star} 星</span><div><i style="width:${count?distribution[star]/count*100:0}%"></i></div><small>${distribution[star]}</small></div>`).join("");
    }
    if(formHost){
      if(!activeSession?.user?.id){
        formHost.innerHTML=`<div class="game-review-login"><p>登录青衣账号后即可为这款游戏评分和发表评论。</p><button type="button" class="primary" id="gameReviewLogin">登录 / 注册</button></div>`;
        $("#gameReviewLogin")?.addEventListener("click",openAuth);
      }else{
        const mineRow=bundle.mine||null;
        selectedGameReviewRating=Math.max(1,Math.min(5,Number(mineRow?.rating)||5));
        formHost.innerHTML=`<form class="game-review-form" id="gameReviewForm">
          <div class="game-review-form-heading"><strong>${mineRow?"修改我的评价":"写下你的游戏评价"}</strong><small>每位玩家对每款游戏保留一条评分，可随时修改</small></div>
          <div class="game-review-star-picker" role="radiogroup" aria-label="选择评分">${[1,2,3,4,5].map(star=>`<button type="button" class="game-review-star ${star<=selectedGameReviewRating?"is-active":""}" data-game-review-star="${star}" role="radio" aria-checked="${star===selectedGameReviewRating}" aria-label="${star} 星">★</button>`).join("")}</div>
          <label class="game-review-comment"><span>评价内容（选填，最多 1000 字）</span><textarea name="comment" rows="3" maxlength="1000" placeholder="分享你的游戏体验，帮助其他玩家了解这款游戏。">${safe(mineRow?.comment||"")}</textarea></label>
          <div class="game-review-form-actions"><button class="primary" type="submit">${mineRow?"保存评价":"发布评价"}</button><p class="game-review-feedback" id="gameReviewFeedback" role="status" aria-live="polite"></p></div>
        </form>`;
        $("#gameReviewForm")?.addEventListener("click",event=>{
          const button=event.target.closest("[data-game-review-star]");if(!button)return;
          selectedGameReviewRating=Math.max(1,Math.min(5,Number(button.dataset.gameReviewStar)||5));
          formHost.querySelectorAll("[data-game-review-star]").forEach(node=>{
            const selected=Number(node.dataset.gameReviewStar)<=selectedGameReviewRating;
            node.classList.toggle("is-active",selected);
            node.setAttribute("aria-checked",String(Number(node.dataset.gameReviewStar)===selectedGameReviewRating));
          });
        });
        $("#gameReviewForm")?.addEventListener("submit",async event=>{
          event.preventDefault();
          const form=event.currentTarget,submit=form.querySelector('[type="submit"]'),feedback=$("#gameReviewFeedback");
          const comment=String(form.elements.comment.value||"").trim();
          if(comment.length>1000){if(feedback)feedback.textContent="评价不能超过 1000 字。";return;}
          const userId=activeSession?.user?.id;
          if(!userId){if(feedback)feedback.textContent="登录状态已失效，请重新登录。";return;}
          submit.disabled=true;if(feedback)feedback.textContent="正在保存评价…";
          try{
            const {data:profile,error:profileError}=await supabase.from("qy_profiles").select("display_name").eq("id",userId).maybeSingle();
            if(profileError)throw profileError;
            const displayName=String(profile?.display_name||activeSession?.user?.user_metadata?.display_name||activeSession?.user?.email?.split("@")[0]||"玩家").trim().slice(0,24);
            const {error}=await supabase.from("game_reviews").upsert({
              game_id:gameId,user_id:userId,display_name,rating:selectedGameReviewRating,comment
            },{onConflict:"game_id,user_id"});
            if(error)throw error;
            invalidateGameReviewBundle(gameId,userId);
            toast("游戏评价已保存。");
            await bindGameReviewSection(gameId);
          }catch(error){
            if(feedback)feedback.textContent=error?.message||"评价保存失败，请稍后重试。";
            submit.disabled=false;
          }
        });
      }
    }
    if(listHost){
      listHost.innerHTML=reviews.length?reviews.map(row=>{
        const rating=Math.max(1,Math.min(5,Number(row.rating)||0));
        const date=row.created_at?new Date(row.created_at).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false}):"";
        return `<article class="game-review-item"><div class="game-review-item-head"><strong>${safe(row.display_name||"青衣玩家")}</strong><span>${"★".repeat(rating)}${"☆".repeat(5-rating)}</span></div><time>${safe(date)}${row.user_id&&row.user_id===activeSession?.user?.id?" · 我的评价":""}</time><p>${safe(row.comment||"玩家只提交了星级评分。")}</p>${row.user_id!==activeSession?.user?.id?qyReportButtonMarkup("game_review",row.id,`${row.display_name||"玩家"}的游戏测评`):""}</article>`;
      }).join(""):'<div class="game-detail-empty">目前还没有玩家评价，欢迎成为第一位评价者。</div>';
    }
  }catch(error){
    console.warn("读取游戏评分失败：",error?.message||error);
    const raw=String(error?.message||"");
    const message=/qy_get_game_review_summary|function .*does not exist|schema cache/i.test(raw)
      ?"评分聚合服务尚未部署，请管理员先执行 202612010050_qy_game_review_summary_performance.sql。"
      :(error?.message||"读取游戏评分失败，请稍后重试。");
    showError(message);
  }
}

function announcementRelatedGames(a){
  const explicitIds=Array.isArray(a.relatedGameIds)?a.relatedGameIds.map(String):[];
  if(explicitIds.length)return (data.games||[]).filter(g=>explicitIds.includes(String(g.id)));
  const codes=Array.isArray(a.redeemCodes)?a.redeemCodes:[];
  return (data.games||[]).filter(g=>(codes.length&&(g.redeemCodes||[]).some(c=>codes.includes(c.code)))||(a.title||"").includes(g.name));
}
function announcementsPage(selectedCategory="全部"){
  const items=siteAnnouncementItems();
  const categories=["全部","新游上架","青衣游戏网站公告"];
  const counts=Object.fromEntries(categories.map(category=>[category,category==="全部"?items.length:items.filter(x=>x.category===category).length]));
  app.innerHTML=`<section class="announcements-page">
    <header class="announcements-hero">
      <span class="announcements-eyebrow">ANNOUNCEMENTS</span>
      <h1><span class="announcement-title-icon" aria-hidden="true">📢</span> 游戏公告</h1>
      <p>新游上架与青衣游戏网站公告，一站查看最新平台资讯。</p>
    </header>
    <div class="announcement-filters" role="group" aria-label="公告分类">
      ${categories.map((category,index)=>`<button type="button" class="announcement-filter ${category===selectedCategory?"is-active":""}" data-announcement-filter="${safe(category)}" aria-pressed="${category===selectedCategory}">${safe(category)} <span>${counts[category]}</span></button>`).join("")}
    </div>
    <div class="announcement-list" id="announcementList">
      ${items.map(({item,category,href})=>`<article class="announcement-card ${item.pinned?"is-pinned":""}" data-announcement-card data-category="${safe(category)}">
        <div class="announcement-meta"><span class="announcement-category-tag">${safe(category)}</span></div>
        <h2>${safe(item.title||"未命名公告")}</h2>
        <a class="announcement-read" href="${safe(href)}">阅读全文 <span aria-hidden="true">→</span></a>
      </article>`).join("")||'<div class="announcement-empty"><strong>暂时没有公告</strong><p>新游上架及青衣游戏网站公告会在这里发布。</p></div>'}
    </div>
    <div class="announcement-load-more-wrap" id="announcementLoadMoreWrap" ${publicSiteAnnouncementsHasMore===false&&publicGameLaunchAnnouncementsHasMore===false?"hidden":""}>
      <button type="button" class="ghost" id="announcementLoadMore">加载更多公告</button>
      <small id="announcementLoadMoreStatus" role="status"></small>
    </div>
  </section>`;
  const filterButtons=[...app.querySelectorAll("[data-announcement-filter]")];
  const cards=[...app.querySelectorAll("[data-announcement-card]")];
  const applyFilter=selected=>{
    filterButtons.forEach(item=>{const active=item.dataset.announcementFilter===selected;item.classList.toggle("is-active",active);item.setAttribute("aria-pressed",String(active));});
    let visible=0;
    cards.forEach(card=>{const show=selected==="全部"||card.dataset.category===selected;card.hidden=!show;if(show)visible++;});
    let empty=$("#announcementFilterEmpty");
    if(!visible){
      if(!empty){empty=document.createElement("div");empty.id="announcementFilterEmpty";empty.className="announcement-empty";$("#announcementList")?.append(empty);}
      empty.innerHTML=`<strong>该分类暂时没有公告</strong><p>有新的${safe(selected)}时，会在这里显示。</p>`;
    }else empty?.remove();
  };
  filterButtons.forEach(button=>button.addEventListener("click",()=>applyFilter(button.dataset.announcementFilter)));
  applyFilter(selectedCategory);
  $("#announcementLoadMore")?.addEventListener("click",async event=>{
    const button=event.currentTarget,status=$("#announcementLoadMoreStatus"),wrap=$("#announcementLoadMoreWrap");
    if(button.disabled)return;
    const siteOffset=(data.announcements||[]).length;
    const gameOffset=publicGameLaunchAnnouncementsLoadedCount;
    button.disabled=true;button.textContent="正在加载…";if(status)status.textContent="";
    try{
      const [siteResult,gameResult]=await Promise.all([
        publicSiteAnnouncementsHasMore===false?Promise.resolve({data:[]}):fetchPublicContentTable("rpc/qy_get_public_site_announcements",{p_limit:30,p_offset:siteOffset}),
        publicGameLaunchAnnouncementsHasMore===false?Promise.resolve({data:[]}):fetchPublicContentTable("rpc/qy_get_public_game_launch_announcements",{p_limit:30,p_offset:gameOffset})
      ]);
      const nextSiteRows=Array.isArray(siteResult.data)?siteResult.data.map(normalizePublicAnnouncementRow):[];
      const knownSite=new Set((data.announcements||[]).map(item=>String(item.sourceKey||item.source_key||"")));
      data.announcements=[...(data.announcements||[]),...nextSiteRows.filter(item=>!item.sourceKey||!knownSite.has(String(item.sourceKey)))];
      publicSiteAnnouncementsHasMore=nextSiteRows.length>=30;

      const nextGameRows=Array.isArray(gameResult.data)?gameResult.data.map(normalizePublicAnnouncementRow):[];
      publicGameLaunchAnnouncementsLoadedCount+=nextGameRows.length;
      publicGameLaunchAnnouncementsHasMore=nextGameRows.length>=30;
      const gamesById=new Map((data.games||[]).map(game=>[String(game.id),game]));
      nextGameRows.forEach(item=>{
        const game=gamesById.get(String(item.gameId||""));if(!game)return;
        if(!Array.isArray(game.announcements))game.announcements=[];
        const sourceKey=String(item.sourceKey||"");
        if(sourceKey&&game.announcements.some(existing=>String(existing.sourceKey||existing.source_key||"")===sourceKey))return;
        game.announcements.push(item);
      });
      if(location.hash==="#announcements")announcementsPage(selectedCategory);
      if(publicSiteAnnouncementsHasMore===false&&publicGameLaunchAnnouncementsHasMore===false&&status?.isConnected)status.textContent="已显示全部公告。";
    }catch(error){
      if(button.isConnected){button.disabled=false;button.textContent="重试加载";if(status)status.textContent=error.message||"公告加载失败";}
    }
  });
}
async function announcementDetail(index){
  const summary=(data.announcements||[])[Number(index)];
  if(!summary){announcementsPage();return}
  app.innerHTML='<section class="announcement-detail-page"><div class="profile-loading">正在读取公告全文…</div></section>';
  let a=summary;
  try{
    if(summary.sourceKey){
      const result=await fetchPublicContentTable("rpc/qy_get_public_site_announcement",{p_source_key:summary.sourceKey});
      if(!result.data)throw new Error("数据库没有返回这条公告的完整内容");
      a={...summary,...result.data};
    }else if(String(summary.content||"").length>=350){
      throw new Error("公告缺少数据库来源编号，暂时无法安全读取全文");
    }
  }catch(error){
    if(location.hash!==`#announcements/${index}`)return;
    app.innerHTML=`<section class="announcement-detail-page"><div class="game-detail-empty"><strong>公告全文暂时无法读取</strong><p>${safe(error.message||"请检查网络后重试")}</p><button class="primary" type="button" id="announcementDetailRetry">重新读取</button><a class="more" href="#announcements">返回公告列表</a></div></section>`;
    $("#announcementDetailRetry")?.addEventListener("click",()=>announcementDetail(index));
    return;
  }
  if(location.hash!==`#announcements/${index}`)return;
  const relatedSummaries=announcementRelatedGames(a);
  const related=await Promise.all(relatedSummaries.map(game=>hydrateGameSummary(game.id).catch(()=>game)));
  if(location.hash!==`#announcements/${index}`)return;
  const codeItems=related.flatMap(g=>(g.redeemCodes||[]).filter(c=>(a.redeemCodes||[]).includes(c.code)).map(c=>({game:g,code:c})));
  app.innerHTML=`<section class="announcement-detail-page">
    <nav class="announcement-breadcrumb" aria-label="面包屑"><a href="#home">首页</a><span>/</span><a href="#announcements">游戏公告</a><span>/</span><span>${safe(a.title||"公告详情")}</span></nav>
    <a class="announcement-back" href="#announcements">← 返回公告列表</a>
    <article class="announcement-detail panel">
      <div class="announcement-detail-meta"><span class="announcement-category-tag">${safe(globalAnnouncementCategory(a))}</span>${a.pinned?'<span class="announcement-pinned-tag">置顶</span>':""}<time>${safe(a.date||"")}${a.publishTime?` · ${safe(a.publishTime)}`:""}</time></div>
      <div class="qy-content-report-row">${qyReportButtonMarkup("announcement",a.sourceKey||a.source_key,a.title||"网站公告")}</div>
      <h1>${safe(a.title||"未命名公告")}</h1>
      <div class="announcement-content">${safe(a.content||"暂无公告内容").replace(/\n/g,"<br>")}</div>
      ${Array.isArray(a.bannerImages)&&a.bannerImages.length?`<div class="announcement-banners">${a.bannerImages.map(src=>{const imageUrl=contentImageUrl(src);return imageUrl?`<img src="${safe(imageUrl)}" alt="${safe(a.title||"公告图片")}" loading="lazy">`:""}).join("")}</div>`:""}
      ${codeItems.length?`<section class="related-codes"><h2>本公告相关兑换码</h2><p>兑换码资料直接读取对应游戏详情页，避免重复维护。</p>${codeItems.map(({game,code})=>`<div class="list-row"><div><strong>${safe(game.name)} · ${safe(code.code)}</strong><small>${safe(code.reward||"奖励内容暂未提供")} · ${safe(code.expiryLabel||code.expiresAt||"有效期未注明")}</small></div><button class="code-chip" data-copy="${safe(code.code)}">复制</button></div>`).join("")}<a class="more" href="#game/${safe(related[0].id)}">查看游戏详情 →</a></section>`:""}
      ${related.length?`<div class="related-games"><h2>相关游戏</h2>${related.map(g=>`<a class="related-game" href="#game/${safe(g.id)}">${safe(g.name)} →</a>`).join("")}</div>`:""}
    </article>
  </section>`;
}
async function newGameAnnouncementDetail(gameId,identifier){
  let game;
  const expectedHash=`#new-game-announcement/${encodeURIComponent(gameId)}/${identifier}`;
  try{game=await hydrateGameSummary(gameId);}catch(error){if(location.hash!==expectedHash)return;app.innerHTML=`<section class="announcement-detail-page"><div class="profile-loading">无法读取游戏公告：${safe(error.message||"请稍后重试")}</div></section>`;return;}
  if(location.hash!==expectedHash)return;
  const key=String(identifier||"").startsWith("key:")?decodeURIComponent(String(identifier).slice(4)):null;
  const announcement=key?(game?.announcements||[]).find(item=>String(item.sourceKey||item.source_key||"")===key):(game?.announcements||[])[Number(identifier)];
  if(!game||!announcement||!isNewGameAnnouncement(announcement)){announcementsPage();return;}
  const validImages=Array.isArray(announcement.bannerImages)?announcement.bannerImages.map(contentImageUrl).filter(Boolean):[];
  app.innerHTML=`<section class="announcement-detail-page">
    <nav class="announcement-breadcrumb" aria-label="面包屑"><a href="#home">首页</a><span>/</span><a href="#announcements">游戏公告</a><span>/</span><span>${safe(announcement.title||"新游上架")}</span></nav>
    <a class="announcement-back" href="#announcements">← 返回公告列表</a>
    <article class="announcement-detail panel">
      <div class="announcement-detail-meta"><span class="announcement-category-tag">${safe(globalAnnouncementCategory(announcement))}</span><time>${safe(announcement.date||"")}${announcement.publishTime?` · ${safe(announcement.publishTime)}`:""}</time></div>
      <div class="qy-content-report-row">${qyReportButtonMarkup("announcement",announcement.sourceKey||announcement.source_key,announcement.title||"新游上架公告")}</div>
      <h1>${safe(announcement.title||"新游上架")}</h1>
      <div class="announcement-content">${safe(announcement.content||"暂无公告内容").replace(/\n/g,"<br>")}</div>
      ${validImages.length?`<div class="announcement-banners">${validImages.map(src=>`<img src="${safe(src)}" alt="${safe(announcement.title||"新游上架图片")}" loading="lazy">`).join("")}</div>`:""}
      <section class="related-games"><h2>游戏资料</h2><a class="related-game" href="#game/${safe(game.id)}">${safe(game.name)} → 查看游戏详情</a></section>
    </article>
  </section>`;
}
async function gameAnnouncementDetail(gameId,index){
  let game;
  const expectedHash=`#game-announcement/${encodeURIComponent(gameId)}/${index}`;
  try{game=await hydrateGameSummary(gameId);}catch(error){if(location.hash!==expectedHash)return;app.innerHTML=`<section class="announcement-detail-page"><div class="profile-loading">无法读取游戏公告：${safe(error.message||"请稍后重试")}</div></section>`;return;}
  if(location.hash!==expectedHash)return;
  const announcement=game?.announcements?.[Number(index)];
  if(!game||!announcement){if(game)location.hash=`game/${encodeURIComponent(game.id)}`;else announcementsPage();return;}
  const validImages=Array.isArray(announcement.bannerImages)?announcement.bannerImages.map(contentImageUrl).filter(Boolean):[];
  const codes=(Array.isArray(announcement.redeemCodes)?announcement.redeemCodes:[])
    .map(code=>(game.redeemCodes||[]).find(item=>item.code===code)).filter(Boolean);
  app.innerHTML=`<section class="announcement-detail-page game-announcement-detail-page">
    <nav class="announcement-breadcrumb" aria-label="面包屑"><a href="#home">首页</a><span>/</span><a href="#games">游戏大厅</a><span>/</span><a href="#game/${safe(game.id)}">${safe(game.name)}</a><span>/</span><span>游戏公告</span></nav>
    <a class="announcement-back" href="#game/${safe(game.id)}" data-game-subpage-back>← 返回${safe(game.name)}</a>
    <article class="announcement-detail panel">
      <div class="announcement-detail-meta"><span class="announcement-category-tag game-category-tag">${safe(announcement.category||"游戏公告")}</span><time>${safe(announcement.date||"")}${announcement.publishTime?` · ${safe(announcement.publishTime)}`:""}</time></div>
      <div class="qy-content-report-row">${qyReportButtonMarkup("announcement",announcement.sourceKey||announcement.source_key,announcement.title||"游戏公告")}</div>
      <h1>${safe(announcement.title||"游戏公告")}</h1>
      <div class="announcement-content">${safe(announcement.content||"暂无公告内容").replace(/\n/g,"<br>")}</div>
      ${validImages.length?`<div class="announcement-banners">${validImages.map(src=>`<img src="${safe(src)}" alt="${safe(announcement.title||"公告图片")}" loading="lazy">`).join("")}</div>`:""}
      ${codes.length?`<section class="related-codes"><h2>本公告相关兑换码</h2><p>兑换码读取对应游戏资料，避免重复维护。</p>${codes.map(code=>`<div class="list-row"><div><strong>${safe(code.code)}</strong><small>${safe(code.reward||"奖励内容暂未提供")} · ${safe(code.expiryLabel||code.expiresAt||"有效期未注明")}</small></div><button class="code-chip" data-copy="${safe(code.code)}">复制</button></div>`).join("")}<a class="more" href="#game/${safe(game.id)}">查看游戏详情及全部兑换码 →</a></section>`:""}
      <div class="related-games"><h2>所属游戏</h2><a class="related-game" href="#game/${safe(game.id)}">${safe(game.name)} →</a></div>
    </article>
  </section>`;
  window.scrollTo({top:0,behavior:"auto"});
}

function profileFormatDate(value,withTime=true){
  if(!value)return "—";
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return "—";
  return date.toLocaleString("zh-CN",withTime?{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}:{year:"numeric",month:"2-digit",day:"2-digit"});
}
function profileAvatarHtml(url,name="青衣玩家",className="profile-avatar"){
  const valid=typeof url==="string"&&/^https?:\/\//i.test(url);
  return `<div class="${className}">${valid?`<img src="${safe(url)}" alt="${safe(name)}" loading="lazy" decoding="async">`:`<span aria-hidden="true">${safe((name||"青").slice(0,1))}</span>`}</div>`;
}
function profilePage(section=null,subsection=null){
  if(section==="edit")return profileEditPage();
  if(section==="subscriptions")return profileGameSubscriptionsPage();
  if(section==="content")return profileContentPage(subsection||"posts");
  if(section==="ledger")return profileLedgerPage(subsection||"points");
  return profileDashboardPage();
}
async function loadProfileDashboardCore(uid){
  const now=Date.now();
  if(profileDashboardCache.userId!==uid){
    profileDashboardCache={userId:uid,coreAt:0,core:null,corePromise:null,extrasAt:0,extras:null,extrasPromise:null};
  }
  if(profileDashboardCache.core&&now-profileDashboardCache.coreAt<PROFILE_DASHBOARD_CACHE_TTL_MS)return profileDashboardCache.core;
  if(profileDashboardCache.corePromise)return profileDashboardCache.corePromise;
  const cacheEntry=profileDashboardCache;
  const request=(async()=>{
    const [{data:profile,error:profileError},{data:stats,error:statsError}]=await Promise.all([
      supabase.from("qy_profiles").select("id,display_name,role,is_banned,created_at,avatar_url").eq("id",uid).single(),
      supabase.from("qy_player_stats").select("level,experience,points,lifetime_points_earned").eq("user_id",uid).single()
    ]);
    if(profileError)throw profileError;
    if(statsError)throw statsError;
    return {profile,stats};
  })();
  cacheEntry.corePromise=request;
  try{
    const value=await request;
    if(profileDashboardCache===cacheEntry){cacheEntry.core=value;cacheEntry.coreAt=Date.now();}
    return value;
  }finally{
    if(profileDashboardCache===cacheEntry)cacheEntry.corePromise=null;
  }
}
async function loadProfileDashboardExtras(uid){
  const now=Date.now();
  if(profileDashboardCache.userId!==uid){profileDashboardCache={userId:uid,coreAt:0,core:null,corePromise:null,extrasAt:0,extras:null,extrasPromise:null};}
  if(profileDashboardCache.extras&&now-profileDashboardCache.extrasAt<PROFILE_DASHBOARD_CACHE_TTL_MS)return profileDashboardCache.extras;
  if(profileDashboardCache.extrasPromise)return profileDashboardCache.extrasPromise;
  const cacheEntry=profileDashboardCache;
  const request=supabase.rpc("qy_get_my_dashboard_summary",{p_user_id:uid}).then(({data,error})=>{
    if(error)throw error;
    if(!data||typeof data!=="object")throw new Error("个人中心摘要返回格式不正确");
    return {
      publicInfo:data.publicInfo||null,
      posts:Array.isArray(data.posts)?data.posts:[],
      reviews:Array.isArray(data.reviews)?data.reviews:[],
      reviewCount:Number.isFinite(Number(data.reviewCount))?Number(data.reviewCount):null,
      followInfo:data.followInfo||null,
      featured:data.featured||null
    };
  });
  cacheEntry.extrasPromise=request;
  try{const value=await request;if(profileDashboardCache===cacheEntry){cacheEntry.extras=value;cacheEntry.extrasAt=Date.now();}return value;}
  finally{if(profileDashboardCache===cacheEntry)cacheEntry.extrasPromise=null;}
}
function invalidateProfileDashboardCache(userId=activeSession?.user?.id||null){
  if(!userId||profileDashboardCache.userId===userId){
    profileDashboardCache={userId,coreAt:0,core:null,corePromise:null,extrasAt:0,extras:null,extrasPromise:null};
  }
  // Shop player strip is derived from the same profile/stat rows.
  if(!userId||shopViewerCache.userId===userId)invalidateShopViewerCache(userId);
}
async function profileDashboardPage(){
  if(!activeSession){
    app.innerHTML=`<section class="profile-page profile-dashboard-page"><div class="profile-login-panel panel empty"><span class="profile-kicker">PLAYER CENTER</span><h2>登录青衣账号</h2><p>登录后管理玩家资料、成长进度及社区活动。</p><button class="primary" id="profileLogin">登录 / 注册</button></div></section>`;
    $("#profileLogin")?.addEventListener("click",openAuth);
    return;
  }
  const uid=activeSession.user.id;
  app.innerHTML=`<section class="profile-page profile-dashboard-page"><header class="profile-dashboard-heading"><div><span class="profile-kicker">PLAYER CENTER</span><h1>个人中心</h1><p>管理你的玩家身份、成长资产与社区活动。</p></div></header><div class="profile-dashboard-loading panel"><span class="profile-loading">正在读取玩家资料…</span></div></section>`;
  const host=$(".profile-dashboard-loading");
  try{
    // Start the independent wallet request together with the core profile query.
    // The dashboard can render as soon as identity and level data are ready.
    const walletPromise=supabase.rpc("qy_get_my_currency_wallet").then(({data,error})=>{
      if(error)throw error;
      return {wallet:data||null,error:null};
    }).catch(error=>({wallet:null,error}));
    const {profile,stats}=await loadProfileDashboardCore(uid);
    if(!host?.isConnected||activeSession?.user?.id!==uid)return;
    const level=Math.max(1,Number(stats.level)||1);
    const exp=Math.max(0,Number(stats.experience)||0);
    const need=level*100;
    const progress=Math.max(0,Math.min(100,Math.floor(exp/need*100)));
    const title=level>=50?"青衣宗师":level>=30?"一代名侠":level>=20?"江湖高手":level>=10?"青衣侠客":level>=5?"江湖新秀":"初入江湖";
    const avatar=profileAvatarHtml(profile.avatar_url,profile.display_name||"青衣玩家","profile-dashboard-avatar");
    const joinedAt=profile.created_at?profileFormatDate(profile.created_at,false):"";
    host.outerHTML=`
      <div class="profile-dashboard-content" data-profile-dashboard-user="${safe(uid)}">
        <section class="profile-dashboard-identity panel">
          <div class="profile-dashboard-identity-main">
            ${avatar}
            <div class="profile-dashboard-identity-copy">
              <span class="profile-kicker">QINGYI PLAYER</span>
              <h2>${safe(profile.display_name||"青衣玩家")}</h2>
              <div class="profile-dashboard-badges">
                <span class="pill">Lv.${level} · ${title}</span>
                ${profile.role==="admin"?'<span class="profile-role-badge">青衣管理员</span>':""}
                <span data-profile-featured></span>
                ${profile.is_banned?'<span class="profile-status-banned">互动受限</span>':""}
              </div>
            </div>
          </div>
          <p class="profile-dashboard-bio" data-profile-bio>正在读取个人简介…</p>
          <div class="profile-dashboard-identity-footer">
            <div class="profile-dashboard-joined">${joinedAt?`加入青衣 · ${safe(joinedAt)}`:"欢迎来到青衣游戏"}</div>
            <div class="profile-dashboard-identity-actions">
              <a class="primary" href="#profile/edit">编辑资料</a>
              <a class="ghost" href="#player/${encodeURIComponent(uid)}">查看公开主页 ↗</a>
            </div>
          </div>
        </section>

        <section class="profile-dashboard-growth panel" aria-label="玩家成长">
          <div class="profile-dashboard-section-title">
            <div><span class="profile-kicker">PLAYER GROWTH</span><h3>我的成长</h3></div>
            <a href="#profile/ledger/experience">成长记录 →</a>
          </div>
          <div class="profile-dashboard-growth-top">
            <div><strong>Lv.${level}</strong><span>${title}</span></div>
            <div class="profile-dashboard-exp">${exp.toLocaleString("zh-CN")} / ${need.toLocaleString("zh-CN")} EXP</div>
          </div>
          <div class="profile-dashboard-progress" role="progressbar" aria-label="升级进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>
          <div class="profile-dashboard-growth-bottom">
            <span>${progress}% 已完成</span>
            <strong>还差 ${Math.max(0,need-exp).toLocaleString("zh-CN")} EXP 升级</strong>
          </div>
        </section>

        <section class="profile-dashboard-stats" aria-label="社区数据">
          <a href="#profile/content/posts"><strong data-profile-post-count>—</strong><span>我的帖子</span></a>
          <a href="#profile/content/reviews"><strong data-profile-review-count>—</strong><span>游戏测评</span></a>
          <a href="#player-followers/${encodeURIComponent(uid)}"><strong data-profile-follower-count>—</strong><span>粉丝</span></a>
          <a href="#player-following/${encodeURIComponent(uid)}"><strong data-profile-following-count>—</strong><span>关注</span></a>
        </section>

        <section class="profile-dashboard-wallets" aria-label="我的资产">
          <div class="profile-dashboard-section-title">
            <div><span class="profile-kicker">MY WALLET</span><h3>我的资产</h3></div>
            <span class="profile-dashboard-wallet-note">两种货币，用途不同</span>
          </div>
          <div class="profile-dashboard-wallet-grid">
            <a class="profile-wallet-card profile-wallet-points" href="#profile/ledger/points">
              <span class="profile-wallet-icon" aria-hidden="true">◈</span>
              <span class="profile-wallet-copy">
                <small>青衣积分</small>
                <strong data-profile-points-balance>${(Number(stats.points)||0).toLocaleString("zh-CN")}</strong>
                <em>用于头像框、徽章、聊天框等装饰</em>
              </span>
              <span class="profile-wallet-link">积分记录 →</span>
            </a>
            <a class="profile-wallet-card profile-wallet-coins" href="#profile/ledger/qingyi-coins">
              <span class="profile-wallet-icon" aria-hidden="true">🪙</span>
              <span class="profile-wallet-copy">
                <small>青衣币</small>
                <strong data-profile-coin-balance>读取中…</strong>
                <em data-profile-coin-desc>限时活动与赛季结算获得，可兑换充值福利或现金红包</em>
              </span>
              <span class="profile-wallet-link">青衣币记录 →</span>
            </a>
          </div>
        </section>

        <section class="profile-dashboard-actions-section">
          <div class="profile-dashboard-section-title">
            <div><span class="profile-kicker">QUICK ACCESS</span><h3>快捷入口</h3></div>
            <span class="profile-dashboard-wallet-note">常用功能一站直达</span>
          </div>
          <div class="profile-dashboard-actions">
            <a href="#checkin"><span aria-hidden="true">日</span><strong>每日签到</strong><small>领取每日奖励</small></a>
            <a href="#achievements"><span aria-hidden="true">🏅</span><strong>我的成就</strong><small>查看称号与徽章</small></a>
            <a href="#profile/subscriptions"><span aria-hidden="true">🔔</span><strong>游戏订阅</strong><small>管理关注的游戏通知</small></a>
            <a href="#seasons"><span aria-hidden="true">🏆</span><strong>赛季排行</strong><small>查看赛季排名与奖励</small></a>
            <a href="#messages"><span aria-hidden="true">✉</span><strong>我的聊天</strong><small>私信与群聊统一管理</small></a>
            <a href="#shop/orders"><span aria-hidden="true">▣</span><strong>商城订单</strong><small>查看购买与兑换记录</small></a>
            <a href="#profile/ledger/points"><span aria-hidden="true">◈</span><strong>积分记录</strong><small>查看青衣积分变动</small></a>
            <a href="#profile/ledger/qingyi-coins"><span aria-hidden="true">🪙</span><strong>青衣币记录</strong><small>查看活动与赛季奖励</small></a>
            <a href="#services"><span aria-hidden="true">◎</span><strong>玩家服务</strong><small>客服工单与举报申诉</small></a>
          </div>
        </section>

        <section class="profile-dashboard-recent panel">
          <div class="profile-dashboard-section-title">
            <div><span class="profile-kicker">RECENT ACTIVITY</span><h3>最近动态</h3></div>
            <a href="#profile/content/posts">管理我的内容 →</a>
          </div>
          <div class="profile-dashboard-recent-grid">
            <div>
              <div class="profile-dashboard-subtitle">我的帖子 <span data-profile-post-total>—</span></div>
              <div data-profile-post-preview><span class="profile-loading">正在读取…</span></div>
              <a class="profile-dashboard-more" href="#profile/content/posts">查看全部帖子 →</a>
            </div>
            <div>
              <div class="profile-dashboard-subtitle">游戏测评 <span data-profile-review-total>—</span></div>
              <div data-profile-review-preview><span class="profile-loading">正在读取…</span></div>
              <a class="profile-dashboard-more" href="#profile/content/reviews">查看全部测评 →</a>
            </div>
          </div>
        </section>
      </div>`;
    const dashboard=$(".profile-dashboard-content");
    if(!dashboard)return;
    const setText=(selector,value)=>{const node=dashboard.querySelector(selector);if(node)node.textContent=String(value);};

    // Wallet failure is explicit; never present an unavailable balance as a real zero.
    walletPromise.then(({wallet,error})=>{
      if(!dashboard.isConnected||activeSession?.user?.id!==uid)return;
      if(error||!wallet){
        setText("[data-profile-coin-balance]","暂不可用");
        setText("[data-profile-coin-desc]","钱包暂时无法读取，请刷新页面重试");
        return;
      }
      setText("[data-profile-coin-balance]",(Number(wallet.balance)||0).toLocaleString("zh-CN"));
      setText("[data-profile-coin-desc]",`累计获得 ${(Number(wallet.lifetime_earned)||0).toLocaleString("zh-CN")} · 活动 / 赛季奖励，可兑换充值福利或红包`);
    });

    const extras=await loadProfileDashboardExtras(uid);
    if(!dashboard.isConnected||activeSession?.user?.id!==uid)return;
    const publicInfo=extras.publicInfo||null;
    const bio=typeof publicInfo?.bio==="string"?publicInfo.bio:"";
    const posts=extras.posts||[],reviews=extras.reviews||[];
    const postTotal=publicInfo?Number(publicInfo.post_count)||0:"—";
    const reviewTotal=Number.isFinite(extras.reviewCount)?extras.reviewCount:(publicInfo?Number(publicInfo.review_count)||0:"—");
    const followers=extras.followInfo?Number(extras.followInfo.follower_count)||0:"—";
    const following=extras.followInfo?Number(extras.followInfo.following_count)||0:"—";
    const gameName=id=>(data.games||[]).find(game=>game.id===id)?.name||"青衣游戏";
    const postPreview=posts.length?posts.slice(0,2).map(row=>`<a class="profile-mini-activity" href="#community-post/${row.id}"><span class="profile-mini-activity-type">${safe(communityCategoryLabel(row.category))} · ${safe(communityPostTargetLabel(row))}</span><strong>${safe(row.title||"未命名帖子")}</strong><small>${safe(profileFormatDate(row.created_at))} · 浏览 ${Number(row.view_count)||0} · 点赞 ${Number(row.like_count)||0}</small></a>`).join(""):'<div class="profile-mini-empty">还没有发布帖子。发布内容后，会在这里显示最近动态。</div>';
    const reviewPreview=reviews.length?reviews.slice(0,2).map(row=>{const rating=Math.max(1,Math.min(5,Number(row.rating)||0));return `<a class="profile-mini-activity" href="#profile/content/reviews"><span class="profile-mini-activity-type">游戏测评 · ${safe(gameName(row.game_id))}</span><strong>${"★".repeat(rating)}${"☆".repeat(5-rating)} <small>${rating}/5</small></strong><small>${safe((row.comment||"未填写文字评价").slice(0,68))}${(row.comment||"").length>68?"…":""}</small></a>`}).join(""):'<div class="profile-mini-empty">还没有游戏测评。<a href="#games">浏览游戏并发布测评 →</a></div>';
    setText("[data-profile-bio]",bio||"还没有填写个人简介，介绍一下自己，让其他玩家更了解你。");
    setText("[data-profile-post-count]",postTotal);setText("[data-profile-review-count]",reviewTotal);
    setText("[data-profile-follower-count]",followers);setText("[data-profile-following-count]",following);
    setText("[data-profile-post-total]",postTotal);setText("[data-profile-review-total]",reviewTotal);
    const postHost=dashboard.querySelector("[data-profile-post-preview]"),reviewHost=dashboard.querySelector("[data-profile-review-preview]");
    if(postHost)postHost.innerHTML=postPreview;
    if(reviewHost)reviewHost.innerHTML=reviewPreview;
    const featured=extras.featured;
    const featuredHost=dashboard.querySelector("[data-profile-featured]");
    if(featuredHost&&featured)featuredHost.innerHTML=`<span class="featured-badge">${safe(featured.icon)} ${safe(featured.title)}</span>`;
  }catch(err){
    const node=$(".profile-dashboard-loading");
    if(node)node.innerHTML=`<div class="empty"><h3>暂时无法读取个人中心数据</h3><p>${safe(err.message||"请稍后重试。")}</p><button class="ghost" type="button" onclick="location.reload()">重新加载</button></div>`;
  }
}
async function profileEditPage(){
  if(!activeSession){app.innerHTML=`<section class="profile-page profile-subpage"><div class="panel empty"><h2>请先登录</h2><p>登录后才能编辑个人资料。</p><button class="primary" id="profileLogin">登录 / 注册</button></div></section>`;$("#profileLogin")?.addEventListener("click",openAuth);return;}
  app.innerHTML=`<section class="profile-page profile-subpage"><a class="profile-subpage-back" href="#profile">← 返回个人中心</a><header class="profile-subpage-heading"><span class="profile-kicker">PROFILE SETTINGS</span><h1>编辑个人资料</h1><p>修改玩家昵称与个人简介，资料会同步显示在你的公开主页。</p></header><div class="panel profile-edit-panel"><div class="profile-loading">正在读取个人资料…</div></div></section>`;
  const panel=$(".profile-edit-panel");
  try{
    const uid=activeSession.user.id;
    const [{data:profile,error:profileError},{data:publicInfo,error:publicError}]=await Promise.all([
      supabase.from("qy_profiles").select("id,display_name,role,is_banned,created_at,avatar_url").eq("id",uid).single(),
      supabase.rpc("qy_get_public_player_profile",{p_user_id:uid})
    ]);
    if(profileError)throw profileError;
    const bio=typeof publicInfo?.bio==="string"?publicInfo.bio:"";
    const avatar=profileAvatarHtml(profile.avatar_url,profile.display_name||"青衣玩家","profile-edit-avatar");
    panel.innerHTML=`<div class="profile-edit-intro">${avatar}<div><strong>${safe(profile.display_name||"青衣玩家")}</strong><span>${profile.role==="admin"?"平台管理员":"青衣游戏玩家"} · ${safe(profileFormatDate(profile.created_at,false))} 加入</span><small>头像沿用当前账号资料，昵称及简介可在此修改。</small></div></div><form id="profileForm" class="profile-form profile-form-modern profile-edit-form"><label>玩家昵称<input id="profileName" maxlength="24" required value="${safe(profile.display_name||"")}" placeholder="请输入昵称"></label><label class="profile-bio-field">个人简介 <small>最多160字，会显示在你的公开主页</small><textarea id="profileBio" maxlength="160" rows="5" placeholder="介绍一下你喜欢的游戏或玩家身份…">${safe(bio)}</textarea><small class="profile-char-count"><span id="profileBioCount">${bio.length}</span> / 160</small></label><div class="profile-edit-status"><span>账号状态</span><strong>${profile.is_banned?"互动权限受限":"正常"}</strong></div><button class="primary" type="submit">保存个人资料</button><p class="profile-message" id="profileMessage" role="status"></p></form>`;
    $("#profileBio")?.addEventListener("input",e=>{const count=$("#profileBioCount");if(count)count.textContent=String(e.target.value.length)});
    $("#profileForm").addEventListener("submit",async e=>{
      e.preventDefault();
      const name=$("#profileName").value.trim(),newBio=$("#profileBio").value.trim(),msg=$("#profileMessage"),btn=e.currentTarget.querySelector("button[type=submit]");
      if(!name){msg.textContent="昵称不能为空。";msg.classList.add("error");return;}
      if(newBio.length>160){msg.textContent="个人简介不能超过160字。";msg.classList.add("error");return;}
      btn.disabled=true;msg.textContent="正在保存…";msg.classList.remove("error");
      try{
        const {error:updateError}=await supabase.from("qy_profiles").update({display_name:name}).eq("id",uid);
        if(updateError)throw updateError;
        const {error:bioError}=await supabase.rpc("qy_update_my_public_bio",{p_bio:newBio});
        if(bioError)throw bioError;
        invalidateProfileDashboardCache(uid);
        toast("个人资料已保存。");
        location.hash="profile";
      }catch(error){msg.textContent=error.message||"保存失败，请稍后重试。";msg.classList.add("error");}
      finally{btn.disabled=false;}
    });
  }catch(err){panel.innerHTML=`<div class="empty"><h3>无法读取个人资料</h3><p>${safe(err.message||"请稍后重试")}</p></div>`;}
}
function communityCategoryLabel(category){
  return ({bug:"Bug 反馈",suggestion:"反馈建议",discussion:"综合讨论",game_bug:"Bug 反馈",game_suggestion:"反馈建议",guide:"综合讨论",news:"综合讨论"})[category]||category||"综合讨论";
}
function communityPostTargetLabel(row){
  if(row?.target_type==="site")return "青衣游戏网站";
  if(row?.target_type==="game"||row?.game_id){const game=(data.games||[]).find(item=>item.id===row.game_id);return game?.name||"指定游戏";}
  return "未指定游戏";
}
function renderProfilePostRow(row){
  const category=communityCategoryLabel(row.category),target=communityPostTargetLabel(row);
  return `<article class="profile-post-card"><div class="profile-post-meta"><span>${safe(category)}</span><small>${safe(profileFormatDate(row.created_at))}</small></div><a class="profile-post-title" href="#community-post/${row.id}">${safe(row.title||"未命名帖子")}</a><p>${safe((row.content||"").slice(0,180))}${(row.content||"").length>180?"…":""}</p><div class="profile-post-footer"><span>投递至：${safe(target)}</span><span>浏览 ${Number(row.view_count)||0} · 点赞 ${Number(row.like_count)||0}</span><a href="#community-post/${row.id}">查看帖子 →</a></div></article>`;
}
function renderProfileReviewRow(row){
  const game=(data.games||[]).find(g=>g.id===row.game_id);
  const rating=Math.max(1,Math.min(5,Number(row.rating)||0));
  return `<article class="profile-review-card"><div class="profile-review-top"><div><span class="profile-review-game">${safe(game?.name||"游戏资料已更新")}</span><small>${safe(profileFormatDate(row.updated_at||row.created_at))}</small></div><strong class="profile-review-stars" aria-label="${rating} 星">${"★".repeat(rating)}${"☆".repeat(5-rating)} <small>${rating}/5</small></strong></div><p>${safe(row.comment||"（未填写文字评价）")}</p>${game?`<a href="#game/${encodeURIComponent(row.game_id)}">查看游戏详情 →</a>`:""}</article>`;
}
async function profileContentPage(kind="posts"){
  if(!activeSession){app.innerHTML=`<section class="profile-page profile-subpage"><div class="panel empty"><h2>请先登录</h2><button class="primary" id="profileLogin">登录 / 注册</button></div></section>`;$("#profileLogin")?.addEventListener("click",openAuth);return;}
  const isReviews=kind==="reviews",title=isReviews?"我的游戏测评":"我的帖子";
  app.innerHTML=`<section class="profile-page profile-subpage"><a class="profile-subpage-back" href="#profile">← 返回个人中心</a><header class="profile-subpage-heading"><span class="profile-kicker">MY ACTIVITY</span><h1>${title}</h1><p>${isReviews?"查看你发布的游戏评分与体验评价。":"查看你发布的社区帖子及互动数据。"}</p></header><div class="profile-content-switch"><a class="${isReviews?"":"active"}" href="#profile/content/posts">我的帖子</a><a class="${isReviews?"active":""}" href="#profile/content/reviews">游戏测评</a></div><div class="profile-content-page-list panel"><div class="profile-loading">正在加载…</div></div></section>`;
  const host=$(".profile-content-page-list"),pageSize=10;
  let offset=0,hasMore=true,loading=false;
  const fields=isReviews?"id,game_id,user_id,display_name,rating,comment,created_at,updated_at":"id,game_id,target_type,category,title,content,status,is_locked,created_at,view_count,like_count";
  async function loadMore(){
    if(loading||!hasMore)return;
    loading=true;
    const button=$("#profileContentLoadMore");if(button)button.disabled=true;
    try{
      const query=supabase.from(isReviews?"game_reviews":"community_posts").select(fields).eq(isReviews?"user_id":"author_id",activeSession.user.id).order(isReviews?"updated_at":"created_at",{ascending:false}).range(offset,offset+pageSize-1);
      const {data:rows,error}=await query;if(error)throw error;
      const list=Array.isArray(rows)?rows:[];
      if(offset===0)host.innerHTML="";
      const html=list.map(isReviews?renderProfileReviewRow:renderProfilePostRow).join("");
      const existing=host.querySelector(".profile-activity-list");
      if(existing)existing.insertAdjacentHTML("beforeend",html);
      else if(html)host.insertAdjacentHTML("afterbegin",`<div class="profile-activity-list">${html}</div>`);
      else if(offset===0)host.innerHTML=`<div class="profile-empty-state"><span>${isReviews?"☆":"✎"}</span><strong>${isReviews?"还没有游戏测评记录":"还没有发布帖子"}</strong><p>${isReviews?"你提交的游戏评分与评价会显示在这里。":"分享游戏心得、攻略或问题反馈，和其他玩家交流。"}</p><a href="${isReviews?"#games":"#services"}">${isReviews?"浏览游戏 →":"返回玩家服务 →"}</a></div>`;
      offset+=list.length;hasMore=list.length===pageSize;
      host.querySelector(".profile-load-more")?.remove();
      if(hasMore)host.insertAdjacentHTML("beforeend",'<button type="button" class="profile-load-more" id="profileContentLoadMore">加载更多</button>');
      $("#profileContentLoadMore")?.addEventListener("click",loadMore);
    }catch(error){if(offset===0)host.innerHTML=`<div class="empty">加载失败：${safe(error.message||"请稍后重试")}</div>`;else toast(error.message||"加载失败");}
    finally{loading=false;const button=$("#profileContentLoadMore");if(button)button.disabled=false;}
  }
  await loadMore();
}
async function profileLedgerPage(kind="points"){
  if(!activeSession){app.innerHTML=`<section class="profile-page profile-subpage"><div class="panel empty"><h2>请先登录</h2><button class="primary" id="profileLogin">登录 / 注册</button></div></section>`;$("#profileLogin")?.addEventListener("click",openAuth);return;}
  const isXp=kind==="experience",isCoin=kind==="qingyi-coins",title=isXp?"经验记录":isCoin?"青衣币记录":"青衣积分记录";
  app.innerHTML=`<section class="profile-page profile-subpage"><a class="profile-subpage-back" href="#profile">← 返回个人中心</a><header class="profile-subpage-heading"><span class="profile-kicker">PLAYER HISTORY</span><h1>成长与货币记录</h1><p>青衣积分用于装饰类商品；青衣币仅由限时活动和赛季结算发放，用于游戏内充值福利与现金红包。</p></header><div class="profile-content-switch"><a class="${!isXp&&!isCoin?"active":""}" href="#profile/ledger/points">青衣积分</a><a class="${isCoin?"active":""}" href="#profile/ledger/qingyi-coins">青衣币</a><a class="${isXp?"active":""}" href="#profile/ledger/experience">经验记录</a></div><div class="profile-ledger-page panel"><div class="profile-loading">正在加载${title}…</div></div></section>`;
  const host=$(".profile-ledger-page"),pageSize=20;
  let offset=0,hasMore=true,loading=false;
  async function loadMore(){
    if(loading||!hasMore)return;
    loading=true;const button=$("#profileLedgerLoadMore");if(button)button.disabled=true;
    try{
      const table=isXp?"qy_experience_transactions":isCoin?"qy_qingyi_coin_transactions":"qy_point_transactions";
      const fields=isXp?"amount,source_type,description,created_at":"amount,balance_after,transaction_type,description,created_at";
      const {data:rows,error}=await supabase.from(table).select(fields).eq("user_id",activeSession.user.id).order("created_at",{ascending:false}).range(offset,offset+pageSize-1);
      if(error)throw error;
      const list=Array.isArray(rows)?rows:[];
      if(offset===0)host.innerHTML="";
      const html=list.map(row=>`<div class="profile-ledger-row"><div><strong>${safe(row.description||row.transaction_type||row.source_type||"成长记录")}</strong><small>${safe(profileFormatDate(row.created_at))}${!isXp?` · 变动后余额 ${Number(row.balance_after)||0}`:""}</small></div><span class="${Number(row.amount)>=0?"ledger-positive":"ledger-negative"}">${Number(row.amount)>0?"+":""}${Number(row.amount)||0} ${isXp?"EXP":isCoin?"青衣币":"青衣积分"}</span></div>`).join("");
      if(offset===0&&!html)host.innerHTML=`<div class="profile-empty-state"><span>${isXp?"⬆":isCoin?"🪙":"◈"}</span><strong>暂时没有${title}</strong><p>${isCoin?"青衣币只会通过限时活动奖励和赛季结算发放，不支持积分兑换、充值或玩家转账。":`后续获得的${title}会记录在这里。`}</p></div>`;
      else if(html)host.insertAdjacentHTML("beforeend",html);
      offset+=list.length;hasMore=list.length===pageSize;
      host.querySelector(".profile-load-more")?.remove();
      if(hasMore)host.insertAdjacentHTML("beforeend",'<button type="button" class="profile-load-more" id="profileLedgerLoadMore">加载更多</button>');
      $("#profileLedgerLoadMore")?.addEventListener("click",loadMore);
    }catch(error){if(offset===0)host.innerHTML=`<div class="empty">加载失败：${safe(error.message||"请稍后重试")}</div>`;else toast(error.message||"加载失败");}
    finally{loading=false;const button=$("#profileLedgerLoadMore");if(button)button.disabled=false;}
  }
  await loadMore();
}
async function refreshViewerBanStatus({force=false}={}){
  const userId=activeSession?.user?.id;
  if(!userId||!supabase){currentViewerIsBanned=false;return false;}
  const now=Date.now();
  if(viewerBanCache.userId!==userId)viewerBanCache={userId,checkedAt:0,value:false,promise:null};
  if(!force&&viewerBanCache.promise)return viewerBanCache.promise;
  if(!force&&viewerBanCache.checkedAt&&now-viewerBanCache.checkedAt<VIEWER_BAN_CACHE_TTL_MS){
    currentViewerIsBanned=viewerBanCache.value;return viewerBanCache.value;
  }
  const request=supabase.from("qy_profiles").select("is_banned").eq("id",userId).maybeSingle().then(({data:profile,error})=>{
    if(error)throw error;
    const value=!!profile?.is_banned;
    if(viewerBanCache.userId===userId){
      viewerBanCache.value=value;viewerBanCache.checkedAt=Date.now();
    }
    currentViewerIsBanned=value;return value;
  }).finally(()=>{if(viewerBanCache.userId===userId)viewerBanCache.promise=null;});
  viewerBanCache.promise=request;
  return request;
}

function renderDmUnifiedRows(privateRows=[],groupRows=[],errors=[]){
  const items=[
    ...(Array.isArray(privateRows)?privateRows:[]).map(row=>({...row,chatKind:"private",chatHref:`#messages/${encodeURIComponent(row.other_user_id)}`})),
    ...(Array.isArray(groupRows)?groupRows:[]).map(row=>({...row,chatKind:"group",chatHref:`#messages/group/${encodeURIComponent(row.group_id)}`}))
  ].sort((a,b)=>{
    const aTime=Date.parse(a.last_message_at||0),bTime=Date.parse(b.last_message_at||0);
    const aValid=Number.isFinite(aTime),bValid=Number.isFinite(bTime);
    if(aValid&&bValid&&aTime!==bTime)return bTime-aTime;
    if(aValid!==bValid)return aValid?-1:1;
    return String(a.chatKind).localeCompare(String(b.chatKind));
  });
  const rows=items.map(row=>{
    const isGroup=row.chatKind==="group";
    const title=isGroup?(row.group_name||"青衣群聊"):(row.display_name||"青衣玩家");
    const preview=row.last_message||(isGroup?"群聊已创建":"还没有消息");
    const avatar=row.avatar_url?`<img src="${safe(row.avatar_url)}" alt="">`:isGroup?"群":"♙";
    const unread=Number(row.unread_count)||0;
    return `<a class="dm-thread dm-thread-unified ${isGroup?"dm-group-thread":""}" data-dm-kind="${isGroup?"group":"private"}" href="${safe(row.chatHref)}"><div class="dm-avatar ${isGroup?"dm-group-avatar":""}">${avatar}</div><div class="dm-thread-main"><div class="dm-thread-top"><strong>${safe(title)} <span class="dm-thread-kind ${isGroup?"is-group":"is-private"}">${isGroup?"群聊":"私信"}</span></strong><small>${safe(dmDate(row.last_message_at))}</small></div><p>${isGroup&&row.is_muted?'<span class="dm-muted-tag">全群禁言</span> · ':""}${safe(preview)}</p>${isGroup?`<small class="dm-group-members">${Number(row.member_count)||0} 位成员${row.is_default?" · 官方群":""}</small>`:""}</div>${unread>0?`<span class="dm-unread">${unread}</span>`:""}</a>`;
  }).join("");
  const warning=errors.length?`<div class="dm-inbox-warning">${errors.map(safe).join("；")}</div>`:"";
  return `${rows||'<div class="empty">还没有聊天记录。进入其他玩家主页发起私信，或建立一个群聊。</div>'}${warning}`;
}

function createDmImagePicker(inputId,previewId){
  const input=document.getElementById(inputId),preview=document.getElementById(previewId);
  const files=[];
  if(!input||!preview)return {getFiles:()=>[],clear:()=>{}};
  const render=()=>{
    preview.querySelectorAll("[data-preview-url]").forEach(item=>URL.revokeObjectURL(item.dataset.previewUrl));
    preview.innerHTML=files.map((file,index)=>{
      const url=URL.createObjectURL(file);
      return `<div class="dm-image-preview-item"><img src="${safe(url)}" alt="待发送图片"><button type="button" data-remove-chat-image="${index}" data-preview-url="${safe(url)}" aria-label="移除图片">×</button></div>`;
    }).join("");
  };
  input.addEventListener("change",()=>{
    const chosen=Array.from(input.files||[]);
    for(const file of chosen){
      if(files.length>=4){toast("每条消息最多上传 4 张图片。");break;}
      if(!["image/jpeg","image/png","image/webp","image/gif"].includes(file.type)){toast("图片仅支持 JPG、PNG、WEBP 或 GIF。");continue;}
      if(file.size>5*1024*1024){toast("单张图片不能超过 5 MB。");continue;}
      files.push(file);
    }
    input.value="";
    render();
  });
  preview.addEventListener("click",event=>{
    const button=event.target.closest("[data-remove-chat-image]");
    if(!button)return;
    files.splice(Number(button.dataset.removeChatImage),1);
    render();
  });
  return {
    getFiles:()=>files.slice(),
    clear:()=>{files.length=0;render();input.value="";}
  };
}
async function uploadDmImageFiles(files,{kind,conversationId,senderId}){
  if(!Array.isArray(files)||!files.length)return [];
  if(!supabase?.storage)throw new Error("图片存储服务暂不可用，请稍后重试。");
  const uploaded=[];
  const extByType={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif"};
  try{
    for(const file of files){
      if(!extByType[file.type])throw new Error("图片格式不受支持。");
      if(file.size>5*1024*1024)throw new Error("单张图片不能超过 5 MB。");
      const uploadFile=await optimizeImageFile(file,{maxWidth:1600,maxHeight:1600,quality:0.82,minBytes:180*1024});
      if(!extByType[uploadFile.type])throw new Error("图片优化后的格式不受支持。");
      const token=typeof crypto!=="undefined"&&crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random().toString(36).slice(2,12)}`;
      const path=kind==="group"
        ?`groups/${conversationId}/${senderId}/${token}.${extByType[uploadFile.type]}`
        :`dm/${senderId}/${conversationId}/${token}.${extByType[uploadFile.type]}`;
      const {error}=await supabase.storage.from("qy-chat-media").upload(path,uploadFile,{cacheControl:"3600",upsert:false,contentType:uploadFile.type});
      if(error)throw error;
      uploaded.push(path);
    }
    return uploaded;
  }catch(error){
    if(uploaded.length){try{await supabase.storage.from("qy-chat-media").remove(uploaded)}catch{}}
    throw error;
  }
}
async function removeUnsentDmImages(paths){
  if(!Array.isArray(paths)||!paths.length||!supabase?.storage)return;
  try{await supabase.storage.from("qy-chat-media").remove(paths)}catch{}
}

function renderDmMessageRows(items,otherUserId=null){
  return items.map(m=>{const mine=m.sender_id===activeSession?.user?.id;return `<div class="dm-message ${mine?"mine":"theirs"}" data-message-id="${safe(m.id)}"><div class="dm-bubble">${safe(m.content||"").replace(/\n/g,"<br>")}${renderDmAttachmentMarkup(m.attachments)}</div><small>${safe(dmDate(m.created_at))}${mine?" · 我":""}</small><div class="dm-message-actions">${mine?'<button class="dm-delete" data-dm-delete="'+safe(m.id)+'">删除</button>':qyReportButtonMarkup("dm_message",m.id,"私信消息")}</div></div>`;}).join("")||'<div class="empty">还没有消息，发送第一条私信吧。</div>';
}
function renderDmGroupMessageRows(items,groupId=null){
  return items.map(m=>{
    const mine=m.sender_id===activeSession?.user?.id;
    return `<div class="dm-message ${mine?"mine":"theirs"}" data-message-id="${safe(m.id)}">${mine?"":`<small class="dm-group-sender">${safe(m.display_name||"青衣玩家")}</small>`}<div class="dm-bubble">${safe(m.content||"").replace(/\n/g,"<br>")}${renderDmAttachmentMarkup(m.attachments)}</div><small>${safe(dmDate(m.created_at))}${mine?" · 我":""}</small>${mine?"":`<div class="dm-message-actions">${qyReportButtonMarkup("group_message",m.id,"群聊消息")}</div>`}</div>`;
  }).join("")||'<div class="empty">群聊还没有消息，发送第一条消息吧。</div>';
}
function bindDmDeleteActions(container,otherUserId){
  if(!container||container.dataset.dmDeleteBound==="1")return;
  container.dataset.dmDeleteBound="1";
  container.addEventListener("click",async event=>{
    const btn=event.target.closest("[data-dm-delete]");if(!btn||!container.contains(btn)||btn.disabled)return;
    if(!confirm("确定从自己的会话中删除这条消息吗？"))return;
    btn.disabled=true;
    try{
      const {error}=await supabase.rpc("qy_dm_delete_message",{p_message_id:Number(btn.dataset.dmDelete)});
      if(error)throw error;
      await messagesPage(otherUserId);
    }catch(err){toast(err.message||"删除失败");btn.disabled=false;}
  });
}
function bindDmHistoryPagination({container,kind,otherUserId=null,groupId=null,initialPage}){
  const button=container?.querySelector("#dmLoadOlderMessages");
  if(!button)return;
  let cursor={createdAt:initialPage?.next_before_created_at||null,id:initialPage?.next_before_id||null};
  let hasMore=!!initialPage?.has_more,loading=false;
  button.hidden=!hasMore;
  button.addEventListener("click",async()=>{
    if(loading||!hasMore)return;
    loading=true;button.disabled=true;button.textContent="正在读取更早消息…";
    const heightBefore=container.scrollHeight,topBefore=container.scrollTop;
    try{
      const args={p_before_created_at:cursor.createdAt,p_before_id:cursor.id,p_limit:40};
      const {data,error}=kind==="group"
        ?await supabase.rpc("qy_dm_group_get_messages_page",{...args,p_group_id:groupId})
        :await supabase.rpc("qy_dm_get_messages_page",{...args,p_other_user_id:otherUserId});
      if(error)throw error;
      const rows=Array.isArray(data?.messages)?data.messages:[];
      const html=kind==="group"?renderDmGroupMessageRows(rows,groupId):renderDmMessageRows(rows,otherUserId);
      container.querySelector(".empty")?.remove();
      const host=document.createElement("div");host.innerHTML=html;
      const marker=container.querySelector(".dm-history-top");
      if(marker&&host.childNodes.length)marker.after(...[...host.childNodes]);
      await hydrateDmMessageAttachments(container);
      if(kind==="private")bindDmDeleteActions(container,otherUserId);
      cursor={createdAt:data?.next_before_created_at||null,id:data?.next_before_id||null};
      hasMore=!!data?.has_more;
      container.scrollTop=topBefore+(container.scrollHeight-heightBefore);
      button.hidden=!hasMore;
      button.textContent=hasMore?"加载更早消息":"已经是最早的消息";
    }catch(error){button.textContent="重试加载更早消息";toast(error.message||"读取历史消息失败");}
    finally{loading=false;button.disabled=false;}
  });
}
function appendNewDmRows(container,rows,kind,otherUserId=null,groupId=null){
  if(!container||!Array.isArray(rows)||!rows.length)return [];
  const known=new Set([...container.querySelectorAll("[data-message-id]")].map(node=>String(node.dataset.messageId)));
  const fresh=rows.filter(row=>!known.has(String(row.id)));
  if(!fresh.length)return [];
  container.querySelector(".empty")?.remove();
  container.insertAdjacentHTML("beforeend",kind==="group"?renderDmGroupMessageRows(fresh,groupId):renderDmMessageRows(fresh,otherUserId));
  return fresh;
}
function currentDmRoute(){
  const route=String(location.hash||"").replace(/^#/ ,"");
  if(route==="messages")return {type:"inbox",otherUserId:null};
  const groupDetailsMatch=route.match(/^messages\/group-details\/([^/?#]+)$/);
  if(groupDetailsMatch){try{return {type:"group-details",groupId:decodeURIComponent(groupDetailsMatch[1])};}catch{return null;}}
  const groupMatch=route.match(/^messages\/group\/([^/?#]+)$/);
  if(groupMatch){try{return {type:"group",groupId:decodeURIComponent(groupMatch[1])};}catch{return null;}}
  const match=route.match(/^messages\/([^/?#]+)$/);
  if(!match)return null;
  try{return {type:"conversation",otherUserId:decodeURIComponent(match[1])};}catch{return null;}
}
async function openDmGroupCreateDialog(){
  const overlay=document.createElement("div");
  overlay.className="dm-group-create-backdrop";
  overlay.innerHTML='<section class="dm-group-create-dialog" role="dialog" aria-modal="true" aria-labelledby="dmGroupCreateTitle"><div class="dm-group-create-head"><div><span class="profile-kicker">NEW GROUP CHAT</span><h2 id="dmGroupCreateTitle">建立群聊</h2><p>至少邀请一位与你互相关注的玩家；群聊最多 100 人（包括你自己）。</p></div><button type="button" class="ghost" data-dm-group-close aria-label="关闭">关闭</button></div><form id="dmGroupCreateForm"><label class="admin-form-field"><span>群聊名称</span><input name="group_name" type="text" maxlength="40" minlength="2" required placeholder="例如：周末开黑小队"></label><div class="dm-group-choice-head"><strong>选择互相关注的玩家</strong><small id="dmGroupSelectedCount">已选择 0 / 99</small></div><div class="dm-group-candidates" id="dmGroupCandidates"><div class="profile-loading">正在读取互相关注列表…</div></div><p class="dm-group-form-status" id="dmGroupCreateStatus" role="status"></p><div class="form-actions"><button class="primary" type="submit">创建群聊</button><button class="ghost" type="button" data-dm-group-close>取消</button></div></form></section>';
  document.body.append(overlay);
  const close=()=>overlay.remove();
  overlay.querySelectorAll('[data-dm-group-close]').forEach(button=>button.addEventListener('click',close));
  overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
  const candidates=overlay.querySelector("#dmGroupCandidates"),form=overlay.querySelector("#dmGroupCreateForm"),count=overlay.querySelector("#dmGroupSelectedCount"),status=overlay.querySelector("#dmGroupCreateStatus");
  try{
    const {data,error}=await supabase.rpc("qy_dm_group_get_mutual_follows");
    if(error)throw error;
    const rows=Array.isArray(data)?data:[];
    candidates.innerHTML=rows.length?rows.map(player=>`<label class="dm-group-candidate"><input class="dm-group-member-check" type="checkbox" value="${safe(player.user_id)}"><span class="dm-avatar">${player.avatar_url?`<img src="${safe(player.avatar_url)}" alt="">`:"♙"}</span><strong>${safe(player.display_name||"青衣玩家")}</strong></label>`).join(""):'<div class="empty">暂时没有互相关注的玩家。你和其他玩家互相关注后，便可以建立群聊。</div>';
    const updateCount=()=>{const checks=[...form.querySelectorAll(".dm-group-member-check")],selected=checks.filter(input=>input.checked).length;count.textContent=`已选择 ${selected} / 99`;checks.forEach(input=>{input.disabled=!input.checked&&selected>=99;});};
    candidates.addEventListener("change",updateCount);
  }catch(error){candidates.innerHTML=`<div class="empty">无法读取互相关注列表：${safe(error.message||"请稍后重试")}</div>`;}
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const button=form.querySelector('[type="submit"]');
    const memberIds=[...form.querySelectorAll(".dm-group-member-check:checked")].map(input=>input.value);
    if(!memberIds.length){status.textContent="至少选择一位互相关注的玩家。";return;}
    if(memberIds.length>99){status.textContent="一个群聊最多 100 人（包括你自己）。";return;}
    button.disabled=true;status.textContent="正在创建群聊…";
    try{
      const {data,error}=await supabase.rpc("qy_dm_group_create",{p_name:form.elements.group_name.value.trim(),p_member_ids:memberIds});
      if(error)throw error;
      if(!data)throw new Error("服务器没有返回群聊编号。");
      close();location.hash=`messages/group/${encodeURIComponent(data)}`;
    }catch(error){status.textContent=error.message||"创建群聊失败";button.disabled=false;}
  });
}
async function refreshLiveDmSurface(userId,expectedSenderId=null){
  if(!supabase||!userId||activeSession?.user?.id!==userId)return false;
  const route=currentDmRoute();
  if(!route)return false;
  if(route.type==="inbox"){
    const list=$("#dmUnifiedList");
    if(!list)return false;
    const [privateResult,groupResult]=await Promise.allSettled([
      supabase.rpc("qy_dm_get_inbox"),
      supabase.rpc("qy_dm_group_list")
    ]);
    const routeAfterLoad=currentDmRoute();
    if(activeSession?.user?.id!==userId||routeAfterLoad?.type!=="inbox"||!$("#dmUnifiedList"))return false;
    const privateRows=privateResult.status==="fulfilled"&&!privateResult.value?.error&&Array.isArray(privateResult.value.data)?privateResult.value.data:[];
    const groupRows=groupResult.status==="fulfilled"&&!groupResult.value?.error&&Array.isArray(groupResult.value.data)?groupResult.value.data:[];
    const errors=[];
    if(privateResult.status==="rejected"||privateResult.value?.error)errors.push("私信列表暂时无法读取");
    if(groupResult.status==="rejected"||groupResult.value?.error)errors.push("群聊列表暂时无法读取");
    list.innerHTML=renderDmUnifiedRows(privateRows,groupRows,errors);
    return true;
  }
  if(route.type==="group-details")return false;
  if(route.type==="group"){
    const messageHost=$("#dmMessages");if(!messageHost)return false;
    const wasAtBottom=messageHost.scrollHeight-messageHost.scrollTop-messageHost.clientHeight<90;
    const {data,error}=await supabase.rpc("qy_dm_group_get_messages_page",{p_group_id:route.groupId,p_limit:40});
    if(error)throw error;
    const routeAfterLoad=currentDmRoute();
    if(activeSession?.user?.id!==userId||routeAfterLoad?.type!=="group"||routeAfterLoad.groupId!==route.groupId||!$("#dmMessages"))return false;
    const fresh=appendNewDmRows(messageHost,Array.isArray(data?.messages)?data.messages:[],"group",null,route.groupId);
    if(fresh.length)await hydrateDmMessageAttachments(messageHost);
    if(wasAtBottom&&fresh.length)messageHost.scrollTop=messageHost.scrollHeight;
    return true;
  }
  if(expectedSenderId&&String(route.otherUserId)!==String(expectedSenderId))return false;
  const messageHost=$("#dmMessages");
  if(!messageHost)return false;
  const wasAtBottom=messageHost.scrollHeight-messageHost.scrollTop-messageHost.clientHeight<90;
  const {data,error}=await supabase.rpc("qy_dm_get_messages_page",{p_other_user_id:route.otherUserId,p_limit:40});
  if(error)throw error;
  const routeAfterLoad=currentDmRoute();
  if(activeSession?.user?.id!==userId||routeAfterLoad?.type!=="conversation"||String(routeAfterLoad.otherUserId)!==String(route.otherUserId)||!$("#dmMessages"))return false;
  const rows=Array.isArray(data?.messages)?data.messages:[];
  const fresh=appendNewDmRows(messageHost,rows,"private",route.otherUserId);
  if(fresh.length)await hydrateDmMessageAttachments(messageHost);
  messageHost.dataset.lastMessageId=rows.length?String(rows[rows.length-1].id):"";
  bindDmDeleteActions(messageHost,route.otherUserId);
  if(wasAtBottom&&fresh.length)messageHost.scrollTop=messageHost.scrollHeight;
  refreshNotificationBadge();
  return true;
}

async function messagesPage(otherUserId=null,groupId=null){
  if(!activeSession){
    app.innerHTML=`<div class="panel empty"><h2>请先登录</h2><p>登录后才能使用玩家私信和群聊。</p><button class="primary" id="messagesLogin">登录 / 注册</button></div>`;
    $("#messagesLogin").onclick=openAuth;return;
  }
  try{await refreshViewerBanStatus()}catch(error){
    app.innerHTML=`<section class="panel empty"><h2>无法读取账号状态</h2><p>${safe(error.message||"请稍后重试")}</p></section>`;return;
  }
  if(groupId){await dmGroupChatPage(groupId);return;}
  if(!otherUserId){
    app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>我的聊天</h2><p>私信与群聊合并显示，按最近消息时间排列，无需切换分类。</p></div></div>${currentViewerIsBanned?'<div class="community-restriction-note">账号目前受到互动限制，你仍可查看历史消息，但不能发送新消息或创建群聊。</div>':""}<div class="panel dm-inbox"><div class="dm-inbox-toolbar"><div><strong>全部会话</strong><small>一对一私信与玩家群聊</small></div>${!currentViewerIsBanned?'<button type="button" class="primary" id="dmCreateGroupBtn">＋ 建立群聊</button>':""}</div><div id="dmUnifiedList"><div class="profile-loading">正在读取聊天列表…</div></div></div></section>`;
    const list=$("#dmUnifiedList");
    const [privateResult,groupResult]=await Promise.allSettled([
      supabase.rpc("qy_dm_get_inbox"),
      supabase.rpc("qy_dm_group_list")
    ]);
    if(!list?.isConnected||currentDmRoute()?.type!=="inbox")return;
    const privateRows=privateResult.status==="fulfilled"&&!privateResult.value?.error&&Array.isArray(privateResult.value.data)?privateResult.value.data:[];
    const groupRows=groupResult.status==="fulfilled"&&!groupResult.value?.error&&Array.isArray(groupResult.value.data)?groupResult.value.data:[];
    const errors=[];
    if(privateResult.status==="rejected"||privateResult.value?.error)errors.push("私信列表加载失败，请稍后刷新");
    if(groupResult.status==="rejected"||groupResult.value?.error)errors.push("群聊列表加载失败，请稍后刷新");
    list.innerHTML=renderDmUnifiedRows(privateRows,groupRows,errors);
    $("#dmCreateGroupBtn")?.addEventListener("click",openDmGroupCreateDialog);
    return;
  }
  if(otherUserId===activeSession.user.id){location.hash="messages";return}
  app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>私信聊天</h2><p><a href="#messages">← 返回我的聊天</a></p></div></div><div class="panel dm-chat"><div class="profile-loading">正在打开会话…</div></div></section>`;
  const box=$(".dm-chat");
  try{
    const [{data:profile,error:profileError},{data:messages,error:messagesError},{data:blockInfo,error:blockError}]=await Promise.all([
      supabase.rpc("qy_get_dm_peer",{p_other_user_id:otherUserId}),
      supabase.rpc("qy_dm_get_messages_page",{p_other_user_id:otherUserId,p_limit:40}),
      supabase.rpc("qy_dm_get_block_status",{p_other_user_id:otherUserId})
    ]);
    if(profileError)throw profileError;if(messagesError)throw messagesError;if(blockError)throw blockError;
    if(!profile)throw new Error("找不到该玩家。");
    const messagePage=messages&&typeof messages==="object"?messages:{};
    const rows=Array.isArray(messagePage.messages)?messagePage.messages:[];
    if(rows.length)refreshNotificationBadge();
    const blocked=!!blockInfo?.i_blocked,blockedBy=!!blockInfo?.blocked_by;
    box.innerHTML=`<div class="dm-chat-head"><div class="dm-avatar">${profile.avatar_url?`<img src="${safe(profile.avatar_url)}" alt="">`:"♙"}</div><div><strong>${safe(profile.display_name||"青衣玩家")}</strong><small>一对一私信</small></div><button class="ghost" id="dmBlockBtn">${blocked?"取消屏蔽":"屏蔽玩家"}</button></div>
      <div class="dm-messages" id="dmMessages"><div class="dm-history-top"><button type="button" class="ghost dm-history-load" id="dmLoadOlderMessages" ${messagePage.has_more?"":"hidden"}>加载更早消息</button></div>${renderDmMessageRows(rows,otherUserId)}</div>
      ${currentViewerIsBanned?'<div class="community-restriction-note">账号目前受到互动限制，可以查看历史消息，但不能发送新私信。</div>':blockedBy?'<div class="dm-block-note">你已被对方屏蔽，无法发送消息。</div>':blocked?'<div class="dm-block-note">你已屏蔽该玩家，取消屏蔽后才能继续发送消息。</div>':`<form id="dmSendForm" class="dm-send-form"><textarea id="dmMessageText" maxlength="4000" rows="3" placeholder="输入私信内容…（也可以只发送图片）"></textarea><div class="dm-composer-tools"><label class="dm-image-picker-button">＋ 图片<input id="dmMessageImages" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple></label><small>最多 4 张，每张不超过 5 MB</small><button class="primary" type="submit">发送</button></div><div class="dm-image-preview" id="dmMessageImagePreview"></div><p id="dmSendStatus" class="profile-message" role="status"></p></form>`}`;
    const msgBox=$("#dmMessages");
    await hydrateDmMessageAttachments(msgBox);
    if(msgBox){msgBox.scrollTop=msgBox.scrollHeight;msgBox.dataset.lastMessageId=rows.length?String(rows[rows.length-1].id):"";}
    bindDmDeleteActions(msgBox,otherUserId);
    bindDmHistoryPagination({container:msgBox,kind:"private",otherUserId,initialPage:messagePage});
    $("#dmBlockBtn")?.addEventListener("click",async()=>{
      try{const {error}=await supabase.rpc(blocked?"qy_dm_unblock_user":"qy_dm_block_user",{p_other_user_id:otherUserId});if(error)throw error;toast(blocked?"已取消屏蔽":"已屏蔽玩家");await messagesPage(otherUserId)}catch(err){toast(err.message||"操作失败")}
    });
    const dmImagePicker=createDmImagePicker("dmMessageImages","dmMessageImagePreview");
    $("#dmSendForm")?.addEventListener("submit",async e=>{
      e.preventDefault();
      const form=e.currentTarget,button=form.querySelector('[type="submit"]'),input=$("#dmMessageText"),status=$("#dmSendStatus"),content=input.value.trim(),files=dmImagePicker.getFiles();
      if(!content&&!files.length)return;
      button.disabled=true;status.textContent=files.length?"正在上传图片并发送…":"正在发送…";status.classList.remove("error");
      let uploadedPaths=[],messageSaved=false;
      try{
        if(files.length)uploadedPaths=await uploadDmImageFiles(files,{kind:"dm",conversationId:otherUserId,senderId:activeSession.user.id});
        const {error}=await supabase.rpc("qy_dm_send_message_with_attachments",{p_recipient_id:otherUserId,p_content:content||"图片消息",p_attachments:uploadedPaths});
        if(error)throw error;
        messageSaved=true;dmImagePicker.clear();input.value="";
        await messagesPage(otherUserId);
      }catch(err){
        if(uploadedPaths.length&&!messageSaved)await removeUnsentDmImages(uploadedPaths);
        status.textContent=err.message||"发送失败";status.classList.add("error");button.disabled=false;
      }
    });
  }catch(err){box.innerHTML=`<div class="empty">无法打开私信：${safe(err.message||"请稍后重试")}</div>`}
}
async function dmGroupChatPage(groupId){
  app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>群聊</h2><p><a href="#messages">← 返回我的聊天</a></p></div></div><div class="panel dm-chat"><div class="profile-loading">正在打开群聊…</div></div></section>`;
  const box=$(".dm-chat");
  try{
    const [{data:details,error:detailsError},{data:messages,error:messagesError}]=await Promise.all([
      supabase.rpc("qy_dm_group_get_summary",{p_group_id:groupId}),
      supabase.rpc("qy_dm_group_get_messages_page",{p_group_id:groupId,p_limit:40})
    ]);
    if(detailsError)throw detailsError;if(messagesError)throw messagesError;
    if(!details)throw new Error("找不到该群聊，或你已不属于该群聊。");
    const messagePage=messages&&typeof messages==="object"?messages:{};
    const rows=Array.isArray(messagePage.messages)?messagePage.messages:[];
    const memberNames=(Array.isArray(details.member_preview)?details.member_preview:[]).map(item=>item.display_name||"青衣玩家");
    const memberSummary=memberNames.join("、")+(Number(details.member_count)>memberNames.length?` 等 ${Number(details.member_count)} 人`:"");
    const myRole=details.my_role||"member",canManage=["owner","admin"].includes(myRole);
    const avatarMarkup=details.avatar_url?`<img src="${safe(details.avatar_url)}" alt="">`:"群";
    box.innerHTML=`<div class="dm-chat-head"><div class="dm-avatar dm-group-avatar">${avatarMarkup}</div><div class="dm-group-title"><button type="button" class="dm-group-detail-link" id="dmOpenGroupDetails">${safe(details.group_name||"青衣群聊")} <span aria-hidden="true">›</span></button><small>${Number(details.member_count)||0} 位成员 · ${safe(memberSummary)}${details.is_default?" · 官方群":""}</small>${details.announcement?`<p class="dm-chat-announcement">${safe(details.announcement)}</p>`:""}</div><a class="ghost dm-back-link" href="#messages">返回</a></div>
      ${details.is_muted?`<div class="dm-group-muted-banner">🔇 本群已开启全员禁言${canManage?"，群主和管理员仍可发言。":"，你暂时不能发送消息。"}</div>`:""}
      <div class="dm-messages" id="dmMessages"><div class="dm-history-top"><button type="button" class="ghost dm-history-load" id="dmLoadOlderMessages" ${messagePage.has_more?"":"hidden"}>加载更早消息</button></div>${renderDmGroupMessageRows(rows,groupId)}</div>
      ${currentViewerIsBanned?'<div class="community-restriction-note">账号目前受到互动限制，可以查看历史群聊，但不能发送新消息。</div>':(details.is_muted&&!canManage?'<div class="community-restriction-note">本群已开启全员禁言，你可以查看消息和群聊详情。</div>':`<form id="dmGroupSendForm" class="dm-send-form"><textarea id="dmGroupMessageText" maxlength="4000" rows="3" placeholder="发送群聊消息…（也可以只发送图片）"></textarea><div class="dm-composer-tools"><label class="dm-image-picker-button">＋ 图片<input id="dmGroupMessageImages" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple></label><small>最多 4 张，每张不超过 5 MB</small><button class="primary" type="submit">发送</button></div><div class="dm-image-preview" id="dmGroupMessageImagePreview"></div><p id="dmGroupSendStatus" class="profile-message" role="status"></p></form>`)}`;
    $("#dmOpenGroupDetails")?.addEventListener("click",()=>{location.hash=`messages/group-details/${encodeURIComponent(groupId)}`;});
    const messageHost=$("#dmMessages");await hydrateDmMessageAttachments(messageHost);if(messageHost)messageHost.scrollTop=messageHost.scrollHeight;
    bindDmHistoryPagination({container:messageHost,kind:"group",groupId,initialPage:messagePage});
    const groupImagePicker=createDmImagePicker("dmGroupMessageImages","dmGroupMessageImagePreview");
    $("#dmGroupSendForm")?.addEventListener("submit",async event=>{
      event.preventDefault();
      const form=event.currentTarget,button=form.querySelector('[type="submit"]'),input=$("#dmGroupMessageText"),status=$("#dmGroupSendStatus"),content=input.value.trim(),files=groupImagePicker.getFiles();
      if(!content&&!files.length)return;
      button.disabled=true;status.textContent=files.length?"正在上传图片并发送…":"正在发送…";status.classList.remove("error");
      let uploadedPaths=[],messageSaved=false;
      try{
        if(files.length)uploadedPaths=await uploadDmImageFiles(files,{kind:"group",conversationId:groupId,senderId:activeSession.user.id});
        const {error}=await supabase.rpc("qy_dm_group_send_message_with_attachments",{p_group_id:groupId,p_content:content||"图片消息",p_attachments:uploadedPaths});
        if(error)throw error;
        messageSaved=true;groupImagePicker.clear();input.value="";
        await refreshLiveDmSurface(activeSession.user.id);button.disabled=false;status.textContent="";
      }catch(error){
        if(uploadedPaths.length&&!messageSaved)await removeUnsentDmImages(uploadedPaths);
        status.textContent=error.message||"发送失败";status.classList.add("error");button.disabled=false;
      }
    });
  }catch(error){box.innerHTML=`<div class="empty">无法打开群聊：${safe(error.message||"请稍后重试")}</div>`;}
}

async function dmGroupDetailsPage(groupId){
  app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>群聊详情</h2><p><a href="#messages/group/${encodeURIComponent(groupId)}">← 返回群聊</a></p></div></div><div class="panel dm-group-details"><div class="profile-loading">正在读取群聊详情…</div></div></section>`;
  const host=$(".dm-group-details");
  try{
    const [{data:details,error:detailsError},{data:mutual,error:mutualError}]=await Promise.all([
      supabase.rpc("qy_dm_group_get_details",{p_group_id:groupId}),
      supabase.rpc("qy_dm_group_get_mutual_follows")
    ]);
    if(detailsError)throw detailsError;
    if(mutualError)throw mutualError;
    if(!details)throw new Error("找不到该群聊，或你已不属于该群聊。");
    const myRole=details.my_role||"member";
    const members=Array.isArray(details.members)?details.members:[];
    const memberIds=new Set(members.map(member=>String(member.user_id)));
    const candidates=(Array.isArray(mutual)?mutual:[]).filter(player=>!memberIds.has(String(player.user_id)));
    const roleLabel=role=>role==="owner"?"群主":role==="admin"?"管理员":"普通成员";
    host.innerHTML=`
      <div class="dm-group-details-top">
        <div class="dm-group-detail-identity">
          <div class="dm-avatar dm-group-avatar dm-group-detail-avatar">${details.avatar_url?`<img src="${safe(details.avatar_url)}" alt="">`:"群"}</div>
          <div><h3>${safe(details.group_name||"青衣群聊")}</h3><p>${Number(details.member_count)||0} 位成员 · ${roleLabel(myRole)}${details.is_default?" · 官方默认群":""}</p></div>
        </div>
        <a class="ghost" href="#messages/group/${encodeURIComponent(groupId)}">进入群聊</a>
      </div>
      <section class="dm-group-detail-section">
        <div class="dm-group-detail-heading"><div><h3>群资料管理</h3><p>群主和管理员可修改群头像、群名称及群公告。</p></div><span class="dm-role-badge">${roleLabel(myRole)}</span></div>
        <div class="dm-group-profile-form">
          <div class="dm-group-avatar-editor"><label class="admin-form-field"><span>群头像（JPG / PNG / WEBP，最大 5 MB）</span><input id="dmGroupAvatarFile" type="file" accept="image/jpeg,image/png,image/webp"></label><button class="primary" id="dmGroupAvatarSave" type="button">上传并保存群头像</button></div>
          <label class="admin-form-field"><span>群聊名称</span><input id="dmGroupNameInput" type="text" maxlength="40" minlength="2"></label>
          <label class="admin-form-field"><span>群公告</span><textarea id="dmGroupAnnouncementInput" rows="4" maxlength="2000" placeholder="编辑群公告（最多 2000 字）"></textarea></label>
          <button class="primary" id="dmGroupInfoSave" type="button">保存群资料</button>
          <p class="profile-message" id="dmGroupInfoStatus" role="status"></p>
        </div>
        <div class="dm-group-mute-row"><div><strong>全群禁言</strong><small>${details.is_muted?"已开启：普通成员不能发言，群主和管理员仍可发言。":"关闭：所有有效成员均可发言。"}</small></div><button class="${details.is_muted?"ghost":"danger"}" id="dmGroupMuteToggle" type="button">${details.is_muted?"解除全群禁言":"开启全群禁言"}</button></div>
      </section>
      <section class="dm-group-detail-section">
        <div class="dm-group-detail-heading"><div><h3>添加群成员</h3><p>所有群成员都可以邀请与自己互相关注、且没有互相屏蔽的玩家。</p></div></div>
        <div class="dm-group-choice-head"><strong>可邀请的互相关注玩家</strong><small id="dmGroupInviteCount">已选择 0</small></div>
        <div class="dm-group-candidates dm-group-detail-candidates" id="dmGroupInviteCandidates">${candidates.length?candidates.map(player=>`<label class="dm-group-candidate"><input class="dm-group-invite-check" type="checkbox" value="${safe(player.user_id)}"><span class="dm-avatar">${player.avatar_url?`<img src="${safe(player.avatar_url)}" alt="">`:"♙"}</span><strong>${safe(player.display_name||"青衣玩家")}</strong></label>`).join(""):'<div class="empty">暂时没有可邀请的互相关注玩家，或互相关注的玩家已经在群内。</div>'}</div>
        <button class="primary" id="dmGroupInviteSubmit" type="button" ${candidates.length?"":"disabled"}>添加选中的玩家</button>
        <p class="profile-message" id="dmGroupInviteStatus" role="status"></p>
      </section>
      <section class="dm-group-detail-section">
        <div class="dm-group-detail-heading"><div><h3>群成员（${members.length}）</h3><p>普通成员可由群主或管理员移出；每群最多设置三名管理员。</p></div></div>
        <div class="dm-group-member-list">${members.map(member=>{
          const role=member.member_role||"member";
          const isSelf=String(member.user_id)===String(activeSession?.user?.id);
          const managerAction=role==="member"?`<button type="button" class="dm-group-member-action" data-group-promote="${safe(member.user_id)}">设为管理员</button>`:role==="admin"?`<button type="button" class="dm-group-member-action" data-group-demote="${safe(member.user_id)}">取消管理员</button>`:"";
          const kickAction=role==="member"&&!isSelf?`<button type="button" class="dm-group-member-action is-danger" data-group-kick="${safe(member.user_id)}">踢出群聊</button>`:"";
          return `<div class="dm-group-member-row"><div class="dm-group-member-avatar">${member.avatar_url?`<img src="${safe(member.avatar_url)}" alt="">`:"♙"}</div><div class="dm-group-member-main"><strong>${safe(member.display_name||"青衣玩家")}${isSelf?"（我）":""}</strong><small>${roleLabel(role)} · 加入于 ${safe(dmDate(member.joined_at))}</small></div><div class="dm-group-member-actions">${managerAction}${kickAction}</div></div>`;
        }).join("")}</div>
        <p class="profile-message" id="dmGroupMemberStatus" role="status"></p>
      </section>
      ${myRole==="owner"&&!details.is_default?`<section class="dm-group-detail-section dm-group-delete-section"><div class="dm-group-detail-heading"><div><h3>删除群聊</h3><p>删除后，群成员关系和群聊消息将一并移除，且无法恢复。</p></div><span class="dm-role-badge">仅群主可操作</span></div><button type="button" class="dm-group-delete-button" id="dmGroupDeleteButton">永久删除此群聊</button><p class="profile-message" id="dmGroupDeleteStatus" role="status"></p></section>`:details.is_default?`<section class="dm-group-detail-section dm-group-delete-section is-protected"><div><h3>官方群保护</h3><p>这是青衣游戏默认官方群，系统禁止删除，以免影响所有玩家的群聊服务。</p></div></section>`:""}`;
    $("#dmGroupNameInput").value=details.group_name||"";
    $("#dmGroupAnnouncementInput").value=details.announcement||"";
    const canManage=["owner","admin"].includes(myRole);
    const canManageRoles=myRole==="owner";
    const noManagerPermission=()=>toast("无权限：仅群主或管理员可以执行此操作。");
    const noOwnerPermission=()=>toast("无权限：只有群主可以设置或取消管理员。");

    $("#dmGroupDeleteButton")?.addEventListener("click",async event=>{
      if(myRole!=="owner"||details.is_default){toast("只有普通群聊的群主可以删除群聊。");return;}
      if(!confirm(`确定永久删除群聊“${details.group_name||"青衣群聊"}”吗？群聊消息和成员记录也会删除，且无法恢复。`))return;
      const button=event.currentTarget,status=$("#dmGroupDeleteStatus");button.disabled=true;status.textContent="正在删除群聊…";
      try{
        const {error}=await supabase.rpc("qy_dm_group_delete",{p_group_id:groupId});
        if(error)throw error;
        toast("群聊已删除。");location.hash="#messages";
      }catch(error){status.textContent=error.message||"删除群聊失败，请稍后重试。";button.disabled=false;}
    });
    $("#dmGroupInviteCandidates")?.addEventListener("change",()=>{
      const selected=host.querySelectorAll(".dm-group-invite-check:checked").length;
      $("#dmGroupInviteCount").textContent=`已选择 ${selected}`;
    });
    $("#dmGroupInviteSubmit")?.addEventListener("click",async buttonEvent=>{
      const button=buttonEvent.currentTarget;
      const userIds=[...host.querySelectorAll(".dm-group-invite-check:checked")].map(input=>input.value);
      if(!userIds.length){toast("请先选择要邀请的互相关注玩家。");return;}
      if(userIds.length>100){toast("每次最多邀请 100 位玩家，请分批添加。");return;}
      button.disabled=true;$("#dmGroupInviteStatus").textContent="正在添加群成员…";
      try{
        const {data,error}=await supabase.rpc("qy_dm_group_add_members",{p_group_id:groupId,p_member_ids:userIds});
        if(error)throw error;
        toast(`已添加 ${Number(data?.added_count)||0} 位玩家。`);
        await dmGroupDetailsPage(groupId);
      }catch(error){$("#dmGroupInviteStatus").textContent=error.message||"添加群成员失败";button.disabled=false;}
    });
    $("#dmGroupInfoSave")?.addEventListener("click",async event=>{
      if(!canManage){noManagerPermission();return;}
      const button=event.currentTarget;button.disabled=true;
      const status=$("#dmGroupInfoStatus");status.textContent="正在保存群资料…";
      try{
        const {error}=await supabase.rpc("qy_dm_group_update_info",{
          p_group_id:groupId,
          p_name:$("#dmGroupNameInput").value.trim(),
          p_announcement:$("#dmGroupAnnouncementInput").value
        });
        if(error)throw error;
        toast("群资料已更新。");await dmGroupDetailsPage(groupId);
      }catch(error){status.textContent=error.message||"保存群资料失败";button.disabled=false;}
    });
    $("#dmGroupAvatarSave")?.addEventListener("click",async event=>{
      if(!canManage){noManagerPermission();return;}
      const button=event.currentTarget,file=$("#dmGroupAvatarFile").files?.[0];
      if(!file){toast("请先选择群头像图片。");return;}
      if(!["image/jpeg","image/png","image/webp"].includes(file.type)){toast("群头像仅支持 JPG、PNG 或 WEBP。");return;}
      if(file.size>5*1024*1024){toast("群头像不能超过 5 MB。");return;}
      button.disabled=true;
      try{
        const uploadFile=await optimizeImageFile(file,{maxWidth:640,maxHeight:640,quality:0.84,minBytes:100*1024});
        const extension=uploadFile.type==="image/jpeg"?"jpg":uploadFile.type==="image/png"?"png":"webp";
        const path=`${groupId}/${activeSession.user.id}/${Date.now()}-${Math.random().toString(36).slice(2,10)}.${extension}`;
        const {error:uploadError}=await supabase.storage.from("qy-group-media").upload(path,uploadFile,{cacheControl:"3600",upsert:false,contentType:uploadFile.type});
        if(uploadError)throw uploadError;
        const {data:publicData}=supabase.storage.from("qy-group-media").getPublicUrl(path);
        if(!publicData?.publicUrl)throw new Error("图片上传成功，但无法取得公开地址。");
        const {error}=await supabase.rpc("qy_dm_group_update_avatar",{p_group_id:groupId,p_avatar_url:publicData.publicUrl});
        if(error)throw error;
        toast("群头像已更新。");await dmGroupDetailsPage(groupId);
      }catch(error){toast(error.message||"上传群头像失败");button.disabled=false;}
    });
    $("#dmGroupMuteToggle")?.addEventListener("click",async event=>{
      if(!canManage){noManagerPermission();return;}
      const button=event.currentTarget;button.disabled=true;
      try{
        const {error}=await supabase.rpc("qy_dm_group_set_muted",{p_group_id:groupId,p_muted:!details.is_muted});
        if(error)throw error;
        toast(details.is_muted?"已解除全群禁言。":"已开启全群禁言。");
        await dmGroupDetailsPage(groupId);
      }catch(error){toast(error.message||"修改群禁言状态失败");button.disabled=false;}
    });
    host.querySelectorAll("[data-group-kick]").forEach(button=>button.addEventListener("click",async()=>{
      if(!canManage){noManagerPermission();return;}
      const userId=button.dataset.groupKick;
      if(!confirm("确定将这位普通成员移出群聊吗？"))return;
      button.disabled=true;
      try{
        const {error}=await supabase.rpc("qy_dm_group_kick_member",{p_group_id:groupId,p_user_id:userId});
        if(error)throw error;
        toast("已将该成员移出群聊。");await dmGroupDetailsPage(groupId);
      }catch(error){toast(error.message||"移出群成员失败");button.disabled=false;}
    }));
    host.querySelectorAll("[data-group-promote]").forEach(button=>button.addEventListener("click",async()=>{
      if(!canManageRoles){noOwnerPermission();return;}
      const userId=button.dataset.groupPromote;
      if(!confirm("确定将这位成员设置为群管理员吗？每群最多三名管理员。"))return;
      button.disabled=true;
      try{
        const {error}=await supabase.rpc("qy_dm_group_set_member_role",{p_group_id:groupId,p_user_id:userId,p_role:"admin"});
        if(error)throw error;
        toast("已设置为群管理员。");await dmGroupDetailsPage(groupId);
      }catch(error){toast(error.message||"设置管理员失败");button.disabled=false;}
    }));
    host.querySelectorAll("[data-group-demote]").forEach(button=>button.addEventListener("click",async()=>{
      if(!canManageRoles){noOwnerPermission();return;}
      const userId=button.dataset.groupDemote;
      if(!confirm("确定取消这位玩家的管理员身份吗？"))return;
      button.disabled=true;
      try{
        const {error}=await supabase.rpc("qy_dm_group_set_member_role",{p_group_id:groupId,p_user_id:userId,p_role:"member"});
        if(error)throw error;
        toast("已取消管理员身份。");await dmGroupDetailsPage(groupId);
      }catch(error){toast(error.message||"取消管理员失败");button.disabled=false;}
    }));
  }catch(error){
    host.innerHTML=`<div class="empty">无法读取群聊详情：${safe(error.message||"请稍后重试")}</div>`;
  }
}

function dmDate(value){return value?new Date(value).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}):""}

async function profileGameSubscriptionsPage(){
  if(!activeSession?.user?.id){
    app.innerHTML=`<section class="profile-page profile-subpage"><a class="profile-subpage-back" href="#profile">← 返回个人中心</a><div class="panel empty"><h2>登录后管理游戏订阅</h2><p>订阅游戏公告后，游戏发布重要更新时会通知你。</p><button class="primary" id="subscriptionLogin">登录 / 注册</button></div></section>`;
    $("#subscriptionLogin")?.addEventListener("click",openAuth);return;
  }
  app.innerHTML=`<section class="profile-page profile-subpage"><a class="profile-subpage-back" href="#profile">← 返回个人中心</a><header class="profile-subpage-heading"><span class="profile-kicker">GAME NOTIFICATION SUBSCRIPTIONS</span><h1>我的游戏订阅</h1><p>管理你关注的游戏公告。取消订阅不会删除已经收到的历史通知。</p></header><div class="game-subscriptions-panel panel"><div class="profile-loading">正在读取订阅列表…</div></div></section>`;
  const host=$(".game-subscriptions-panel"),userId=activeSession.user.id;
  try{
    const {data:rows,error}=await supabase.rpc("qy_game_notification_subscriptions_list");
    if(error)throw error;
    if(!host?.isConnected||activeSession?.user?.id!==userId)return;
    const list=Array.isArray(rows)?rows:[];
    if(!list.length){host.innerHTML=`<div class="game-subscriptions-empty"><span>🔔</span><strong>你还没有订阅任何游戏</strong><p>打开游戏详情页，点击「订阅游戏通知」，即可接收该游戏的新公告提醒。</p><a class="primary" href="#games">浏览游戏大厅</a></div>`;return;}
    host.innerHTML=`<div class="game-subscriptions-summary"><strong>${list.length} 款已订阅游戏</strong><small>有新公告时会进入「我的通知」</small></div><div class="game-subscriptions-list">${list.map(row=>`<article class="game-subscription-row" data-subscription-game="${safe(row.game_id)}"><div class="game-subscription-avatar">${row.avatar?`<img src="${safe(contentImageUrl(row.avatar))}" alt="" loading="lazy">`:'<span>青</span>'}</div><div class="game-subscription-copy"><strong>${safe(row.game_name||row.game_id)}</strong><small>订阅于 ${safe(profileFormatDate(row.subscribed_at,true))}</small><a href="#game/${encodeURIComponent(row.game_id)}">查看游戏详情 →</a></div><button class="ghost game-subscription-remove" type="button" data-unsubscribe-game="${safe(row.game_id)}">取消订阅</button></article>`).join("")}</div>`;
    host.querySelectorAll("[data-unsubscribe-game]").forEach(button=>button.addEventListener("click",async()=>{
      const gameId=button.dataset.unsubscribeGame;
      if(!confirm("确定取消这款游戏的公告订阅吗？"))return;
      button.disabled=true;button.textContent="处理中…";
      try{
        const {data:result,error:saveError}=await supabase.rpc("qy_game_notification_set_subscription",{p_game_id:gameId,p_subscribed:false});
        if(saveError)throw saveError;
        if(result!==false)throw new Error("数据库未确认取消订阅，请刷新列表核实。");
        host.querySelector(`[data-subscription-game="${CSS.escape(gameId)}"]`)?.remove();
        const left=host.querySelectorAll("[data-subscription-game]").length;
        const count=host.querySelector(".game-subscriptions-summary strong");if(count)count.textContent=`${left} 款已订阅游戏`;
        if(!left)host.innerHTML=`<div class="game-subscriptions-empty"><span>🔔</span><strong>你还没有订阅任何游戏</strong><p>可以回到游戏大厅选择感兴趣的游戏。</p><a class="primary" href="#games">浏览游戏大厅</a></div>`;
        toast("已取消游戏订阅。");
      }catch(error){toast(error.message||"取消订阅失败");button.disabled=false;button.textContent="取消订阅";}
    }));
  }catch(error){
    if(host?.isConnected)host.innerHTML=`<div class="empty"><h3>无法读取游戏订阅</h3><p>${safe(error.message||"请稍后重试")}</p><button type="button" class="ghost" id="retryGameSubscriptions">重试</button></div>`;
    $("#retryGameSubscriptions")?.addEventListener("click",profileGameSubscriptionsPage);
  }
}

async function seasonPage(){
  app.innerHTML=`<section class="profile-page season-page"><header class="profile-subpage-heading"><span class="profile-kicker">QINGYI SEASON</span><h1>青衣赛季</h1><p>参与社区活动积累赛季经验，冲击赛季排行榜并获得限定徽章。</p></header><div class="season-content panel"><div class="profile-loading">正在读取赛季资料…</div></div></section>`;
  const host=$(".season-content");
  try{
    const {data:seasons,error}=await supabase.rpc("qy_get_public_seasons");
    if(error)throw error;
    const rows=Array.isArray(seasons)?seasons:[];
    if(!rows.length){host.innerHTML=`<div class="season-empty"><span>🏆</span><strong>新赛季筹备中</strong><p>赛季开启后，这里会展示赛季时间、经验排行榜及前三名奖励。</p><a class="ghost" href="#achievements">查看我的成就 →</a></div>`;return;}
    let selected=rows[0].season_key;
    const render=async()=>{
      const season=rows.find(item=>item.season_key===selected)||rows[0];
      host.innerHTML=`<div class="season-toolbar"><div><span class="profile-kicker">${season.status==="completed"?"SEASON ARCHIVE":"CURRENT SEASON"}</span><h2>${safe(season.name)}</h2><p>${safe(season.description||"参与签到、社区互动及其他成长活动，积累赛季经验。")}</p></div><select id="seasonSelect" aria-label="选择赛季">${rows.map(item=>`<option value="${safe(item.season_key)}" ${item.season_key===selected?"selected":""}>${safe(item.name)}${item.status==="completed"?"（已结束）":"（进行中）"}</option>`).join("")}</select></div><div class="season-date-row"><span>开始：${safe(profileFormatDate(season.starts_at,true))}</span><span>结束：${safe(profileFormatDate(season.ends_at,true))}</span><span class="season-state ${season.status}">${season.status==="completed"?"赛季已结算":"赛季进行中"}</span></div><div class="season-rule-note">赛季经验按赛季期间实际入账的社区经验流水累计，不会扣除或改变玩家现有累计经验。前三名获得赛季限定徽章及对应青衣币奖励。青衣币只能通过限时活动和赛季结算获得，不支持充值或积分兑换。</div><div class="season-prize-row"><div><strong>🥇 第一名</strong><span>${Number(season.reward_rank1_qingyi_coins||0).toLocaleString("zh-CN")} 青衣币</span></div><div><strong>🥈 第二名</strong><span>${Number(season.reward_rank2_qingyi_coins||0).toLocaleString("zh-CN")} 青衣币</span></div><div><strong>🥉 第三名</strong><span>${Number(season.reward_rank3_qingyi_coins||0).toLocaleString("zh-CN")} 青衣币</span></div></div><div class="season-ranking-host"><div class="profile-loading">正在读取排行榜…</div></div>`;
      $("#seasonSelect")?.addEventListener("change",event=>{selected=event.target.value;render();});
      const rankingHost=host.querySelector(".season-ranking-host");
      const {data:leaderboard,error:leaderboardError}=await supabase.rpc("qy_get_season_leaderboard",{p_season_key:selected,p_limit:50});
      if(leaderboardError)throw leaderboardError;
      const ranking=Array.isArray(leaderboard)?leaderboard:[];
      rankingHost.innerHTML=ranking.length?`<div class="season-ranking-heading"><strong>赛季排行榜</strong><small>${ranking.length} 位上榜玩家 · 按赛季经验排名</small></div><div class="season-ranking-list">${ranking.map(row=>`<a class="season-ranking-row rank-${Number(row.rank)}" href="#player/${encodeURIComponent(row.user_id)}"><span class="season-rank-number">${Number(row.rank)<=3?({1:"🥇",2:"🥈",3:"🥉"})[Number(row.rank)]:Number(row.rank)}</span><span class="season-player-avatar">${contentImageUrl(row.avatar_url)?`<img src="${safe(contentImageUrl(row.avatar_url))}" alt="" loading="lazy">`:'青'}</span><span class="season-player-copy"><strong>${safe(row.display_name||"青衣玩家")}</strong><small>Lv.${Number(row.level)||1} · 参与 ${Number(row.activity_count)||0} 次</small></span><strong class="season-player-score">${Number(row.season_score||0).toLocaleString("zh-CN")} EXP</strong></a>`).join("")}</div>`:`<div class="season-empty"><strong>排行榜暂时为空</strong><p>赛季开始后，玩家获得的社区经验会自动计入排行榜。</p></div>`;
    };
    await render();
  }catch(error){host.innerHTML=`<div class="empty"><h3>暂时无法读取赛季</h3><p>${safe(error.message||"请确认已执行 202612020060 赛季迁移")}</p></div>`;}
}

async function achievementsPage(){
  if(!activeSession){
    app.innerHTML=`<div class="panel empty"><h2>请先登录</h2><p>登录后即可查看和解锁玩家成就。</p><button class="primary" id="achievementLogin">登录 / 注册</button></div>`;
    $("#achievementLogin").onclick=openAuth;
    return;
  }
  app.innerHTML=`<section class="profile-page achievements-page"><div class="section-head"><div><h2>我的成就与徽章</h2><p>通过签到、社区参与、特殊活动及赛季排名，收集不同稀有度的青衣徽章</p></div><a class="ghost" href="#seasons">查看赛季排行 →</a></div><div class="panel achievements-panel"><div class="profile-loading">正在核对成就进度…</div></div></section>`;
  const panel=$(".achievements-panel");
  try{
    // The refresh RPC may unlock badges. Finish it before querying the card list,
    // otherwise independent parallel transactions can briefly return stale lock states.
    const {error:refreshError}=await supabase.rpc("qy_refresh_my_achievements");
    if(refreshError)throw refreshError;
    const [{data:cardsData,error:cardsError},{data:featured,error:featuredError}]=await Promise.all([
      supabase.rpc("qy_list_my_achievement_cards"),
      supabase.rpc("qy_get_my_featured_achievement")
    ]);
    if(cardsError)throw cardsError;
    if(featuredError)throw featuredError;
    refreshNotificationBadge();
    const rows=Array.isArray(cardsData)?cardsData:[];
    const unlocked=rows.filter(x=>x.unlocked_at).length;
    const cards=rows.map(x=>`<article class="achievement-card rarity-${safe(x.rarity||"common")} ${x.unlocked_at?"is-unlocked":"is-locked"}">
      <div class="achievement-icon" aria-hidden="true">${safe(x.icon||"🏅")}</div>
      <div class="achievement-copy"><div class="achievement-title-row"><h3>${safe(x.title)}</h3><span class="achievement-rarity">${({common:"普通",rare:"稀有",epic:"史诗",legendary:"传说"})[x.rarity]||"普通"}${x.is_limited?" · 限定":""}</span><span class="achievement-state">${x.unlocked_at?"已解锁":"未解锁"}</span></div><p>${safe(x.description||"完成指定目标即可解锁")}</p><small>${x.unlocked_at?`解锁时间：${safe(new Date(x.unlocked_at).toLocaleDateString("zh-CN"))}`:"继续参与游戏社区，达成目标后自动解锁"}</small>${x.unlocked_at?`<button class="ghost achievement-feature-btn" data-feature-achievement="${safe(x.achievement_key)}">${featured?.achievement_key===x.achievement_key?"取消展示":"设为展示徽章"}</button>`:""}</div>
    </article>`).join("");
    panel.innerHTML=`<div class="achievement-summary"><div><strong>${unlocked} / ${rows.length}</strong><small>已解锁成就</small></div><div class="achievement-summary-track"><span style="width:${rows.length?Math.round(unlocked/rows.length*100):0}%"></span></div><small>${rows.length?Math.round(unlocked/rows.length*100):0}% 收集进度</small></div>
    <div class="achievement-grid">${cards||'<div class="empty">暂时没有可展示的成就。</div>'}</div>
    <p class="achievement-footnote">成就会在签到、发帖、评论、帖子获赞及等级变化后自动核对；首次解锁时会向你发送通知。解锁成就只记录徽章，不会额外发放经验或积分。你可以选择一个已解锁的徽章展示在个人资料和社区帖子旁边。</p>`;
    panel.querySelectorAll("[data-feature-achievement]").forEach(btn=>btn.addEventListener("click",async()=>{
      btn.disabled=true;
      try{
        const key=btn.dataset.featureAchievement;
        const {error:setError}=await supabase.rpc("qy_set_featured_achievement",{p_achievement_key:featured?.achievement_key===key?null:key});
        if(setError)throw setError;
        await achievementsPage();
      }catch(err){toast(err.message||"设置展示徽章失败");btn.disabled=false}
    }));
  }catch(err){
    panel.innerHTML=`<div class="empty"><h3>暂时无法读取成就</h3><p>${safe(err.message||"请稍后重试。")}</p><p>请先在 Supabase SQL Editor 执行本版本附带的成就迁移脚本，然后刷新页面。</p></div>`;
  }
}

async function checkinPage(){
  if(!activeSession){
    app.innerHTML=`<div class="panel empty"><h2>请先登录</h2><p>登录后即可参与每日签到。</p><button class="primary" id="checkinLogin">登录 / 注册</button></div>`;
    $("#checkinLogin").onclick=openAuth; return;
  }
  app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>每日签到</h2><p>坚持签到，积累经验与青衣积分</p></div></div>
    <div class="panel checkin-panel"><div class="profile-loading">正在读取签到信息…</div></div></section>`;
  const panel=$(".checkin-panel");
  try{
    const uid=activeSession.user.id;
    const [{data:stats,error:statsError},{data:history,error:historyError}]=await Promise.all([
      supabase.from("qy_player_stats").select("level,experience,points").eq("user_id",uid).single(),
      supabase.from("qy_daily_checkins").select("checkin_date,streak_day,experience_awarded,points_awarded,milestone_number").eq("user_id",uid).order("checkin_date",{ascending:false}).limit(35)
    ]);
    if(statsError)throw statsError;if(historyError)throw historyError;
    const today=dateKey();
    const done=history.some(x=>x.checkin_date===today);
    const last=history[0];
    const streak=last&&last.checkin_date===today?last.streak_day:last&&last.checkin_date===dateKeyOffset(-1)?Math.min(last.streak_day+1,30):0;
    const rows=history.map(x=>`<div class="list-row"><div><strong>${safe(x.checkin_date)} ${x.milestone_number?"· 30天里程碑":""}</strong><small>连续第 ${x.streak_day} 天</small></div><span>+${x.experience_awarded} EXP · +${x.points_awarded} 积分</span></div>`).join("")||'<div class="empty">还没有签到记录</div>';
    panel.innerHTML=`<div class="checkin-stats"><div><small>当前等级</small><strong>Lv.${stats.level}</strong></div><div><small>经验值</small><strong>${stats.experience}</strong></div><div><small>青衣积分</small><strong>${stats.points}</strong></div></div>
      <div class="checkin-callout"><div><small>连续签到</small><h2>${streak} 天</h2><p>第7天起每日2倍奖励；每连续满30天额外获得100经验和50积分。</p></div><div class="checkin-reward"><strong>+10 EXP</strong><strong>+5 积分</strong></div></div>
      <button class="primary checkin-button" id="claimCheckin" ${done?"disabled":""}>${done?"今日已签到":"立即签到"}</button>
      <p class="profile-message" id="checkinMessage" role="status">${done?"今天已经完成签到，明天再来吧。":""}</p>
      <h3 class="checkin-history-title">最近签到记录</h3><div class="checkin-history">${rows}</div>`;
    $("#claimCheckin").onclick=async()=>{
      const btn=$("#claimCheckin"),msg=$("#checkinMessage");btn.disabled=true;btn.textContent="正在签到…";
      try{
        const {data:reward,error}=await supabase.rpc("qy_claim_daily_checkin");
        if(error)throw error;
        invalidateProfileDashboardCache(uid);
        msg.textContent=`签到成功！连续第 ${reward.streak_day} 天，获得 ${reward.experience_awarded} 经验和 ${reward.points_awarded} 积分。${reward.milestone_awarded?"恭喜达成30天连续签到，已包含额外里程碑奖励！":""}`;
        toast("签到成功");
        refreshNotificationBadge();
        await checkinPage();
      }catch(err){msg.textContent=err.message||"签到失败，请稍后重试。";btn.disabled=false;btn.textContent="立即签到";}
    };
  }catch(err){
    panel.innerHTML=`<div class="empty"><h3>签到系统尚未启用</h3><p>${safe(err.message||"暂时无法读取签到资料")}</p><p>请先按顺序执行积分基础与每日签到两份 SQL migration。</p></div>`;
  }
}
function dateKeyOffset(offset){
  const d=new Date();d.setDate(d.getDate()+offset);
  return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
}


async function publicPlayerPage(userId){
  app.innerHTML=`<section class="profile-page profile-page-modern"><div class="profile-page-heading"><div><span class="profile-kicker">PLAYER PROFILE</span><h1>玩家主页</h1><p>查看玩家资料、社区分享与游戏测评。</p></div></div><div class="panel public-player-panel"><div class="profile-loading">正在加载玩家资料…</div></div></section>`;
  const panel=$(".public-player-panel");
  try{
    await refreshViewerBanStatus();
    const canInteract=!!activeSession&&!currentViewerIsBanned;
    const {data:playerData,error}=await supabase.rpc("qy_get_public_player_profile",{p_user_id:userId});
    if(error)throw error;
    if(!playerData)throw new Error("找不到该玩家，或该资料暂不可用。");
    const level=Math.max(1,Number(playerData.level)||1);
    const achievements=Array.isArray(playerData.achievements)?playerData.achievements:[];
    const levelTitle=level>=50?"青衣宗师":level>=30?"一代名侠":level>=20?"江湖高手":level>=10?"青衣侠客":level>=5?"江湖新秀":"初入江湖";
    let followInfo={follower_count:0,following_count:0,is_following:false};
    const {data:followData,error:followError}=await supabase.rpc("qy_get_player_follow_info",{p_target_user_id:userId});
    if(!followError&&followData){followInfo={follower_count:Number(followData.follower_count)||0,following_count:Number(followData.following_count)||0,is_following:followData.is_following===true};}
    else if(followError)console.warn("Player follow info unavailable:",followError.message);
    const [postsResult,reviewsResult]=await Promise.all([
      supabase.from("community_posts").select("id,game_id,target_type,category,title,content,status,is_locked,created_at,view_count,like_count").eq("author_id",userId).order("created_at",{ascending:false}).limit(5),
      supabase.from("game_reviews").select("id,game_id,rating,comment,created_at,updated_at").eq("user_id",userId).order("updated_at",{ascending:false}).limit(5)
    ]);
    const publicPosts=postsResult.error?[]:(postsResult.data||[]);
    const publicReviews=reviewsResult.error?[]:(reviewsResult.data||[]);
    const isSelf=!!activeSession&&activeSession.user.id===userId;
    const avatar=typeof playerData.avatar_url==="string"&&/^https?:\/\//i.test(playerData.avatar_url)?playerData.avatar_url:"";
    const postHtml=publicPosts.length?publicPosts.map(row=>{
      return `<article class="profile-post-card"><div class="profile-post-meta"><span>${safe(communityCategoryLabel(row.category))}</span><small>${safe(row.created_at?new Date(row.created_at).toLocaleDateString("zh-CN"):"")}</small></div><a class="profile-post-title" href="#community-post/${row.id}">${safe(row.title||"未命名帖子")}</a><p>${safe((row.content||"").slice(0,150))}${(row.content||"").length>150?"…":""}</p><div class="profile-post-footer"><span>投递至：${safe(communityPostTargetLabel(row))}</span><span>浏览 ${Number(row.view_count)||0} · 点赞 ${Number(row.like_count)||0}</span><a href="#community-post/${row.id}">查看 →</a></div></article>`;
    }).join(""):'<div class="profile-empty-state"><span>✎</span><strong>暂时没有公开帖子</strong><p>该玩家发布的社区帖子会展示在这里。</p></div>';
    const reviewHtml=publicReviews.length?publicReviews.map(row=>{
      const game=(data.games||[]).find(g=>g.id===row.game_id);
      const rating=Math.max(1,Math.min(5,Number(row.rating)||0));
      return `<article class="profile-review-card"><div class="profile-review-top"><div><span class="profile-review-game">${safe(game?.name||"游戏资料已更新")}</span><small>${safe(row.updated_at?new Date(row.updated_at).toLocaleDateString("zh-CN"):"")}</small></div><strong class="profile-review-stars">${"★".repeat(rating)}${"☆".repeat(5-rating)} <small>${rating}/5</small></strong></div><p>${safe(row.comment||"（未填写文字评价）")}</p>${game?`<a href="#game/${encodeURIComponent(row.game_id)}">查看游戏详情 →</a>`:""}</article>`;
    }).join(""):'<div class="profile-empty-state"><span>☆</span><strong>暂时没有公开游戏测评</strong><p>该玩家发表的游戏评分与评价会展示在这里。</p></div>';
    panel.innerHTML=`<section class="profile-identity-hero public-profile-identity"><div class="profile-head profile-head-modern"><div class="profile-avatar">${avatar?`<img src="${safe(avatar)}" alt="用户头像">`:'<span aria-hidden="true">青</span>'}</div><div class="profile-identity-copy"><span class="profile-kicker">QINGYI PLAYER</span><h2>${safe(playerData.display_name||"青衣玩家")}</h2><p>${playerData.role==="admin"?"平台管理员":"青衣游戏玩家"}</p><div class="profile-badge-row"><span class="pill">Lv.${level} · ${levelTitle}</span>${playerData.featured_icon?`<span class="featured-badge">${safe(playerData.featured_icon)} ${safe(playerData.featured_title)}</span>`:""}</div></div>${isSelf?`<a class="profile-public-link" href="#profile/edit">编辑个人资料 ↗</a>`:""}</div><div class="profile-bio-preview"><span>个人简介</span><p>${safe(playerData.bio||"这位玩家还没有填写个人简介。")}</p></div></section>
      <section class="player-growth profile-growth-modern"><div class="player-level-row"><div><small>玩家成长等级</small><strong class="player-level">Lv.${level}</strong><span class="player-rank-title">${levelTitle}</span></div><div class="player-exp-total"><strong>${Number(playerData.experience)||0} EXP</strong><small>累计经验</small></div></div>
      <div class="public-follow-row"><div class="public-follow-counts"><a href="#player-followers/${userId}"><strong>${Number(followInfo.follower_count)||0}</strong><small>粉丝</small></a><a href="#player-following/${userId}"><strong>${Number(followInfo.following_count)||0}</strong><small>关注</small></a></div>${!isSelf&&canInteract?`<div class="public-player-actions"><button class="${followInfo.is_following?"ghost":"primary"}" id="playerFollowBtn">${followInfo.is_following?"已关注":"＋ 关注"}</button><button class="ghost" id="playerMessageBtn">发私信</button></div>`:!isSelf&&currentViewerIsBanned?'<div class="community-restriction-note">账号目前受到互动限制，不能关注玩家或发送私信。</div>':""}${!isSelf?qyReportButtonMarkup("player",userId,playerData.display_name||"玩家主页"):""}</div>
      <div class="public-player-stats"><div><strong>${Number(playerData.post_count)||0}</strong><small>发布帖子</small></div><div><strong>${Number(playerData.comment_count)||0}</strong><small>发表评论</small></div><div><strong>${Number(playerData.received_like_count)||0}</strong><small>获得点赞</small></div><div><strong>${Number(playerData.checkin_count)||0}</strong><small>签到次数</small></div></div></section>
      <section class="profile-public-section"><div class="profile-section-heading"><div><span class="profile-kicker">COMMUNITY POSTS</span><h3>最近发布的帖子</h3></div><span>${Number(playerData.post_count)||0} 篇</span></div><div class="profile-activity-list">${postHtml}</div></section>
      <section class="profile-public-section"><div class="profile-section-heading"><div><span class="profile-kicker">GAME REVIEWS</span><h3>游戏测评</h3></div><span>${publicReviews.length} 条近期评价</span></div><div class="profile-activity-list">${reviewHtml}</div></section>
      <section class="profile-public-section"><div class="profile-section-heading"><div><span class="profile-kicker">ACHIEVEMENTS</span><h3>已解锁成就</h3></div><span>${achievements.length} 枚徽章</span></div><div class="public-achievement-grid">${achievements.map(a=>`<div class="public-achievement"><span>${safe(a.icon||"🏅")}</span><div><strong>${safe(a.title)}</strong><small>${safe(a.description||"")}</small></div></div>`).join("")||'<div class="empty">该玩家暂未解锁成就。</div>'}</div></section>
      <div class="profile-shortcuts"><a class="more" href="#services">返回玩家服务 →</a></div>`;
    $("#playerFollowBtn")?.addEventListener("click",()=>togglePlayerFollow(userId,followInfo.is_following));
    $("#playerMessageBtn")?.addEventListener("click",()=>{if(!activeSession){openAuth();return}location.hash="messages/"+userId});
  }catch(err){panel.innerHTML=`<div class="empty"><h3>无法读取玩家资料</h3><p>${safe(err.message||"请稍后重试。")}</p><a href="#services">返回玩家服务</a></div>`}
}
async function togglePlayerFollow(targetUserId,isFollowing){
  if(!activeSession){openAuth();return}
  try{
    const {error}=await supabase.rpc(isFollowing?"qy_unfollow_player":"qy_follow_player",{p_target_user_id:targetUserId});
    if(error)throw error;
    toast(isFollowing?"已取消关注":"关注成功");
    await publicPlayerPage(targetUserId);
  }catch(err){toast(err.message||"关注操作失败")}
}
async function playerFollowListPage(userId,mode){
  const title=mode==="followers"?"粉丝列表":"关注列表";
  app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>${title}</h2><p>每次读取 30 位玩家，向下加载更多。</p></div></div><div class="panel follow-list-panel"><div class="profile-loading">正在加载…</div><div class="follow-list-load-more-wrap" id="followListLoadMoreWrap" hidden><button class="ghost" id="followListLoadMore" type="button">加载更多</button></div></div><div class="profile-shortcuts"><a class="more" href="#player/${userId}">返回玩家主页 →</a></div></section>`;
  const panel=$(".follow-list-panel"),list=document.createElement("div");list.className="follow-list-rows";panel.querySelector(".profile-loading")?.remove();panel.prepend(list);
  let beforeCreatedAt=null,beforeUserId=null,hasMore=true,loading=false,first=true;
  const button=$("#followListLoadMore"),wrap=$("#followListLoadMoreWrap");
  const load=async()=>{
    if(loading||!hasMore)return;loading=true;if(button){button.disabled=true;button.textContent=first?"正在加载…":"正在加载更多…";}
    try{
      const {data,error}=await supabase.rpc("qy_get_player_follow_list_page",{p_target_user_id:userId,p_mode:mode,p_before_created_at:beforeCreatedAt,p_before_user_id:beforeUserId,p_limit:30});
      if(error)throw error;
      const rows=Array.isArray(data?.items)?data.items:[];
      list.insertAdjacentHTML("beforeend",rows.map(x=>`<a class="follow-user-row" href="#player/${x.user_id}"><div class="profile-avatar">${x.avatar_url?`<img src="${safe(x.avatar_url)}" alt="" loading="lazy">`:"♙"}</div><div><strong>${safe(x.display_name||"青衣玩家")}</strong><small>${safe(x.level_title||"初入江湖")} · Lv.${Number(x.level)||1}</small></div><span>查看主页 →</span></a>`).join(""));
      hasMore=!!data?.has_more;beforeCreatedAt=data?.next_created_at||null;beforeUserId=data?.next_user_id||null;first=false;
      if(!rows.length&&list.children.length===0)list.innerHTML='<div class="empty">这里暂时没有玩家。</div>';
      if(wrap)wrap.hidden=!hasMore;if(button){button.textContent="加载更多玩家";button.disabled=false;}
    }catch(error){if(first)list.innerHTML=`<div class="empty">加载失败：${safe(error.message||"请稍后重试")}</div>`;else toast(error.message||"加载更多玩家失败");if(button){button.textContent="重试";button.disabled=false;}if(wrap)wrap.hidden=false;}
    finally{loading=false;}
  };
  button?.addEventListener("click",load);await load();
}

const adminCache={games:[],announcements:[],codes:[],shopProducts:[],shopCategories:[]};
const ADMIN_GAME_FORM_KEYS=new Set(["id","name","avatar","type","score","status","statusLabel","description","region","platforms","language","downloadUrl","registerUrl","shopUrl","adminUrl","updatedAt","isBest","announcements","redeemCodes","versionSettings","rechargePackages","dailyBenefits","__seed_sort_order"]);
const ADMIN_ANNOUNCEMENT_FORM_KEYS=new Set(["category","title","date","publishTime","publish_time","content","pinned","bannerImages","relatedGameIds","publicReleaseAt","public_release_at","betaPublicAt","beta_public_at","publicTestAt","public_test_at","betaStartAt","beta_start_at","internalTestAt","internal_test_at","betaOpenAt","beta_open_at"]);
const ADMIN_CODE_FORM_KEYS=new Set(["code","reward","expiresAt","expires_at","source","expiryLabel","expiryNote","expiryMode","expiry_mode"]);
function adminJsonObject(value,label){
  try{const parsed=JSON.parse(value||"{}");if(!parsed||Array.isArray(parsed)||typeof parsed!=="object")throw new Error();return parsed;}
  catch{throw new Error(`${label}必须是有效的 JSON 对象。`)}
}
function adminExtraData(source,excluded){
  const result={...(source&&typeof source==="object"?source:{})};
  excluded.forEach(key=>delete result[key]);
  return result;
}
function adminHtmlField(label,name,value="",type="text",attrs=""){
  return `<label class="admin-form-field"><span>${safe(label)}</span><input name="${safe(name)}" type="${safe(type)}" value="${safe(value??"")}" ${attrs}></label>`;
}
function adminHtmlTextarea(label,name,value="",attrs=""){
  return `<label class="admin-form-field admin-form-field-wide"><span>${safe(label)}</span><textarea name="${safe(name)}" ${attrs}>${safe(value??"")}</textarea></label>`;
}
function adminChoiceField(label,name,options,selected=[],multiple=false,required=false){
  const values=new Set((Array.isArray(selected)?selected:[selected]).map(value=>String(value)));
  const type=multiple?"checkbox":"radio";
  return `<fieldset class="admin-choice-field"><legend>${safe(label)}</legend><div class="admin-choice-options">${options.map(option=>`<label class="admin-option-chip"><input type="${type}" name="${safe(name)}" value="${safe(option.value)}" ${values.has(String(option.value))?"checked":""} ${required&&!multiple?"required":""}><span>${safe(option.label)}${option.hint?`<small>${safe(option.hint)}</small>`:""}</span></label>`).join("")}</div></fieldset>`;
}
function adminNextGameId(){
  const max=(adminCache.games||[]).reduce((highest,row)=>{const match=String(row.id||"").match(/^games(\d+)$/i);return match?Math.max(highest,Number(match[1])||0):highest;},0);
  return `games${String(max+1).padStart(2,"0")}`;
}
function adminNextGameSortOrder(){
  const values=(adminCache.games||[]).map(row=>Number(row.sort_order)).filter(Number.isFinite);
  return (values.length?Math.max(...values):-1)+1;
}
const ADMIN_GAME_STATUS_OPTIONS=[
  {value:"beta",label:"内测中",hint:"代码 beta"},
  {value:"public",label:"已公测",hint:"代码 public"},
  {value:"preparing",label:"准备中",hint:"代码 preparing"},
  {value:"stopped",label:"已停服",hint:"代码 stopped"}
];
const ADMIN_GAME_STATUS_LABELS={beta:"内测中",public:"已公测",preparing:"准备中",stopped:"已停服"};
function adminNormalizeGameStatus(row){
  const value=String(row?.status||"").toLowerCase();
  if(["beta","testing","internal_test"].includes(value)||/内测/.test(String(row?.status_label||"")))return "beta";
  if(["public","open","launched"].includes(value)||/公测/.test(String(row?.status_label||"")))return "public";
  if(["stopped","stopping","closed","shutdown","offline","maintenance"].includes(value)||/停服|下架|关闭/.test(String(row?.status_label||"")))return "stopped";
  return "preparing";
}
function adminNormalizeGameRegion(value){
  const text=String(value||"");
  if(/全世界|全球|global|world/i.test(text))return "全世界";
  if(/中国/.test(text))return "中国";
  return text&&text!=="待补充"?"中国":"";
}
function adminNormalizeGamePlatforms(value){
  const values=Array.isArray(value)?value:String(value||"").split(/[,，、]/).map(item=>item.trim()).filter(Boolean);
  const result=new Set();
  values.forEach(item=>{
    const text=String(item).toLowerCase();
    if(/android|安卓/.test(text))result.add("Android");
    if(/ios|iphone|ipad|苹果/.test(text))result.add("iOS");
    if(/\bpc\b|网页端|电脑|windows|端游/.test(text))result.add("PC");
    if(/\bh5\b|h5|网页游戏/.test(text))result.add("H5");
  });
  return [...result];
}
function adminNormalizeGameLanguages(value){
  const values=Array.isArray(value)?value:[value];
  const result=new Set();
  values.forEach(item=>{
    const text=String(item||"").toLowerCase();
    if(/多国语言|多语言|multilingual/.test(text)){result.add("中文");result.add("英文");}
    if(/中文|汉语|简体|繁体|chinese/.test(text))result.add("中文");
    if(/英文|英语|english/.test(text))result.add("英文");
  });
  return [...result];
}
function adminCheck(label,name,checked){return `<label class="admin-check-field"><input name="${safe(name)}" type="checkbox" ${checked?"checked":""}><span>${safe(label)}</span></label>`}
function adminUniqueToken(){return globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2,10)}`}
function adminDateTimeInput(value){
  if(!value)return "";
  const date=new Date(value);if(Number.isNaN(date.getTime()))return "";
  const local=new Date(date.getTime()-date.getTimezoneOffset()*60000);
  return local.toISOString().slice(0,16);
}
function adminLocalDateTimeToIso(value){if(!value)return null;const date=new Date(value);if(Number.isNaN(date.getTime()))throw new Error("日期时间格式不正确。");return date.toISOString()}
async function adminUploadImage(file,folder){
  if(!file)return "";
  const allowed=["image/jpeg","image/png","image/webp","image/gif"];
  if(!allowed.includes(file.type))throw new Error("图片格式仅支持 JPG、PNG、WEBP 或 GIF。");
  if(file.size>10*1024*1024)throw new Error("单张图片不能超过 10 MB。");
  const uploadFile=await optimizeImageFile(file,{maxWidth:2000,maxHeight:2000,quality:0.84,minBytes:160*1024});
  const cleanName=(uploadFile.name||file.name).replace(/\.[^.]+$/,"").replace(/[^a-zA-Z0-9._-]+/g,"-").slice(-80)||"image";
  const extension=uploadFile.type==="image/jpeg"?"jpg":uploadFile.type==="image/png"?"png":uploadFile.type==="image/gif"?"gif":"webp";
  const path=`${folder}/${Date.now()}-${adminUniqueToken()}-${cleanName}.${extension}`;
  const {error}=await supabase.storage.from("qy-content-images").upload(path,uploadFile,{cacheControl:"3600",upsert:false,contentType:uploadFile.type});
  if(error)throw error;
  const {data:publicData}=supabase.storage.from("qy-content-images").getPublicUrl(path);
  if(!publicData?.publicUrl)throw new Error("图片已上传，但无法取得公开地址。");
  return publicData.publicUrl;
}
async function adminRefreshContent(){
  invalidateAdminDetailDataCache();
  try{
    const remoteData=await loadContentFromSupabase();
    data=remoteData;
    publicGameDetailCache.clear();
    hydrateShopCatalogCache(remoteData);
    updateDatabaseContactLink();
  }catch(error){
    console.warn("刷新 Supabase 前台内容失败；保留本次会话中上一次成功读取的数据库内容：",error);
  }
}
function adminPageHeader(title,description){
  return `<a class="admin-back admin-back-fixed" href="#admin" aria-label="返回青衣网站管理总览">← 管理总览</a><header class="admin-header"><div><span class="admin-eyebrow">QINGYI CONTROL CENTER · CONTENT MANAGEMENT</span><h1>${safe(title)}</h1><p>${safe(description)}</p></div><div class="admin-header-actions"><span class="admin-secure-pill">管理员权限已验证</span></div></header>`;
}
function adminSetMessage(form,message,isError=false){const el=form?.querySelector("[data-admin-form-message]");if(el){el.textContent=message;el.classList.toggle("is-error",isError);el.classList.toggle("is-success",!isError&&!!message)}}
function adminMountEditorModal(host,dialogVariant=""){
  const card=host?.firstElementChild;
  if(!card)return ()=>{};
  const returnFocus=document.activeElement;
  const backdrop=document.createElement("div");
  backdrop.className="admin-modal-backdrop";
  backdrop.setAttribute("data-admin-editor-backdrop","");
  const dialog=document.createElement("div");
  dialog.className=`admin-modal-dialog${dialogVariant?` ${dialogVariant}`:""}`;
  dialog.setAttribute("role","dialog");
  dialog.setAttribute("aria-modal","true");
  const heading=card.querySelector("h2");
  if(heading){
    heading.id=heading.id||`admin-modal-title-${Date.now()}`;
    dialog.setAttribute("aria-labelledby",heading.id);
  }
  dialog.append(card);
  backdrop.append(dialog);
  host.replaceChildren(backdrop);
  const previousOverflow=document.documentElement.style.overflow;
  document.documentElement.style.overflow="hidden";
  let closed=false;
  const close=()=>{
    if(closed)return;
    closed=true;
    document.removeEventListener("keydown",onKeydown);
    window.removeEventListener("hashchange",close);
    backdrop.remove();
    document.documentElement.style.overflow=previousOverflow;
    if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
  };
  const onKeydown=event=>{if(event.key==="Escape"){event.preventDefault();close();}};
  backdrop.addEventListener("click",event=>{if(event.target===backdrop)close();});
  document.addEventListener("keydown",onKeydown);
  window.addEventListener("hashchange",close,{once:true});
  dialog.querySelector('input:not([type="hidden"]),select,textarea,button')?.focus({preventScroll:true});
  return close;
}
function adminErrorText(error){
  const message=error?.message||"操作失败，请稍后重试。";
  if(/duplicate key|unique constraint/i.test(message))return "资料重复：请检查游戏 ID、公告来源键或同一游戏内的兑换码是否已经存在。";
  if(/row-level security|permission denied|42501/i.test(message))return "权限验证失败：请确认当前账号仍具有青衣网站管理员权限。";
  if(/foreign key|violates.*constraint/i.test(message))return "该资料仍被公告或兑换码引用，不能直接删除。请先解除关联或将游戏下架。";
  return message;
}
async function adminLoadGames(){
  const {data:rows,error}=await supabase.from("qy_games").select("id,name,status,status_label,is_best,sort_order,is_published,content_data,updated_at").order("sort_order",{ascending:true}).order("id",{ascending:true});
  if(error)throw error;adminCache.games=sortGameRows(rows||[]);return adminCache.games;
}
async function adminGamesPage(){
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("游戏管理","新增、编辑和维护游戏资料。各游戏运营后台地址及账号密码已集中到独立的运营后台模板中。")}<div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索游戏</span><input id="adminGameSearch" type="search" placeholder="输入游戏名称或 ID"></label><button class="primary" id="adminNewGame" type="button">＋ 新增游戏</button></div><div class="admin-crud-card"><div class="admin-table-wrap"><table class="admin-data-table"><thead><tr><th>游戏</th><th>状态</th><th>精选</th><th>发布</th><th>排序</th><th>操作</th></tr></thead><tbody id="adminGameRows"><tr><td colspan="6">正在读取游戏资料…</td></tr></tbody></table></div></div><div class="admin-crud-form-host" id="adminGameFormHost"></div></section>`;
  try{
    const rows=await adminLoadGames();
    const tbody=$("#adminGameRows");
    const paint=()=>{
      const q=$("#adminGameSearch").value.trim().toLowerCase();
      const filtered=rows.filter(row=>`${row.name} ${row.id}`.toLowerCase().includes(q));
      tbody.innerHTML=filtered.map(row=>`<tr><td><div class="admin-game-cell">${contentImageUrl(row.content_data?.avatar)?`<img src="${safe(contentImageUrl(row.content_data.avatar))}" alt="" loading="lazy">`:'<span class="admin-table-thumb">青</span>'}<span><strong>${safe(row.name)}</strong><small>${safe(row.id)}</small></span></div></td><td>${safe(row.status_label||row.status||"未设置")}</td><td>${row.is_best?'<span class="admin-status-pill is-featured">精选</span>':'—'}</td><td><span class="admin-status-pill ${row.is_published?"is-live":"is-off"}">${row.is_published?"已发布":"草稿/下架"}</span></td><td>${Number(row.sort_order)||0}</td><td><div class="admin-row-actions"><button type="button" class="admin-small-btn" data-admin-add-server="${safe(row.id)}">＋ 新增新区</button><button type="button" class="admin-small-btn" data-admin-open-operator="${safe(row.id)}">运营账号</button><button type="button" class="admin-small-btn" data-admin-game-sources="${safe(row.id)}">资料来源</button><button type="button" class="admin-small-btn" data-admin-edit-game="${safe(row.id)}">编辑</button><button type="button" class="admin-small-btn" data-admin-toggle-game="${safe(row.id)}">${row.is_published?"下架":"发布"}</button><button type="button" class="admin-small-btn is-danger" data-admin-delete-game="${safe(row.id)}">删除</button></div></td></tr>`).join("")||'<tr><td colspan="6" class="admin-table-empty">没有找到游戏资料。</td></tr>';
    };
    paint();$("#adminGameSearch")?.addEventListener("input",paint);
    $("#adminNewGame")?.addEventListener("click",()=>adminGameEditor(null));
    tbody.addEventListener("click",event=>{
      const addServer=event.target.closest("[data-admin-add-server]"),operator=event.target.closest("[data-admin-open-operator]"),sources=event.target.closest("[data-admin-game-sources]"),edit=event.target.closest("[data-admin-edit-game]"),toggle=event.target.closest("[data-admin-toggle-game]"),remove=event.target.closest("[data-admin-delete-game]");
      if(addServer)adminServerEditor(addServer.dataset.adminAddServer);
      else if(operator)location.hash=`admin/operators/${encodeURIComponent(operator.dataset.adminOpenOperator)}`;
      else if(sources)location.hash=`admin/sources/${encodeURIComponent(sources.dataset.adminGameSources)}`;
      else if(edit)adminGameEditor(edit.dataset.adminEditGame);
      else if(toggle)adminToggleGame(toggle.dataset.adminToggleGame);
      else if(remove)adminDeleteGame(remove.dataset.adminDeleteGame);
    });
  }catch(error){$("#adminGameRows").innerHTML=`<tr><td colspan="6" class="admin-table-error">${safe(adminErrorText(error))}</td></tr>`}
}
function adminVersionEditorItemHtml(item={}){
  const values=Array.isArray(item.items)?item.items.map(value=>typeof value==="string"?value:String(value?.text||value?.name||"")).filter(Boolean).join("\n"):"";
  return `<article class="admin-structured-item admin-version-editor-item" data-admin-version-item>
    <div class="admin-structured-item-head"><strong>版本章节</strong><button type="button" class="admin-small-btn is-danger" data-admin-remove-version>删除章节</button></div>
    ${adminHtmlField("章节标题","version_title",item.title||"","text",'data-admin-version-title required maxlength="120" placeholder="例如：英雄开放时间"')}
    ${adminHtmlTextarea("章节说明","version_content",item.content||"",'data-admin-version-content rows="3" placeholder="用简单文字说明这个版本或阶段的规则"')}
    ${adminHtmlTextarea("要点列表（每行一项）","version_items",values,'data-admin-version-items rows="4" placeholder="第4代：第15天&#10;第5代：第30天&#10;第6代：第45天"')}
    ${adminHtmlTextarea("补充备注（选填）","version_note",item.note||"",'data-admin-version-note rows="2" placeholder="补充说明、注意事项等"')}
  </article>`;
}
function adminPackageEditorItemHtml(item={}){
  return `<div class="admin-package-item-row" data-admin-package-item>
    <label><span>项目名称</span><input type="text" data-admin-package-name value="${safe(item.name||"")}" maxlength="120" placeholder="例如：68元礼包 / 冠名资格"></label>
    <label><span>奖励 / 规则说明</span><textarea data-admin-package-reward rows="2" placeholder="填写奖励内容或具体规则">${safe(item.reward||item.content||"")}</textarea></label>
    <label><span>补充备注（选填）</span><input type="text" data-admin-package-item-note value="${safe(item.note||"")}" maxlength="500" placeholder="例如：每日限购5次"></label>
    <button type="button" class="admin-small-btn is-danger" data-admin-remove-package-item>删除此项</button>
  </div>`;
}
function adminPackageSectionHtml(section={},kind=null){
  const detected=kind||(/冠名/.test(String(section.title||""))?"crown":"gift");
  const items=Array.isArray(section.items)?section.items:[];
  return `<article class="admin-structured-item admin-package-section" data-admin-package-section>
    <div class="admin-structured-item-head"><strong>${detected==="crown"?"冠名规则与奖励":"玩家礼包"}区块</strong><button type="button" class="admin-small-btn is-danger" data-admin-remove-package-section>删除区块</button></div>
    <label class="admin-form-field"><span>资料类型</span><select data-admin-package-kind><option value="gift" ${detected==="gift"?"selected":""}>玩家礼包 / 福利</option><option value="crown" ${detected==="crown"?"selected":""}>冠名规则与奖励</option></select></label>
    ${adminHtmlField("区块标题","package_section_title",section.title||"","text",'data-admin-package-title required maxlength="120" placeholder="例如：S1赛季礼包 / 区服冠名规则"')}
    ${adminHtmlField("开放时间 / 副标题（选填）","package_section_subtitle",section.subtitle||"","text",'data-admin-package-subtitle maxlength="180" placeholder="例如：开服第3天开启购买"')}
    <div class="admin-package-items"><div class="admin-package-items-heading"><strong>礼包项目 / 规则条目</strong><span>每项单独填写名称和说明</span></div><div class="admin-package-items-list" data-admin-package-items>${items.map(item=>adminPackageEditorItemHtml(item)).join("")}</div><button type="button" class="admin-small-btn" data-admin-add-package-item>＋ 添加一项</button></div>
    ${adminHtmlTextarea("区块补充说明（选填）","package_section_note",section.note||"",'data-admin-package-section-note rows="2" placeholder="填写领取方式、限制条件或注意事项"')}
  </article>`;
}
function adminBindStructuredGameEditor(form,original){
  const versionHost=form.querySelector("#adminVersionRows"),packageHost=form.querySelector("#adminPackageSections");
  (Array.isArray(original.versionSettings)?original.versionSettings:[]).forEach(item=>versionHost.insertAdjacentHTML("beforeend",adminVersionEditorItemHtml(item)));
  const pkg=original.rechargePackages&&typeof original.rechargePackages==="object"?original.rechargePackages:{};
  form.elements.package_intro.value=pkg.intro||"";
  (Array.isArray(pkg.sections)?pkg.sections:[]).forEach(section=>packageHost.insertAdjacentHTML("beforeend",adminPackageSectionHtml(section)));
  form.addEventListener("click",event=>{
    if(event.target.closest("#adminAddVersion")){versionHost.insertAdjacentHTML("beforeend",adminVersionEditorItemHtml({}));return;}
    if(event.target.closest("[data-admin-remove-version]")){event.target.closest("[data-admin-version-item]")?.remove();return;}
    const addSection=event.target.closest("[data-admin-add-package-section]");
    if(addSection){packageHost.insertAdjacentHTML("beforeend",adminPackageSectionHtml({},addSection.dataset.adminAddPackageSection));return;}
    if(event.target.closest("[data-admin-remove-package-section]")){event.target.closest("[data-admin-package-section]")?.remove();return;}
    if(event.target.closest("[data-admin-add-package-item]")){event.target.closest("[data-admin-package-section]")?.querySelector("[data-admin-package-items]")?.insertAdjacentHTML("beforeend",adminPackageEditorItemHtml({}));return;}
    if(event.target.closest("[data-admin-remove-package-item]")){event.target.closest("[data-admin-package-item]")?.remove();}
  });
}
function adminCollectStructuredGameContent(form){
  const versions=[...form.querySelectorAll("[data-admin-version-item]")].map((item,index)=>{
    const title=item.querySelector("[data-admin-version-title]").value.trim();
    const content=item.querySelector("[data-admin-version-content]").value.trim();
    const items=item.querySelector("[data-admin-version-items]").value.split(/\r?\n/).map(value=>value.trim()).filter(Boolean);
    const note=item.querySelector("[data-admin-version-note]").value.trim();
    if(!title&&!content&&!items.length&&!note)return null;
    if(!title)throw new Error(`第 ${index+1} 个版本章节还没有填写标题。`);
    return {title,content,items,note};
  }).filter(Boolean);
  const sections=[...form.querySelectorAll("[data-admin-package-section]")].map((section,index)=>{
    const kind=section.querySelector("[data-admin-package-kind]").value;
    let title=section.querySelector("[data-admin-package-title]").value.trim();
    const subtitle=section.querySelector("[data-admin-package-subtitle]").value.trim();
    const note=section.querySelector("[data-admin-package-section-note]").value.trim();
    const items=[...section.querySelectorAll("[data-admin-package-item]")].map(item=>({
      name:item.querySelector("[data-admin-package-name]").value.trim(),
      reward:item.querySelector("[data-admin-package-reward]").value.trim(),
      note:item.querySelector("[data-admin-package-item-note]").value.trim()
    })).filter(item=>item.name||item.reward||item.note);
    if(!title&&!subtitle&&!note&&!items.length)return null;
    if(!title)throw new Error(`第 ${index+1} 个礼包/冠名区块还没有填写标题。`);
    if(kind==="crown"&&!/冠名/.test(title))title=`冠名规则：${title}`;
    if(kind==="gift"&&/冠名/.test(title))throw new Error(`「${title}」标题包含“冠名”，请将资料类型切换为“冠名规则与奖励”。`);
    return {title,subtitle,items,note};
  }).filter(Boolean);
  const intro=form.elements.package_intro.value.trim();
  const dailyBenefits=form.elements.dailyBenefits.value.trim();
  return {versionSettings:versions,rechargePackages:(intro||sections.length)?{intro,sections}:null,dailyBenefits};
}

async function adminGameOperatorsPage(focusGameId=null){
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("游戏运营后台模板","集中管理各款游戏的登录入口、账号、密码及内部备注。密码由 Supabase Vault 加密保存，不进入公开游戏资料。")}<div class="admin-operator-security-note"><span>🔐</span><div><strong>管理员专属凭据库</strong><p>列表不会加载明文密码；点击“快速登录”或“查看 / 编辑”时，才会通过管理员 RPC 单独读取该游戏密码。由于浏览器同源安全限制，网站不能直接向其他域名的登录页面自动填入账号密码；快速登录助手可安全读取并一键复制凭据。</p></div></div><div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索游戏</span><input id="adminOperatorSearch" type="search" placeholder="游戏名称、游戏 ID 或账号"></label><span class="admin-operator-count" id="adminOperatorCount">正在读取…</span></div><div class="admin-operator-grid" id="adminOperatorGrid"><div class="admin-crud-card">正在读取游戏运营后台资料…</div></div><div class="admin-crud-form-host" id="adminOperatorFormHost"></div></section>`;
  try{
    const {data:rows,error}=await supabase.rpc("qy_admin_list_game_operator_accounts");
    if(error)throw error;
    const list=Array.isArray(rows)?rows:[];
    const host=$("#adminOperatorGrid"),count=$("#adminOperatorCount");
    const paint=()=>{
      const q=$("#adminOperatorSearch").value.trim().toLowerCase();
      const filtered=list.filter(row=>`${row.game_name||""} ${row.game_id||""} ${row.username||""} ${row.notes||""}`.toLowerCase().includes(q));
      count.textContent=`共 ${filtered.length} 款游戏`;
      host.innerHTML=filtered.map(row=>{
        const avatar=contentImageUrl(row.avatar);
        const loginUrl=validGameExternalUrl(row.login_url);
        return `<article class="admin-operator-card">
          <div class="admin-operator-card-game">${avatar?`<img src="${safe(avatar)}" alt="" loading="lazy">`:'<span class="admin-table-thumb">青</span>'}<div><strong>${safe(row.game_name)}</strong><small>${safe(row.game_id)}</small></div></div>
          <div class="admin-operator-card-meta"><span>账号：${safe(row.username||"尚未填写")}</span><span>${row.has_password?'<b class="admin-status-pill is-live">已保存密码</b>':'<b class="admin-status-pill is-off">未设置密码</b>'}</span><small>${safe(row.notes||"暂无备注")}</small></div>
          <div class="admin-operator-card-actions">${loginUrl?`<button type="button" class="admin-small-btn" data-admin-quick-login-operator="${safe(row.game_id)}">快速登录 ↗</button>`:'<span class="admin-inline-muted">尚未设置登录链接</span>'}<button type="button" class="admin-small-btn" data-admin-edit-operator="${safe(row.game_id)}">查看 / 编辑账号</button></div>
        </article>`;
      }).join("")||'<div class="admin-crud-card admin-table-empty">没有找到游戏运营后台资料。</div>';
    };
    paint();$("#adminOperatorSearch").addEventListener("input",paint);
    host.addEventListener("click",event=>{const quick=event.target.closest("[data-admin-quick-login-operator]"),button=event.target.closest("[data-admin-edit-operator]");if(quick)adminGameOperatorQuickLogin(quick.dataset.adminQuickLoginOperator);else if(button)adminGameOperatorEditor(button.dataset.adminEditOperator);});
    if(focusGameId)await adminGameOperatorEditor(focusGameId);
  }catch(error){$("#adminOperatorGrid").innerHTML=`<div class="admin-crud-card admin-table-error">${safe(adminErrorText(error))}<p class="admin-inline-note">请确认已执行游戏运营后台模板数据库迁移，并且当前账号具有网站管理员权限。</p></div>`;}
}
async function adminGameOperatorQuickLogin(gameId){
  const host=$("#adminOperatorFormHost");if(!host)return;
  host.innerHTML='<section class="admin-crud-card"><div class="loading-spinner"></div><p>正在通过管理员安全接口读取登录凭据…</p></section>';
  try{
    const {data:record,error}=await supabase.rpc("qy_admin_get_game_operator_account",{p_game_id:gameId});
    if(error)throw error;
    if(!record)throw new Error("没有找到该游戏的运营后台资料。");
    const loginUrl=validGameExternalUrl(record.login_url);
    host.innerHTML=`<section class="admin-crud-card admin-editor-card admin-operator-quick-login">
      <div class="admin-section-heading"><div><h2>${safe(record.game_name)} · 快速登录助手</h2><p>凭据仅在本次管理员操作中读取，不会保存到浏览器本地或 URL。</p></div><button type="button" class="admin-small-btn" id="adminCloseQuickLogin">关闭</button></div>
      <div class="admin-operator-editor-context"><span>${safe(record.game_id)}</span>${record.has_password?'<b class="admin-status-pill is-live">Vault 已保存密码</b>':'<b class="admin-status-pill is-off">尚未设置密码</b>'}</div>
      <div class="admin-quick-login-fields">
        <label class="admin-form-field"><span>后台账号 / 用户名</span><div class="admin-quick-login-input"><input type="text" readonly autocomplete="off" value="${safe(record.username||"")}" id="adminQuickLoginUsername" placeholder="尚未设置账号"><button type="button" class="admin-small-btn" id="adminCopyQuickLoginUsername" ${record.username?"":"disabled"}>复制账号</button></div></label>
        <label class="admin-form-field"><span>后台密码</span><div class="admin-quick-login-input"><input type="password" readonly autocomplete="off" value="${safe(record.password||"")}" id="adminQuickLoginPassword" placeholder="${record.has_password?"已保存密码":"尚未设置密码"}"><button type="button" class="admin-small-btn" id="adminToggleQuickLoginPassword" ${record.has_password?"":"disabled"}>显示</button><button type="button" class="admin-small-btn" id="adminCopyQuickLoginPassword" ${record.password?"":"disabled"}>复制密码</button></div></label>
      </div>
      <p class="admin-inline-note">安全说明：浏览器禁止一个网站直接读取或填写另一个网站的登录表单（跨域 / 同源策略）。请先复制账号和密码，再打开后台粘贴登录。密码不会写入 localStorage、URL 或审计日志；关闭此窗口后会清除页面中的凭据字段。</p>
      <div class="admin-form-actions">${loginUrl?`<a class="primary admin-quick-login-open" href="${safe(loginUrl)}" target="_blank" rel="noopener noreferrer">打开后台登录页 ↗</a>`:'<span class="admin-inline-muted">尚未设置有效的后台登录地址</span>'}<button type="button" class="admin-small-btn" id="adminCloseQuickLoginSecondary">完成并关闭</button></div>
      <p class="admin-form-message" data-admin-form-message role="status" aria-live="polite"></p>
    </section>`;
    const modalClose=adminMountEditorModal(host,"admin-operator-quick-login-modal");
    const username=$("#adminQuickLoginUsername"),password=$("#adminQuickLoginPassword");
    const close=()=>{if(username)username.value="";if(password)password.value="";modalClose();host.innerHTML="";};
    $("#adminCloseQuickLogin").onclick=close;$("#adminCloseQuickLoginSecondary").onclick=close;
    $("#adminToggleQuickLoginPassword").onclick=()=>{password.type=password.type==="password"?"text":"password";$("#adminToggleQuickLoginPassword").textContent=password.type==="password"?"显示":"隐藏";};
    const copyCredential=async(field,label)=>{
      if(!field?.value){toast(`没有可复制的${label}。`);return;}
      if(!navigator.clipboard?.writeText){field.focus();field.select();toast(`请按 Ctrl+C 复制${label}。`);return;}
      try{await navigator.clipboard.writeText(field.value);toast(`${label}已复制，请注意保管。`);}
      catch(error){field.focus();field.select();toast(`自动复制失败，请按 Ctrl+C 复制${label}。`);}
    };
    $("#adminCopyQuickLoginUsername").onclick=()=>copyCredential(username,"账号");
    $("#adminCopyQuickLoginPassword").onclick=()=>copyCredential(password,"密码");
  }catch(error){
    host.innerHTML=`<section class="admin-crud-card admin-table-error">${safe(adminErrorText(error))}<p class="admin-inline-note">请确认当前账号具有网站管理员权限，且 033 运营后台 Vault 迁移已成功执行。</p><button type="button" class="admin-small-btn" id="adminCloseQuickLoginError">关闭</button></section>`;
    $("#adminCloseQuickLoginError").onclick=()=>{host.innerHTML="";};
  }
}
async function adminGameOperatorEditor(gameId){
  const host=$("#adminOperatorFormHost");if(!host)return;
  host.innerHTML='<section class="admin-crud-card"><div class="loading-spinner"></div><p>正在安全读取该游戏运营账号…</p></section>';
  host.scrollIntoView({behavior:"smooth",block:"start"});
  try{
    const {data:record,error}=await supabase.rpc("qy_admin_get_game_operator_account",{p_game_id:gameId});
    if(error)throw error;
    if(!record)throw new Error("没有找到该游戏的运营后台资料。");
    host.innerHTML=`<section class="admin-crud-card admin-editor-card admin-operator-editor">
      <div class="admin-section-heading"><div><h2>${safe(record.game_name)} · 运营后台账号</h2><p>账号密码仅管理员可查看。密码使用 Supabase Vault 加密保存，留空表示不修改现有密码。</p></div><button type="button" class="admin-small-btn" id="adminCloseOperatorEditor">关闭</button></div>
      <div class="admin-operator-editor-context"><span>${safe(record.game_id)}</span>${record.has_password?'<b class="admin-status-pill is-live">已有加密密码</b>':'<b class="admin-status-pill is-off">尚未设置密码</b>'}</div>
      <form id="adminOperatorForm" class="admin-data-form">
        ${adminHtmlField("游戏后台登录地址","login_url",record.login_url||"","url",'placeholder="https://…"')}
        ${adminHtmlField("后台账号 / 用户名","username",record.username||"","text",'maxlength="180" autocomplete="off" placeholder="请输入登录账号"')}
        <label class="admin-form-field"><span>后台密码</span><div class="admin-secret-input-wrap"><input name="password" id="adminOperatorPassword" type="password" maxlength="2048" autocomplete="new-password" value="${safe(record.password||"")}" placeholder="${record.has_password?"已保存密码；可查看或修改":"请输入后台密码"}"><button type="button" class="admin-small-btn" id="adminToggleOperatorPassword">显示</button><button type="button" class="admin-small-btn" id="adminCopyOperatorPassword">复制</button></div></label>
        ${adminHtmlTextarea("我的备注","notes",record.notes||"",'rows="4" maxlength="4000" placeholder="例如：主代理账号、区服后台、找回方式、负责人等。请勿填写不必要的个人敏感信息。"')}
        <div class="admin-form-checks">${adminCheck("清除已保存的密码（不影响后台账号）","clear_password",false)}</div>
        <p class="admin-inline-note">安全提示：密码只保存在 Vault 加密密钥库中。保存时密码通过 HTTPS 发送到管理员 RPC；不会出现在游戏详情页、公开 JSON 或审计日志。请勿把同一密码用于多个无关网站。</p>
        <div class="admin-form-actions"><button class="primary" type="submit">保存运营账号资料</button><button class="admin-small-btn" type="button" id="adminCancelOperatorEditor">取消</button>${validGameExternalUrl(record.login_url)?`<a class="admin-small-btn" href="${safe(validGameExternalUrl(record.login_url))}" target="_blank" rel="noopener noreferrer">打开游戏后台 ↗</a>`:""}</div>
        <p class="admin-form-message" data-admin-form-message role="status" aria-live="polite"></p>
      </form>
    </section>`;
    const form=$("#adminOperatorForm"),password=form.elements.password,clearPassword=form.elements.clear_password;
    const close=()=>{password.value="";host.innerHTML=""};
    $("#adminCloseOperatorEditor").onclick=close;$("#adminCancelOperatorEditor").onclick=close;
    clearPassword.addEventListener("change",()=>{if(clearPassword.checked){password.value="";password.disabled=true;}else password.disabled=false;});
    $("#adminToggleOperatorPassword").onclick=()=>{$("#adminOperatorPassword").type=password.type==="password"?"text":"password";$("#adminToggleOperatorPassword").textContent=password.type==="password"?"显示":"隐藏";};
    $("#adminCopyOperatorPassword").onclick=()=>{if(!password.value){toast("当前没有可复制的密码。");return;}if(navigator.clipboard?.writeText)navigator.clipboard.writeText(password.value).then(()=>toast("密码已复制，请注意保管。" )).catch(()=>toast("复制失败，请手动选择密码。"));else toast("当前浏览器不支持自动复制，请手动选择密码。");};
    form.addEventListener("submit",async event=>{
      event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;
      try{
        const loginUrl=form.elements.login_url.value.trim();
        if(loginUrl&&!validGameExternalUrl(loginUrl))throw new Error("后台登录地址必须以 http:// 或 https:// 开头。");
        const {data:saveResult,error:saveError}=await supabase.rpc("qy_admin_save_game_operator_account",{
          p_game_id:gameId,p_login_url:loginUrl,p_username:form.elements.username.value.trim(),
          p_password:password.value||null,p_notes:form.elements.notes.value.trim(),p_clear_password:form.elements.clear_password.checked
        });
        if(saveError)throw saveError;
        if(!saveResult?.saved)throw new Error("数据库没有确认保存成功，请重新打开账号编辑器检查。");
        password.value="";
        await adminGameOperatorsPage(gameId);
        if($("#adminOperatorGrid .admin-table-error")){
          toast("账号资料已提交保存，但列表暂时无法重新读取；请重新进入运营后台确认。 ");
        }else{
          toast("游戏运营后台资料已安全保存，列表已同步更新。");
        }
      }catch(error){adminSetMessage(form,adminErrorText(error),true);submit.disabled=false;}
    });
  }catch(error){host.innerHTML=`<section class="admin-crud-card admin-table-error">${safe(adminErrorText(error))}</section>`;}
}

function adminServerEditor(gameId){
  const row=adminCache.games.find(item=>item.id===gameId);
  if(!row){toast("找不到这款游戏资料。");return}
  const host=$("#adminGameFormHost");if(!host)return;
  const defaultTitle=`新区开放：${row.name}`;
  const defaultContent=`《${row.name}》即将开放新服，欢迎各位玩家加入！\n\n开服时间以游戏实际公告为准。`;
  host.innerHTML=`<section class="admin-crud-card admin-editor-card admin-server-quick-editor">
    <div class="admin-section-heading"><div><h2>新增新区并发布游戏公告</h2><p>一次填写即可同步更新游戏开服时间表，并在该游戏详情页发布新区公告，无需编辑扩展 JSON。</p></div><button type="button" class="admin-small-btn" id="adminCloseServerEditor">关闭</button></div>
    <div class="admin-server-game-context"><strong>${safe(row.name)}</strong><small>${safe(row.id)}</small></div>
    <form id="adminServerOpenForm" class="admin-data-form">
      <div class="admin-form-grid">
        ${adminHtmlField("新区名称 / 区服","server_name","","text",'required maxlength="80" placeholder="例如：18区、双线新区、S2赛季"')}
        ${adminHtmlField("开服时间","open_at","","datetime-local","required")}
        ${adminHtmlField("公告标题","announcement_title",defaultTitle,"text",'required maxlength="180"')}
      </div>
      ${adminHtmlTextarea("公告正文","announcement_content",defaultContent,'rows="6" required')}
      <div class="admin-form-checks">${adminCheck("立即发布游戏公告","is_published",true)}${adminCheck("同时置顶公告","pinned",false)}</div>
      <p class="admin-inline-note">提交后会在同一数据库事务中追加开服资料并创建游戏公告；任何一步失败都会整体回滚。</p>
      <div class="admin-form-actions"><button class="primary" type="submit">保存新区并发布公告</button><button class="admin-small-btn" type="button" id="adminCancelServerEditor">取消</button></div>
      <p class="admin-form-message" data-admin-form-message role="status" aria-live="polite"></p>
    </form>
  </section>`;
  const close=adminMountEditorModal(host);
  const form=$("#adminServerOpenForm");
  $("#adminCloseServerEditor").onclick=close;
  $("#adminCancelServerEditor").onclick=close;
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const submit=form.querySelector('[type="submit"]');submit.disabled=true;
    try{
      const serverName=form.elements.server_name.value.trim();
      const openAt=adminLocalDateTimeToIso(form.elements.open_at.value);
      const title=form.elements.announcement_title.value.trim();
      const content=form.elements.announcement_content.value.trim();
      if(!serverName||!openAt||!title||!content)throw new Error("请填写新区名称、开服时间、公告标题和正文。");
      const sourceKey=`game:${gameId}:server:${adminUniqueToken()}`;
      const {data:result,error}=await supabase.rpc("qy_admin_publish_server_open",{
        p_game_id:gameId,
        p_server_name:serverName,
        p_open_at:openAt,
        p_announcement_title:title,
        p_announcement_content:content,
        p_source_key:sourceKey,
        p_is_published:form.elements.is_published.checked,
        p_pinned:form.elements.pinned.checked
      });
      if(error)throw error;
      close();
      toast("新区资料已保存，游戏公告已同步创建。");
      await adminRefreshContent();
      await adminGamesPage();
    }catch(error){
      adminSetMessage(form,adminErrorText(error),true);
      submit.disabled=false;
    }
  });
}

function adminGameEditor(gameId,detailContext=null){
  const row=gameId?adminCache.games.find(item=>item.id===gameId):null;
  if(gameId&&!row){toast("找不到这款游戏资料。");return}
  const original=row?.content_data&&typeof row.content_data==="object"?row.content_data:{};
  const extra=adminExtraData(original,ADMIN_GAME_FORM_KEYS);
  const formHost=$("#adminGameFormHost");if(!formHost)return;
  const selectedStatus=row?adminNormalizeGameStatus(row):"preparing";
  const selectedRegion=row?adminNormalizeGameRegion(original.region):"中国";
  const selectedPlatforms=adminNormalizeGamePlatforms(original.platforms);
  const selectedLanguages=row?adminNormalizeGameLanguages(original.language):["中文"];
  formHost.innerHTML=`<section class="admin-crud-card admin-editor-card"><div class="admin-section-heading"><div><h2>${row?"编辑游戏资料":"新增游戏"}</h2><p>常用资料使用选项卡维护；版本设定、玩家礼包和冠名规则继续使用结构化表单。新增游戏会自动生成游戏 ID，并同步创建一条全站「新游上架」公告。</p></div><button type="button" class="admin-small-btn" id="adminCloseGameEditor">关闭</button></div><form id="adminGameForm" class="admin-data-form">
    <div class="admin-form-grid">${adminHtmlField("游戏 ID（系统自动分配，创建后不可修改）","id",row?.id||adminNextGameId(),"text",'readonly required')}${adminHtmlField("游戏名称","name",row?.name||"","text",'required maxlength="100"')}${adminHtmlField("游戏类型","type",original.type||"","text",'maxlength="100"')}${adminChoiceField("游戏状态（代码与显示名称自动对应）","status",ADMIN_GAME_STATUS_OPTIONS,selectedStatus,false,true)}${adminHtmlField("游戏评分","score",original.score??"","number",'min="0" max="10" step="0.1"')}${adminChoiceField("游戏地区","region",[{value:"中国",label:"中国"},{value:"全世界",label:"全世界"}],selectedRegion||"中国",false,true)}${adminChoiceField("游戏平台（可多选）","platforms",[{value:"Android",label:"Android"},{value:"iOS",label:"iOS"},{value:"PC",label:"PC"},{value:"H5",label:"H5"}],selectedPlatforms,true)}${adminChoiceField("支持语言（可多选）","language",[{value:"中文",label:"中文"},{value:"英文",label:"英文"}],selectedLanguages,true)}${adminHtmlField("封面图片地址","avatar",original.avatar||"","text",'placeholder="images/cover.jpg 或 https://…"')}${adminHtmlField("注册链接","registerUrl",original.registerUrl||"","url")}${adminHtmlField("下载链接","downloadUrl",original.downloadUrl||"","url")}${adminHtmlField("商城链接","shopUrl",original.shopUrl||"","url")}${adminHtmlField("更新时间","updatedAt",original.updatedAt||dateKey(),"date")}${adminHtmlField("排序值（新增时自动排在现有游戏末尾）","sort_order",row?.sort_order??adminNextGameSortOrder(),"number",'step="1"')}</div>
    <p class="admin-inline-note">游戏状态代码自动对应：内测中 beta、已公测 public、准备中 preparing、已停服 stopped。地区仅支持中国 / 全世界；平台和语言支持多选。旧资料已自动归类到最接近的选项。</p>
    <label class="admin-form-field admin-file-field"><span>上传游戏封面（JPG / PNG / WEBP / GIF，最大 10 MB）</span><input name="coverFile" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>
    ${adminHtmlTextarea("一句话简介","description",original.description||"",'rows="2" maxlength="240"')}
    <section class="admin-game-content-editor"><div class="admin-section-heading"><div><h3>版本设定</h3><p>每个版本/阶段添加一个章节，标题、说明、要点和备注分开填写。</p></div><button class="admin-small-btn" type="button" id="adminAddVersion">＋ 添加版本章节</button></div><div class="admin-structured-list" id="adminVersionRows"></div><p class="admin-inline-note">没有版本资料时可以留空；保存后会按玩家详情页现有格式展示。</p></section>
    <section class="admin-game-content-editor"><div class="admin-section-heading"><div><h3>玩家礼包与冠名规则</h3><p>用区块管理，每个区块可以添加多项奖励/规则，不再需要写 rechargePackages JSON。</p></div></div>${adminHtmlTextarea("礼包 / 冠名通用说明（选填）","package_intro",original.rechargePackages?.intro||"",'rows="2" placeholder="例如：以下礼包内容以游戏内实际显示为准。"')}<div class="admin-structured-list" id="adminPackageSections"></div><div class="admin-inline-actions"><button class="admin-small-btn" type="button" data-admin-add-package-section="gift">＋ 添加玩家礼包区块</button><button class="admin-small-btn" type="button" data-admin-add-package-section="crown">＋ 添加冠名规则区块</button></div></section>
    <section class="admin-game-content-editor"><div class="admin-section-heading"><div><h3>每日福利</h3><p>有每日签到码、每日奖励等简短说明时填写；没有可留空。</p></div></div>${adminHtmlTextarea("每日福利说明","dailyBenefits",original.dailyBenefits||"",'rows="3" placeholder="填写每日可领取的福利说明…"')}</section>
    <details class="admin-advanced-json"><summary>高级扩展资料（JSON，可选）</summary><p>一般不需要修改。这里仅保留开服时间表、长介绍等其他扩展字段；版本设定、玩家礼包、冠名规则已由上方表单管理。</p>${adminHtmlTextarea("其他扩展资料 JSON","extra",JSON.stringify(extra,null,2),'rows="10" spellcheck="false"')}</details>
    <div class="admin-form-checks">${adminCheck("加入首页编辑精选","is_best",!!row?.is_best)}${adminCheck("发布到网站前台","is_published",row?!!row.is_published:true)}</div>
    ${!row?'<p class="admin-inline-note">保存新增游戏时，会自动创建「新游上架｜游戏名称」全站公告。若游戏选择草稿，公告也会保持草稿；游戏发布后再发布公告。</p>':""}
    <div class="admin-form-actions"><button class="primary" type="submit">保存游戏资料</button><button class="admin-small-btn" type="button" id="adminCancelGameEditor">取消</button></div><p class="admin-form-message" data-admin-form-message role="status" aria-live="polite"></p>
  </form></section>`;
  const close=adminMountEditorModal(formHost);
  const form=$("#adminGameForm");
  adminBindStructuredGameEditor(form,original);
  if(detailContext?.appendVersion){$("#adminVersionRows")?.insertAdjacentHTML("beforeend",adminVersionEditorItemHtml({}));}
  if(detailContext?.appendGift){$("#adminPackageSections")?.insertAdjacentHTML("beforeend",adminPackageSectionHtml({},"gift"));}
  if(detailContext?.focusSection){
    requestAnimationFrame(()=>form.querySelector(detailContext.focusSection==="version"?"#adminVersionRows":detailContext.focusSection==="gifts"?"#adminPackageSections":".admin-game-content-editor")?.scrollIntoView({behavior:"smooth",block:"center"}));
  }
  $("#adminCloseGameEditor").onclick=close;$("#adminCancelGameEditor").onclick=close;
  form.addEventListener("submit",async event=>{
    event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;
    try{
      const id=form.elements.id.value.trim(),name=form.elements.name.value.trim();
      if(!id||!name)throw new Error("请填写游戏 ID 和游戏名称。");
      if(!/^[A-Za-z0-9_-]{2,60}$/.test(id))throw new Error("游戏 ID 格式不正确。");
      if(!row&&adminCache.games.some(item=>item.id===id))throw new Error("自动分配的游戏 ID 已存在，请关闭表单并刷新游戏列表后重试。");
      const status=form.querySelector('input[name="status"]:checked')?.value;
      const region=form.querySelector('input[name="region"]:checked')?.value;
      const platforms=[...form.querySelectorAll('input[name="platforms"]:checked')].map(input=>input.value);
      const languages=[...form.querySelectorAll('input[name="language"]:checked')].map(input=>input.value);
      if(!status||!region)throw new Error("请选择游戏状态和游戏地区。");
      if(!platforms.length)throw new Error("请至少选择一个游戏平台。");
      const statusLabel=ADMIN_GAME_STATUS_LABELS[status];
      let avatar=form.elements.avatar.value.trim();
      if(form.elements.coverFile.files[0])avatar=await adminUploadImage(form.elements.coverFile.files[0],`games/${id}`);
      if(avatar&&!contentImageUrl(avatar))throw new Error("封面地址必须是 images/ 下的项目图片路径或有效 HTTP(S) 地址。");
      const extras=adminJsonObject(form.elements.extra.value,"其他扩展资料");
      const structured=adminCollectStructuredGameContent(form);
      const score=form.elements.score.value.trim();
      const contentData={...extras,id,name,avatar,type:form.elements.type.value.trim(),score:score===""?null:Number(score),status,statusLabel,description:form.elements.description.value.trim(),region,platforms,language:languages,registerUrl:form.elements.registerUrl.value.trim(),downloadUrl:form.elements.downloadUrl.value.trim(),shopUrl:form.elements.shopUrl.value.trim(),updatedAt:form.elements.updatedAt.value||dateKey(),isBest:form.elements.is_best.checked,versionSettings:structured.versionSettings,dailyBenefits:structured.dailyBenefits};
      if(structured.rechargePackages)contentData.rechargePackages=structured.rechargePackages;else delete contentData.rechargePackages;
      delete contentData.adminUrl;delete contentData.announcements;delete contentData.redeemCodes;delete contentData.__seed_sort_order;
      const payload={id,name,status,status_label:statusLabel,is_best:form.elements.is_best.checked,sort_order:Number(form.elements.sort_order.value)||0,is_published:form.elements.is_published.checked,content_data:contentData};
      if(row){
        const result=await supabase.from("qy_games").update(payload).eq("id",row.id);
        if(result.error)throw result.error;
      }else{
        const {data:created,error}=await supabase.rpc("qy_admin_create_game_with_launch_announcement",{p_game:payload});
        if(error)throw error;
        if(!created?.saved||created.game_id!==id)throw new Error("服务器未确认游戏和全站新游公告均已保存，请刷新列表核实后再重试。");
      }
      close();
      toast(row?"游戏资料已更新。":"游戏已新增，全站新游上架公告已同步创建。");
      if(detailContext?.returnToDetail)await adminReturnToGameDetail(id,detailContext.focusSection||"intro");
      else{await adminRefreshContent();await adminGamesPage();}
    }catch(error){adminSetMessage(form,adminErrorText(error),true);submit.disabled=false;return}
    submit.disabled=false;
  });
}

async function adminToggleGame(id){
  const row=adminCache.games.find(item=>item.id===id);if(!row)return;
  const {error}=await supabase.from("qy_games").update({is_published:!row.is_published}).eq("id",id);
  if(error){toast(adminErrorText(error));return}toast(row.is_published?"游戏已下架。":"游戏已发布。");await adminGamesPage();await adminRefreshContent();
}
async function adminDeleteGame(id){
  const row=adminCache.games.find(item=>item.id===id);if(!row)return;
  const [{count:announcementCount,error:announcementError},{count:codeCount,error:codeError},{count:siteReferenceCount,error:siteError}]=await Promise.all([
    supabase.from("qy_announcements").select("source_key",{count:"exact",head:true}).eq("game_id",id),
    supabase.from("qy_redeem_codes").select("id",{count:"exact",head:true}).eq("game_id",id),
    supabase.from("qy_announcements").select("source_key",{count:"exact",head:true}).eq("scope","site").contains("content_data",{relatedGameIds:[id]})
  ]);
  if(announcementError||codeError||siteError){toast(adminErrorText(announcementError||codeError||siteError));return}
  if((announcementCount||0)+(codeCount||0)+(siteReferenceCount||0)>0){toast(`该游戏仍关联 ${announcementCount||0} 条游戏公告、${siteReferenceCount||0} 条全站公告、${codeCount||0} 个兑换码。请先解除关联或下架，不建议删除。`);return}
  if(!confirm(`确定删除游戏「${row.name}」吗？此操作无法撤销。`))return;
  const {error}=await supabase.from("qy_games").delete().eq("id",id);
  if(error){toast(adminErrorText(error));return}toast("游戏已删除。");await adminRefreshContent();await adminGamesPage();
}
async function adminLoadAnnouncements(){
  const [{data:rows,error},{data:games, error:gameError}]=await Promise.all([
    supabase.from("qy_announcements").select("source_key,scope,game_id,category,title,date,publish_time,content,pinned,banner_images,sort_order,is_published,content_data,expires_after_days,expires_at,created_at,updated_at").order("date",{ascending:false}).order("publish_time",{ascending:false}).order("source_key",{ascending:true}).range(0,49),
    supabase.from("qy_games").select("id,name,sort_order").order("sort_order",{ascending:true}).order("id",{ascending:true})
  ]);
  if(error)throw error;if(gameError)throw gameError;
  adminCache.announcements=(rows||[]).sort((a,b)=>announcementPublishedTimestamp(b)-announcementPublishedTimestamp(a)||String(b.created_at||"").localeCompare(String(a.created_at||"")));
  adminCache.games=sortGameRows(games||adminCache.games);return adminCache.announcements;
}
function adminAnnouncementLabel(row){return row.scope==="site"?(isNewGameAnnouncement(row) ? "新游上架" : "青衣游戏网站公告"):(row.category||"游戏公告")}
async function adminAnnouncementsPage(){
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("公告管理","管理青衣游戏网站公告及各款游戏专属公告。新游上架公告会进入全站公告列表。列表按发布时间从新到旧排列。")}<div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索公告</span><input id="adminAnnouncementSearch" type="search" placeholder="输入公告标题或分类"></label><select id="adminAnnouncementScope" class="admin-toolbar-select"><option value="all">全部公告</option><option value="site">全站公告</option><option value="game">游戏公告</option></select><select id="adminAnnouncementGameFilter" class="admin-toolbar-select"><option value="">全部游戏公告</option>${adminCache.games.map(game=>`<option value="${safe(game.id)}">${safe(game.name)}</option>`).join("")}</select><button class="primary" id="adminNewAnnouncement" type="button">＋ 发布公告</button></div><div class="admin-crud-card"><div class="admin-table-wrap"><table class="admin-data-table"><thead><tr><th>公告</th><th>归属</th><th>发布时间</th><th>状态</th><th>操作</th></tr></thead><tbody id="adminAnnouncementRows"><tr><td colspan="5">正在读取公告…</td></tr></tbody></table></div><div class="admin-list-pagination"><button type="button" class="admin-small-btn" id="adminAnnouncementLoadMore">加载更多公告</button></div></div><div class="admin-crud-form-host" id="adminAnnouncementFormHost"></div></section>`;
  try{
    const rows=await adminLoadAnnouncements(),tbody=$("#adminAnnouncementRows");let nextOffset=rows.length,loadingMore=false;
    const gameNames=new Map(adminCache.games.map(g=>[g.id,g.name]));
    const paint=()=>{const q=$("#adminAnnouncementSearch").value.trim().toLowerCase(),scope=$("#adminAnnouncementScope").value,gameId=$("#adminAnnouncementGameFilter").value;const filtered=rows.filter(row=>(scope==="all"||row.scope===scope)&&(!gameId||(row.scope==="game"&&String(row.game_id)===gameId))&&`${row.title} ${row.category} ${row.source_key}`.toLowerCase().includes(q));
      tbody.innerHTML=filtered.map(row=>`<tr><td><div class="admin-primary-cell"><strong>${safe(row.title)}</strong><small>${safe(adminAnnouncementLabel(row))}${row.pinned?" · 置顶":""}</small></div></td><td>${row.scope==="site"?"全站公告":safe(gameNames.get(row.game_id)||row.game_id||"游戏公告")}</td><td>${safe(row.date||"")}${row.publish_time?` ${safe(row.publish_time)}`:""}</td><td><span class="admin-status-pill ${row.is_published?"is-live":"is-off"}">${row.expires_at&&Date.parse(row.expires_at)<=Date.now()?"已过期 · 等待清理":row.is_published?"已发布":"草稿"}</span><small class="admin-expiry-note">${row.expires_at?`自动删除：${safe(new Date(row.expires_at).toLocaleString("zh-CN"))}`:"永不过期"}</small></td><td><div class="admin-row-actions"><button type="button" class="admin-small-btn" data-admin-edit-announcement="${safe(row.source_key)}">编辑</button><button type="button" class="admin-small-btn" data-admin-toggle-announcement="${safe(row.source_key)}">${row.is_published?"撤下":"发布"}</button><button type="button" class="admin-small-btn" data-admin-pin-announcement="${safe(row.source_key)}">${row.pinned?"取消置顶":"置顶"}</button><button type="button" class="admin-small-btn is-danger" data-admin-delete-announcement="${safe(row.source_key)}">删除</button></div></td></tr>`).join("")||'<tr><td colspan="5" class="admin-table-empty">没有找到公告。</td></tr>';
    };
    paint();$("#adminAnnouncementLoadMore").hidden=rows.length<50;$("#adminAnnouncementSearch")?.addEventListener("input",paint);$("#adminAnnouncementScope")?.addEventListener("change",paint);$("#adminAnnouncementGameFilter")?.addEventListener("change",paint);
    $("#adminAnnouncementLoadMore")?.addEventListener("click",async event=>{const button=event.currentTarget;if(loadingMore)return;loadingMore=true;button.disabled=true;button.textContent="正在加载…";try{const {data,error}=await supabase.from("qy_announcements").select("source_key,scope,game_id,category,title,date,publish_time,content,pinned,banner_images,sort_order,is_published,content_data,expires_after_days,expires_at,created_at,updated_at").order("date",{ascending:false}).order("publish_time",{ascending:false}).order("source_key",{ascending:true}).range(nextOffset,nextOffset+49);if(error)throw error;rows.push(...(data||[]));adminCache.announcements=rows;nextOffset+=data?.length||0;adminCache.announcements.sort((a,b)=>announcementPublishedTimestamp(b)-announcementPublishedTimestamp(a)||String(b.created_at||"").localeCompare(String(a.created_at||"")));paint();button.hidden=(data||[]).length<50;}catch(error){toast(error.message||"读取更多公告失败");}finally{loadingMore=false;button.disabled=false;button.textContent="加载更多公告";}});
    $("#adminNewAnnouncement")?.addEventListener("click",()=>adminAnnouncementEditor(null));
    tbody.addEventListener("click",event=>{
      const edit=event.target.closest("[data-admin-edit-announcement]"),toggle=event.target.closest("[data-admin-toggle-announcement]"),pin=event.target.closest("[data-admin-pin-announcement]"),remove=event.target.closest("[data-admin-delete-announcement]");
      if(edit)adminAnnouncementEditor(edit.dataset.adminEditAnnouncement);else if(toggle)adminToggleAnnouncement(toggle.dataset.adminToggleAnnouncement);else if(pin)adminPinAnnouncement(pin.dataset.adminPinAnnouncement);else if(remove)adminDeleteAnnouncement(remove.dataset.adminDeleteAnnouncement);
    });
  }catch(error){$("#adminAnnouncementRows").innerHTML=`<tr><td colspan="5" class="admin-table-error">${safe(adminErrorText(error))}</td></tr>`}
}
function adminAnnouncementEditor(sourceKey,detailContext=null){
  const row=sourceKey?adminCache.announcements.find(item=>item.source_key===sourceKey):null;if(sourceKey&&!row){toast("找不到这条公告。");return}
  const original=row?.content_data&&typeof row.content_data==="object"?row.content_data:{};
  const extra=adminExtraData(original,ADMIN_ANNOUNCEMENT_FORM_KEYS);
  const availableGames=detailContext?.lockGame?adminCache.games.filter(game=>game.id===detailContext.gameId):adminCache.games;
  const selectedGameId=row?.game_id||detailContext?.gameId||"";
  const gameOptions=availableGames.map(game=>`<option value="${safe(game.id)}" ${selectedGameId===game.id?"selected":""}>${safe(game.name)} (${safe(game.id)})</option>`).join("");
  const selectedRelatedIds=new Set(Array.isArray(original.relatedGameIds)?original.relatedGameIds.map(String):[]);
  const relatedGameOptions=adminCache.games.map(game=>`<option value="${safe(game.id)}" ${selectedRelatedIds.has(String(game.id))?"selected":""}>${safe(game.name)} (${safe(game.id)})</option>`).join("");
  const scope=row?.scope||(detailContext?.gameId?"game":"site"),category=row?.category||detailContext?.category||(scope==="site"?"青衣游戏网站公告":"公告");
  const releaseRaw=original.publicReleaseAt||original.public_release_at||original.betaPublicAt||original.beta_public_at||original.publicTestAt||original.public_test_at||"";
  const publicReleaseInputValue=(()=>{
    if(!releaseRaw)return "";
    const stamp=Date.parse(String(releaseRaw));if(!Number.isFinite(stamp))return "";
    const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(stamp));
    const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));
    return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
  })();
  const betaStartRaw=original.betaStartAt||original.beta_start_at||original.internalTestAt||original.internal_test_at||original.betaOpenAt||original.beta_open_at||"";
  const betaStartInputValue=(()=>{
    if(!betaStartRaw)return "";
    const stamp=Date.parse(String(betaStartRaw));if(!Number.isFinite(stamp))return "";
    const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(stamp));
    const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));
    return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
  })();
  const host=$("#adminAnnouncementFormHost");if(!host)return;
  host.innerHTML=`<section class="admin-crud-card admin-editor-card"><div class="admin-section-heading"><div><h2>${row?"编辑公告":"发布公告"}</h2><p>全站公告仅用于新游上架及青衣游戏网站公告；游戏公告归属具体游戏。</p></div><button type="button" class="admin-small-btn" id="adminCloseAnnouncementEditor">关闭</button></div><form id="adminAnnouncementForm" class="admin-data-form"><div class="admin-form-grid">
    <label class="admin-form-field"><span>公告归属</span><select name="scope" ${detailContext?.gameId?"disabled":""}>${detailContext?.gameId?'<option value="game" selected>游戏专属公告</option>':`<option value="site" ${scope==="site"?"selected":""}>全站公告</option><option value="game" ${scope==="game"?"selected":""}>游戏专属公告</option>`}</select></label>
    <label class="admin-form-field" id="adminAnnouncementGameWrap"><span>所属游戏</span><select name="game_id" ${detailContext?.lockGame?"disabled":""}>${gameOptions}</select></label>
    <label class="admin-form-field admin-form-field-wide" id="adminAnnouncementRelatedGamesWrap"><span>关联游戏（可多选；新游上架公告至少选择一款）</span><select name="related_game_ids" multiple size="5">${relatedGameOptions}</select></label>
    <label class="admin-form-field"><span>公告类型</span><select name="category">${(scope==="site"?["新游上架","青衣游戏网站公告"]:["公告","活动","更新","新区","内测时间","公测时间","维护","攻略","福利","游戏上新"]).map(v=>`<option value="${safe(v)}" ${category===v?"selected":""}>${safe(v)}</option>`).join("")}</select></label>
    <label class="admin-form-field" id="adminAnnouncementExpiryWrap"><span>自动删除时间</span><select name="expires_after_days"><option value="">永不过期</option>${[1,3,7,14,30,90,180,365].map(days=>`<option value="${days}" ${Number(row?.expires_after_days)===days?"selected":""}>发布后 ${days} 天</option>`).join("")}</select><small id="adminAnnouncementExpiryHint">从首次发布或重新发布时开始计算。</small></label>
    ${adminHtmlField("公告标题","title",row?.title||"","text",'required maxlength="180"')}<div class="admin-form-field admin-form-field-wide admin-announcement-publish-time"><span>发布时间（自动记录）</span><div class="admin-readonly-value"><strong>${row?.is_published?`${safe(row.date||"日期待补充")} ${safe(row.publish_time||"")}`:"首次发布时自动记录当前北京时间"}</strong><small>${row?.is_published?"编辑已发布公告不会改变原发布时间；撤下后重新发布时会更新为新的发布时间。":"不能手动选择发布时间；保存并发布或稍后发布时，系统会自动记录当时的北京时间（UTC+8）。"}</small></div></div><label class="admin-form-field" id="adminAnnouncementBetaStartWrap" ${/内测/.test(category)?"":"hidden"}><span>内测开放时间（北京时间 UTC+8；到时自动从「准备中」转为「内测中」）</span><input name="beta_start_at" type="datetime-local" value="${safe(betaStartInputValue)}"></label><label class="admin-form-field" id="adminAnnouncementPublicReleaseWrap" ${/公测/.test(category)?"":"hidden"}><span>公测开放时间（北京时间 UTC+8；到时自动从「内测中」转为「已公测」）</span><input name="public_release_at" type="datetime-local" value="${safe(publicReleaseInputValue)}"></label>${adminHtmlField("排序值","sort_order",row?.sort_order??0,"number",'step="1"')}
    </div>${adminHtmlTextarea("公告正文","content",row?.content||"",'rows="10" required')}${adminHtmlTextarea("公告图片地址（每行一个；支持项目路径或 HTTPS 链接）","banner_images",(row?.banner_images||[]).join("\n"),'rows="3"')}
    <label class="admin-form-field admin-file-field"><span>上传公告图片（可多选，单张最大 10 MB）</span><input name="bannerFiles" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple></label>
    ${adminHtmlTextarea("其他公告关联资料 JSON（例如 redeemCodes）","extra",JSON.stringify(extra,null,2),'rows="5" spellcheck="false"')}
    <div class="admin-form-checks">${adminCheck("置顶公告","pinned",!!row?.pinned)}${adminCheck("发布到网站前台","is_published",row?!!row.is_published:false)}</div><div class="admin-form-actions"><button class="primary" type="submit">保存公告</button><button class="admin-small-btn" type="button" id="adminCancelAnnouncementEditor">取消</button></div><p class="admin-form-message" data-admin-form-message role="status" aria-live="polite"></p>
  </form></section>`;
  const modalClose=adminMountEditorModal(host);
  const form=$("#adminAnnouncementForm"),gameWrap=$("#adminAnnouncementGameWrap"),relatedGamesWrap=$("#adminAnnouncementRelatedGamesWrap"),categorySelect=form.elements.category,scopeSelect=form.elements.scope;
  const setScope=()=>{
    const isGame=scopeSelect.value==="game",previous=categorySelect.value;
    gameWrap.hidden=!isGame;relatedGamesWrap.hidden=isGame;
    const options=isGame?["公告","活动","更新","新区","内测时间","公测时间","维护","攻略","福利","游戏上新"]:["新游上架","青衣游戏网站公告"];
    if(row&&row.scope===scopeSelect.value&&row.category&&!options.includes(row.category))options.push(row.category);
    categorySelect.innerHTML=options.map(v=>`<option value="${safe(v)}">${safe(v)}</option>`).join("");
    const preferred=row&&row.scope===scopeSelect.value?row.category:previous;
    categorySelect.value=options.includes(preferred)?preferred:(isGame?"公告":"青衣游戏网站公告");
  };
  setScope();
  const publicReleaseWrap=$("#adminAnnouncementPublicReleaseWrap"),betaStartWrap=$("#adminAnnouncementBetaStartWrap");
  const syncPublicReleaseField=()=>{if(publicReleaseWrap)publicReleaseWrap.hidden=!(scopeSelect.value==="game"&&/公测/.test(categorySelect.value));};
  const syncBetaStartField=()=>{if(betaStartWrap)betaStartWrap.hidden=!(scopeSelect.value==="game"&&/内测/.test(categorySelect.value));};
  const syncScheduleFields=()=>{syncPublicReleaseField();syncBetaStartField();};
  scopeSelect.addEventListener("change",()=>{setScope();syncScheduleFields();});
  categorySelect.addEventListener("change",()=>{syncScheduleFields();syncAnnouncementExpiry();});
  const expirySelect=form.elements.expires_after_days,expiryHint=$("#adminAnnouncementExpiryHint");
  function syncAnnouncementExpiry(){const isNewZone=scopeSelect.value==="game"&&categorySelect.value==="新区";if(isNewZone){expirySelect.value="1";expirySelect.disabled=true;if(expiryHint)expiryHint.textContent="新区公告发布后 24 小时自动删除；此规则由数据库强制执行。";}else{expirySelect.disabled=false;if(expiryHint)expiryHint.textContent="选择天数后，公告发布或重新发布时开始计算；留空表示永不过期。";}}
  scopeSelect.addEventListener("change",()=>{syncAnnouncementExpiry();});syncScheduleFields();syncAnnouncementExpiry();
  const close=modalClose;$("#adminCloseAnnouncementEditor").onclick=close;$("#adminCancelAnnouncementEditor").onclick=close;
  form.addEventListener("submit",async event=>{event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;
    try{
      const currentScope=scopeSelect.value,gameId=currentScope==="game"?form.elements.game_id.value:"",title=form.elements.title.value.trim(),content=form.elements.content.value.trim();
      if(!title||!content)throw new Error("公告标题和正文不能为空。");if(currentScope==="game"&&!gameId)throw new Error("请选择公告所属游戏。");
      const extras=adminJsonObject(form.elements.extra.value,"其他公告关联资料");
      const relatedGameIds=currentScope==="site"?[...form.elements.related_game_ids.selectedOptions].map(option=>option.value):[];
      const category=categorySelect.value,isPublished=form.elements.is_published.checked;
      const nowPublication=currentChinaAnnouncementTimestamp();
      // 已发布公告编辑时保留原发布时间；草稿首次发布时，以本次保存瞬间的北京时间作为发布时间。
      const publication=(row?.is_published)
        ?{date:row.date||nowPublication.date,publishTime:row.publish_time||nowPublication.publishTime}
        :(isPublished?nowPublication:{date:row?.date||nowPublication.date,publishTime:row?.publish_time||nowPublication.publishTime});
      const {date,publishTime}=publication;
      if(currentScope==="site"&&category==="新游上架"&&!relatedGameIds.length)throw new Error("新游上架公告至少需要关联一款游戏。");
      let images=form.elements.banner_images.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
      const uploaded=[];for(const file of [...form.elements.bannerFiles.files])uploaded.push(await adminUploadImage(file,"announcements"));
      images=[...images,...uploaded];if(images.some(src=>!contentImageUrl(src)))throw new Error("公告图片地址必须是 images/ 下路径或有效 HTTP(S) 地址。");
      const publicReleaseRaw=String(form.elements.public_release_at?.value||"").trim();
      const betaStartRaw=String(form.elements.beta_start_at?.value||"").trim();
      const contentData={...extras,relatedGameIds,category,title,date,publishTime,content,pinned:form.elements.pinned.checked,bannerImages:images};
      if(publicReleaseRaw)contentData.publicReleaseAt=`${publicReleaseRaw}:00+08:00`;
      if(betaStartRaw)contentData.betaStartAt=`${betaStartRaw}:00+08:00`;
      const key=row?.source_key||`${currentScope==="site"?"site":`game:${gameId}`}:admin:${adminUniqueToken()}`;
      const expiresAfterDays=expirySelect.value?Number(expirySelect.value):null;
      const payload={source_key:key,scope:currentScope,game_id:currentScope==="game"?gameId:null,category,title,date,publish_time:publishTime,content,pinned:form.elements.pinned.checked,banner_images:images,sort_order:Number(form.elements.sort_order.value)||0,is_published:isPublished,expires_after_days:expiresAfterDays,content_data:contentData};
      const result=row?await supabase.from("qy_announcements").update(payload).eq("source_key",row.source_key):await supabase.from("qy_announcements").insert(payload);
      if(result.error)throw result.error;
      close();
      toast(row?"公告已更新。":"公告已发布。");
      if(detailContext?.returnToDetail)await adminReturnToGameDetail(gameId||detailContext.gameId,"news");
      else{await adminRefreshContent();await adminAnnouncementsPage();}
    }catch(error){adminSetMessage(form,adminErrorText(error),true);submit.disabled=false;return}submit.disabled=false;
  });
}
async function adminToggleAnnouncement(key){
  const row=adminCache.announcements.find(x=>x.source_key===key);if(!row)return;
  const nextPublished=!row.is_published;
  const update={is_published:nextPublished};
  if(nextPublished){
    const publication=currentChinaAnnouncementTimestamp();
    update.date=publication.date;
    update.publish_time=publication.publishTime;
    update.content_data={...(row.content_data||{}),date:publication.date,publishTime:publication.publishTime};
  }
  const {error}=await supabase.from("qy_announcements").update(update).eq("source_key",key);
  if(error){toast(adminErrorText(error));return}
  toast(row.is_published?"公告已撤下。":"公告已发布，发布时间已自动记录为当前北京时间。");
  await adminRefreshContent();await adminAnnouncementsPage();
}
async function adminPinAnnouncement(key){const row=adminCache.announcements.find(x=>x.source_key===key);if(!row)return;const {error}=await supabase.from("qy_announcements").update({pinned:!row.pinned,content_data:{...(row.content_data||{}),pinned:!row.pinned}}).eq("source_key",key);if(error){toast(adminErrorText(error));return}toast(row.pinned?"已取消置顶。":"公告已置顶。");await adminRefreshContent();await adminAnnouncementsPage()}
async function adminDeleteAnnouncement(key){const row=adminCache.announcements.find(x=>x.source_key===key);if(!row||!confirm(`确定删除公告「${row.title}」吗？`))return;const {error}=await supabase.from("qy_announcements").delete().eq("source_key",key);if(error){toast(adminErrorText(error));return}toast("公告已删除。");await adminRefreshContent();await adminAnnouncementsPage()}
async function adminLoadCodes(){
  const [{data:rows,error},{data:games,error:gameError}]=await Promise.all([
    supabase.from("qy_redeem_codes").select("id,game_id,code,reward,expires_at,source,sort_order,published_at,created_at,is_published,content_data,updated_at").order("id",{ascending:false}).range(0,49),
    supabase.from("qy_games").select("id,name,sort_order").order("sort_order",{ascending:true}).order("id",{ascending:true})
  ]);if(error)throw error;if(gameError)throw gameError;adminCache.codes=(rows||[]).sort((a,b)=>String(a.game_id||"").localeCompare(String(b.game_id||""))||compareRedeemCodePublishOrder(a,b));adminCache.games=sortGameRows(games||adminCache.games);return adminCache.codes;
}
async function adminCodesPage(restoreState=null){
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("兑换码管理","按游戏维护兑换码、奖励、来源及有效期。新增兑换码时可以选择是否同步发布一条游戏公告。") }<div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索兑换码</span><input id="adminCodeSearch" type="search" placeholder="兑换码、奖励或游戏名称"></label><select id="adminCodeGameFilter" class="admin-toolbar-select"><option value="">全部游戏</option></select><button class="primary" id="adminNewCode" type="button">＋ 新增兑换码</button></div><div class="admin-crud-card"><div class="admin-table-wrap"><table class="admin-data-table"><thead><tr><th>兑换码</th><th>所属游戏</th><th>奖励 / 来源</th><th>有效期</th><th>状态</th><th>操作</th></tr></thead><tbody id="adminCodeRows"><tr><td colspan="6">正在读取兑换码…</td></tr></tbody></table></div><div class="admin-list-pagination"><button type="button" class="admin-small-btn" id="adminCodeLoadMore">加载更多兑换码</button></div></div><div class="admin-crud-form-host" id="adminCodeFormHost"></div></section>`;
  try{
    const rows=await adminLoadCodes(),gameNames=new Map(adminCache.games.map(g=>[g.id,g.name]));let nextOffset=rows.length,loadingMore=false;
    $("#adminCodeGameFilter").innerHTML='<option value="">全部游戏</option>'+adminCache.games.map(g=>`<option value="${safe(g.id)}">${safe(g.name)}</option>`).join("");
    if(restoreState){
      $("#adminCodeSearch").value=restoreState.search||"";
      $("#adminCodeGameFilter").value=restoreState.gameId||"";
    }
    const tbody=$("#adminCodeRows");
    const paint=()=>{const q=$("#adminCodeSearch").value.trim().toLowerCase(),gameId=$("#adminCodeGameFilter").value;const filtered=rows.filter(row=>(!gameId||row.game_id===gameId)&&`${row.code} ${row.reward} ${row.source} ${gameNames.get(row.game_id)||""}`.toLowerCase().includes(q));
      tbody.innerHTML=filtered.map(row=>`<tr><td><strong class="admin-code-text">${safe(row.code)}</strong></td><td>${safe(gameNames.get(row.game_id)||row.game_id)}</td><td><div class="admin-primary-cell"><span>${safe((row.reward||"").slice(0,90))}${(row.reward||"").length>90?"…":""}</span><small>${safe(row.source||"未标注来源")}</small></div></td><td>${row.expires_at?safe(new Date(row.expires_at).toLocaleString("zh-CN")):safe(row.content_data?.expiryLabel||"未注明")}</td><td><span class="admin-status-pill ${row.is_published?"is-live":"is-off"}">${row.is_published?"已发布":"已隐藏"}</span></td><td><div class="admin-row-actions"><button type="button" class="admin-small-btn" data-admin-edit-code="${row.id}">编辑</button><button type="button" class="admin-small-btn" data-admin-toggle-code="${row.id}">${row.is_published?"隐藏":"发布"}</button><button type="button" class="admin-small-btn is-danger" data-admin-delete-code="${row.id}">删除</button></div></td></tr>`).join("")||'<tr><td colspan="6" class="admin-table-empty">没有找到兑换码。</td></tr>';
    };
    paint();$("#adminCodeLoadMore").hidden=rows.length<50;$("#adminCodeSearch")?.addEventListener("input",paint);$("#adminCodeGameFilter")?.addEventListener("change",paint);
    $("#adminCodeLoadMore")?.addEventListener("click",async event=>{const button=event.currentTarget;if(loadingMore)return;loadingMore=true;button.disabled=true;button.textContent="正在加载…";try{const {data,error}=await supabase.from("qy_redeem_codes").select("id,game_id,code,reward,expires_at,source,sort_order,published_at,created_at,is_published,content_data,updated_at").order("id",{ascending:false}).range(nextOffset,nextOffset+49);if(error)throw error;rows.push(...(data||[]));adminCache.codes=rows.sort((a,b)=>String(a.game_id||"").localeCompare(String(b.game_id||""))||compareRedeemCodePublishOrder(a,b));nextOffset+=data?.length||0;paint();button.hidden=(data||[]).length<50;}catch(error){toast(error.message||"读取更多兑换码失败");}finally{loadingMore=false;button.disabled=false;button.textContent="加载更多兑换码";}});
    $("#adminNewCode")?.addEventListener("click",()=>adminCodeEditor(null));
    if(restoreState&&Number.isFinite(Number(restoreState.scrollY))){
      requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo({top:Math.max(0,Number(restoreState.scrollY)||0),behavior:"auto"})));
    }
    tbody.addEventListener("click",event=>{
      const edit=event.target.closest("[data-admin-edit-code]"),toggle=event.target.closest("[data-admin-toggle-code]"),remove=event.target.closest("[data-admin-delete-code]");
      if(edit)adminCodeEditor(Number(edit.dataset.adminEditCode));else if(toggle)adminToggleCode(Number(toggle.dataset.adminToggleCode));else if(remove)adminDeleteCode(Number(remove.dataset.adminDeleteCode));
    });
  }catch(error){$("#adminCodeRows").innerHTML=`<tr><td colspan="6" class="admin-table-error">${safe(adminErrorText(error))}</td></tr>`}
}
function adminCodeEditor(codeId,detailContext=null){
  const row=codeId?adminCache.codes.find(item=>Number(item.id)===Number(codeId)):null;if(codeId&&!row){toast("找不到这个兑换码。");return}
  const original=row?.content_data&&typeof row.content_data==="object"?row.content_data:{};const extra=adminExtraData(original,ADMIN_CODE_FORM_KEYS);
  const host=$("#adminCodeFormHost");if(!host)return;
  const originalExpiryLabel=String(original.expiryLabel||original.expiryNote||"");
  const normalizedOriginalExpiry=`${originalExpiryLabel} ${row?.source||""}`.replace(/[\s:：，,。]/g,"");
  const initialExpiryMode=row?.expires_at?"custom":(original.expiryMode==="beta_end"||/有效期至内测结束/.test(normalizedOriginalExpiry)?"beta_end":(/永久有效|长期有效/.test(normalizedOriginalExpiry)?"permanent":(row?"unspecified":"permanent")));
  host.innerHTML=`<section class="admin-crud-card admin-editor-card"><div class="admin-section-heading"><div><h2>${row?"编辑兑换码":"新增兑换码"}</h2><p>同一款游戏内兑换码不能重复，不同游戏可以使用相同码值。新增时可选择是否同时发布兑换码公告；默认仅保存兑换码，不自动发布公告。</p></div><button type="button" class="admin-small-btn" id="adminCloseCodeEditor">关闭</button></div><form id="adminCodeForm" class="admin-data-form"><div class="admin-form-grid">
    <label class="admin-form-field"><span>所属游戏</span><select name="game_id" required>${adminCache.games.map(g=>`<option value="${safe(g.id)}" ${(row?.game_id||detailContext?.gameId)===g.id?"selected":""}>${safe(g.name)} (${safe(g.id)})</option>`).join("")}</select></label>
    ${adminHtmlField("兑换码","code",row?.code||"","text",'required maxlength="120"')}${adminHtmlField("来源 / 福利类型","source",row?.source||"","text",'maxlength="120"')}
    <label class="admin-form-field"><span>有效期方式</span><select name="expiry_mode"><option value="beta_end" ${initialExpiryMode==="beta_end"?"selected":""}>至内测结束</option><option value="permanent" ${initialExpiryMode==="permanent"?"selected":""}>永久有效</option><option value="custom" ${initialExpiryMode==="custom"?"selected":""}>设置截止时间</option><option value="unspecified" ${initialExpiryMode==="unspecified"?"selected":""}>暂未注明</option></select></label>
    <label class="admin-form-field" id="adminCodeExpiryDateWrap"><span>有效期截止时间</span><input name="expires_at" type="datetime-local" value="${safe(adminDateTimeInput(row?.expires_at))}"></label>
    <input type="hidden" name="sort_order" value="${safe(row?.sort_order??0)}"></div>
    ${row?'<p class="admin-inline-note">更换所属游戏后，系统自动生成的“新增兑换码”公告会一并移动到新游戏；手动创建的其他公告保持原所属游戏不变。</p>':''}
    <p class="admin-inline-note">兑换码按照实际发布时间由早到晚排列；隐藏后重新发布时，会按新的发布时间重新排到对应位置。历史排序值仅为旧数据兼容保留。</p>
    <p class="admin-inline-note">选择“至内测结束”会在游戏兑换码和自动公告中显示“有效期至内测结束”；选择“永久有效”或“暂未注明”时不会生成截止时间。</p>
    ${adminHtmlTextarea("奖励内容","reward",row?.reward||"",'rows="6"')}${adminHtmlTextarea("其他兑换码资料 JSON","extra",JSON.stringify(extra,null,2),'rows="4" spellcheck="false"')}
    <div class="admin-form-checks">${adminCheck("发布到游戏详情页","is_published",row?!!row.is_published:true)}${!row?adminCheck("同时发布一条兑换码公告","publish_announcement",false):""}</div><div class="admin-form-actions"><button class="primary" type="submit">保存兑换码</button><button class="admin-small-btn" type="button" id="adminCancelCodeEditor">取消</button></div><p class="admin-form-message" data-admin-form-message role="status" aria-live="polite"></p></form></section>`;
  const close=adminMountEditorModal(host,"admin-code-modal");
  const form=$("#adminCodeForm"),expiryMode=form.elements.expiry_mode,expiryInput=form.elements.expires_at,expiryWrap=$("#adminCodeExpiryDateWrap");
  const syncExpiryMode=()=>{const needsDate=expiryMode.value==="custom";expiryWrap.hidden=!needsDate;expiryInput.required=needsDate;};
  expiryMode.addEventListener("change",syncExpiryMode);syncExpiryMode();
  $("#adminCloseCodeEditor").onclick=close;$("#adminCancelCodeEditor").onclick=close;
  form.addEventListener("submit",async event=>{event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;
    try{const gameId=form.elements.game_id.value,code=form.elements.code.value.trim(),reward=form.elements.reward.value.trim();if(!gameId||!code)throw new Error("请选择所属游戏并填写兑换码。");const extras=adminJsonObject(form.elements.extra.value,"其他兑换码资料"),expiryModeValue=expiryMode.value,expiresAt=expiryModeValue==="custom"?adminLocalDateTimeToIso(expiryInput.value):null,source=form.elements.source.value.trim();if(expiryModeValue==="custom"&&!expiresAt)throw new Error("请选择具体有效期。");const expiryLabel=expiryModeValue==="beta_end"?"有效期至内测结束":expiryModeValue==="permanent"?"永久有效":expiryModeValue==="unspecified"?"有效期未注明":"";const contentData={...extras,code,reward,expiresAt,source,expiryMode:expiryModeValue,expiryLabel};
      const payload={game_id:gameId,code,reward,expires_at:expiresAt,source,sort_order:Number(form.elements.sort_order.value)||0,is_published:form.elements.is_published.checked,content_data:contentData,expiry_mode:expiryModeValue,publish_announcement:!!form.elements.publish_announcement?.checked};
      const duplicate=row&&adminCache.codes.some(item=>Number(item.id)!==Number(row.id)&&item.game_id===gameId&&String(item.code||"").trim()===code);if(duplicate)throw new Error("目标游戏已经存在相同兑换码，请先检查该游戏的兑换码列表。");const result=row?await supabase.rpc("qy_admin_update_redeem_code",{p_code_id:row.id,p_payload:{game_id:gameId,code,reward,expires_at:expiresAt,source,sort_order:payload.sort_order,is_published:payload.is_published,content_data:contentData}}):await supabase.rpc("qy_admin_create_redeem_code_with_announcement",{p_payload:payload});if(result.error)throw result.error;
      close();
      toast(row?(row.game_id!==gameId?"兑换码所属游戏已切换，系统公告已同步迁移。":"兑换码已更新。"):(result.data?.announcement_published?"兑换码已新增，并已发布游戏公告。":result.data?.announcement_created?"兑换码已新增，公告已保存为草稿。":"兑换码已新增，没有发布公告。"));
      if(detailContext?.returnToDetail)await adminReturnToGameDetail(gameId||detailContext.gameId,"codes");
      else{await adminRefreshContent();await adminCodesPage();}
    }catch(error){adminSetMessage(form,adminErrorText(error),true);submit.disabled=false;return}submit.disabled=false;
  });
}
async function adminToggleCode(id){
  const row=adminCache.codes.find(x=>Number(x.id)===Number(id));if(!row)return;
  const scrollY=window.scrollY||0;
  const viewState={search:$("#adminCodeSearch")?.value||"",gameId:$("#adminCodeGameFilter")?.value||"",scrollY};
  const {error}=await supabase.from("qy_redeem_codes").update({is_published:!row.is_published}).eq("id",id);
  if(error){toast(adminErrorText(error));return}
  toast(row.is_published?"兑换码已隐藏。":"兑换码已发布。");
  await adminRefreshContent();
  await adminCodesPage(viewState);
}
async function adminDeleteCode(id){const row=adminCache.codes.find(x=>Number(x.id)===Number(id));if(!row||!confirm(`确定删除兑换码「${row.code}」吗？对应公告中的兑换码引用也会同步清理。`))return;const {error}=await supabase.rpc("qy_admin_delete_redeem_code",{p_code_id:id});if(error){toast(adminErrorText(error));return}toast("兑换码已删除，公告关联已同步清理。");await adminRefreshContent();await adminCodesPage()}

// QingYi Game · Stage 6B public points shop storefront
const shopTypeLabels = {digital:"数字商品",physical:"实物商品",service:"服务权益",voucher:"兑换券"};
function shopStockLabel(product){
  if(product.stock_quantity===null||product.stock_quantity===undefined)return "库存充足";
  const n=Number(product.stock_quantity)||0;
  return n<=0?"暂时售罄":`剩余 ${n} 件`;
}
function shopProductImage(product,large=false){
  const src=contentImageUrl(product?.image_url);
  return src
    ? `<img class="${large?"shop-detail-image":"shop-card-image"}" data-shop-image src="${safe(src)}" alt="${safe(product.name||"商城商品")}" loading="lazy">`
    : `<div class="${large?"shop-detail-image":"shop-card-image"} shop-image-placeholder"><span>青</span></div>`;
}
function shopCurrencyLabel(product){return product?.currency_type==="qingyi_coin"?"青衣币":"青衣积分";}
function shopProductGroupLabel(group){return ({cosmetic:"装饰外观",game_topup:"游戏内充值福利",cash_redemption:"现金红包"})[group]||"商城商品";}
function shopProductPrice(product){return Math.max(0,Number(product?.currency_type==="qingyi_coin"?product?.price_qingyi_coins:product?.price_points)||0);}
function shopProductCard(product,categoryName=""){
  const stockOut=product.stock_quantity!==null&&product.stock_quantity!==undefined&&Number(product.stock_quantity)<=0;
  const priceMarkup=product.is_price_pending
    ? '<strong class="shop-price-pending">敬请期待</strong>'
    : `<strong>${shopProductPrice(product).toLocaleString("zh-CN")}<small> ${shopCurrencyLabel(product)}</small></strong>`;
  return `<a class="shop-product-card ${product.is_price_pending?"is-price-pending":""}" href="#shop/${Number(product.id)}">
    <div class="shop-product-media">${shopProductImage(product)}${product.is_featured?'<span class="shop-featured-tag">精选</span>':""}${product.is_price_pending?'<span class="shop-soldout-tag shop-coming-soon-tag">敬请期待</span>':stockOut?'<span class="shop-soldout-tag">暂时售罄</span>':""}</div>
    <div class="shop-product-copy">
      <div class="shop-product-meta"><span>${safe(categoryName||shopTypeLabels[product.product_type]||"商城商品")}</span><span>${safe(shopProductGroupLabel(product.item_group))}</span></div>
      <h3>${safe(product.name||"未命名商品")}</h3>
      ${product.subtitle?`<p class="shop-product-subtitle">${safe(product.subtitle)}</p>`:""}
      <p class="shop-product-summary">${safe(product.short_description||"青衣商城精选商品")}</p>
      <div class="shop-product-requirement">${product.is_price_pending?"价格待公布":`最低 Lv.${Math.max(1,Number(product.required_level)||1)} · ${safe(shopStockLabel(product))}`}</div>
      <div class="shop-product-bottom">${priceMarkup}<span>查看详情 →</span></div>
    </div>
  </a>`;
}
function invalidateShopViewerCache(userId=activeSession?.user?.id||null){
  shopViewerCache={userId,loadedAt:0,data:null,promise:null};
}
async function shopViewerState({force=false}={}){
  const uid=activeSession?.user?.id;
  if(!uid)return {signedIn:false};
  if(!supabase)return {signedIn:true,error:new Error("Supabase 暂时不可用。")};
  const now=Date.now();
  if(shopViewerCache.userId!==uid)shopViewerCache={userId:uid,loadedAt:0,data:null,promise:null};
  if(!force&&shopViewerCache.data&&now-shopViewerCache.loadedAt<SHOP_VIEWER_CACHE_TTL_MS)return shopViewerCache.data;
  if(!force&&shopViewerCache.promise)return shopViewerCache.promise;
  const cacheEntry=shopViewerCache;
  const request=(async()=>{
    const {profile,stats}=await loadProfileDashboardCore(uid);
    const {data:wallet,error:walletError}=await supabase.rpc("qy_get_my_currency_wallet");
    if(walletError)throw walletError;
    return {signedIn:true,banned:!!profile?.is_banned,level:Math.max(1,Number(stats?.level)||1),points:Math.max(0,Number(stats?.points)||0),qingyiCoins:Math.max(0,Number(wallet?.balance)||0),displayName:profile?.display_name||"青衣玩家"};
  })();
  cacheEntry.promise=request;
  try{
    const result=await request;
    if(shopViewerCache===cacheEntry){cacheEntry.data=result;cacheEntry.loadedAt=Date.now();}
    return result;
  }catch(error){
    return {signedIn:true,error};
  }finally{
    if(shopViewerCache===cacheEntry)cacheEntry.promise=null;
  }
}
function hydrateShopCatalogCache(remoteData){
  const catalog=remoteData?.shopCatalog;
  if(!Array.isArray(catalog?.categories)||!Array.isArray(catalog?.products))return false;
  shopCatalogCache={loadedAt:Date.now(),data:{categories:catalog.categories,products:catalog.products},promise:null};
  return true;
}
function invalidateShopCatalogCache(){
  shopCatalogCache={loadedAt:0,data:null,promise:null};
}
async function fetchShopCatalogData(){
  const client=supabase||await ensureSupabaseReady();
  if(!client)throw new Error("Supabase 暂时无法连接，请稍后重试。");
  const [categoryResult,pageResult]=await Promise.all([
    client.from("qy_shop_categories").select("id,name,slug,description,icon,sort_order").eq("is_active",true).order("sort_order",{ascending:true}).order("id",{ascending:true}),
    client.rpc("qy_get_public_shop_products_page",{p_limit:24,p_offset:0,p_category_id:null,p_search:null,p_sort:"recommended"})
  ]);
  if(categoryResult.error)throw categoryResult.error;if(pageResult.error)throw pageResult.error;
  const page=pageResult.data||{};
  return {categories:categoryResult.data||[],products:Array.isArray(page.items)?page.items:[],totalCount:Number(page.total_count)||0,hasMore:(Array.isArray(page.items)?page.items.length:0)<(Number(page.total_count)||0)};
}

function refreshShopCatalogInBackground(cacheEntry){
  if(cacheEntry.promise)return cacheEntry.promise;
  const request=fetchShopCatalogData().then(result=>{
    if(shopCatalogCache===cacheEntry){
      cacheEntry.loadedAt=Date.now();
      cacheEntry.data=result;
    }
    return result;
  }).catch(error=>{
    console.debug("商城目录后台更新失败，继续使用已缓存目录：",error?.message||error);
    return null;
  }).finally(()=>{
    if(shopCatalogCache===cacheEntry)cacheEntry.promise=null;
  });
  cacheEntry.promise=request;
  return request;
}
async function loadShopCatalogData({force=false}={}){
  const now=Date.now();
  const age=now-shopCatalogCache.loadedAt;
  if(!force&&shopCatalogCache.data&&age<SHOP_CATALOG_CACHE_TTL_MS)return shopCatalogCache.data;
  if(!force&&shopCatalogCache.data&&age<SHOP_CATALOG_STALE_MAX_MS){
    // Show the most recently loaded catalogue immediately; refresh quietly for the next visit.
    refreshShopCatalogInBackground(shopCatalogCache);
    return shopCatalogCache.data;
  }
  if(!force&&shopCatalogCache.promise)return shopCatalogCache.promise;
  const cacheEntry=shopCatalogCache;
  const request=fetchShopCatalogData();
  cacheEntry.promise=request;
  try{
    const result=await request;
    if(shopCatalogCache===cacheEntry){cacheEntry.loadedAt=Date.now();cacheEntry.data=result;}
    return result;
  }finally{
    if(shopCatalogCache===cacheEntry)cacheEntry.promise=null;
  }
}
function bindShopImages(root){
  root.querySelectorAll("img[data-shop-image]").forEach(image=>{
    image.addEventListener("error",()=>{
      const fallback=document.createElement("div");
      fallback.className=`${image.className} shop-image-placeholder`;
      fallback.innerHTML="<span>青</span>";
      image.replaceWith(fallback);
    },{once:true});
  });
}

const shopOrderStatusLabels={pending:"待处理",processing:"处理中",fulfilled:"已完成",cancelled:"已取消"};
function newShopRequestKey(){
  if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();
  const bytes=new Uint8Array(16);
  if(globalThis.crypto?.getRandomValues)globalThis.crypto.getRandomValues(bytes);
  else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);
  bytes[6]=(bytes[6]&0x0f)|0x40;bytes[8]=(bytes[8]&0x3f)|0x80;
  const hex=Array.from(bytes,x=>x.toString(16).padStart(2,"0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
function shopPurchaseErrorText(error){
  const message=String(error?.message||error||"");
  if(message.includes("积分不足"))return message;
  if(message.includes("等级不足"))return message;
  if(message.includes("库存不足"))return message;
  if(message.includes("兑换上限"))return message;
  if(message.includes("账号已被限制"))return message;
  if(message.includes("商品当前不可兑换"))return "商品已下架或暂不可兑换，请返回商城刷新。";
  if(message.includes("request"))return "购买请求暂时无法确认。请在订单记录中核对，避免重复提交。";
  return message||"兑换暂时未能完成，请稍后重试。";
}
function shopOrderDate(value){
  if(!value)return "—";
  const date=new Date(value);
  return Number.isNaN(date.getTime())?"—":date.toLocaleString("zh-CN",{hour12:false});
}
function shopOrderStatusClass(status){return ({pending:"is-pending",processing:"is-processing",fulfilled:"is-fulfilled",cancelled:"is-cancelled"})[status]||"is-pending";}

async function shopPage(){
  app.innerHTML=`<section class="shop-page">
    <header class="shop-hero"><div class="shop-hero-copy"><span class="shop-eyebrow">QINGYI EXCHANGE STORE</span><h1>青衣商城</h1><p>青衣积分兑换装饰外观；青衣币兑换游戏内充值福利与现金红包。</p><div class="shop-hero-tags"><span>双货币规则</span><span>等级解锁</span><span>活动专属奖励</span></div><a class="shop-campaign-hero-link" href="#shop/campaigns">查看限时活动与成长任务 →</a></div><div class="shop-hero-art" aria-hidden="true">青</div></header>
    <section class="shop-player-strip" id="shopPlayerStrip"><div><strong>玩家专属商城</strong><small>登录后可查看自己的积分与等级资格。</small></div><button type="button" class="shop-login-button" id="shopLoginButton">登录账号</button></section>
    <section class="shop-featured-section" id="shopFeaturedSection" hidden><div class="shop-section-heading"><div><span class="shop-eyebrow">FEATURED</span><h2>精选商品</h2><p>青衣商城推荐好物</p></div></div><div class="shop-featured-grid" id="shopFeaturedGrid"></div></section>
    <section class="shop-catalog-section"><div class="shop-section-heading"><div><span class="shop-eyebrow">CATALOG</span><h2>全部商品</h2><p id="shopProductCount">正在读取商品资料…</p></div></div>
      <div class="shop-toolbar"><label class="shop-search"><span aria-hidden="true">⌕</span><input id="shopSearchInput" type="search" placeholder="搜索商品名称、介绍或 SKU"></label><label class="shop-sort-label"><span>排序</span><select id="shopSortSelect"><option value="recommended">推荐排序</option><option value="price-asc">同币种内价格由低到高</option><option value="price-desc">同币种内价格由高到低</option><option value="newest">最新上架</option></select></label></div>
      <div class="shop-category-pills" id="shopCategoryFilters"><button type="button" class="is-active" data-shop-category="all">全部商品</button></div>
      <div class="shop-product-grid" id="shopProductGrid"><div class="shop-loading">正在载入青衣商城…</div></div>
      <div class="shop-load-more-wrap" id="shopLoadMoreWrap" hidden><button type="button" class="shop-load-more" id="shopLoadMore">加载更多商品</button></div>
    </section><p class="shop-stage-note">所有兑换由 Supabase 安全事务结算。订单、货币流水及库存变化会在一次数据库事务中完成。</p>
  </section>`;
  $("#shopLoginButton")?.addEventListener("click",()=>activeSession?location.hash="profile":openAuth());
  const viewerPromise=shopViewerState();let catalog;
  try{catalog=await loadShopCatalogData();}catch(error){const grid=$("#shopProductGrid");if(!grid?.isConnected)return;grid.innerHTML=`<div class="shop-empty-state"><strong>商品资料读取失败</strong><p>${safe(error.message||"请稍后重试")}</p><button type="button" class="shop-load-more" id="shopRetry">重新加载</button></div>`;$("#shopRetry")?.addEventListener("click",()=>{invalidateShopCatalogCache();shopPage();});return;}
  const categories=catalog.categories||[],categoryMap=new Map(categories.map(row=>[Number(row.id),row.name]));
  const playerStrip=$("#shopPlayerStrip");if(!playerStrip?.isConnected)return;
  viewerPromise.then(viewer=>{if(!playerStrip.isConnected)return;if(viewer.signedIn&&!viewer.error){playerStrip.innerHTML=`<div class="shop-player-identity"><span class="shop-player-avatar">青</span><span><strong>${safe(viewer.displayName)}</strong><small>当前等级 Lv.${viewer.level} · ${viewer.points.toLocaleString("zh-CN")} 青衣积分 · ${viewer.qingyiCoins.toLocaleString("zh-CN")} 青衣币</small></span></div><div class="shop-player-action-buttons"><a href="#shop/campaigns" class="shop-player-action-button">活动与成长奖励 <span>→</span></a><a href="#shop/orders" class="shop-player-action-button">我的兑换订单 <span>→</span></a><a href="#profile" class="shop-player-action-button">个人中心 <span>→</span></a></div>`;}else if(viewer.signedIn){playerStrip.innerHTML='<div><strong>暂时无法读取玩家资格</strong><small>商品仍可浏览，请稍后刷新以查看积分与等级。</small></div>';}}).catch(()=>{});
  const featured=(catalog.products||[]).filter(row=>row.is_featured).slice(0,4);if(featured.length){$("#shopFeaturedSection").hidden=false;$("#shopFeaturedGrid").innerHTML=featured.map(row=>shopProductCard(row,categoryMap.get(Number(row.category_id))||"精选商品")).join("");bindShopImages($("#shopFeaturedGrid"));}
  let activeCategory="all",query="",sortMode="recommended",products=[...(catalog.products||[])],totalCount=Number(catalog.totalCount)||products.length,offset=products.length,hasMore=!!catalog.hasMore,loading=false,searchTimer=null;
  function render(){
    $("#shopProductCount").textContent=`共 ${totalCount} 款商品${activeCategory==="all"&&!query?"":" · 已筛选"}`;
    $("#shopProductGrid").innerHTML=products.length?products.map(row=>shopProductCard(row,categoryMap.get(Number(row.category_id))||"")).join(""):'<div class="shop-empty-state"><span>◇</span><strong>暂时没有符合条件的商品</strong><p>试试其他分类或关键词。</p></div>';
    bindShopImages($("#shopProductGrid"));$("#shopLoadMoreWrap").hidden=!hasMore;$("#shopLoadMore").disabled=loading;$("#shopLoadMore").textContent=loading?"正在加载…":`加载更多（剩余 ${Math.max(0,totalCount-products.length)} 款）`;
  }
  async function loadPage(reset=false){
    if(loading)return;loading=true;
    if(reset){products=[];offset=0;$("#shopProductGrid").innerHTML='<div class="shop-loading">正在读取商品…</div>';}
    $("#shopLoadMore").disabled=true;
    try{
      const categoryId=activeCategory==="all"?null:Number(activeCategory);
      const {data:page,error}=await supabase.rpc("qy_get_public_shop_products_page",{p_limit:24,p_offset:offset,p_category_id:Number.isFinite(categoryId)?categoryId:null,p_search:query||null,p_sort:sortMode});
      if(error)throw error;const rows=Array.isArray(page?.items)?page.items:[];
      products=reset?rows:[...products,...rows];offset=products.length;totalCount=Number(page?.total_count)||0;hasMore=offset<totalCount;render();
    }catch(error){if(reset)$("#shopProductGrid").innerHTML=`<div class="shop-empty-state"><strong>商品读取失败</strong><p>${safe(error.message||"请稍后重试")}</p></div>`;else toast(error.message||"加载更多商品失败");}
    finally{loading=false;render();}
  }
  $("#shopCategoryFilters").innerHTML=`<button type="button" class="is-active" data-shop-category="all">全部商品</button>${categories.map(row=>`<button type="button" data-shop-category="${Number(row.id)}">${safe(row.icon?`${row.icon} `:"")}${safe(row.name)}</button>`).join("")}`;
  $("#shopCategoryFilters").addEventListener("click",event=>{const button=event.target.closest("[data-shop-category]");if(!button)return;activeCategory=button.dataset.shopCategory;$("#shopCategoryFilters").querySelectorAll("button").forEach(node=>node.classList.toggle("is-active",node===button));loadPage(true);});
  $("#shopSearchInput").addEventListener("input",event=>{query=event.target.value.trim();if(searchTimer)clearTimeout(searchTimer);searchTimer=setTimeout(()=>loadPage(true),280);});
  $("#shopSortSelect").addEventListener("change",event=>{sortMode=event.target.value;loadPage(true);});
  $("#shopLoadMore").addEventListener("click",()=>loadPage(false));
  render();
}

async function shopProductPage(productId){
  const id=Number(productId);
  app.innerHTML=`<section class="shop-page shop-detail-page"><div class="shop-detail-loading">正在读取商品资料…</div></section>`;
  if(!Number.isSafeInteger(id)||id<1||!supabase){
    app.innerHTML='<section class="shop-page"><div class="shop-empty-state"><strong>商品暂不可用</strong><p>请返回商城重新选择商品。</p><a class="shop-load-more" href="#shop">返回青衣商城</a></div></section>';
    return;
  }
  const viewerPromise=shopViewerState();
  const viewerId=activeSession?.user?.id||null;
  const historyPromise=viewerId
    ?supabase.from("qy_shop_orders").select("quantity,status").eq("user_id",viewerId).eq("product_id",id).in("status",["pending","processing","fulfilled"])
    :Promise.resolve({data:[],error:null});
  const loadingNode=$(".shop-detail-loading");
  const [productResult,categoryResult,viewer,historyResult]=await Promise.all([
    supabase.from("qy_shop_products").select("id,category_id,sku,name,subtitle,short_description,description,product_type,item_group,currency_type,image_url,price_points,price_qingyi_coins,is_price_pending,required_level,stock_quantity,purchase_limit_per_user,is_featured,is_published,is_archived,content_data,created_at").eq("id",id).eq("is_published",true).eq("is_archived",false).maybeSingle(),
    supabase.from("qy_shop_categories").select("id,name").eq("is_active",true),
    viewerPromise,
    historyPromise
  ]);
  if(!loadingNode?.isConnected)return;
  const product=productResult.data,error=productResult.error,categories=categoryResult.data||[];
  if(error||!product){
    app.innerHTML='<section class="shop-page"><div class="shop-empty-state"><strong>找不到这件商品</strong><p>商品可能已下架或暂时不可见。</p><a class="shop-load-more" href="#shop">返回青衣商城</a></div></section>';
    return;
  }
  const category=categories.find(row=>Number(row.id)===Number(product.category_id));
  const stockOut=product.stock_quantity!==null&&product.stock_quantity!==undefined&&Number(product.stock_quantity)<=0;
  const pricePending=!!product.is_price_pending;
  const requiredLevel=Math.max(1,Number(product.required_level)||1),price=shopProductPrice(product),currencyLabel=shopCurrencyLabel(product),balance=product.currency_type==="qingyi_coin"?Number(viewer.qingyiCoins)||0:Number(viewer.points)||0;
  const purchaseLimit=Math.max(0,Number(product.purchase_limit_per_user)||0);
  const content=product.content_data&&typeof product.content_data==="object"?product.content_data:{};
  const features=Array.isArray(content.features)?content.features.filter(x=>typeof x==="string"&&x.trim()):[];
  const sections=Array.isArray(content.sections)?content.sections.filter(x=>x&&typeof x==="object"&&typeof (x.title||x.heading)==="string"&&typeof (x.body||x.content)==="string"):[];
  const notices=["notice","redemption_note","delivery_note"].filter(key=>typeof content[key]==="string"&&content[key].trim()).map(key=>({label:{notice:"商品说明",redemption_note:"兑换说明",delivery_note:"领取方式"}[key],text:content[key]}));

  let purchasedQuantity=0,purchaseHistoryError=null;
  if(viewer.signedIn&&!viewer.error){
    if(historyResult.error)purchaseHistoryError=historyResult.error;
    else purchasedQuantity=(historyResult.data||[]).reduce((sum,row)=>sum+(Number(row.quantity)||0),0);
  }
  const remainingLimit=purchaseLimit>0?Math.max(0,purchaseLimit-purchasedQuantity):99;
  const remainingStock=product.stock_quantity===null||product.stock_quantity===undefined?99:Math.max(0,Number(product.stock_quantity)||0);
  const maxQuantity=Math.min(99,remainingLimit,remainingStock);
  let baseEligible=true,eligibility="",eligibilityClass="shop-eligibility-neutral",loginNeeded=false;
  if(pricePending){eligibility=`该商品的${currencyLabel}价格尚未确定，敬请期待。`;baseEligible=false;}
  else if(!viewer.signedIn){eligibility=`登录后可以查看自己的${currencyLabel}余额、等级及兑换资格。`;loginNeeded=true;baseEligible=false;}
  else if(viewer.error){eligibility="暂时无法核实你的积分和等级，请稍后刷新页面。";baseEligible=false;}
  else if(viewer.banned){eligibility="当前账号受到平台互动限制，暂不能参与商城兑换。";eligibilityClass="shop-eligibility-blocked";baseEligible=false;}
  else if(viewer.level<requiredLevel){eligibility=`当前等级 Lv.${viewer.level}，该商品要求 Lv.${requiredLevel}，暂不符合等级条件。`;eligibilityClass="shop-eligibility-blocked";baseEligible=false;}
  else if(purchaseHistoryError){eligibility="暂时无法核实你的累计兑换数量，请稍后刷新页面。";eligibilityClass="shop-eligibility-blocked";baseEligible=false;}
  else if(maxQuantity<=0&&purchaseLimit>0&&remainingLimit<=0){eligibility=`已达到该商品每人累计兑换上限（${purchaseLimit} 件）。`;eligibilityClass="shop-eligibility-blocked";baseEligible=false;}
  else if(stockOut){eligibility="该商品目前库存不足，暂时无法兑换。";eligibilityClass="shop-eligibility-blocked";baseEligible=false;}
  else if(balance<price){eligibility=`当前有 ${balance.toLocaleString("zh-CN")} ${currencyLabel}，还差 ${(price-balance).toLocaleString("zh-CN")} ${currencyLabel}。`;eligibilityClass="shop-eligibility-blocked";baseEligible=false;}
  else{eligibility=`基础条件符合：当前 Lv.${viewer.level}，${currencyLabel} ${balance.toLocaleString("zh-CN")}。${purchaseLimit>0?`已累计兑换 ${purchasedQuantity}/${purchaseLimit} 件。`:""}`;eligibilityClass="shop-eligibility-ready";}

  app.innerHTML=`<section class="shop-page shop-detail-page">
    <div class="shop-detail-top"><a href="#shop" class="shop-back-link">← 返回青衣商城</a><div class="shop-detail-top-actions"><a href="#shop/orders" class="shop-profile-link">我的兑换订单</a><span class="shop-eyebrow">QINGYI EXCHANGE STORE</span></div></div>
    <div class="shop-detail-layout">
      <div class="shop-detail-media">${shopProductImage(product,true)}</div>
      <div class="shop-detail-main">
        <div class="shop-product-meta"><span>${safe(category?.name||"青衣商城")}</span><span>${safe(shopProductGroupLabel(product.item_group))}</span>${product.is_featured?'<span class="shop-featured-tag-inline">精选商品</span>':""}</div>
        <h1>${safe(product.name)}</h1>
        ${product.subtitle?`<p class="shop-detail-subtitle">${safe(product.subtitle)}</p>`:""}
        <p class="shop-detail-description">${safe(product.description||product.short_description||"暂无详细介绍。")}</p>
        <div class="shop-detail-price ${pricePending?"is-pending":""}"><strong>${pricePending?"敬请期待":price.toLocaleString("zh-CN")}</strong><span>${pricePending?"价格待公布":`${currencyLabel} / 件`}</span></div>
        <div class="shop-detail-terms">
          <div><small>兑换等级</small><strong>Lv.${requiredLevel} 及以上</strong></div>
          <div><small>库存状态</small><strong>${safe(shopStockLabel(product))}</strong></div>
          <div><small>每人累计上限</small><strong>${purchaseLimit>0?`${purchaseLimit} 件`:"不限"}</strong></div>
        </div>
        <section class="shop-eligibility ${eligibilityClass}" id="shopEligibility" aria-live="polite"><strong>兑换资格</strong><p>${safe(eligibility)}</p>${viewer.signedIn&&!viewer.error?`<small>当前账户：${safe(viewer.displayName)} · Lv.${viewer.level} · ${viewer.points.toLocaleString("zh-CN")} 青衣积分 · ${viewer.qingyiCoins.toLocaleString("zh-CN")} 青衣币</small>`:""}</section>
        ${pricePending?`<section class="shop-purchase-box shop-coming-soon-panel"><strong>敬请期待</strong><p>商品已上架展示，${currencyLabel}价格确定后开放兑换。</p></section>`:loginNeeded?'<button type="button" class="shop-login-button shop-detail-login" id="shopDetailLogin">登录后兑换</button>':`<section class="shop-purchase-box">
          <div class="shop-purchase-fields"><label>兑换数量<input id="shopPurchaseQuantity" type="number" min="1" max="${Math.max(1,maxQuantity)}" step="1" value="1" ${!baseEligible?"disabled":""}></label><div class="shop-purchase-total"><small>本次合计</small><strong id="shopPurchaseTotal">${price.toLocaleString("zh-CN")} ${currencyLabel}</strong></div></div>
          ${maxQuantity>0?`<small class="shop-purchase-hint">本次最多可兑换 ${maxQuantity} 件${purchaseLimit>0?` · 已兑换 ${purchasedQuantity} 件`:""}</small>`:""}
          <label class="shop-buyer-note">订单备注（选填）<textarea id="shopBuyerNote" rows="2" maxlength="500" placeholder="如有领取或联系方面的说明，可填写在这里。" ${!baseEligible?"disabled":""}></textarea></label>
          <button type="button" class="shop-purchase-cta" id="shopPurchaseBtn" ${!baseEligible?"disabled":""}>${baseEligible?"确认兑换":"暂时无法兑换"}</button>
          <p class="shop-purchase-message" id="shopPurchaseMessage" role="status" aria-live="polite">兑换成功后会生成订单，并在同一事务中扣除对应货币和库存。游戏充值福利与现金红包由管理员人工核验及交付。</p>
        </section>`}
      </div>
    </div>
    ${features.length?`<section class="shop-detail-content"><h2>商品特色</h2><ul>${features.map(x=>`<li>${safe(x)}</li>`).join("")}</ul></section>`:""}
    ${sections.map(section=>`<section class="shop-detail-content"><h2>${safe(section.title||section.heading)}</h2><p>${safe(section.body||section.content)}</p></section>`).join("")}
    ${notices.map(row=>`<section class="shop-detail-content shop-detail-notice"><h2>${safe(row.label)}</h2><p>${safe(row.text)}</p></section>`).join("")}
    ${product.short_description?`<section class="shop-detail-content"><h2>商品简介</h2><p>${safe(product.short_description)}</p></section>`:""}
    <a href="#shop/orders" class="shop-bottom-back">查看我的兑换订单 →</a>
  </section>`;
  bindShopImages(app);
  $("#shopDetailLogin")?.addEventListener("click",openAuth);
  const quantityInput=$("#shopPurchaseQuantity"),purchaseButton=$("#shopPurchaseBtn"),purchaseMessage=$("#shopPurchaseMessage"),purchaseTotal=$("#shopPurchaseTotal");
  if(quantityInput&&purchaseButton){
    const requestStorageKey=activeSession?.user?.id?`qy-shop-purchase:${activeSession.user.id}:${id}`:"";
    let pendingRequestKey=null,pendingRequestQuantity=null;
    if(requestStorageKey){
      try{
        const saved=JSON.parse(sessionStorage.getItem(requestStorageKey)||"null");
        if(saved&&typeof saved.key==="string"&&Number.isInteger(Number(saved.quantity))&&Number(saved.quantity)>=1&&Number(saved.quantity)<=99){
          pendingRequestKey=saved.key;pendingRequestQuantity=Number(saved.quantity);
          quantityInput.value=String(pendingRequestQuantity);quantityInput.disabled=true;
        }
      }catch{}
    }
    const syncPurchaseState=()=>{
      const quantity=Number(quantityInput.value),retrying=!!pendingRequestKey&&pendingRequestQuantity===quantity;
      const valid=Number.isInteger(quantity)&&quantity>=1&&quantity<=99&&(quantity<=maxQuantity||retrying);
      const total=valid?price*quantity:0;
      if(purchaseTotal)purchaseTotal.textContent=`${total.toLocaleString("zh-CN")} ${currencyLabel}`;
      const affordable=valid&&(retrying||total<=balance);
      purchaseButton.disabled=!(retrying||(baseEligible&&valid&&affordable));
      if(!valid&&maxQuantity>0)purchaseMessage.textContent=`请输入 1 至 ${maxQuantity} 之间的整数数量。`;
      else if(valid&&!affordable)purchaseMessage.textContent=`${currencyLabel}不足：本次需要 ${total.toLocaleString("zh-CN")}，当前只有 ${balance.toLocaleString("zh-CN")}。`;
      else if(retrying)purchaseMessage.textContent="正在重试上一次请求编号；若原订单已成功，系统只会返回该订单，不会重复扣对应货币。";
      else purchaseMessage.textContent=`确认后将立即生成订单并扣除相应${currencyLabel}；待处理订单可在订单记录中取消。`;
      return {quantity,total,valid:valid&&affordable};
    };
    quantityInput.addEventListener("input",syncPurchaseState);syncPurchaseState();
    if(pendingRequestKey)purchaseMessage.textContent="检测到上一次尚未确认的兑换请求。重试会使用原请求编号，不会重复扣对应货币；请勿修改兑换数量。";
    purchaseButton.addEventListener("click",async()=>{
      const current=syncPurchaseState();if(!current.valid||!activeSession?.user?.id)return;
      if(!confirm(`确认兑换「${product.name}」× ${current.quantity} 件？本次将扣除 ${current.total.toLocaleString("zh-CN")} ${currencyLabel}。`))return;
      if(!pendingRequestKey){
        pendingRequestKey=newShopRequestKey();pendingRequestQuantity=current.quantity;
        if(requestStorageKey){try{sessionStorage.setItem(requestStorageKey,JSON.stringify({key:pendingRequestKey,quantity:pendingRequestQuantity,createdAt:Date.now()}));}catch{}}
      }
      if(pendingRequestQuantity!==current.quantity){purchaseMessage.textContent="上一次兑换请求尚未确认。请先使用原数量重试，或前往订单记录核对，避免重复兑换。";return;}
      purchaseButton.disabled=true;purchaseButton.textContent="正在提交兑换…";purchaseMessage.textContent=`正在核验${currencyLabel}、等级、库存及兑换上限，请勿关闭页面。`;
      try{
        const {data:result,error:purchaseError}=await supabase.rpc("qy_shop_purchase",{
          p_product_id:id,p_quantity:current.quantity,p_request_key:pendingRequestKey,p_buyer_note:$("#shopBuyerNote")?.value.trim()||""
        });
        if(purchaseError)throw purchaseError;
        const order=Array.isArray(result)?result[0]:result;
        if(!order?.id)throw new Error("兑换请求已提交，但暂时无法读取订单编号。请先到‘我的兑换订单’核对，不要重复提交。");
        pendingRequestKey=null;pendingRequestQuantity=null;
        if(requestStorageKey){try{sessionStorage.removeItem(requestStorageKey);}catch{}}
        invalidateProfileDashboardCache();
        toast(`兑换成功，订单号 ${order.order_number||order.id}`);
        location.hash="#shop/orders";
      }catch(error){
        purchaseMessage.textContent=shopPurchaseErrorText(error);
        const message=String(error?.message||"");
        const definitive=/(积分不足|青衣币余额不足|余额不足|等级不足|库存不足|兑换上限|账号已被限制|商品当前不可兑换|商品价格尚未确定|参数无效|不能超过|兑换数量必须)/.test(message);
        if(definitive){
          pendingRequestKey=null;pendingRequestQuantity=null;
          if(requestStorageKey){try{sessionStorage.removeItem(requestStorageKey);}catch{}}
          quantityInput.disabled=false;
        }
        purchaseButton.disabled=false;purchaseButton.textContent=pendingRequestKey?"重试兑换（使用原请求编号）":"重新兑换";
      }
    });
  }
}

async function shopOrdersPage(pageNumber=1){
  const pageSize=20,page=Math.max(1,Number(pageNumber)||1),from=(page-1)*pageSize;
  app.innerHTML=`<section class="shop-page shop-orders-page"><div class="shop-detail-top"><a href="#shop" class="shop-back-link">← 返回青衣商城</a><span class="shop-eyebrow">MY REDEMPTION ORDERS</span></div><header class="shop-orders-hero"><div><span class="shop-eyebrow">QINGYI EXCHANGE STORE</span><h1>我的兑换订单</h1><p>查看兑换记录、处理状态及商品领取说明。</p></div><a href="#shop" class="shop-load-more">继续逛商城</a></header><div id="shopOrdersContent" class="shop-orders-content"><div class="shop-loading">正在读取订单…</div></div></section>`;
  const host=$("#shopOrdersContent");
  if(!activeSession?.user?.id){host.innerHTML='<div class="shop-empty-state"><strong>登录后查看兑换订单</strong><p>订单仅对下单玩家本人及管理员开放。</p><button class="shop-login-button" id="shopOrdersLogin" type="button">登录账号</button></div>';$("#shopOrdersLogin")?.addEventListener("click",openAuth);return;}
  if(!supabase){host.innerHTML='<div class="shop-empty-state"><strong>订单服务暂时不可用</strong><p>请稍后重试。</p></div>';return;}
  const {data:orders,error,count}=await supabase.from("qy_shop_orders").select("id,order_number,user_id,product_id,product_snapshot,quantity,currency_type,unit_price_points,total_points,unit_price_qingyi_coins,total_qingyi_coins,status,buyer_note,fulfillment_message,created_at,fulfilled_at,cancelled_at",{count:"exact"}).eq("user_id",activeSession.user.id).order("created_at",{ascending:false}).order("id",{ascending:false}).range(from,from+pageSize-1);
  if(error){host.innerHTML=`<div class="shop-empty-state"><strong>订单读取失败</strong><p>${safe(shopPurchaseErrorText(error))}</p><button class="shop-load-more" id="shopOrdersRetry" type="button">重新加载</button></div>`;$("#shopOrdersRetry")?.addEventListener("click",()=>shopOrdersPage(page));return;}
  const rows=orders||[];
  if(!rows.length){host.innerHTML='<div class="shop-empty-state"><strong>还没有兑换订单</strong><p>你兑换的商品会显示在这里。</p><a class="shop-load-more" href="#shop">前往青衣商城</a></div>';return;}
  host.innerHTML=`<div class="shop-orders-list">${rows.map(order=>{
    const snap=order.product_snapshot&&typeof order.product_snapshot==="object"?order.product_snapshot:{};
    const image=contentImageUrl(snap.image_url);
    const status=shopOrderStatusLabels[order.status]||order.status;
    return `<article class="shop-order-card"><div class="shop-order-main"><div class="shop-order-image">${image?`<img src="${safe(image)}" alt="${safe(snap.name||"商品")}" loading="lazy">`:'<span>青</span>'}</div><div class="shop-order-copy"><div class="shop-order-head"><strong>${safe(snap.name||"商城商品")}</strong><span class="shop-order-status ${shopOrderStatusClass(order.status)}">${safe(status)}</span></div><small>订单号：${safe(order.order_number)}</small><small>下单时间：${safe(shopOrderDate(order.created_at))}</small><small>数量：${Number(order.quantity)} 件 · 单价：${order.currency_type==="qingyi_coin"?Number(order.unit_price_qingyi_coins):Number(order.unit_price_points)} ${order.currency_type==="qingyi_coin"?"青衣币":"青衣积分"}</small><b class="shop-order-total">合计 ${Number(order.currency_type==="qingyi_coin"?order.total_qingyi_coins:order.total_points).toLocaleString("zh-CN")} ${order.currency_type==="qingyi_coin"?"青衣币":"青衣积分"}</b></div></div>${order.buyer_note?`<div class="shop-order-note"><strong>我的备注：</strong>${safe(order.buyer_note)}</div>`:""}${order.fulfillment_message?`<div class="shop-order-fulfillment"><strong>领取 / 处理说明</strong><p>${safe(order.fulfillment_message)}</p></div>`:""}<div class="shop-order-actions">${order.status==="pending"?`<button type="button" class="shop-order-cancel" data-shop-cancel-order="${Number(order.id)}" data-shop-order-page="${page}">取消订单并退回对应货币</button>`:""}${order.fulfilled_at?`<small>完成时间：${safe(shopOrderDate(order.fulfilled_at))}</small>`:""}</div></article>`;
  }).join("")}</div><div class="shop-orders-pagination"><button type="button" class="shop-load-more" id="shopOrdersPrev" ${page<=1?"disabled":""}>上一页</button><span>第 ${page} 页 · 共 ${Number(count)||0} 笔订单</span><button type="button" class="shop-load-more" id="shopOrdersNext" ${(from+pageSize)>=Number(count||0)?"disabled":""}>下一页</button></div>`;
  host.querySelectorAll("img").forEach(image=>image.addEventListener("error",()=>{const fallback=document.createElement("span");fallback.textContent="青";image.replaceWith(fallback)},{once:true}));
  $("#shopOrdersPrev")?.addEventListener("click",()=>shopOrdersPage(page-1));
  $("#shopOrdersNext")?.addEventListener("click",()=>shopOrdersPage(page+1));
  host.querySelectorAll("[data-shop-cancel-order]").forEach(button=>button.addEventListener("click",async()=>{
    const orderId=Number(button.dataset.shopCancelOrder);
    if(!confirm("确定取消这笔待处理订单吗？对应货币会原路退回，有限库存也会恢复。"))return;
    button.disabled=true;button.textContent="正在取消…";
    const {error:cancelError}=await supabase.rpc("qy_shop_cancel_order",{p_order_id:orderId});
    if(cancelError){toast(shopPurchaseErrorText(cancelError));button.disabled=false;button.textContent="取消订单并退回对应货币";return;}
    invalidateProfileDashboardCache();invalidateShopViewerCache();
    toast("订单已取消，对应货币已退回。");await shopOrdersPage(page);
  }));
}

// QingYi Game · Stage 6D player-facing campaigns and growth rewards
const shopCampaignMetricLabels={
  checkins:"活动期间每日签到次数",posts:"活动期间发布帖子数",comments:"活动期间发表评论数",
  reviews:"活动期间提交游戏测评数",fulfilled_orders:"活动期间完成兑换订单数",fulfilled_points:"活动期间已完成订单消耗积分"
};
function shopCampaignDate(value){
  if(!value)return "—";const date=new Date(value);return Number.isNaN(date.getTime())?"—":date.toLocaleString("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
}
function shopCampaignTimeState(row){
  const now=Date.now(),start=new Date(row.starts_at).getTime(),end=new Date(row.ends_at).getTime();
  if(!Number.isFinite(start)||!Number.isFinite(end))return "invalid";
  if(now<start)return "upcoming";if(now>end)return "ended";return "live";
}
async function shopCampaignsPage(){
  app.innerHTML=`<section class="shop-page shop-campaign-page">
    <div class="shop-detail-top"><a href="#shop" class="shop-back-link">← 返回青衣商城</a><span class="shop-eyebrow">QINGYI EVENTS & GROWTH</span></div>
    <header class="shop-campaign-hero"><div><span class="shop-eyebrow">LIMITED EVENTS · PLAYER GROWTH</span><h1>限时活动与成长任务</h1><p>青衣币仅通过限时活动奖励与赛季结算获得，可用于兑换游戏内充值福利或现金红包。</p><div class="shop-hero-tags"><span>限时活动</span><span>一次性奖励</span><span>进度自动核验</span></div></div><div class="shop-campaign-hero-art" aria-hidden="true">青</div></header>
    <section class="shop-campaign-viewer" id="shopCampaignViewer"><strong>正在读取玩家资格…</strong></section>
    <div class="shop-campaign-list" id="shopCampaignList"><div class="shop-loading">正在读取活动…</div></div>
    <p class="shop-stage-note">成长进度来自青衣游戏已有签到、社区、测评及已完成订单记录。奖励由 Supabase 安全事务发放，每位玩家每个成长任务仅可领取一次。</p>
  </section>`;
  const client=supabase||await ensureSupabaseReady();
  if(!client){$("#shopCampaignList").innerHTML='<div class="shop-empty-state"><strong>活动暂时无法连接</strong><p>请稍后重试。</p></div>';return;}
  try{
    const viewerPromise=shopViewerState();
    const [{data:campaigns,error:campaignError},{data:links,error:linksError}]=await Promise.all([
      supabase.from("qy_shop_campaigns").select("id,slug,title,subtitle,description,banner_url,campaign_type,metric_key,target_value,reward_points,reward_experience,reward_qingyi_coins,starts_at,ends_at,max_participants,is_featured,sort_order,content_data").eq("is_active",true).eq("is_archived",false).order("is_featured",{ascending:false}).order("sort_order",{ascending:true}).order("starts_at",{ascending:false}),
      supabase.from("qy_shop_campaign_products").select("campaign_id,product_id")
    ]);
    if(campaignError)throw campaignError;if(linksError)throw linksError;
    const rows=campaigns||[],productLinks=links||[];
    const productIds=[...new Set(productLinks.map(x=>Number(x.product_id)).filter(Number.isSafeInteger))];
    const statusPromise=activeSession?.user?.id
      ?supabase.rpc("qy_shop_get_my_campaign_status")
      :Promise.resolve({data:[],error:null});
    const productsPromise=productIds.length
      ?supabase.from("qy_shop_products").select("id,name,image_url,price_points,price_qingyi_coins,currency_type,item_group,required_level,stock_quantity").in("id",productIds).eq("is_published",true).eq("is_archived",false)
      :Promise.resolve({data:[],error:null});
    const [statusResult,productsResult,viewer]=await Promise.all([statusPromise,productsPromise,viewerPromise]);
    let statusMap=new Map(),statusWarning="";
    if(statusResult.error)statusWarning="暂时无法读取任务进度，请稍后刷新。";
    else statusMap=new Map((Array.isArray(statusResult.data)?statusResult.data:[]).map(item=>[Number(item.id),item]));
    if(productsResult.error)throw productsResult.error;
    const productMap=new Map((productsResult.data||[]).map(row=>[Number(row.id),row]));
    const viewerHost=$("#shopCampaignViewer");
    if(!viewer.signedIn)viewerHost.innerHTML='<div><strong>登录后查看成长进度</strong><small>游客可以浏览活动；登录后可查看任务进度并领取奖励。</small></div><button type="button" class="shop-login-button" id="shopCampaignLogin">登录账号</button>';
    else if(viewer.error)viewerHost.innerHTML='<div><strong>玩家资料暂时不可用</strong><small>活动仍可浏览，请稍后刷新以查看积分和等级。</small></div>';
    else viewerHost.innerHTML=`<div class="shop-campaign-player"><span class="shop-player-avatar">青</span><span><strong>${safe(viewer.displayName)}</strong><small>Lv.${viewer.level} · ${viewer.points.toLocaleString("zh-CN")} 青衣积分 · ${viewer.qingyiCoins.toLocaleString("zh-CN")} 青衣币${viewer.banned?" · 账号互动受限":""}</small></span></div>${viewer.banned?'<span class="shop-campaign-restricted">账号已受限制，暂时不能领取活动奖励</span>':'<a class="shop-profile-link" href="#shop/orders">我的兑换订单 ↗</a>'}`;
    $("#shopCampaignLogin")?.addEventListener("click",openAuth);
    const stateLabels={live:"进行中",upcoming:"即将开始",ended:"已结束",invalid:"时间未设置"};
    const campaignHtml=rows.map(row=>{
      const status=statusMap.get(Number(row.id))||null,state=shopCampaignTimeState(row),content=row.content_data&&typeof row.content_data==="object"?row.content_data:{};
      const linked=productLinks.filter(x=>Number(x.campaign_id)===Number(row.id)).map(x=>productMap.get(Number(x.product_id))).filter(Boolean);
      const stateClass=state==="live"?"is-live":state==="upcoming"?"is-upcoming":"is-ended";
      const banner=contentImageUrl(row.banner_url);
      const linkedHtml=linked.length?`<div class="shop-campaign-products">${linked.map(product=>`<a class="shop-campaign-product" href="#shop/${Number(product.id)}"><span>${safe(product.name)}</span><small>${shopProductPrice(product).toLocaleString("zh-CN")} ${shopCurrencyLabel(product)} · Lv.${Number(product.required_level)||1}</small></a>`).join("")}</div>`:"";
      if(row.campaign_type==="promotion"){
        return `<article class="shop-campaign-card shop-campaign-promo ${row.is_featured?"is-featured":""}">${banner?`<img class="shop-campaign-banner" src="${safe(banner)}" alt="${safe(row.title)}" loading="lazy">`:""}<div class="shop-campaign-card-body"><div class="shop-campaign-card-tags"><span class="shop-campaign-kind">商城专题</span><span class="shop-campaign-state ${stateClass}">${stateLabels[state]}</span>${row.is_featured?'<span class="shop-campaign-featured">精选活动</span>':""}</div><h2>${safe(row.title)}</h2>${row.subtitle?`<p class="shop-campaign-subtitle">${safe(row.subtitle)}</p>`:""}<p class="shop-campaign-description">${safe(row.description||"查看本期精选商品与活动说明。")}</p><div class="shop-campaign-period">活动时间：${safe(shopCampaignDate(row.starts_at))} – ${safe(shopCampaignDate(row.ends_at))}</div>${content.terms?`<div class="shop-campaign-terms">${safe(content.terms)}</div>`:""}${linkedHtml}</div></article>`;
      }
      const progress=Math.max(0,Number(status?.progress)||0),target=Math.max(1,Number(row.target_value)||1),percent=Math.min(100,Math.floor(progress/target*100));
      const claimed=!!status?.is_claimed,canClaim=!!status?.can_claim,full=row.max_participants!==null&&row.max_participants!==undefined&&Number(status?.claimed_count||0)>=Number(row.max_participants);
      const statusReadable=viewer.signedIn&&!viewer.error&&!statusWarning;
      const progressText=statusReadable?`${Math.min(progress,target).toLocaleString("zh-CN")} / ${target.toLocaleString("zh-CN")}`:"登录后查看";
      const taskLink={checkins:"#checkin",posts:"#profile/content/posts",comments:"#profile/content/posts",reviews:"#games",fulfilled_orders:"#shop/orders",fulfilled_points:"#shop/orders"}[row.metric_key]||"#shop";
      let claimButton;
      if(claimed)claimButton='<span class="shop-campaign-claimed">✓ 已领取</span>';
      else if(viewer.signedIn&&viewer.banned)claimButton='<span class="shop-campaign-restricted">账号已受限制，无法领取</span>';
      else if(!viewer.signedIn)claimButton='<button type="button" class="shop-campaign-progress-link" data-shop-campaign-login>登录后查看进度</button>';
      else if(viewer.error||statusWarning)claimButton='<span class="shop-campaign-restricted">进度暂时无法读取，请刷新重试</span>';
      else if(state==="upcoming")claimButton='<span class="shop-campaign-restricted">活动尚未开始</span>';
      else if(state==="ended")claimButton='<span class="shop-campaign-restricted">活动已结束</span>';
      else if(full)claimButton='<span class="shop-campaign-restricted">奖励名额已领完</span>';
      else if(canClaim)claimButton=`<button type="button" class="shop-campaign-claim" data-shop-campaign-claim="${Number(row.id)}">领取奖励</button>`;
      else claimButton=`<a class="shop-campaign-progress-link" href="${safe(taskLink)}">继续完成任务 →</a>`;
      return `<article class="shop-campaign-card shop-campaign-mission ${row.is_featured?"is-featured":""}">${banner?`<img class="shop-campaign-banner" src="${safe(banner)}" alt="${safe(row.title)}" loading="lazy">`:""}<div class="shop-campaign-card-body"><div class="shop-campaign-card-tags"><span class="shop-campaign-kind">成长任务</span><span class="shop-campaign-state ${stateClass}">${stateLabels[state]}</span>${row.is_featured?'<span class="shop-campaign-featured">精选活动</span>':""}</div><h2>${safe(row.title)}</h2>${row.subtitle?`<p class="shop-campaign-subtitle">${safe(row.subtitle)}</p>`:""}<p class="shop-campaign-description">${safe(row.description||"完成目标即可领取奖励。")}</p><div class="shop-campaign-period">活动时间：${safe(shopCampaignDate(row.starts_at))} – ${safe(shopCampaignDate(row.ends_at))}</div><div class="shop-campaign-progress-head"><strong>${safe(shopCampaignMetricLabels[row.metric_key]||"任务进度")}</strong><span>${safe(progressText)}</span></div><div class="shop-campaign-progress"><span style="width:${statusReadable?percent:0}%"></span></div><div class="shop-campaign-rewards">${Number(row.reward_points)>0?`<span>+${Number(row.reward_points).toLocaleString("zh-CN")} 青衣积分</span>`:""}${Number(row.reward_experience)>0?`<span>+${Number(row.reward_experience).toLocaleString("zh-CN")} EXP</span>`:""}${Number(row.reward_qingyi_coins)>0?`<span>+${Number(row.reward_qingyi_coins).toLocaleString("zh-CN")} 青衣币</span>`:""}${row.max_participants?`<small>限 ${Number(row.max_participants)} 人 · 已领取 ${Number(status?.claimed_count)||0}</small>`:""}</div><div class="shop-campaign-actions">${claimButton}</div>${linkedHtml}</div></article>`;
    }).join("");
    $("#shopCampaignList").innerHTML=statusWarning?`<div class="shop-campaign-warning">${safe(statusWarning)}</div>`:"";
    $("#shopCampaignList").innerHTML+=(campaignHtml||'<div class="shop-empty-state"><strong>暂时没有进行中的商城活动</strong><p>新活动开放后会在这里显示，记得回来看看。</p><a class="shop-load-more" href="#shop">返回青衣商城</a></div>');
    $("#shopCampaignList").querySelectorAll("[data-shop-campaign-login]").forEach(button=>button.addEventListener("click",openAuth));
    $("#shopCampaignList").querySelectorAll("[data-shop-campaign-claim]").forEach(button=>button.addEventListener("click",async()=>{
      const id=Number(button.dataset.shopCampaignClaim);if(!confirm("确认领取该成长任务奖励吗？每位玩家每个活动只能领取一次。"))return;
      button.disabled=true;button.textContent="正在领取…";
      const {data:result,error:claimError}=await supabase.rpc("qy_shop_claim_campaign",{p_campaign_id:id});
      if(claimError){toast(shopPurchaseErrorText(claimError));button.disabled=false;button.textContent="领取成长奖励";return;}
      const awarded=[];if(Number(result?.reward_points)>0)awarded.push(`+${Number(result.reward_points).toLocaleString("zh-CN")} 青衣积分`);if(Number(result?.reward_experience)>0)awarded.push(`+${Number(result.reward_experience).toLocaleString("zh-CN")} EXP`);if(Number(result?.reward_qingyi_coins)>0)awarded.push(`+${Number(result.reward_qingyi_coins).toLocaleString("zh-CN")} 青衣币`);
      invalidateProfileDashboardCache();invalidateShopViewerCache();
      toast(`奖励领取成功：${awarded.join(" · ")||"已完成"}`);refreshNotificationBadge();await shopCampaignsPage();
    }));
  }catch(error){$("#shopCampaignList").innerHTML=`<div class="shop-empty-state"><strong>活动读取失败</strong><p>${safe(adminErrorText(error))}</p><button class="shop-load-more" id="shopCampaignRetry" type="button">重试</button></div>`;$("#shopCampaignRetry")?.addEventListener("click",shopCampaignsPage);}
}


// QingYi Game · Stage 6A shop catalog administration
async function adminLoadShopCatalog(){
  const [{data:products,error:productError},{data:categories,error:categoryError}]=await Promise.all([
    supabase.from("qy_shop_products").select("id,category_id,sku,name,subtitle,short_description,description,product_type,item_group,currency_type,image_url,price_points,price_qingyi_coins,is_price_pending,required_level,stock_quantity,purchase_limit_per_user,is_featured,is_published,is_archived,sort_order,content_data,updated_at").order("sort_order",{ascending:true}).order("id",{ascending:false}),
    supabase.from("qy_shop_categories").select("id,slug,name,description,icon,sort_order,is_active,updated_at").order("sort_order",{ascending:true}).order("id",{ascending:true})
  ]);
  if(productError)throw productError;if(categoryError)throw categoryError;
  adminCache.shopProducts=products||[];adminCache.shopCategories=categories||[];
  return {products:adminCache.shopProducts,categories:adminCache.shopCategories};
}
async function adminShopPage(section="overview"){
  if(section==="products"){await adminShopProductsPage();return}
  if(section==="categories"){await adminShopCategoriesPage();return}
  if(section==="orders"){await adminShopOrdersPage();return}
  if(section==="campaigns"){await adminShopCampaignsPage();return}
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("青衣商城管理","维护商品、分类、限时活动、成长任务及兑换订单。玩家兑换由数据库安全事务完成。")}<div class="admin-source-banner"><span class="admin-source-dot"></span><div><strong>商品数据源：Supabase</strong><p>商品、活动与领取记录由数据库保存，管理员负责运营配置，玩家进度由现有行为记录自动核验。</p></div></div><div class="admin-module-grid admin-shop-module-grid"><a href="#admin/shop/products"><strong>商品管理</strong><span>新增商品、定价、等级门槛、库存设定、封面及发布状态。</span><b>管理商品 →</b></a><a href="#admin/shop/categories"><strong>商品分类</strong><span>管理分类名称、说明、图标、排序及启用状态。</span><b>管理分类 →</b></a><a href="#admin/shop/campaigns"><strong>活动与成长任务</strong><span>设置限时专题、任务目标、积分/经验/青衣币奖励及活动名额。</span><b>管理活动 →</b></a><a href="#admin/shop/orders"><strong>兑换订单</strong><span>查看玩家订单、处理交付、取消订单并安全退回对应货币。</span><b>管理订单 →</b></a></div><div class="admin-shop-scope-note"><strong>6C / 6D 运营说明</strong><p>商品兑换由数据库原子事务结算。活动奖励根据活动期间的真实行为进度核验；专题活动只关联展示商品，不自动改变商品售价。</p></div><div class="admin-crud-card"><div class="admin-section-heading"><div><h2>商城目录概览</h2><p>读取商品、分类及活动数量。</p></div><button class="admin-small-btn" id="adminShopRefresh" type="button">刷新</button></div><div class="admin-shop-kpis" id="adminShopKpis"><div class="admin-shop-kpi-skeleton">正在读取…</div></div></div></section>`;
  try{
    const [{products,categories},{data:campaigns,error:campaignError}]=await Promise.all([adminLoadShopCatalog(),supabase.from("qy_shop_campaigns").select("id,is_active,is_archived")]);
    if(campaignError)throw campaignError;
    const active=products.filter(x=>x.is_published&&!x.is_archived).length;
    const drafts=products.filter(x=>!x.is_published&&!x.is_archived).length;
    const archived=products.filter(x=>x.is_archived).length;
    const kpis=[[products.length,"商品总数"],[active,"已发布商品"],[drafts,"草稿商品"],[archived,"已归档商品"],[categories.length,"分类总数"],[categories.filter(x=>x.is_active).length,"启用分类"],[(campaigns||[]).filter(x=>x.is_active&&!x.is_archived).length,"启用活动"]];
    $("#adminShopKpis").innerHTML=kpis.map(([value,label])=>`<div class="admin-shop-kpi"><strong>${Number(value).toLocaleString("zh-CN")}</strong><span>${safe(label)}</span></div>`).join("");
    $("#adminShopRefresh")?.addEventListener("click",()=>adminShopPage("overview"));
  }catch(error){$("#adminShopKpis").innerHTML=`<div class="admin-table-error">${safe(adminErrorText(error))}</div>`}
}
async function adminShopOrdersPage(){
  const pageSize=50;let currentPage=0;
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("商城兑换订单","查看玩家兑换记录、处理交付或取消订单。取消待处理/处理中的订单会在同一数据库事务中退回对应货币并恢复有限库存。")}
    <div class="admin-shop-subnav"><a href="#admin/shop" class="admin-back">商城总览</a><a href="#admin/shop/products" class="admin-back">商品管理</a><a href="#admin/shop/categories" class="admin-back">商品分类</a><a href="#admin/shop/campaigns" class="admin-back">活动与任务</a></div>
    <div class="admin-crud-toolbar admin-shop-order-filters"><label class="admin-search-field"><span>订单号 / 玩家 UID</span><input id="adminShopOrderSearch" type="search" placeholder="QY20261130-… 或 UUID"></label><select id="adminShopOrderStatus" class="admin-toolbar-select"><option value="">全部状态</option><option value="pending">待处理</option><option value="processing">处理中</option><option value="fulfilled">已完成</option><option value="cancelled">已取消</option></select><button class="primary" id="adminShopOrderSearchBtn" type="button">查询订单</button><button class="admin-small-btn" id="adminShopOrderReset" type="button">重置</button></div>
    <div class="admin-crud-card"><div class="admin-section-heading"><div><h2>玩家兑换订单</h2><p id="adminShopOrderCount">正在读取订单…</p></div><span class="admin-audit-page-label" id="adminShopOrderPageLabel"></span></div><div class="admin-table-wrap"><table class="admin-data-table admin-shop-orders-table"><thead><tr><th>订单</th><th>玩家</th><th>商品</th><th>数量 / 支付货币</th><th>状态</th><th>时间</th><th>操作</th></tr></thead><tbody id="adminShopOrderRows"><tr><td colspan="7">正在读取订单…</td></tr></tbody></table></div><div class="admin-pagination" id="adminShopOrderPagination"></div><p class="admin-inline-note">兑换订单由数据库安全 RPC 处理。后台不能直接修改订单余额或库存；取消订单会自动退回对应货币、恢复有限库存并写入管理日志。</p></div></section>`;
  const body=$("#adminShopOrderRows");
  const load=async(nextPage=currentPage)=>{
    currentPage=Math.max(0,nextPage);body.innerHTML='<tr><td colspan="7">正在读取订单…</td></tr>';
    try{
      const search=$("#adminShopOrderSearch").value.trim(),status=$("#adminShopOrderStatus").value;
      let query=supabase.from("qy_shop_orders").select("id,order_number,user_id,product_id,product_snapshot,quantity,currency_type,unit_price_points,total_points,unit_price_qingyi_coins,total_qingyi_coins,status,buyer_note,fulfillment_message,created_at,fulfilled_at,cancelled_at",{count:"exact"}).order("created_at",{ascending:false}).order("id",{ascending:false});
      if(status)query=query.eq("status",status);
      if(search){
        if(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(search))query=query.eq("user_id",search);
        else query=query.ilike("order_number",`%${search.replace(/[%_]/g,"\\$&")}%`);
      }
      const {data:rows,error,count}=await query.range(currentPage*pageSize,currentPage*pageSize+pageSize-1);
      if(error)throw error;
      const orders=rows||[];
      body.innerHTML=orders.map(order=>{
        const snapshot=order.product_snapshot&&typeof order.product_snapshot==="object"?order.product_snapshot:{};
        const statusLabel=shopOrderStatusLabels[order.status]||order.status;
        const actions=order.status==="pending"?`<button type="button" class="admin-small-btn" data-shop-order-action="processing" data-shop-order-id="${Number(order.id)}">开始处理</button><button type="button" class="admin-small-btn" data-shop-order-action="fulfilled" data-shop-order-id="${Number(order.id)}">标记完成</button><button type="button" class="admin-small-btn is-danger" data-shop-order-action="cancelled" data-shop-order-id="${Number(order.id)}">取消并退款</button>`:order.status==="processing"?`<button type="button" class="admin-small-btn" data-shop-order-action="fulfilled" data-shop-order-id="${Number(order.id)}">标记完成</button><button type="button" class="admin-small-btn is-danger" data-shop-order-action="cancelled" data-shop-order-id="${Number(order.id)}">取消并退款</button>`:'<span class="admin-cell-sub">已结束</span>';
        return `<tr><td><strong>${safe(order.order_number)}</strong><small class="admin-cell-sub">#${Number(order.id)}</small>${order.buyer_note?`<small class="admin-cell-sub admin-order-buyer-note">备注：${safe(order.buyer_note)}</small>`:""}</td><td><strong>${safe(`玩家 ${String(order.user_id||"").slice(0,8)}`)}</strong><small class="admin-cell-sub">${safe(order.user_id)}</small></td><td><strong>${safe(snapshot.name||"商城商品")}</strong><small class="admin-cell-sub">${safe(snapshot.sku||snapshot.product_type||"")}</small></td><td>${Number(order.quantity)} 件<small class="admin-cell-sub">${Number(order.currency_type==="qingyi_coin"?order.total_qingyi_coins:order.total_points).toLocaleString("zh-CN")} ${order.currency_type==="qingyi_coin"?"青衣币":"青衣积分"}</small></td><td><span class="shop-order-status ${shopOrderStatusClass(order.status)}">${safe(statusLabel)}</span></td><td>${safe(shopOrderDate(order.created_at))}</td><td><div class="admin-row-actions">${actions}</div></td></tr>`;
      }).join("")||'<tr><td colspan="7" class="admin-table-empty">没有找到符合条件的订单。</td></tr>';
      const total=Number(count)||0,totalPages=Math.max(1,Math.ceil(total/pageSize));
      $("#adminShopOrderCount").textContent=`共 ${total.toLocaleString("zh-CN")} 笔订单`;
      $("#adminShopOrderPageLabel").textContent=`第 ${currentPage+1} / ${totalPages} 页`;
      $("#adminShopOrderPagination").innerHTML=`<button class="admin-small-btn" id="adminShopOrderPrev" type="button" ${currentPage<=0?"disabled":""}>← 上一页</button><span>显示 ${total?currentPage*pageSize+1:0}–${Math.min((currentPage+1)*pageSize,total)} 条</span><button class="admin-small-btn" id="adminShopOrderNext" type="button" ${(currentPage+1)>=totalPages?"disabled":""}>下一页 →</button>`;
      $("#adminShopOrderPrev")?.addEventListener("click",()=>load(currentPage-1));
      $("#adminShopOrderNext")?.addEventListener("click",()=>load(currentPage+1));
      body.querySelectorAll("[data-shop-order-action]").forEach(button=>button.addEventListener("click",async()=>{
        const orderId=Number(button.dataset.shopOrderId),nextStatus=button.dataset.shopOrderAction;
        let message="";
        if(nextStatus==="fulfilled"){
          message=prompt("填写交付给玩家的领取说明或数字兑换资料（最多2000字）：","");
          if(message===null)return;
        }else if(nextStatus==="processing"){
          if(!confirm("确认将此订单标记为处理中？"))return;
        }else{
          message=prompt("填写取消原因（选填；对应货币将自动退回，有限库存将恢复）：","订单已由管理员取消，对应货币已退回。");
          if(message===null)return;
          if(!confirm("确定取消此订单并退回玩家对应货币吗？"))return;
        }
        button.disabled=true;button.textContent="处理中…";
        const {error:statusError}=await supabase.rpc("qy_admin_set_shop_order_status",{p_order_id:orderId,p_status:nextStatus,p_fulfillment_message:message});
        if(statusError){toast(adminErrorText(statusError));button.disabled=false;button.textContent=nextStatus==="fulfilled"?"标记完成":nextStatus==="processing"?"开始处理":"取消并退款";return;}
        toast(nextStatus==="fulfilled"?"订单已标记完成，交付说明已发送给玩家。":nextStatus==="processing"?"订单已进入处理中。":"订单已取消，对应货币已退回并恢复有限库存。");
        await load(currentPage);
      }));
    }catch(error){body.innerHTML=`<tr><td colspan="7" class="admin-table-error">${safe(adminErrorText(error))}</td></tr>`;$("#adminShopOrderCount").textContent="订单读取失败";$("#adminShopOrderPagination").innerHTML="";}
  };
  $("#adminShopOrderSearchBtn").addEventListener("click",()=>load(0));
  $("#adminShopOrderReset").addEventListener("click",()=>{$("#adminShopOrderSearch").value="";$("#adminShopOrderStatus").value="";load(0)});
  $("#adminShopOrderStatus").addEventListener("change",()=>load(0));
  $("#adminShopOrderSearch").addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();load(0)}});
  await load(currentPage);
}

async function adminShopProductsPage(){
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("商城商品管理","设置商品价格、玩家等级门槛、库存及公开资料。新商品默认保存为草稿，不会立即出现在玩家商城。")}<div class="admin-shop-subnav"><a href="#admin/shop" class="admin-back">商城总览</a><a href="#admin/shop/categories" class="admin-back">商品分类</a><a href="#admin/shop/campaigns" class="admin-back">活动与任务</a><a href="#admin/shop/orders" class="admin-back">兑换订单</a></div><div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索商品</span><input id="adminShopProductSearch" type="search" placeholder="商品名称、SKU 或简介"></label><select id="adminShopProductCategory" class="admin-toolbar-select"><option value="">全部分类</option></select><select id="adminShopProductStatus" class="admin-toolbar-select"><option value="">全部状态</option><option value="published">已发布</option><option value="draft">草稿</option><option value="archived">已归档</option></select><button class="primary" id="adminShopNewProduct" type="button">＋ 新增商品</button></div><div class="admin-crud-card"><div class="admin-table-wrap"><table class="admin-data-table admin-shop-product-table"><thead><tr><th>商品</th><th>分类 / 类型</th><th>兑换价格</th><th>等级要求</th><th>库存</th><th>状态</th><th>操作</th></tr></thead><tbody id="adminShopProductRows"><tr><td colspan="7">正在读取商品…</td></tr></tbody></table></div></div><div class="admin-crud-form-host" id="adminShopProductFormHost"></div></section>`;
  try{
    const {products,categories}=await adminLoadShopCatalog();
    const catMap=new Map(categories.map(x=>[Number(x.id),x.name]));
    $("#adminShopProductCategory").innerHTML='<option value="">全部分类</option>'+categories.map(x=>`<option value="${x.id}">${safe(x.name)}</option>`).join("");
    const tbody=$("#adminShopProductRows");
    const paint=()=>{
      const q=$("#adminShopProductSearch").value.trim().toLowerCase(),category=$("#adminShopProductCategory").value,status=$("#adminShopProductStatus").value;
      const rows=products.filter(row=>{
        const matches=`${row.name} ${row.sku||""} ${row.short_description||""} ${row.description||""}`.toLowerCase().includes(q);
        const catMatch=!category||String(row.category_id||"")===category;
        const state=row.is_archived?"archived":row.is_published?"published":"draft";
        return matches&&catMatch&&(!status||state===status);
      });
      tbody.innerHTML=rows.map(row=>`<tr><td><div class="admin-game-cell">${row.image_url?`<img src="${safe(row.image_url)}" alt="" loading="lazy">`:'<span class="admin-table-thumb">礼</span>'}<span><strong>${safe(row.name)}</strong><small>${safe(row.sku||`商品 #${row.id}`)}</small></span></div></td><td><div class="admin-primary-cell"><strong>${safe(catMap.get(Number(row.category_id))||"未分类")}</strong><small>${safe(shopProductGroupLabel(row.item_group))} · ${safe(({digital:"虚拟商品",physical:"实物商品",service:"服务",voucher:"兑换券"})[row.product_type]||row.product_type)}</small></div></td><td><strong class="admin-code-text">${row.is_price_pending?"待定 · 敬请期待":`${shopProductPrice(row).toLocaleString("zh-CN")} ${shopCurrencyLabel(row)}`}</strong></td><td>Lv.${Number(row.required_level)||1}</td><td>${row.stock_quantity===null?"不限库存":Number(row.stock_quantity)===0?'<span class="admin-status-pill is-off">无库存</span>':Number(row.stock_quantity).toLocaleString("zh-CN")}</td><td><span class="admin-status-pill ${row.is_archived||!row.is_published?"is-off":"is-live"}">${row.is_archived?"已归档":row.is_published?"已发布":"草稿"}</span>${row.is_featured?'<br><span class="admin-status-pill is-featured">精选</span>':""}</td><td><div class="admin-row-actions"><button type="button" class="admin-small-btn" data-admin-edit-shop-product="${row.id}">编辑</button>${row.is_archived?`<button type="button" class="admin-small-btn" data-admin-restore-shop-product="${row.id}">恢复</button>`:`<button type="button" class="admin-small-btn" data-admin-toggle-shop-product="${row.id}">${row.is_published?"下架":"发布"}</button><button type="button" class="admin-small-btn is-danger" data-admin-archive-shop-product="${row.id}">归档</button>`}</div></td></tr>`).join("")||'<tr><td colspan="7" class="admin-table-empty">没有找到商品。可以新增商品，或调整搜索和筛选条件。</td></tr>';
    };
    paint();$("#adminShopProductSearch")?.addEventListener("input",paint);$("#adminShopProductCategory")?.addEventListener("change",paint);$("#adminShopProductStatus")?.addEventListener("change",paint);
    $("#adminShopNewProduct")?.addEventListener("click",()=>adminShopProductEditor(null));
    tbody.addEventListener("click",async event=>{
      const edit=event.target.closest("[data-admin-edit-shop-product]"),toggle=event.target.closest("[data-admin-toggle-shop-product]"),archive=event.target.closest("[data-admin-archive-shop-product]"),restore=event.target.closest("[data-admin-restore-shop-product]");
      if(edit)adminShopProductEditor(Number(edit.dataset.adminEditShopProduct));
      else if(toggle)await adminToggleShopProduct(Number(toggle.dataset.adminToggleShopProduct));
      else if(archive)await adminArchiveShopProduct(Number(archive.dataset.adminArchiveShopProduct));
      else if(restore)await adminRestoreShopProduct(Number(restore.dataset.adminRestoreShopProduct));
    });
  }catch(error){$("#adminShopProductRows").innerHTML=`<tr><td colspan="7" class="admin-table-error">${safe(adminErrorText(error))}</td></tr>`}
}
function adminShopProductEditor(productId){
  const row=productId?adminCache.shopProducts.find(x=>Number(x.id)===Number(productId)):null;if(productId&&!row){toast("找不到这件商品。");return}
  const host=$("#adminShopProductFormHost");if(!host)return;
  const categories=adminCache.shopCategories||[],extra=row?.content_data&&typeof row.content_data==="object"?row.content_data:{};
  host.innerHTML=`<section class="admin-crud-card admin-editor-card"><div class="admin-section-heading"><div><h2>${row?"编辑商品":"新增商城商品"}</h2><p>头像框、徽章、聊天框等装饰品仅使用青衣积分；游戏内充值福利和现金红包仅使用青衣币。</p></div><button type="button" class="admin-small-btn" id="adminShopCloseProduct">关闭</button></div><form id="adminShopProductForm" class="admin-data-form"><div class="admin-form-grid">
    ${adminHtmlField("商品名称","name",row?.name||"","text",'required maxlength="160"')}${adminHtmlField("SKU（可选，唯一）","sku",row?.sku||"","text",'maxlength="80" placeholder="例如 QY-GIFT-001"')}
    <label class="admin-form-field"><span>商品分类</span><select name="category_id"><option value="">未分类</option>${categories.map(x=>`<option value="${x.id}" ${Number(row?.category_id)===Number(x.id)?"selected":""} ${!x.is_active?"disabled":""}>${safe(x.name)}${x.is_active?"":"（已停用）"}</option>`).join("")}</select></label>
    <label class="admin-form-field"><span>商品类型</span><select name="product_type"><option value="digital" ${!row||row.product_type==="digital"?"selected":""}>虚拟商品</option><option value="physical" ${row?.product_type==="physical"?"selected":""}>实物商品</option><option value="service" ${row?.product_type==="service"?"selected":""}>服务</option><option value="voucher" ${row?.product_type==="voucher"?"selected":""}>兑换券</option></select></label>
    <label class="admin-form-field"><span>商品用途（决定可用货币）</span><select name="item_group"><option value="cosmetic" ${!row||row.item_group==="cosmetic"?"selected":""}>装饰外观（头像框 / 徽章 / 聊天框）— 青衣积分</option><option value="game_topup" ${row?.item_group==="game_topup"?"selected":""}>游戏内充值福利 — 青衣币</option><option value="cash_redemption" ${row?.item_group==="cash_redemption"?"selected":""}>现金红包 — 青衣币</option></select></label>
    <label class="admin-form-field"><span>价格状态</span><select name="price_mode"><option value="fixed" ${!row?.is_price_pending?"selected":""}>已确定价格</option><option value="pending" ${row?.is_price_pending?"selected":""}>待定 · 敬请期待</option></select></label>
    <div id="shopPointsPriceField">${adminHtmlField("所需青衣积分","price_points",row?.price_points??0,"number",'min="0" step="1"')}</div><div id="shopCoinsPriceField">${adminHtmlField("所需青衣币","price_qingyi_coins",row?.price_qingyi_coins??0,"number",'min="1" step="1"')}</div>${adminHtmlField("最低玩家等级","required_level",row?.required_level??1,"number",'required min="1" step="1"')}${adminHtmlField("库存数量（留空表示不限）","stock_quantity",row?.stock_quantity??"","number",'min="0" step="1" placeholder="留空 = 不限库存"')}${adminHtmlField("每位玩家累计兑换上限（0不限）","purchase_limit_per_user",row?.purchase_limit_per_user??0,"number",'min="0" step="1"')}${adminHtmlField("排序值","sort_order",row?.sort_order??0,"number",'step="1"')}${adminHtmlField("商品图片地址","image_url",row?.image_url||"","text",'placeholder="images/… 或 https://…"')}
  </div><label class="admin-form-field admin-file-field"><span>上传商品图片（JPG / PNG / WEBP / GIF，最大 10 MB）</span><input name="image_file" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>
  ${adminHtmlField("副标题","subtitle",row?.subtitle||"","text",'maxlength="160"')}${adminHtmlTextarea("简短介绍","short_description",row?.short_description||"",'rows="2" maxlength="240"')}${adminHtmlTextarea("商品详细说明","description",row?.description||"",'rows="5"')}${adminHtmlTextarea("公开扩展资料 JSON","content_data",JSON.stringify(extra,null,2),'rows="5" spellcheck="false"')}
  <p class="admin-inline-note">公开扩展资料会随商品展示。请勿在此填写仅应在成功兑换后提供的私密兑换码、领取密钥或个人资料。</p>
  <div class="admin-form-checks">${adminCheck("设为商城精选商品","is_featured",!!row?.is_featured)}${adminCheck("发布到玩家商城","is_published",!!row?.is_published&&!row?.is_archived)}</div>
  <div class="admin-form-actions"><button class="primary" type="submit">保存商品</button><button class="admin-small-btn" type="button" id="adminShopCancelProduct">取消</button></div><p class="admin-form-message" data-admin-form-message role="status" aria-live="polite"></p></form></section>`;
  const form=$("#adminShopProductForm"),close=()=>{host.innerHTML=""};$("#adminShopCloseProduct").onclick=close;$("#adminShopCancelProduct").onclick=close;
  const priceMode=form.elements.price_mode,itemGroup=form.elements.item_group,pointsInput=form.elements.price_points,coinsInput=form.elements.price_qingyi_coins;
  const syncPriceMode=()=>{
    const pending=priceMode.value==="pending",cosmetic=itemGroup.value==="cosmetic";
    pointsInput.disabled=pending||!cosmetic;pointsInput.required=!pending&&cosmetic;
    coinsInput.disabled=pending||cosmetic;coinsInput.required=!pending&&!cosmetic;
    $("#shopPointsPriceField").hidden=!cosmetic;$("#shopCoinsPriceField").hidden=cosmetic;
  };
  priceMode.addEventListener("change",syncPriceMode);itemGroup.addEventListener("change",syncPriceMode);syncPriceMode();
  form.addEventListener("submit",async event=>{
    event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;
    try{
      const name=form.elements.name.value.trim(),sku=form.elements.sku.value.trim()||null;
      const pricePending=priceMode.value==="pending",itemGroupValue=itemGroup.value,currencyType=itemGroupValue==="cosmetic"?"points":"qingyi_coin";
      const pointsPrice=pricePending?Math.max(0,Number(row?.price_points)||0):Number(form.elements.price_points.value),coinPrice=pricePending?Math.max(0,Number(row?.price_qingyi_coins)||0):Number(form.elements.price_qingyi_coins.value),requiredLevel=Number(form.elements.required_level.value),stockRaw=form.elements.stock_quantity.value.trim(),limit=Number(form.elements.purchase_limit_per_user.value),sort=Number(form.elements.sort_order.value)||0;
      if(!name)throw new Error("请填写商品名称。");
      if(!pricePending&&currencyType==="points"&&(!Number.isSafeInteger(pointsPrice)||pointsPrice<0))throw new Error("装饰商品的青衣积分价格必须为非负整数。");
      if(!pricePending&&currencyType==="qingyi_coin"&&(!Number.isSafeInteger(coinPrice)||coinPrice<1))throw new Error("游戏充值福利或现金红包的青衣币价格必须为正整数。");
      if(!Number.isSafeInteger(requiredLevel)||requiredLevel<1)throw new Error("最低等级必须是大于等于1的整数。");
      if(stockRaw!==""&&(!Number.isSafeInteger(Number(stockRaw))||Number(stockRaw)<0))throw new Error("库存必须是非负整数，留空表示不限库存。");
      if(!Number.isSafeInteger(limit)||limit<0)throw new Error("每位玩家兑换上限必须为非负整数。");
      const imageFile=form.elements.image_file.files[0];let imageUrl=form.elements.image_url.value.trim();
      if(imageFile)imageUrl=await adminUploadImage(imageFile,"shop/products");
      if(imageUrl&&!contentImageUrl(imageUrl))throw new Error("商品图片地址必须是 images/ 下的项目图片路径或有效 HTTP(S) 地址。");
      const contentData=adminJsonObject(form.elements.content_data.value,"商品公开扩展资料");
      const categoryRaw=form.elements.category_id.value;
      const payload={category_id:categoryRaw?Number(categoryRaw):null,sku,name,subtitle:form.elements.subtitle.value.trim(),short_description:form.elements.short_description.value.trim(),description:form.elements.description.value.trim(),product_type:form.elements.product_type.value,item_group:itemGroupValue,currency_type:currencyType,image_url:imageUrl,price_points:currencyType==="points"?pointsPrice:0,price_qingyi_coins:currencyType==="qingyi_coin"?coinPrice:0,is_price_pending:pricePending,required_level:requiredLevel,stock_quantity:stockRaw===""?null:Number(stockRaw),purchase_limit_per_user:limit,is_featured:form.elements.is_featured.checked,is_published:row?.is_archived?false:form.elements.is_published.checked,is_archived:!!row?.is_archived,sort_order:sort,content_data:contentData,updated_by:activeSession.user.id};
      if(!row)payload.created_by=activeSession.user.id;
      const result=row?await supabase.from("qy_shop_products").update(payload).eq("id",row.id):await supabase.from("qy_shop_products").insert(payload);
      if(result.error)throw result.error;
      invalidateShopCatalogCache();
      toast(row?"商品资料已更新。":"商品已新增。新商品默认为未发布状态，请检查后发布。");await adminShopProductsPage();
    }catch(error){adminSetMessage(form,adminErrorText(error),true);submit.disabled=false;return}submit.disabled=false;
  });host.scrollIntoView({behavior:"smooth",block:"start"});
}
async function adminToggleShopProduct(id){
  const row=adminCache.shopProducts.find(x=>Number(x.id)===Number(id));if(!row)return;
  if(row.is_archived){toast("已归档商品不能直接发布，请先恢复商品。");return}
  const next=!row.is_published;if(next&&!confirm(`确定发布「${row.name}」到玩家商城吗？请确认价格、等级和库存资料。`))return;
  const {error}=await supabase.from("qy_shop_products").update({is_published:next,updated_by:activeSession.user.id}).eq("id",id);
  if(error){toast(adminErrorText(error));return}invalidateShopCatalogCache();toast(next?"商品已发布。":"商品已下架。");await adminShopProductsPage();
}
async function adminArchiveShopProduct(id){
  const row=adminCache.shopProducts.find(x=>Number(x.id)===Number(id));if(!row||!confirm(`确定归档「${row.name}」吗？归档商品不会出现在玩家商城，历史订单阶段会保留该商品资料。`))return;
  const {error}=await supabase.from("qy_shop_products").update({is_published:false,is_archived:true,updated_by:activeSession.user.id}).eq("id",id);
  if(error){toast(adminErrorText(error));return}invalidateShopCatalogCache();toast("商品已归档，原资料保留。");await adminShopProductsPage();
}
async function adminRestoreShopProduct(id){
  const row=adminCache.shopProducts.find(x=>Number(x.id)===Number(id));if(!row)return;
  const {error}=await supabase.from("qy_shop_products").update({is_archived:false,is_published:false,updated_by:activeSession.user.id}).eq("id",id);
  if(error){toast(adminErrorText(error));return}invalidateShopCatalogCache();toast("商品已恢复为草稿，请检查后重新发布。");await adminShopProductsPage();
}
// QingYi Game · Stage 6D admin campaign management
const adminCampaignMetricLabels={checkins:"签到次数",posts:"发布帖子数",comments:"发表评论数",reviews:"游戏测评数",fulfilled_orders:"完成兑换订单数",fulfilled_points:"完成订单消耗积分"};
function adminCampaignState(row){
  if(row.is_archived)return {label:"已归档",cls:"is-off"};
  if(!row.is_active)return {label:"草稿 / 已停用",cls:"is-off"};
  const now=Date.now(),start=new Date(row.starts_at).getTime(),end=new Date(row.ends_at).getTime();
  if(now<start)return {label:"即将开始",cls:"is-featured"};if(now>end)return {label:"已结束",cls:"is-off"};return {label:"进行中",cls:"is-live"};
}
async function adminShopCampaignsPage(){
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("商城活动与成长任务","创建限时商城专题和成长任务。任务奖励只在玩家满足活动期间的真实行为目标后，通过安全 RPC 领取一次。")}
    <div class="admin-shop-subnav"><a href="#admin/shop" class="admin-back">商城总览</a><a href="#admin/shop/products" class="admin-back">商品管理</a><a href="#admin/shop/categories" class="admin-back">商品分类</a><a href="#admin/shop/campaigns" class="admin-back">活动与任务</a><a href="#admin/shop/orders" class="admin-back">兑换订单</a></div>
    <div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索活动</span><input id="adminShopCampaignSearch" type="search" placeholder="活动标题或标识"></label><select id="adminShopCampaignFilter" class="admin-toolbar-select"><option value="">全部类型</option><option value="promotion">商城专题</option><option value="mission">成长任务</option></select><button class="primary" id="adminShopNewCampaign" type="button">＋ 新增活动</button></div>
    <div class="admin-crud-card"><div class="admin-section-heading"><div><h2>活动列表</h2><p id="adminShopCampaignCount">正在读取活动…</p></div></div><div class="admin-table-wrap"><table class="admin-data-table admin-campaign-table"><thead><tr><th>活动</th><th>类型 / 目标</th><th>奖励</th><th>活动时间</th><th>领取限制</th><th>状态</th><th>操作</th></tr></thead><tbody id="adminShopCampaignRows"><tr><td colspan="7">正在读取活动…</td></tr></tbody></table></div></div>
    <div class="admin-crud-form-host" id="adminShopCampaignFormHost"></div>
    <p class="admin-inline-note">商城专题只负责展示活动说明及关联商品，不自动修改商品售价。成长任务的进度由数据库根据现有签到、帖子、评论、测评及已完成订单记录核验；活动奖励不能由玩家自行填写或直接写入积分余额。</p>
  </section>`;
  const body=$("#adminShopCampaignRows");let campaigns=[],links=[],products=[];
  try{
    const [{data:campaignRows,error:campaignError},{data:linkRows,error:linkError},catalog]=await Promise.all([
      supabase.from("qy_shop_campaigns").select("id,slug,title,subtitle,campaign_type,metric_key,target_value,reward_points,reward_experience,reward_qingyi_coins,starts_at,ends_at,max_participants,is_active,is_archived,is_featured,sort_order,updated_at").order("sort_order",{ascending:true}).order("starts_at",{ascending:false}),
      supabase.from("qy_shop_campaign_products").select("campaign_id,product_id"),
      adminLoadShopCatalog()
    ]);
    if(campaignError)throw campaignError;if(linkError)throw linkError;
    campaigns=campaignRows||[];links=linkRows||[];products=(catalog.products||[]).filter(x=>!x.is_archived);
    const paint=()=>{
      const q=$("#adminShopCampaignSearch").value.trim().toLowerCase(),type=$("#adminShopCampaignFilter").value;
      const filtered=campaigns.filter(row=>(!type||row.campaign_type===type)&&`${row.title} ${row.slug} ${row.subtitle||""}`.toLowerCase().includes(q));
      body.innerHTML=filtered.map(row=>{
        const state=adminCampaignState(row),productCount=links.filter(x=>Number(x.campaign_id)===Number(row.id)).length;
        const target=row.campaign_type==="mission"?`${safe(adminCampaignMetricLabels[row.metric_key]||row.metric_key)} · ${Number(row.target_value).toLocaleString("zh-CN")}`:`关联商品 ${productCount} 件`;
        const rewards=row.campaign_type==="mission"?[Number(row.reward_points)>0?`${Number(row.reward_points).toLocaleString("zh-CN")} 积分`:"",Number(row.reward_experience)>0?`${Number(row.reward_experience).toLocaleString("zh-CN")} EXP`:"",Number(row.reward_qingyi_coins)>0?`${Number(row.reward_qingyi_coins).toLocaleString("zh-CN")} 青衣币`:""].filter(Boolean).join(" + "):"专题展示";
        return `<tr><td><div class="admin-primary-cell"><strong>${safe(row.title)}</strong><small>${safe(row.slug)}</small>${row.is_featured?'<span class="admin-status-pill is-featured">精选</span>':""}</div></td><td><strong>${row.campaign_type==="mission"?"成长任务":"商城专题"}</strong><small class="admin-cell-sub">${target}</small></td><td>${safe(rewards||"—")}</td><td><small>${safe(shopCampaignDate(row.starts_at))}</small><small class="admin-cell-sub">至 ${safe(shopCampaignDate(row.ends_at))}</small></td><td>${row.max_participants?`最多 ${Number(row.max_participants)} 人`:`不限人数`}</td><td><span class="admin-status-pill ${state.cls}">${state.label}</span></td><td><div class="admin-row-actions"><button type="button" class="admin-small-btn" data-admin-edit-campaign="${Number(row.id)}">编辑</button>${row.is_archived?`<button type="button" class="admin-small-btn" data-admin-restore-campaign="${Number(row.id)}">恢复</button>`:`<button type="button" class="admin-small-btn" data-admin-toggle-campaign="${Number(row.id)}" data-active="${row.is_active}">${row.is_active?"停用":"启用"}</button><button type="button" class="admin-small-btn is-danger" data-admin-archive-campaign="${Number(row.id)}">归档</button>`}</div></td></tr>`;
      }).join("")||'<tr><td colspan="7" class="admin-table-empty">暂无符合条件的活动。</td></tr>';
      $("#adminShopCampaignCount").textContent=`共 ${campaigns.length} 个活动 · 当前筛选 ${filtered.length} 个`;
    };
    paint();$("#adminShopCampaignSearch").addEventListener("input",paint);$("#adminShopCampaignFilter").addEventListener("change",paint);
    $("#adminShopNewCampaign").addEventListener("click",()=>adminShopCampaignEditor(null,campaigns,links,products));
    body.addEventListener("click",async event=>{
      const edit=event.target.closest("[data-admin-edit-campaign]"),toggle=event.target.closest("[data-admin-toggle-campaign]"),archive=event.target.closest("[data-admin-archive-campaign]"),restore=event.target.closest("[data-admin-restore-campaign]");
      if(edit){adminShopCampaignEditor(Number(edit.dataset.adminEditCampaign),campaigns,links,products);return;}
      if(toggle){const id=Number(toggle.dataset.adminToggleCampaign),next=toggle.dataset.active!=="true";if(!confirm(next?"确定启用该活动？达到开始时间且未结束后，玩家可以参与。":"确定停用该活动？已领取记录和历史奖励会保留。"))return;toggle.disabled=true;try{const {error}=await supabase.rpc("qy_admin_set_shop_campaign_state",{p_campaign_id:id,p_is_active:next,p_is_archived:false});if(error)throw error;toast(next?"活动已启用。":"活动已停用。");await adminShopCampaignsPage()}catch(error){toast(adminErrorText(error));toggle.disabled=false}return;}
      if(archive){const id=Number(archive.dataset.adminArchiveCampaign);if(!confirm("确定归档该活动吗？历史领取记录和奖励流水会保留，玩家将不能继续领取。"))return;archive.disabled=true;try{const {error}=await supabase.rpc("qy_admin_set_shop_campaign_state",{p_campaign_id:id,p_is_active:false,p_is_archived:true});if(error)throw error;toast("活动已归档。");await adminShopCampaignsPage()}catch(error){toast(adminErrorText(error));archive.disabled=false}return;}
      if(restore){const id=Number(restore.dataset.adminRestoreCampaign);try{const {error}=await supabase.rpc("qy_admin_set_shop_campaign_state",{p_campaign_id:id,p_is_active:false,p_is_archived:false});if(error)throw error;toast("活动已恢复为停用状态，请检查后重新启用。");await adminShopCampaignsPage()}catch(error){toast(adminErrorText(error))}}
    });
  }catch(error){body.innerHTML=`<tr><td colspan="7" class="admin-table-error">${safe(adminErrorText(error))}</td></tr>`;$("#adminShopCampaignCount").textContent="活动读取失败";}
}
function adminShopCampaignEditor(campaignId,campaigns,links,products){
  const row=campaignId?campaigns.find(x=>Number(x.id)===Number(campaignId)):null;if(campaignId&&!row)return;
  const host=$("#adminShopCampaignFormHost");if(!host)return;
  const selected=new Set((links||[]).filter(x=>Number(x.campaign_id)===Number(campaignId)).map(x=>Number(x.product_id)));
  const defaultStart=new Date(),defaultEnd=new Date(Date.now()+7*86400000);
  let hasClaims=false;
  const build=async()=>{
    if(row){const {count,error}=await supabase.from("qy_shop_campaign_claims").select("id",{count:"exact",head:true}).eq("campaign_id",row.id);if(error)throw error;hasClaims=(Number(count)||0)>0;}
    const content=row?.content_data&&typeof row.content_data==="object"?row.content_data:{};
    host.innerHTML=`<section class="admin-crud-card admin-editor-card"><div class="admin-section-heading"><div><h2>${row?"编辑商城活动":"新增商城活动"}</h2><p>专题活动用于展示精选商品；成长任务按活动期间的真实行为进度发放积分、经验或青衣币。青衣币只能奖励发放，不可通过购买或积分兑换获得。</p></div><button type="button" class="admin-small-btn" id="adminShopCloseCampaign">关闭</button></div>
      <form id="adminShopCampaignForm" class="admin-data-form"><div class="admin-form-grid">
        ${adminHtmlField("活动标题","title",row?.title||"","text",'required maxlength="160"')}
        ${adminHtmlField("活动唯一标识","slug",row?.slug||"","text",'required pattern="[a-z0-9-]{2,80}" maxlength="80"')}
        <label class="admin-form-field"><span>活动类型</span><select name="campaign_type" id="adminCampaignType" ${hasClaims?"disabled":""}><option value="promotion" ${(row?.campaign_type||"promotion")==="promotion"?"selected":""}>商城专题展示</option><option value="mission" ${row?.campaign_type==="mission"?"selected":""}>成长奖励任务</option></select></label>
        ${adminHtmlField("副标题（选填）","subtitle",row?.subtitle||"","text",'maxlength="240"')}
        <label class="admin-form-field"><span>开始时间</span><input name="starts_at" type="datetime-local" required value="${safe(adminDateTimeInput(row?.starts_at)||adminDateTimeInput(defaultStart))}" ${hasClaims?"disabled":""}></label>
        <label class="admin-form-field"><span>结束时间</span><input name="ends_at" type="datetime-local" required value="${safe(adminDateTimeInput(row?.ends_at)||adminDateTimeInput(defaultEnd))}" ${hasClaims?"disabled":""}></label>
        ${adminHtmlField("排序值","sort_order",row?.sort_order??0,"number",'step="1"')}
      </div>
      ${adminHtmlTextarea("活动说明","description",row?.description||"",'rows="4" maxlength="12000"')}
      ${adminHtmlTextarea("活动细则 / 参与说明（可选）","terms",content.terms||"",'rows="3" maxlength="5000"')}
      <div class="admin-form-grid"><label class="admin-form-field admin-form-field-wide"><span>活动横幅图片（可选）</span><input type="file" name="banner_file" accept="image/png,image/jpeg,image/webp,image/gif">${row?.banner_url?`<small>当前图片：${safe(row.banner_url)}</small>`:""}</label></div>
      <section class="admin-campaign-mission-fields" id="adminCampaignMissionFields"><div class="admin-section-heading"><div><h3>成长任务条件与奖励</h3><p>${hasClaims?"已有玩家领取，此活动的目标、奖励和时间不能再修改。":"选择一个可验证的行为指标，玩家达标后领取一次奖励。"}</p></div></div><div class="admin-form-grid">
        <label class="admin-form-field"><span>任务指标</span><select name="metric_key" ${hasClaims?"disabled":""}>${Object.entries(adminCampaignMetricLabels).map(([key,label])=>`<option value="${key}" ${row?.metric_key===key?"selected":""}>${safe(label)}</option>`).join("")}</select></label>
        ${adminHtmlField("目标数值","target_value",row?.target_value??1,"number",`required min="1" max="1000000000" step="1" ${hasClaims?"disabled":""}`)}
        ${adminHtmlField("奖励青衣积分","reward_points",row?.reward_points??100,"number",`min="0" max="1000000000" step="1" ${hasClaims?"disabled":""}`)}
        ${adminHtmlField("奖励经验 EXP","reward_experience",row?.reward_experience??10,"number",`min="0" max="5000" step="1" ${hasClaims?"disabled":""}`)}
        ${adminHtmlField("限时活动奖励青衣币","reward_qingyi_coins",row?.reward_qingyi_coins??0,"number",`min="0" max="1000000000" step="1" ${hasClaims?"disabled":""}`)}
        ${adminHtmlField("活动人数上限（留空不限）","max_participants",row?.max_participants??"","number",'min="1" step="1"')}
      </div><p class="admin-inline-note">签到任务读取 qy_daily_checkins；社区任务读取帖子/评论；测评任务读取 game_reviews；商城任务只统计已完成订单。取消订单不会计入完成兑换。</p></section>
      <section class="admin-campaign-products"><div class="admin-section-heading"><div><h3>关联商品（可多选）</h3><p>活动展示关联商品入口；不自动打折，也不会改动商品价格。</p></div></div><div class="admin-campaign-product-picks">${products.map(product=>`<label><input type="checkbox" name="product_ids" value="${Number(product.id)}" ${selected.has(Number(product.id))?"checked":""}><span><strong>${safe(product.name)}</strong><small>${shopProductPrice(product).toLocaleString("zh-CN")} ${shopCurrencyLabel(product)} · ${product.is_published?"已发布":"草稿"}</small></span></label>`).join("")||'<p class="admin-inline-note">暂无可关联商品，请先在商品管理中新增商品。</p>'}</div></section>
      <div class="admin-form-checks">${adminCheck("精选活动","is_featured",!!row?.is_featured)}${adminCheck("保存后立即启用（按时间自动显示状态）","is_active",!!row?.is_active)}</div>
      ${hasClaims?'<p class="admin-inline-note">该活动已有玩家领取。为保护已发放奖励，不能更改活动类型、任务指标、目标数值、奖励数值或活动时间；可以调整说明、横幅和关联商品。</p>':""}
      <div class="admin-form-actions"><button class="primary" type="submit">保存活动</button><button class="admin-small-btn" type="button" id="adminCancelCampaignEditor">取消</button></div><p class="admin-form-message" data-admin-form-message role="status" aria-live="polite"></p></form></section>`;
    const form=$("#adminShopCampaignForm"),missionFields=$("#adminCampaignMissionFields"),typeSelect=$("#adminCampaignType"),close=()=>{host.innerHTML=""};
    $("#adminShopCloseCampaign").onclick=close;$("#adminCancelCampaignEditor").onclick=close;
    const syncType=()=>{missionFields.hidden=typeSelect.value!=="mission";};typeSelect.addEventListener("change",syncType);syncType();
    form.addEventListener("submit",async event=>{
      event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;
      try{
        const title=form.elements.title.value.trim(),slug=form.elements.slug.value.trim().toLowerCase(),type=form.elements.campaign_type.value;
        const start=adminLocalDateTimeToIso(form.elements.starts_at.value),end=adminLocalDateTimeToIso(form.elements.ends_at.value);
        if(!title||!slug||!/^[a-z0-9-]{2,80}$/.test(slug))throw new Error("请填写活动标题及有效的英文标识（小写字母、数字和连字符）。");
        if(!start||!end||new Date(end)<=new Date(start))throw new Error("活动结束时间必须晚于开始时间。");
        let bannerUrl=row?.banner_url||"";const file=form.elements.banner_file.files?.[0];if(file)bannerUrl=await adminUploadImage(file,"shop/campaigns");
        const productIds=[...new Set([...form.querySelectorAll('input[name="product_ids"]:checked')].map(x=>Number(x.value)).filter(Number.isSafeInteger))];
        const payload={slug,title,subtitle:form.elements.subtitle.value.trim(),description:form.elements.description.value.trim(),banner_url:bannerUrl,campaign_type:type,
          metric_key:type==="mission"?form.elements.metric_key.value:null,
          target_value:type==="mission"?Number(form.elements.target_value.value)||0:0,
          reward_points:type==="mission"?Number(form.elements.reward_points.value)||0:0,
          reward_experience:type==="mission"?Number(form.elements.reward_experience.value)||0:0,
          reward_qingyi_coins:type==="mission"?Number(form.elements.reward_qingyi_coins.value)||0:0,
          starts_at:start,ends_at:end,max_participants:type==="mission"&&form.elements.max_participants.value.trim()?Number(form.elements.max_participants.value):null,
          is_featured:form.elements.is_featured.checked,is_active:form.elements.is_active.checked,sort_order:Number(form.elements.sort_order.value)||0,
          content_data:{...(content||{}),terms:form.elements.terms.value.trim()}};
        if(type==="mission"&&(payload.target_value<1||payload.reward_points<0||payload.reward_experience<0||payload.reward_qingyi_coins<0||(payload.reward_points===0&&payload.reward_experience===0&&payload.reward_qingyi_coins===0)))throw new Error("限时任务必须设置目标，并至少设置一种积分、经验或青衣币奖励。");
        const {data:result,error}=await supabase.rpc("qy_admin_save_shop_campaign",{p_campaign_id:row?.id??null,p_payload:payload,p_product_ids:productIds});
        if(error)throw error;toast(row?"活动已更新。":"活动已创建。");await adminShopCampaignsPage();
      }catch(error){adminSetMessage(form,adminErrorText(error),true);submit.disabled=false;return;}
      submit.disabled=false;
    });
    host.scrollIntoView({behavior:"smooth",block:"start"});
  };
  build().catch(error=>toast(adminErrorText(error)));
}


async function adminShopCategoriesPage(){
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("商城商品分类","维护玩家商城分类。停用分类不会删除商品或订单历史。") }<div class="admin-shop-subnav"><a href="#admin/shop" class="admin-back">商城总览</a><a href="#admin/shop/products" class="admin-back">商品管理</a><a href="#admin/shop/campaigns" class="admin-back">活动与任务</a><a href="#admin/shop/orders" class="admin-back">兑换订单</a></div><div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索分类</span><input id="adminShopCategorySearch" type="search" placeholder="分类名称或标识"></label><button class="primary" id="adminShopNewCategory" type="button">＋ 新增分类</button></div><div class="admin-crud-card"><div class="admin-table-wrap"><table class="admin-data-table"><thead><tr><th>分类</th><th>标识</th><th>说明</th><th>排序</th><th>状态</th><th>操作</th></tr></thead><tbody id="adminShopCategoryRows"><tr><td colspan="6">正在读取分类…</td></tr></tbody></table></div></div><div class="admin-crud-form-host" id="adminShopCategoryFormHost"></div></section>`;
  try{
    const {categories,products}=await adminLoadShopCatalog(),tbody=$("#adminShopCategoryRows");
    const counts=new Map();products.forEach(x=>{if(x.category_id)counts.set(Number(x.category_id),(counts.get(Number(x.category_id))||0)+1)});
    const paint=()=>{const q=$("#adminShopCategorySearch").value.trim().toLowerCase(),rows=categories.filter(x=>`${x.name} ${x.slug} ${x.description}`.toLowerCase().includes(q));tbody.innerHTML=rows.map(row=>`<tr><td><strong>${safe(row.icon||"▦")} ${safe(row.name)}</strong><small class="admin-cell-sub">${counts.get(Number(row.id))||0} 件商品</small></td><td><code>${safe(row.slug)}</code></td><td>${safe(row.description||"—")}</td><td>${Number(row.sort_order)||0}</td><td><span class="admin-status-pill ${row.is_active?"is-live":"is-off"}">${row.is_active?"启用":"已停用"}</span></td><td><div class="admin-row-actions"><button type="button" class="admin-small-btn" data-admin-edit-shop-category="${row.id}">编辑</button><button type="button" class="admin-small-btn" data-admin-toggle-shop-category="${row.id}">${row.is_active?"停用":"启用"}</button></div></td></tr>`).join("")||'<tr><td colspan="6" class="admin-table-empty">暂无分类。</td></tr>'};
    paint();$("#adminShopCategorySearch")?.addEventListener("input",paint);$("#adminShopNewCategory")?.addEventListener("click",()=>adminShopCategoryEditor(null));
    tbody.addEventListener("click",async event=>{const edit=event.target.closest("[data-admin-edit-shop-category]"),toggle=event.target.closest("[data-admin-toggle-shop-category]");if(edit)adminShopCategoryEditor(Number(edit.dataset.adminEditShopCategory));if(toggle){const row=categories.find(x=>Number(x.id)===Number(toggle.dataset.adminToggleShopCategory));if(!row)return;const {error}=await supabase.from("qy_shop_categories").update({is_active:!row.is_active}).eq("id",row.id);if(error){toast(adminErrorText(error));return}invalidateShopCatalogCache();toast(row.is_active?"分类已停用。":"分类已启用。");await adminShopCategoriesPage()}});
  }catch(error){$("#adminShopCategoryRows").innerHTML=`<tr><td colspan="6" class="admin-table-error">${safe(adminErrorText(error))}</td></tr>`}
}
function adminShopCategoryEditor(categoryId){
  const row=categoryId?adminCache.shopCategories.find(x=>Number(x.id)===Number(categoryId)):null;if(categoryId&&!row)return;
  const host=$("#adminShopCategoryFormHost");if(!host)return;
  host.innerHTML=`<section class="admin-crud-card admin-editor-card"><div class="admin-section-heading"><div><h2>${row?"编辑分类":"新增分类"}</h2><p>分类停用后会从玩家商城筛选中隐藏，但不会删除所属商品。</p></div><button type="button" class="admin-small-btn" id="adminShopCloseCategory">关闭</button></div><form id="adminShopCategoryForm" class="admin-data-form"><div class="admin-form-grid">${adminHtmlField("分类名称","name",row?.name||"","text",'required maxlength="80"')}${adminHtmlField("分类标识（唯一）","slug",row?.slug||"","text",'required pattern="[a-z0-9-]{2,80}" maxlength="80"')}${adminHtmlField("图标 / Emoji","icon",row?.icon||"","text",'maxlength="20"')}${adminHtmlField("排序值","sort_order",row?.sort_order??0,"number",'step="1"')}</div>${adminHtmlTextarea("分类说明","description",row?.description||"",'rows="3" maxlength="240"')}<div class="admin-form-actions"><button class="primary" type="submit">保存分类</button><button class="admin-small-btn" type="button" id="adminShopCancelCategory">取消</button></div><p class="admin-form-message" data-admin-form-message role="status" aria-live="polite"></p></form></section>`;
  const form=$("#adminShopCategoryForm"),close=()=>{host.innerHTML=""};$("#adminShopCloseCategory").onclick=close;$("#adminShopCancelCategory").onclick=close;
  form.addEventListener("submit",async event=>{event.preventDefault();const submit=form.querySelector('[type="submit"]');submit.disabled=true;try{const name=form.elements.name.value.trim(),slug=form.elements.slug.value.trim().toLowerCase();if(!name||!slug)throw new Error("请填写分类名称和标识。");if(!/^[a-z0-9-]{2,80}$/.test(slug))throw new Error("分类标识仅允许小写字母、数字及连字符。");const payload={name,slug,icon:form.elements.icon.value.trim(),description:form.elements.description.value.trim(),sort_order:Number(form.elements.sort_order.value)||0};const result=row?await supabase.from("qy_shop_categories").update(payload).eq("id",row.id):await supabase.from("qy_shop_categories").insert(payload);if(result.error)throw result.error;invalidateShopCatalogCache();toast(row?"分类已更新。":"分类已新增。");await adminShopCategoriesPage()}catch(error){adminSetMessage(form,adminErrorText(error),true);submit.disabled=false;return}submit.disabled=false});host.scrollIntoView({behavior:"smooth",block:"start"});
}

function adminPlayerRoleName(role){return role==="admin"?"管理员":"普通玩家"}
function adminCommunityCategoryName(category){return communityCategoryLabel(category)}
function adminCommunityStatusName(status){return ({normal:"待处理",in_progress:"处理中",fixed:"已修复",adopted:"已采纳",not_adopted:"暂不采纳"})[status]||status||"未设置"}
async function adminLoadPlayerCards(ids){
  const unique=[...new Set((ids||[]).filter(Boolean))];
  if(!unique.length)return new Map();
  const {data:rows,error}=await supabase.rpc("qy_get_public_player_cards",{p_user_ids:unique});
  if(error)throw error;
  return new Map((Array.isArray(rows)?rows:[]).map(row=>[row.user_id,row]));
}
function adminPlayerLastActivityMarkup(value){
  if(!value)return '<small class="admin-inline-muted">尚无活动记录</small>';
  const stamp=Date.parse(value);if(!Number.isFinite(stamp))return '<small class="admin-inline-muted">时间不可用</small>';
  const elapsed=Math.max(0,Math.floor((Date.now()-stamp)/60000));
  const relative=elapsed<1?"刚刚":elapsed<60?`${elapsed}分钟前`:elapsed<1440?`${Math.floor(elapsed/60)}小时前`:elapsed<43200?`${Math.floor(elapsed/1440)}天前`:"较早之前";
  const exact=new Date(stamp).toLocaleString("zh-CN",{timeZone:"Asia/Kuala_Lumpur",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
  return `<small><strong>${relative}</strong></small><small class="admin-cell-sub">${safe(exact)}</small>`;
}
async function adminPlayersPage(){
  let offset=0,search="",rows=[];
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("玩家管理","搜索玩家账号，查看成长资料，并管理网站角色与封禁状态。最后活跃时间代表玩家最近一次成功访问青衣游戏的记录。封禁为平台互动限制，不会删除玩家账号及历史数据。")}<div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索玩家</span><input id="adminPlayerSearch" type="search" placeholder="昵称、邮箱或玩家 UID"></label><button class="primary" id="adminPlayerSearchBtn" type="button">搜索</button></div><div class="admin-crud-card"><div class="admin-table-wrap"><table class="admin-data-table admin-moderation-table"><thead><tr><th>玩家</th><th>角色 / 状态</th><th>成长资料</th><th>社区数据</th><th>注册时间</th><th>最后活跃时间</th><th>管理操作</th></tr></thead><tbody id="adminPlayerRows"><tr><td colspan="7">正在读取玩家资料…</td></tr></tbody></table></div><div class="admin-pagination"><button class="admin-small-btn" id="adminPlayersPrev" type="button" disabled>上一页</button><span id="adminPlayersPageLabel">第 1 页</span><button class="admin-small-btn" id="adminPlayersNext" type="button" disabled>下一页</button></div></div><p class="admin-inline-note">活跃时间由已登录玩家浏览网站时的心跳记录生成，默认每 60 秒更新；仅记录时间，不记录玩家访问的具体页面。不能封禁其他管理员或当前管理员本人；不能修改自己的管理员角色。</p></section>`;
  const body=$("#adminPlayerRows"),prev=$("#adminPlayersPrev"),next=$("#adminPlayersNext"),pageLabel=$("#adminPlayersPageLabel");
  const load=async()=>{
    body.innerHTML='<tr><td colspan="7">正在读取玩家资料…</td></tr>';
    try{
      const {data,error}=await supabase.rpc("qy_admin_list_players_with_activity",{p_search:search,p_limit:50,p_offset:offset});
      if(error)throw error;rows=Array.isArray(data)?data:[];
      body.innerHTML=rows.map(player=>{
        const isSelf=player.user_id===activeSession?.user?.id;
        const banned=!!player.is_banned,admin=player.role==="admin";
        return `<tr><td><div class="admin-player-cell"><span class="admin-player-avatar">${player.avatar_url?`<img src="${safe(player.avatar_url)}" alt="" loading="lazy">`:`${safe((player.display_name||"玩").slice(0,1))}`}</span><span><strong>${safe(player.display_name||"青衣玩家")}</strong><small>${safe(player.email||"无邮箱资料")}</small><small class="admin-uuid">${safe(player.user_id)}</small><a href="#player/${encodeURIComponent(player.user_id)}">查看公开主页 →</a></span></div></td><td><span class="admin-status-pill ${admin?"is-featured":""}">${admin?"管理员":"普通玩家"}</span><br><span class="admin-status-pill ${banned?"is-off":""}">${banned?"已封禁":"正常"}</span></td><td><strong>Lv.${Number(player.level)||1}</strong><small class="admin-cell-sub">经验 ${Number(player.experience)||0}</small><small class="admin-cell-sub">积分 ${Number(player.points)||0}</small></td><td><small>帖子 ${Number(player.post_count)||0}</small><br><small>测评 ${Number(player.review_count)||0}</small></td><td><small>${player.created_at?safe(new Date(player.created_at).toLocaleDateString("zh-CN")):"—"}</small></td><td>${adminPlayerLastActivityMarkup(player.last_seen_at)}</td><td><div class="admin-row-actions admin-player-actions">${!isSelf?`<button class="admin-small-btn ${banned?"":"is-danger"}" type="button" data-admin-player-ban="${safe(player.user_id)}" data-banned="${banned}">${banned?"解除封禁":"封禁玩家"}</button><button class="admin-small-btn" type="button" data-admin-player-role="${safe(player.user_id)}" data-role="${admin?"admin":"user"}">${admin?"降为普通玩家":"设为管理员"}</button>`:'<span class="admin-inline-muted">当前登录账号</span>'}</div></td></tr>`;
      }).join("")||'<tr><td colspan="7" class="admin-table-empty">没有找到符合条件的玩家。</td></tr>';
      pageLabel.textContent=`第 ${Math.floor(offset/50)+1} 页 · 本页 ${rows.length} 位玩家`;
      prev.disabled=offset===0;next.disabled=rows.length<50;
    }catch(error){
      const rawMessage=String(error?.message||"");
      const friendly=/qy_admin_list_players_with_activity|schema cache|function .*does not exist/i.test(rawMessage)
        ?"最后活跃时间服务尚未部署。请先在 Supabase 执行 202611300046_qy_player_activity_tracking.sql，再刷新页面。"
        :adminErrorText(error);
      body.innerHTML=`<tr><td colspan="7" class="admin-table-error">${safe(friendly)}</td></tr>`;prev.disabled=true;next.disabled=true;
    }
  };
  const runSearch=()=>{search=$("#adminPlayerSearch").value.trim();offset=0;load()};
  $("#adminPlayerSearchBtn").onclick=runSearch;$("#adminPlayerSearch").addEventListener("keydown",event=>{if(event.key==="Enter")runSearch()});
  prev.onclick=()=>{offset=Math.max(0,offset-50);load()};next.onclick=()=>{offset+=50;load()};
  body.addEventListener("click",async event=>{
    const ban=event.target.closest("[data-admin-player-ban]"),role=event.target.closest("[data-admin-player-role]");
    if(ban){const id=ban.dataset.adminPlayerBan,nextBanned=ban.dataset.banned!=="true";if(!confirm(nextBanned?"确定封禁这名玩家吗？封禁后将限制其发布、编辑社区内容，评论、点赞、评分、签到、关注、头像申请及发送私信；不会删除账号和历史内容，也不会强制终止已有 Supabase 登录会话。":"确定解除这名玩家的封禁吗？恢复后可重新参与互动。"))return;ban.disabled=true;try{const {error}=await supabase.rpc("qy_admin_set_player_banned",{p_user_id:id,p_is_banned:nextBanned});if(error)throw error;toast(nextBanned?"玩家已封禁。":"玩家封禁已解除。");await load()}catch(error){toast(adminErrorText(error));ban.disabled=false}}
    if(role){const id=role.dataset.adminPlayerRole,current=role.dataset.role,nextRole=current==="admin"?"user":"admin";if(!confirm(nextRole==="admin"?"确定授予该玩家青衣网站管理员权限吗？管理员可以管理网站内容和玩家，请只授予可信账号。":"确定将该管理员降为普通玩家吗？"))return;role.disabled=true;try{const {error}=await supabase.rpc("qy_admin_set_player_role",{p_user_id:id,p_role:nextRole});if(error)throw error;toast("玩家角色已更新。");await load()}catch(error){toast(adminErrorText(error));role.disabled=false}}
  });
  await load();
}
let adminCommunityActiveTab="posts";
async function adminCommunityPage(tab=adminCommunityActiveTab){
  adminCommunityActiveTab=tab;
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("社区管理","审核玩家帖子、评论、游戏测评及头像申请。删除操作会记录在管理员审计日志中。")}<nav class="admin-moderation-tabs" aria-label="社区管理分类">${[["posts","帖子"],["comments","评论"],["reviews","游戏测评"],["avatars","头像审核"]].map(([key,label])=>`<button type="button" class="${tab===key?"active":""}" data-admin-community-tab="${key}">${label}</button>`).join("")}</nav><div id="adminCommunityContent"><div class="admin-crud-card">正在读取社区内容…</div></div></section>`;
  document.querySelectorAll("[data-admin-community-tab]").forEach(button=>button.addEventListener("click",()=>adminCommunityPage(button.dataset.adminCommunityTab)));
  await adminCommunityLoadTab(tab);
}
async function adminCommunityLoadTab(tab){
  const host=$("#adminCommunityContent");if(!host)return;host.innerHTML='<div class="admin-crud-card">正在读取资料…</div>';
  try{
    if(tab==="posts"){
      const {data:rows,error}=await supabase.from("community_posts").select("id,author_id,game_id,target_type,category,title,content,status,is_locked,created_at,view_count,like_count").order("created_at",{ascending:false}).limit(300);if(error)throw error;
      const players=await adminLoadPlayerCards((rows||[]).map(x=>x.author_id));
      const categories=[...new Set((rows||[]).map(x=>x.category).filter(Boolean))];
      host.innerHTML=`<div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索帖子</span><input id="adminPostSearch" type="search" placeholder="标题、正文或玩家昵称"></label><select id="adminPostCategoryFilter" class="admin-toolbar-select"><option value="">全部分类</option>${categories.map(x=>`<option value="${safe(x)}">${safe(adminCommunityCategoryName(x))}</option>`).join("")}</select><select id="adminPostStatusFilter" class="admin-toolbar-select"><option value="">全部状态</option>${[["normal","待处理"],["in_progress","处理中"],["fixed","已修复"],["adopted","已采纳"],["not_adopted","暂不采纳"]].map(([v,l])=>`<option value="${v}">${l}</option>`).join("")}</select></div><div class="admin-crud-card"><div class="admin-table-wrap"><table class="admin-data-table admin-moderation-table"><thead><tr><th>帖子</th><th>作者</th><th>分类 / 状态</th><th>互动数据</th><th>发布时间</th><th>管理操作</th></tr></thead><tbody id="adminPostRows"></tbody></table></div><p class="admin-inline-note">当前载入最新 ${rows?.length||0} 条帖子；锁定会阻止继续评论和互动，删除会永久移除帖子及其关联内容。</p></div>`;
      const tbody=$("#adminPostRows");const paint=()=>{const q=$("#adminPostSearch").value.trim().toLowerCase(),cat=$("#adminPostCategoryFilter").value,status=$("#adminPostStatusFilter").value;const filtered=(rows||[]).filter(r=>{const author=players.get(r.author_id)?.display_name||"";return (!q||`${r.title} ${r.content} ${author} ${r.author_id}`.toLowerCase().includes(q))&&(!cat||r.category===cat)&&(!status||r.status===status)});tbody.innerHTML=filtered.map(r=>{const author=players.get(r.author_id);return `<tr><td><div class="admin-primary-cell"><strong><a href="#community-post/${Number(r.id)}">${safe(r.title||"未命名帖子")}</a></strong><span>${safe(String(r.content||"").slice(0,120))}</span><small>#${Number(r.id)} · 投递至：${safe(communityPostTargetLabel(r))}</small></div></td><td><a href="#player/${encodeURIComponent(r.author_id)}">${safe(author?.display_name||"青衣玩家")}</a></td><td>${safe(adminCommunityCategoryName(r.category))}<br><span class="admin-status-pill ${r.is_locked?"is-off":""}">${r.is_locked?"已锁定":safe(adminCommunityStatusName(r.status))}</span><select class="admin-inline-select" data-admin-post-status="${Number(r.id)}" aria-label="修改帖子处理状态">${[["normal","待处理"],["in_progress","处理中"],["fixed","已修复"],["adopted","已采纳"],["not_adopted","暂不采纳"]].map(([v,l])=>`<option value="${v}" ${r.status===v?"selected":""}>${l}</option>`).join("")}</select></td><td><small>浏览 ${Number(r.view_count)||0}</small><br><small>点赞 ${Number(r.like_count)||0}</small></td><td><small>${safe(new Date(r.created_at).toLocaleString("zh-CN"))}</small></td><td><div class="admin-row-actions"><button type="button" class="admin-small-btn" data-admin-post-lock="${Number(r.id)}" data-locked="${!!r.is_locked}">${r.is_locked?"解锁":"锁定"}</button><button type="button" class="admin-small-btn is-danger" data-admin-post-delete="${Number(r.id)}">删除</button></div></td></tr>`}).join("")||'<tr><td colspan="6" class="admin-table-empty">没有符合条件的帖子。</td></tr>'};
      ["adminPostSearch","adminPostCategoryFilter","adminPostStatusFilter"].forEach(id=>$("#"+id).addEventListener(id==="adminPostSearch"?"input":"change",paint));paint();
      tbody.addEventListener("change",async event=>{const select=event.target.closest("[data-admin-post-status]");if(!select)return;const id=Number(select.dataset.adminPostStatus);select.disabled=true;try{const {error}=await supabase.rpc("qy_admin_set_community_post_status",{p_post_id:id,p_status:select.value});if(error)throw error;const row=(rows||[]).find(x=>Number(x.id)===id);if(row)row.status=select.value;toast("帖子处理状态已更新。");paint()}catch(error){toast(adminErrorText(error));const row=(rows||[]).find(x=>Number(x.id)===id);if(row)select.value=row.status}finally{select.disabled=false}});
      tbody.addEventListener("click",async event=>{const lock=event.target.closest("[data-admin-post-lock]"),del=event.target.closest("[data-admin-post-delete]");if(lock){const id=Number(lock.dataset.adminPostLock),next=lock.dataset.locked!=="true";if(!confirm(next?"确定锁定这篇帖子吗？玩家将无法继续评论和互动。":"确定解除这篇帖子的锁定吗？"))return;lock.disabled=true;try{const {error}=await supabase.rpc("qy_admin_set_post_lock",{p_post_id:id,p_is_locked:next});if(error)throw error;toast(next?"帖子已锁定。":"帖子已解锁。");await adminCommunityPage("posts")}catch(error){toast(adminErrorText(error));lock.disabled=false}}if(del){const id=Number(del.dataset.adminPostDelete);if(!confirm(`确定永久删除帖子 #${id} 吗？该操作会同时处理其关联评论和点赞，无法撤销。`))return;del.disabled=true;try{const {error}=await supabase.rpc("qy_admin_delete_community_post",{p_post_id:id});if(error)throw error;toast("帖子已删除，并记录管理日志。");await adminCommunityPage("posts")}catch(error){toast(adminErrorText(error));del.disabled=false}}});
      return;
    }
    if(tab==="comments"){
      const {data:rows,error}=await supabase.from("community_comments").select("id,post_id,author_id,content,parent_comment_id,created_at").order("created_at",{ascending:false}).limit(300);if(error)throw error;
      const [playersResult,postsResult]=await Promise.all([adminLoadPlayerCards((rows||[]).map(x=>x.author_id)),(rows||[]).length?supabase.from("community_posts").select("id,title").in("id",[...new Set(rows.map(x=>x.post_id))]):Promise.resolve({data:[],error:null})]);if(postsResult.error)throw postsResult.error;const postNames=new Map((postsResult.data||[]).map(x=>[x.id,x.title]));
      host.innerHTML=`<div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索评论</span><input id="adminCommentSearch" type="search" placeholder="评论内容、玩家昵称或帖子标题"></label></div><div class="admin-crud-card"><div class="admin-table-wrap"><table class="admin-data-table admin-moderation-table"><thead><tr><th>评论内容</th><th>作者</th><th>所属帖子</th><th>发布时间</th><th>操作</th></tr></thead><tbody id="adminCommentRows"></tbody></table></div><p class="admin-inline-note">当前载入最新 ${rows?.length||0} 条评论；删除评论会同步记录审计日志。</p></div>`;
      const tbody=$("#adminCommentRows"),paint=()=>{const q=$("#adminCommentSearch").value.trim().toLowerCase(),filtered=(rows||[]).filter(r=>`${r.content} ${playersResult.get(r.author_id)?.display_name||""} ${postNames.get(r.post_id)||""}`.toLowerCase().includes(q));tbody.innerHTML=filtered.map(r=>`<tr><td><div class="admin-primary-cell"><span>${safe(String(r.content||"").slice(0,280))}</span><small>#${Number(r.id)} ${r.parent_comment_id?"· 回复评论":"· 主评论"}</small></div></td><td><a href="#player/${encodeURIComponent(r.author_id)}">${safe(playersResult.get(r.author_id)?.display_name||"青衣玩家")}</a></td><td><a href="#community-post/${Number(r.post_id)}">${safe(postNames.get(r.post_id)||`帖子 #${Number(r.post_id)}`)}</a></td><td><small>${safe(new Date(r.created_at).toLocaleString("zh-CN"))}</small></td><td><button type="button" class="admin-small-btn is-danger" data-admin-comment-delete="${Number(r.id)}">删除评论</button></td></tr>`).join("")||'<tr><td colspan="5" class="admin-table-empty">没有符合条件的评论。</td></tr>'};$("#adminCommentSearch").addEventListener("input",paint);paint();tbody.addEventListener("click",async event=>{const button=event.target.closest("[data-admin-comment-delete]");if(!button)return;const id=Number(button.dataset.adminCommentDelete);if(!confirm(`确定删除评论 #${id} 吗？`))return;button.disabled=true;try{const {error}=await supabase.rpc("qy_admin_delete_community_comment",{p_comment_id:id});if(error)throw error;toast("评论已删除。");await adminCommunityPage("comments")}catch(error){toast(adminErrorText(error));button.disabled=false}});return;
    }
    if(tab==="reviews"){
      const {data:rows,error}=await supabase.from("game_reviews").select("id,game_id,user_id,display_name,rating,comment,created_at,updated_at").order("created_at",{ascending:false}).limit(300);if(error)throw error;
      const [players,gameResult]=await Promise.all([adminLoadPlayerCards((rows||[]).map(x=>x.user_id)),supabase.from("qy_games").select("id,name")]);if(gameResult.error)throw gameResult.error;const games=new Map((gameResult.data||[]).map(x=>[x.id,x.name]));
      host.innerHTML=`<div class="admin-crud-toolbar"><label class="admin-search-field"><span>搜索测评</span><input id="adminReviewSearch" type="search" placeholder="游戏、玩家或评价内容"></label><select id="adminReviewRating" class="admin-toolbar-select"><option value="">全部评分</option>${[5,4,3,2,1].map(n=>`<option value="${n}">${n} 星</option>`).join("")}</select></div><div class="admin-crud-card"><div class="admin-table-wrap"><table class="admin-data-table admin-moderation-table"><thead><tr><th>游戏 / 玩家</th><th>评分</th><th>评价内容</th><th>发布时间</th><th>操作</th></tr></thead><tbody id="adminReviewRows"></tbody></table></div><p class="admin-inline-note">现有游戏测评没有独立的待审核/通过字段；本模块提供内容查看与违规评价删除，不会虚构审核状态。</p></div>`;
      const tbody=$("#adminReviewRows"),paint=()=>{const q=$("#adminReviewSearch").value.trim().toLowerCase(),rating=$("#adminReviewRating").value,filtered=(rows||[]).filter(r=>`${games.get(r.game_id)||r.game_id} ${r.display_name||players.get(r.user_id)?.display_name||""} ${r.comment||""}`.toLowerCase().includes(q)&&(!rating||Number(r.rating)===Number(rating)));tbody.innerHTML=filtered.map(r=>`<tr><td><div class="admin-primary-cell"><strong>${safe(games.get(r.game_id)||r.game_id)}</strong><a href="#player/${encodeURIComponent(r.user_id)}">${safe(r.display_name||players.get(r.user_id)?.display_name||"青衣玩家")}</a></div></td><td><strong class="admin-review-stars">${"★".repeat(Math.max(0,Math.min(5,Number(r.rating)||0)))}${"☆".repeat(5-Math.max(0,Math.min(5,Number(r.rating)||0)))}</strong><small class="admin-cell-sub">${Number(r.rating)||0} / 5</small></td><td><span class="admin-review-comment">${safe(r.comment||"（未填写文字评价）")}</span></td><td><small>${safe(new Date(r.created_at).toLocaleString("zh-CN"))}</small></td><td><button type="button" class="admin-small-btn is-danger" data-admin-review-delete="${safe(r.id)}">删除测评</button></td></tr>`).join("")||'<tr><td colspan="5" class="admin-table-empty">没有符合条件的测评。</td></tr>'};$("#adminReviewSearch").addEventListener("input",paint);$("#adminReviewRating").addEventListener("change",paint);paint();tbody.addEventListener("click",async event=>{const button=event.target.closest("[data-admin-review-delete]");if(!button)return;const id=button.dataset.adminReviewDelete;if(!confirm("确定删除这条游戏测评吗？该操作无法撤销。"))return;button.disabled=true;try{const {error}=await supabase.rpc("qy_admin_delete_game_review",{p_review_id:String(id)});if(error)throw error;toast("游戏测评已删除。");await adminCommunityPage("reviews")}catch(error){toast(adminErrorText(error));button.disabled=false}});return;
    }
    if(tab==="avatars"){
      const {data:rows,error}=await supabase.from("qy_avatar_requests").select("id,user_id,avatar_url,status,created_at").eq("status","pending").order("created_at",{ascending:false}).limit(100);if(error)throw error;const players=await adminLoadPlayerCards((rows||[]).map(x=>x.user_id));
      host.innerHTML=`<div class="admin-crud-card"><div class="admin-section-heading"><div><h2>待审核头像</h2><p>审核通过后会调用既有头像审核 RPC 更新玩家头像。</p></div><span class="admin-status-pill">${rows?.length||0} 条待审核</span></div><div class="admin-avatar-review-grid">${(rows||[]).map(r=>`<article class="admin-avatar-review-card"><img src="${safe(r.avatar_url)}" alt="玩家提交的头像" loading="lazy"><div><strong>${safe(players.get(r.user_id)?.display_name||"青衣玩家")}</strong><small>${safe(r.user_id)}</small><small>${safe(new Date(r.created_at).toLocaleString("zh-CN"))}</small></div><div class="admin-row-actions"><button class="admin-small-btn" type="button" data-admin-avatar-decision="${Number(r.id)}" data-decision="approved">通过</button><button class="admin-small-btn is-danger" type="button" data-admin-avatar-decision="${Number(r.id)}" data-decision="rejected">拒绝</button></div></article>`).join("")||'<div class="admin-table-empty">目前没有待审核头像。</div>'}</div></div>`;
      host.addEventListener("click",async event=>{const button=event.target.closest("[data-admin-avatar-decision]");if(!button)return;const id=Number(button.dataset.adminAvatarDecision),decision=button.dataset.decision;if(!confirm(decision==="approved"?"确定通过这张头像吗？通过后会更新玩家当前头像。":"确定拒绝这张头像申请吗？"))return;button.disabled=true;try{const {error}=await supabase.rpc("qy_review_avatar_request",{p_request_id:id,p_decision:decision});if(error)throw error;toast(decision==="approved"?"头像审核通过。":"头像申请已拒绝。");await adminCommunityPage("avatars")}catch(error){toast(adminErrorText(error));button.disabled=false}});return;
    }
    host.innerHTML='<div class="admin-crud-card admin-table-empty">未知社区管理分类。</div>';
  }catch(error){host.innerHTML=`<div class="admin-crud-card admin-table-error">${safe(adminErrorText(error))}</div>`}
}
function adminStatsNumber(value){return Number(value||0).toLocaleString("zh-CN")}
function adminStatsLineChart(rows,series,title,description){
  const width=820,height=220,pad={left:42,right:18,top:18,bottom:34};
  const innerW=width-pad.left-pad.right,innerH=height-pad.top-pad.bottom;
  const allValues=rows.flatMap(row=>series.map(item=>Math.max(0,Number(item.get?item.get(row):row[item.key])||0)));
  const maxValue=Math.max(1,...allValues);
  const xAt=i=>pad.left+(rows.length<=1?innerW/2:(i/(rows.length-1))*innerW);
  const yAt=value=>pad.top+innerH-(Math.max(0,Number(value)||0)/maxValue)*innerH;
  const grid=[0,.25,.5,.75,1].map(f=>{
    const y=pad.top+innerH-(f*innerH),v=Math.round(maxValue*f);
    return `<line x1="${pad.left}" y1="${y}" x2="${width-pad.right}" y2="${y}" stroke="#e9eef7" stroke-dasharray="3 5"/><text x="${pad.left-9}" y="${y+4}" text-anchor="end" fill="#8b98ab" font-size="10">${v}</text>`;
  }).join("");
  const paths=series.map(item=>{
    const values=rows.map(row=>Math.max(0,Number(item.get?item.get(row):row[item.key])||0));
    const points=values.map((v,i)=>`${xAt(i)},${yAt(v)}`).join(" ");
    const circles=values.map((v,i)=>`<circle cx="${xAt(i)}" cy="${yAt(v)}" r="3.2" fill="${item.color}"><title>${safe(rows[i]?.date||"")} · ${safe(item.label)}：${v}</title></circle>`).join("");
    return `<polyline points="${points}" fill="none" stroke="${item.color}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>${circles}`;
  }).join("");
  const labelIndices=[...new Set([0,Math.floor((rows.length-1)*.25),Math.floor((rows.length-1)*.5),Math.floor((rows.length-1)*.75),Math.max(0,rows.length-1)])];
  const labels=labelIndices.map(i=>{const date=String(rows[i]?.date||"");return `<text x="${xAt(i)}" y="${height-10}" text-anchor="middle" fill="#8794a8" font-size="10">${safe(date.slice(5).replace("-","/"))}</text>`}).join("");
  return `<article class="admin-analytics-chart"><div class="admin-analytics-chart-heading"><div><h3>${safe(title)}</h3><p>${safe(description||"")}</p></div><div class="admin-chart-legend">${series.map(x=>`<span><i style="background:${x.color}"></i>${safe(x.label)}</span>`).join("")}</div></div><div class="admin-chart-svg-wrap"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${safe(title)}趋势图">${grid}${paths}${labels}</svg></div></article>`;
}
function adminStatsBarList(rows,labelKey,valueKey,emptyText="暂无数据"){
  if(!rows?.length)return `<p class="admin-empty-note">${safe(emptyText)}</p>`;
  const max=Math.max(1,...rows.map(row=>Number(row[valueKey])||0));
  return `<div class="admin-analytics-bars">${rows.map(row=>{const value=Math.max(0,Number(row[valueKey])||0),width=Math.round(value/max*100);return `<div class="admin-analytics-bar-row"><span>${safe(row[labelKey])}</span><div class="admin-analytics-bar-track"><i style="width:${width}%"></i></div><strong>${adminStatsNumber(value)}</strong></div>`}).join("")}</div>`;
}
async function adminStatsPage(days=30){
  const range=[7,30,90].includes(Number(days))?Number(days):30;
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("数据统计与分析","根据 Supabase 中已有的真实记录生成趋势、玩家成长分布、社区活动及游戏参与度参考。")}
    <div class="admin-analytics-toolbar"><div><strong>统计时间范围</strong><small>日期按网站现有 Asia/Shanghai 时区汇总</small></div><label><span class="sr-only">统计范围</span><select id="adminAnalyticsRange" class="admin-toolbar-select"><option value="7" ${range===7?"selected":""}>最近 7 天</option><option value="30" ${range===30?"selected":""}>最近 30 天</option><option value="90" ${range===90?"selected":""}>最近 90 天</option></select></label></div>
    <div class="admin-analytics-loading"><div class="loading-spinner"></div><p>正在汇总真实业务数据…</p></div></section>`;
  $("#adminAnalyticsRange")?.addEventListener("change",event=>adminStatsPage(Number(event.target.value)));
  try{
    const {data,error}=await supabase.rpc("qy_admin_get_analytics",{p_days:range});if(error)throw error;
    const summary=data?.summary||{},daily=Array.isArray(data?.daily)?data.daily:[];
    const cards=[
      ["玩家总数",summary.players,"新增 "+adminStatsNumber(summary.new_players)+`（${range}天）`,"👥"],
      ["活跃玩家",summary.active_players,`${range}天内至少有一次主动互动`,"⚡"],
      ["累计签到",summary.checkins_total,"本期 "+adminStatsNumber(summary.checkins_period),"📅"],
      ["积分流通余额",summary.points_balance_total,"玩家当前积分余额合计", "🪙"],
      ["社区帖子浏览",summary.post_views_total,"所有帖子 view_count 累计", "👀"],
      ["游戏测评",summary.reviews_total,"平均评分 "+(summary.average_rating==null?"暂无":Number(summary.average_rating).toFixed(2)+" / 5"),"⭐"],
      ["私信发送",summary.messages_total,"历史消息总数", "✉"],
      ["管理操作",summary.admin_actions_total,"本期 "+adminStatsNumber(summary.admin_actions_period),"🛡"]
    ];
    const charts=[
      adminStatsLineChart(daily,[{key:"registrations",label:"新增玩家",color:"#1672ea"}],"玩家注册趋势","按玩家资料创建时间统计"),
      adminStatsLineChart(daily,[{key:"checkins",label:"签到次数",color:"#16a36a"}],"每日签到趋势","按签到日期统计，不按页面访问推算"),
      adminStatsLineChart(daily,[{key:"posts",label:"帖子",color:"#1672ea"},{key:"comments",label:"评论",color:"#f28a24"}],"社区内容活动","按发帖和评论创建时间统计"),
      adminStatsLineChart(daily,[{key:"post_likes",label:"帖子点赞",color:"#1672ea"},{key:"comment_likes",label:"评论点赞",color:"#8b6bd6"}],"社区点赞趋势","统计真实点赞记录"),
      adminStatsLineChart(daily,[{key:"reviews",label:"测评",color:"#e08b2e"},{key:"follows",label:"关注",color:"#16a3a0"}],"玩家关系与测评","按测评和关注记录创建时间统计"),
      adminStatsLineChart(daily,[{key:"admin_actions",label:"管理操作",color:"#64748b"}],"后台操作趋势","按管理审计日志创建时间统计")
    ].join("");
    const gameRows=Array.isArray(data?.games)?data.games:[];
    const gameTable=gameRows.length?`<div class="admin-table-wrap"><table class="admin-data-table admin-analytics-game-table"><thead><tr><th>游戏</th><th>社区帖子</th><th>帖子累计浏览</th><th>帖子点赞</th><th>测评数量</th><th>平均评分</th></tr></thead><tbody>${gameRows.map(g=>`<tr><td><strong>${safe(g.name)}</strong><small>${safe(g.game_id)}</small></td><td>${adminStatsNumber(g.community_post_count)}</td><td>${adminStatsNumber(g.community_post_views)}</td><td>${adminStatsNumber(g.community_post_likes)}</td><td>${adminStatsNumber(g.review_count)}</td><td>${g.average_rating==null?"暂无":Number(g.average_rating).toFixed(2)+" / 5"}</td></tr>`).join("")}</tbody></table></div>`:'<p class="admin-empty-note">暂无已发布游戏的社区互动记录。</p>';
    app.innerHTML=`<section class="admin-shell">${adminPageHeader("数据统计与分析","统计数据来自已存在的玩家、社区、签到、测评及管理记录；不使用推测数据。")}
      <div class="admin-analytics-toolbar"><div><strong>统计时间范围</strong><small>${safe(data?.period?.start_date||"")} 至 ${safe(data?.period?.end_date||"")} · Asia/Shanghai</small></div><label><span class="sr-only">统计范围</span><select id="adminAnalyticsRange" class="admin-toolbar-select"><option value="7" ${range===7?"selected":""}>最近 7 天</option><option value="30" ${range===30?"selected":""}>最近 30 天</option><option value="90" ${range===90?"selected":""}>最近 90 天</option></select></label></div>
      <div class="admin-analytics-kpis">${cards.map(([label,value,desc,icon])=>`<article class="admin-analytics-kpi"><span>${icon}</span><strong>${adminStatsNumber(value)}</strong><b>${safe(label)}</b><small>${safe(desc)}</small></article>`).join("")}</div>
      <div class="admin-analytics-chart-grid">${charts}</div>
      <div class="admin-analytics-two-col"><section class="admin-analytics-panel"><div class="admin-section-heading"><div><h2>玩家等级分布</h2><p>按当前 qy_player_stats.level 统计普通玩家</p></div></div>${adminStatsBarList(data?.level_distribution||[],"label","count")}</section>
      <section class="admin-analytics-panel"><div class="admin-section-heading"><div><h2>青衣积分分布</h2><p>按玩家当前积分余额分段统计</p></div></div>${adminStatsBarList(data?.point_distribution||[],"label","count")}</section></div>
      <div class="admin-analytics-two-col"><section class="admin-analytics-panel"><div class="admin-section-heading"><div><h2>游戏测评分布</h2><p>1–5 星的实际测评数量</p></div></div>${adminStatsBarList((data?.rating_distribution||[]).map(x=>({...x,label:`${x.rating} 星`})),"label","count")}</section>
      <section class="admin-analytics-panel"><div class="admin-section-heading"><div><h2>游戏社区参与度参考</h2><p>依据游戏关联帖子和测评记录</p></div></div><p class="admin-analytics-note">${safe(data?.game_ranking_note||"")}</p>${gameTable}</section></div>
      <section class="admin-analytics-panel admin-analytics-footnote"><strong>统计口径说明</strong><p>活跃玩家：统计期内至少发布帖子、评论、点赞、签到、提交测评、关注玩家或发送私信一次的未封禁普通玩家。积分流通余额与经验余额为当前玩家账户合计。帖子累计浏览量来自 community_posts.view_count。</p><p>目前没有独立的游戏详情页浏览量历史记录，因此不会显示“游戏详情浏览量”或以帖子浏览量冒充游戏浏览量。游戏参与度只反映社区帖子和测评互动。</p><p>历史数据从原表已有 created_at / checkin_date 记录汇总；部署 5D 前没有被采集的历史行为不会被补造。</p></section></section>`;
    $("#adminAnalyticsRange")?.addEventListener("change",event=>adminStatsPage(Number(event.target.value)));
  }catch(error){
    app.innerHTML=`<section class="admin-shell">${adminPageHeader("数据统计与分析","读取管理员统计 RPC。") }<div class="admin-notice"><strong>统计数据暂时无法读取</strong><p>${safe(adminErrorText(error))}</p><p>请确认已执行新增迁移 202611300044_qy_admin_analytics_runtime_fix.sql，并使用管理员账号访问。</p><button class="admin-small-btn" id="adminStatsRetry" type="button">重试</button></div></section>`;
    $("#adminStatsRetry")?.addEventListener("click",()=>adminStatsPage(range));
  }
}

async function adminAuditPage(page=0){
  const pageSize=50;let currentPage=Math.max(0,Number(page)||0);
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("管理操作日志","按时间、管理员、操作类型及数据对象查询。日志仅管理员可读取。")}
    <form id="adminAuditFilters" class="admin-audit-filters">
      <label><span>操作关键词</span><input id="adminAuditSearch" type="search" maxlength="80" placeholder="操作、对象或记录 ID"></label>
      <label><span>对象类型</span><select id="adminAuditEntity"><option value="">全部对象</option><option value="qy_profiles">玩家账号</option><option value="community_posts">社区帖子</option><option value="community_comments">社区评论</option><option value="game_reviews">游戏测评</option><option value="qy_avatar_requests">头像申请</option><option value="qy_games">游戏资料</option><option value="qy_game_operator_accounts">游戏运营账号</option><option value="qy_announcements">公告</option><option value="qy_redeem_codes">兑换码</option><option value="qy_site_settings">网站设置</option><option value="qy_shop_products">商城商品</option><option value="qy_shop_categories">商城分类</option><option value="qy_shop_orders">商城订单</option><option value="qy_shop_campaigns">商城活动</option><option value="qy_shop_campaign_products">活动商品关联</option></select></label>
      <label><span>操作类型</span><select id="adminAuditAction"><option value="">全部操作</option><option value="insert">新增</option><option value="update">修改</option><option value="delete">删除</option><option value="ban">封禁玩家</option><option value="unban">解除封禁</option><option value="role_change">调整角色</option><option value="player_access_update">修改玩家权限</option><option value="lock">锁定帖子</option><option value="unlock">解锁帖子</option><option value="status">修改处理状态</option><option value="approve">通过头像审核</option><option value="reject">拒绝头像申请</option><option value="shop_order_processing">订单开始处理</option><option value="shop_order_fulfilled">订单完成</option><option value="shop_order_cancelled">订单取消及退款</option><option value="game_operator_credentials_update">更新游戏运营账号</option></select></label>
      <label><span>管理员 UID（可选）</span><input id="adminAuditActor" type="text" maxlength="36" placeholder="完整 UUID"></label>
      <label><span>开始日期</span><input id="adminAuditFrom" type="date"></label><label><span>结束日期</span><input id="adminAuditTo" type="date"></label>
      <div class="admin-audit-filter-actions"><button class="primary" type="submit">应用筛选</button><button class="admin-small-btn" id="adminAuditReset" type="button">清除</button></div>
    </form>
    <div class="admin-crud-card"><div class="admin-section-heading"><div><h2>审计记录</h2><p id="adminAuditCount">正在读取…</p></div><span class="admin-audit-page-label" id="adminAuditPageLabel"></span></div><div class="admin-table-wrap"><table class="admin-data-table admin-moderation-table"><thead><tr><th>操作</th><th>对象</th><th>记录 ID</th><th>管理员</th><th>前后数据</th><th>时间</th></tr></thead><tbody id="adminAuditRows"><tr><td colspan="6">正在读取管理日志…</td></tr></tbody></table></div><div class="admin-pagination" id="adminAuditPagination"></div><p class="admin-inline-note">每页显示 ${pageSize} 条，可通过日期、管理员 UID、对象类型及操作类型筛选。数据库总数使用精确计数。</p></div></section>`;
  const form=$("#adminAuditFilters"),body=$("#adminAuditRows");
  const load=async(nextPage=currentPage)=>{
    currentPage=Math.max(0,nextPage);body.innerHTML='<tr><td colspan="6">正在读取管理日志…</td></tr>';
    try{
      const qText=$("#adminAuditSearch").value.trim().replace(/[(),.%_*\\]/g," ").replace(/\s+/g," ").slice(0,80);
      const entity=$("#adminAuditEntity").value,action=$("#adminAuditAction").value,actor=$("#adminAuditActor").value.trim();
      const from=$("#adminAuditFrom").value,to=$("#adminAuditTo").value;
      if(actor&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(actor))throw new Error("管理员 UID 格式不正确，请填写完整 UUID。");
      if(from&&to&&from>to)throw new Error("开始日期不能晚于结束日期。");
      let query=supabase.from("qy_admin_audit_logs").select("id,actor_id,action,entity_type,entity_id,old_data,new_data,created_at",{count:"exact"}).order("created_at",{ascending:false});
      if(entity)query=query.eq("entity_type",entity);
      if(action)query=query.eq("action",action);
      if(actor)query=query.eq("actor_id",actor);
      if(from)query=query.gte("created_at",new Date(`${from}T00:00:00+08:00`).toISOString());
      if(to){const end=new Date(`${to}T00:00:00+08:00`);end.setUTCDate(end.getUTCDate()+1);query=query.lt("created_at",end.toISOString())}
      if(qText)query=query.or(`action.ilike.%${qText}%,entity_type.ilike.%${qText}%,entity_id.ilike.%${qText}%`);
      const {data:rows,error,count}=await query.range(currentPage*pageSize,currentPage*pageSize+pageSize-1);if(error)throw error;
      const actorNames=await adminLoadPlayerCards((rows||[]).map(x=>x.actor_id));
      const labels={insert:"新增",update:"修改",delete:"删除",ban:"封禁玩家",unban:"解除封禁",role_change:"调整角色",lock:"锁定帖子",unlock:"解锁帖子",player_access_update:"修改玩家权限",approve:"通过头像审核",reject:"拒绝头像申请",status:"修改帖子状态",game_operator_credentials_update:"更新游戏运营账号"};
      body.innerHTML=(rows||[]).map(r=>{const detail=JSON.stringify({before:r.old_data,after:r.new_data},null,2);return `<tr><td><span class="admin-status-pill ${r.action==="delete"||r.action==="ban"?"is-off":""}">${safe(labels[r.action]||r.action)}</span></td><td>${safe(r.entity_type)}</td><td><code>${safe(r.entity_id||"—")}</code></td><td><strong>${safe(actorNames.get(r.actor_id)?.display_name||"管理员")}</strong><small>${safe(r.actor_id||"")}</small></td><td><details class="admin-audit-detail"><summary>查看详情</summary><pre>${safe(detail||"无详细数据")}</pre></details></td><td><small>${safe(new Date(r.created_at).toLocaleString("zh-CN"))}</small></td></tr>`}).join("")||'<tr><td colspan="6" class="admin-table-empty">没有符合条件的管理日志。</td></tr>';
      const total=Number(count)||0,totalPages=Math.max(1,Math.ceil(total/pageSize));
      $("#adminAuditCount").textContent=`共 ${adminStatsNumber(total)} 条记录`;
      $("#adminAuditPageLabel").textContent=`第 ${currentPage+1} / ${totalPages} 页`;
      $("#adminAuditPagination").innerHTML=`<button class="admin-small-btn" id="adminAuditPrev" type="button" ${currentPage<=0?"disabled":""}>← 上一页</button><span>显示 ${total?currentPage*pageSize+1:0}–${Math.min((currentPage+1)*pageSize,total)} 条</span><button class="admin-small-btn" id="adminAuditNext" type="button" ${currentPage+1>=totalPages?"disabled":""}>下一页 →</button>`;
      $("#adminAuditPrev")?.addEventListener("click",()=>load(currentPage-1));
      $("#adminAuditNext")?.addEventListener("click",()=>load(currentPage+1));
    }catch(error){body.innerHTML=`<tr><td colspan="6" class="admin-table-error">${safe(adminErrorText(error))}</td></tr>`;$("#adminAuditCount").textContent="查询失败";$("#adminAuditPagination").innerHTML=""}
  };
  form.addEventListener("submit",event=>{event.preventDefault();load(0)});
  $("#adminAuditReset").addEventListener("click",()=>{form.reset();load(0)});
  await load(currentPage);
}


const QY_REPORT_STATUS_LABELS={pending:"待处理",reviewing:"处理中",action_taken:"已采取措施",dismissed:"已驳回"};
async function adminContentReportsPage(){
  const pageSize=30;let currentOffset=0;let currentTotal=0;
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("玩家举报与内容治理","集中审核玩家账号、游戏资料、社区内容和聊天消息举报。举报记录仅管理员可见。")}
    <div class="qy-report-admin-intro"><strong>处理原则</strong><p>先核实内容与证据，再通过现有玩家管理、社区审核、游戏/公告/兑换码管理功能采取措施；完成后回到此处记录处理结果。私信和群聊举报仅显示举报人提交的相关消息快照，不开放整个聊天记录。</p></div>
    <div class="qy-report-admin-counts" id="qyReportAdminCounts"><div class="qy-report-count-card"><strong>—</strong><span>待处理</span></div><div class="qy-report-count-card"><strong>—</strong><span>处理中</span></div><div class="qy-report-count-card"><strong>—</strong><span>已采取措施</span></div><div class="qy-report-count-card"><strong>—</strong><span>已驳回</span></div></div>
    <form class="qy-report-bulk-toolbar" id="qyReportBulkForm"><div><strong>批量审核当前页</strong><small>最多一次处理 100 条；完成或驳回时需填写处理说明。</small></div><button class="ghost" type="button" id="qyReportSelectAll">全选 / 取消全选</button><label><span>统一处理状态</span><select name="status"><option value="reviewing">处理中</option><option value="action_taken">已采取措施</option><option value="dismissed">已驳回</option><option value="pending">重新待处理</option></select></label><label><span>统一处理备注</span><input name="admin_note" maxlength="2000" placeholder="批量处理原因（完成/驳回必填）"></label><button class="primary" type="submit">应用批量处理</button><small id="qyReportBulkStatus" role="status"></small></form>
    <form class="qy-report-admin-filter" id="qyReportAdminFilter"><label><span>处理状态</span><select name="status"><option value="">全部状态</option><option value="pending">待处理</option><option value="reviewing">处理中</option><option value="action_taken">已采取措施</option><option value="dismissed">已驳回</option></select></label><label><span>举报对象</span><select name="target_type"><option value="">全部类型</option>${Object.entries(QY_REPORT_TYPE_LABELS).map(([value,label])=>`<option value="${value}">${safe(label)}</option>`).join("")}</select></label><label class="qy-report-search"><span>关键词</span><input name="search" type="search" maxlength="100" placeholder="内容、玩家昵称或编号"></label><button class="primary" type="submit">筛选</button><button class="ghost" id="qyReportFilterReset" type="button">重置</button></form>
    <div class="qy-report-admin-list" id="qyReportAdminList"><div class="profile-loading">正在读取举报记录…</div></div>
    <div class="qy-report-admin-pagination" id="qyReportAdminPagination"></div>
  </section>`;
  const filter=$("#qyReportAdminFilter"),list=$("#qyReportAdminList"),pager=$("#qyReportAdminPagination"),counts=$("#qyReportAdminCounts");
  const routeFor=item=>{
    const route=String(item?.target_snapshot?.route||"");
    return /^#[a-z0-9/_-]+$/i.test(route)?route:"";
  };
  const renderCard=item=>{
    const typeLabel=QY_REPORT_TYPE_LABELS[item.target_type]||item.target_type;
    const reasonLabel=QY_REPORT_REASON_LABELS[item.reason]||item.reason;
    const when=item.created_at?new Date(item.created_at).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false}):"时间未知";
    const targetRoute=routeFor(item);
    const attachmentPaths=Array.isArray(item.target_snapshot?.attachments)?item.target_snapshot.attachments.filter(x=>typeof x==="string"&&x.length<500):[];
    const isPrivate=["dm_message","group_message"].includes(item.target_type);
    const moderationHref=item.target_type==="player"?"#admin/players":["community_post","community_comment","game_review"].includes(item.target_type)?"#admin/community":item.target_type==="announcement"?"#admin/announcements":item.target_type==="redeem_code"?"#admin/codes":item.target_type==="game"?"#admin/games":["dm_message","group_message"].includes(item.target_type)&&item.target_owner_id?"#admin/players":"";
    return `<article class="qy-report-card" data-report-card="${Number(item.id)}">
      <header class="qy-report-card-head"><div><label class="qy-report-select-label"><input type="checkbox" data-qy-report-select value="${Number(item.id)}" aria-label="选择举报 ${Number(item.id)}"></label><span class="qy-report-id">举报 #${Number(item.id)}</span><span class="qy-report-type">${safe(typeLabel)}</span><span class="qy-report-status status-${safe(item.status)}">${safe(QY_REPORT_STATUS_LABELS[item.status]||item.status)}</span></div><time>${safe(when)}</time></header>
      <div class="qy-report-card-title"><strong>${safe(item.target_title||"未命名内容")}</strong><small>举报人：${safe(item.reporter_name||"已注销玩家")}${item.target_owner_name?` · 内容发布者：${safe(item.target_owner_name)}`:""}</small></div>
      <div class="qy-report-reason"><b>举报原因</b><span>${safe(reasonLabel)}</span></div>
      ${item.target_excerpt?`<div class="qy-report-quoted"><b>被举报内容摘要</b><p>${safe(item.target_excerpt)}</p></div>`:""}
      ${item.details?`<div class="qy-report-details"><b>举报人补充说明</b><p>${safe(item.details).replace(/\n/g,"<br>")}</p></div>`:""}
      ${attachmentPaths.length?`<div class="qy-report-attachments"><b>举报消息附件</b><div>${attachmentPaths.map((path,index)=>`<button type="button" class="qy-report-attachment-button" data-qy-report-attachment="${safe(path)}">查看附件 ${index+1}</button>`).join("")}</div></div>`:""}
      <div class="qy-report-card-links">${targetRoute&&!isPrivate?`<a class="ghost" href="${safe(targetRoute)}">查看相关内容 ↗</a>`:""}${moderationHref?`<a class="ghost" href="${safe(moderationHref)}">打开对应管理模块 ↗</a>`:""}${item.target_owner_id?`<a class="ghost" href="#admin/appeals">玩家申诉与违规档案 ↗</a>`:""}</div>
      ${item.target_owner_id&&item.status==="action_taken"?`<details class="qy-report-violation-details"><summary>记入玩家违规历史</summary><form class="qy-report-violation-form" data-qy-report-violation="${Number(item.id)}"><label><span>严重程度</span><select name="severity"><option value="low">轻微</option><option value="medium" selected>一般</option><option value="high">严重</option></select></label><label><span>处理措施</span><input name="action_taken" maxlength="300" minlength="3" required placeholder="例如：删除违规内容并发出警告"></label><label><span>内部备注（选填）</span><textarea name="admin_note" rows="2" maxlength="2000"></textarea></label><button class="secondary" type="submit">保存违规记录</button><small data-violation-save-message role="status"></small></form></details>`:""}
      <form class="qy-report-review-form" data-qy-report-review="${Number(item.id)}"><label><span>处理状态</span><select name="status">${Object.entries(QY_REPORT_STATUS_LABELS).map(([value,label])=>`<option value="${value}" ${item.status===value?"selected":""}>${safe(label)}</option>`).join("")}</select></label><label class="qy-report-admin-note"><span>管理员处理备注${["action_taken","dismissed"].includes(item.status)?"（完成/驳回时必填）":""}</span><textarea name="admin_note" rows="2" maxlength="2000" placeholder="记录核查结果、采取的措施或驳回理由…">${safe(item.admin_note||"")}</textarea></label><div class="qy-report-review-actions"><button type="submit" class="primary">保存处理结果</button><small data-report-save-message role="status"></small></div></form>
    </article>`;
  };
  const load=async(offset=0)=>{
    currentOffset=Math.max(0,offset);list.innerHTML='<div class="profile-loading">正在读取举报记录…</div>';pager.innerHTML="";
    try{
      const {data:result,error}=await supabase.rpc("qy_admin_list_content_reports",{
        p_status:filter.elements.status.value||null,p_target_type:filter.elements.target_type.value||null,
        p_search:filter.elements.search.value.trim()||null,p_limit:pageSize,p_offset:currentOffset
      });
      if(error)throw error;
      const payload=result&&typeof result==="object"?result:{};
      const items=Array.isArray(payload.items)?payload.items:[];currentTotal=Math.max(0,Number(payload.total)||0);
      const totals=payload.counts||{};
      counts.innerHTML=["pending","reviewing","action_taken","dismissed"].map(status=>`<div class="qy-report-count-card"><strong>${Number(totals[status])||0}</strong><span>${safe(QY_REPORT_STATUS_LABELS[status])}</span></div>`).join("");
      list.innerHTML=items.map(renderCard).join("")||'<div class="panel empty"><strong>没有找到举报记录</strong><p>可以调整筛选条件，或等待玩家提交新的举报。</p></div>';
      pager.innerHTML=`<span>共 ${currentTotal.toLocaleString("zh-CN")} 条 · 当前 ${currentTotal?currentOffset+1:0}–${Math.min(currentOffset+items.length,currentTotal)}</span><div><button type="button" class="ghost" data-report-page-prev ${currentOffset<=0?"disabled":""}>上一页</button><button type="button" class="ghost" data-report-page-next ${currentOffset+pageSize>=currentTotal?"disabled":""}>下一页</button></div>`;
    }catch(error){list.innerHTML=`<div class="panel empty"><strong>举报记录读取失败</strong><p>${safe(error.message||"请确认已执行迁移 052，并检查管理员权限。")} </p></div>`;counts.innerHTML="";}
  };
  filter.addEventListener("submit",event=>{event.preventDefault();load(0)});
  $("#qyReportFilterReset")?.addEventListener("click",()=>{filter.reset();load(0)});
  pager.addEventListener("click",event=>{
    const prev=event.target.closest("[data-report-page-prev]"),next=event.target.closest("[data-report-page-next]");
    if(prev&&!prev.disabled)load(Math.max(0,currentOffset-pageSize));
    if(next&&!next.disabled)load(currentOffset+pageSize);
  });
  list.addEventListener("click",async event=>{
    const button=event.target.closest("[data-qy-report-attachment]");if(!button)return;
    button.disabled=true;const original=button.textContent;button.textContent="正在生成安全链接…";
    try{
      const {data:link,error}=await supabase.storage.from("qy-chat-media").createSignedUrl(button.dataset.qyReportAttachment,600);
      if(error)throw error;if(!link?.signedUrl)throw new Error("无法生成附件访问链接。");
      const preview=document.createElement("div");preview.className="qy-report-attachment-preview";
      preview.innerHTML=`<div role="dialog" aria-modal="true" aria-label="举报附件预览"><button type="button" class="ghost" data-close-attachment>关闭</button><img src="${safe(link.signedUrl)}" alt="举报消息附件"></div>`;
      preview.addEventListener("click",event=>{if(event.target===preview||event.target.closest("[data-close-attachment]"))preview.remove();});document.body.append(preview);
    }catch(error){toast(error.message||"附件读取失败");}
    finally{button.disabled=false;button.textContent=original;}
  });
  list.addEventListener("submit",async event=>{
    const reviewForm=event.target.closest("[data-qy-report-review]");
    if(reviewForm){
      event.preventDefault();const button=reviewForm.querySelector('[type="submit"]'),message=reviewForm.querySelector("[data-report-save-message]");
      button.disabled=true;message.textContent="正在保存…";
      try{
        const {error}=await supabase.rpc("qy_admin_update_content_report",{
          p_report_id:Number(reviewForm.dataset.qyReportReview),p_status:reviewForm.elements.status.value,p_admin_note:reviewForm.elements.admin_note.value.trim()
        });
        if(error)throw error;toast("举报处理结果已保存。");await load(currentOffset);
      }catch(error){message.textContent=error.message||"保存失败，请稍后重试。";message.classList.add("is-error");button.disabled=false;}
      return;
    }
    const violationForm=event.target.closest("[data-qy-report-violation]");
    if(violationForm){
      event.preventDefault();const button=violationForm.querySelector('[type="submit"]'),message=violationForm.querySelector("[data-violation-save-message]");
      button.disabled=true;message.textContent="正在保存…";
      try{
        const {error}=await supabase.rpc("qy_admin_record_player_violation",{
          p_report_id:Number(violationForm.dataset.qyReportViolation),p_severity:violationForm.elements.severity.value,
          p_action_taken:violationForm.elements.action_taken.value.trim(),p_admin_note:violationForm.elements.admin_note.value.trim()
        });
        if(error)throw error;toast("玩家违规历史已记录。");await load(currentOffset);
      }catch(error){message.textContent=error.message||"违规记录保存失败。";message.classList.add("is-error");button.disabled=false;}
    }
  });
  $("#qyReportSelectAll")?.addEventListener("click",()=>{
    const boxes=[...list.querySelectorAll("[data-qy-report-select]")],all=boxes.length>0&&boxes.every(box=>box.checked);
    boxes.forEach(box=>box.checked=!all);
    $("#qyReportSelectAll").textContent=all?"全选当前页":"取消全选";
  });
  $("#qyReportBulkForm")?.addEventListener("submit",async event=>{
    event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]'),status=$("#qyReportBulkStatus");
    const selected=[...list.querySelectorAll("[data-qy-report-select]:checked")].map(box=>Number(box.value)).filter(Number.isSafeInteger);
    if(!selected.length){status.textContent="请先勾选需要处理的举报。";return;}
    if(selected.length>100){status.textContent="每批最多选择 100 条。";return;}
    const nextStatus=form.elements.status.value,note=form.elements.admin_note.value.trim();
    if(["action_taken","dismissed"].includes(nextStatus)&&note.length<3){status.textContent="批量完成或驳回时，处理备注至少需要 3 个字符。";return;}
    if(!confirm(`确定将当前选中的 ${selected.length} 条举报统一更新为“${QY_REPORT_STATUS_LABELS[nextStatus]}”吗？`))return;
    button.disabled=true;status.textContent="正在批量处理…";
    try{
      const updates=selected.map(report_id=>({report_id,status:nextStatus,admin_note:note}));
      const {data:updated,error}=await supabase.rpc("qy_admin_bulk_update_content_reports",{p_updates:updates});
      if(error)throw error;toast(`已批量处理 ${Number(updated)||selected.length} 条举报。`);status.textContent="处理完成。";await load(currentOffset);
    }catch(error){status.textContent=error.message||"批量处理失败。";status.classList.add("is-error");button.disabled=false;}
  });
  await load(0);
}

async function adminContentAppealsPage(){
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("举报申诉与违规档案","复核玩家对举报结果提出的申诉，并为已采取措施的玩家建立可追溯违规历史。")}
    <section class="admin-support-panel"><div class="support-ticket-section-heading"><div><span class="profile-kicker">CONTENT REPORT APPEALS</span><h2>申诉审核队列</h2><p>通过申诉后，原举报自动回到“处理中”，管理员需要重新核查。</p></div><label class="admin-appeal-filter-label">状态<select id="adminAppealStatus"><option value="pending">待审核</option><option value="accepted">已通过</option><option value="rejected">未通过</option><option value="">全部</option></select></label></div><div id="adminAppealList"><p class="profile-loading">正在读取申诉队列…</p></div></section>
    <section class="admin-support-panel"><div class="support-ticket-section-heading"><div><span class="profile-kicker">PLAYER VIOLATION HISTORY</span><h2>玩家违规档案查询</h2><p>输入玩家 UID，查看该玩家历次经管理员确认的违规记录。相同举报编号只保留一条档案。</p></div></div><form id="adminViolationSearchForm" class="admin-support-filter"><label class="admin-support-search">玩家 UID<input name="player_id" type="text" maxlength="36" required placeholder="玩家完整 UUID"></label><button class="primary" type="submit">查询档案</button></form><div id="adminViolationList"></div></section>
  </section>`;
  const statusSelect=$("#adminAppealStatus"),appealHost=$("#adminAppealList"),violationHost=$("#adminViolationList");
  const loadAppeals=async()=>{
    appealHost.innerHTML='<p class="profile-loading">正在读取申诉队列…</p>';
    try{
      const {data:result,error}=await supabase.rpc("qy_admin_list_content_report_appeals",{p_status:statusSelect.value||null,p_limit:100,p_offset:0});if(error)throw error;
      const items=Array.isArray(result?.items)?result.items:[];
      appealHost.innerHTML=items.length?`<div class="admin-appeal-list">${items.map(item=>`<article class="admin-appeal-card"><div class="support-ticket-card-top"><strong>申诉 #${Number(item.id)} · 原举报 #${Number(item.report_id)}</strong><span class="support-ticket-status ${safe(item.status)}">${safe(appealStatusLabel(item.status))}</span></div><h3>${safe(item.target_title||"举报内容")}</h3><div class="support-ticket-meta"><span>申诉人：${safe(item.appellant_name)}</span><span>${item.appeal_as==="content_owner"?"内容发布者申诉":"举报人申诉"}</span><span>${safe(supportTime(item.created_at))}</span></div><p><strong>申诉理由：</strong>${safe(item.reason)}</p>${item.details?`<p>${safe(item.details)}</p>`:""}<div class="support-ticket-meta"><span>原举报当前状态：${safe(item.report_status)}</span><span>举报对象：${safe(item.target_type)}</span>${item.target_owner_id?`<span>对象 UID：${safe(item.target_owner_id)}</span>`:""}</div>${item.status==="pending"?`<form class="admin-appeal-review-form" data-admin-appeal="${Number(item.id)}"><label>处理结果<select name="status"><option value="accepted">通过申诉</option><option value="rejected">驳回申诉</option></select></label><label>处理说明<textarea name="admin_note" minlength="3" maxlength="2000" required placeholder="说明复核依据及结果"></textarea></label><button class="primary" type="submit">保存申诉结果</button><small role="status"></small></form>`:`<p class="support-ticket-closed-note">管理员处理说明：${safe(item.admin_note||"无")}</p>`}</article>`).join("")}`:'<div class="support-ticket-empty">当前没有符合条件的申诉。</div>';
    }catch(error){appealHost.innerHTML=`<p class="support-ticket-empty is-error">申诉队列读取失败：${safe(error.message||"请确认已部署内容治理 2.0 迁移")}</p>`;}
  };
  statusSelect.addEventListener("change",loadAppeals);
  appealHost.addEventListener("submit",async event=>{
    const form=event.target.closest("[data-admin-appeal]");if(!form)return;event.preventDefault();
    const button=form.querySelector("button[type=submit]"),message=form.querySelector("small"),values=new FormData(form);
    button.disabled=true;message.textContent="正在保存…";
    try{
      const {error}=await supabase.rpc("qy_admin_update_content_report_appeal",{p_appeal_id:Number(form.dataset.adminAppeal),p_status:values.get("status"),p_admin_note:String(values.get("admin_note")||"").trim()});
      if(error)throw error;toast("申诉处理结果已保存。");await loadAppeals();
    }catch(error){message.textContent=error.message||"保存失败";message.classList.add("is-error");button.disabled=false;}
  });
  $("#adminViolationSearchForm")?.addEventListener("submit",async event=>{
    event.preventDefault();const form=event.currentTarget,button=form.querySelector("button[type=submit]"),uid=form.elements.player_id.value.trim();
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uid)){violationHost.innerHTML='<p class="support-ticket-empty is-error">请输入有效的玩家 UUID。</p>';return;}
    button.disabled=true;violationHost.innerHTML='<p class="profile-loading">正在读取违规档案…</p>';
    try{
      const {data:result,error}=await supabase.rpc("qy_admin_list_player_violations",{p_player_id:uid,p_limit:200,p_offset:0});if(error)throw error;
      const items=Array.isArray(result?.items)?result.items:[];
      violationHost.innerHTML=`<div class="admin-support-summary">玩家 ${safe(uid)} · 累计确认违规 ${Number(result?.total)||0} 次</div>${items.length?`<div class="admin-violation-list">${items.map(item=>`<article class="admin-violation-card"><div class="support-ticket-card-top"><strong>违规记录 #${Number(item.id)} · 举报 #${Number(item.report_id)}</strong><span class="support-ticket-status ${item.severity==="high"?"closed":item.severity==="medium"?"waiting_user":"open"}">${item.severity==="high"?"严重":item.severity==="medium"?"一般":"轻微"}</span></div><h3>${safe(item.report_title||item.violation_type)}</h3><p><strong>处理措施：</strong>${safe(item.action_taken)}</p>${item.admin_note?`<p><strong>内部备注：</strong>${safe(item.admin_note)}</p>`:""}<small>${safe(supportTime(item.created_at))} · 管理员 ${safe(item.issued_by)}</small></article>`).join("")}</div>`:'<div class="support-ticket-empty">该玩家暂无已确认的违规历史。</div>'}`;
    }catch(error){violationHost.innerHTML=`<p class="support-ticket-empty is-error">违规档案读取失败：${safe(error.message||"请稍后重试")}</p>`;}
    finally{button.disabled=false;}
  });
  await loadAppeals();
}

async function adminPage(section="overview",subsection=null){
  if(!supabase||!activeSession?.user?.id){
    app.innerHTML=`<section class="panel empty"><h2>青衣网站管理后台</h2><p>请先登录具有网站管理员权限的账号。</p><button class="primary" id="adminLoginBtn" type="button">登录 / 注册</button></section>`;
    $("#adminLoginBtn")?.addEventListener("click",openAuth);return;
  }
  app.innerHTML=`<section class="panel empty"><div class="loading-spinner"></div><p>正在验证管理员权限…</p></section>`;
  try{
    const isAdmin=await getCachedAdminPermission();
    if(isAdmin!==true){app.innerHTML=`<section class="panel empty"><h2>无权访问</h2><p>当前账号没有青衣网站管理员权限。游戏运营后台与本管理后台相互独立。</p><a class="primary" href="#home">返回首页</a></section>`;return;}
    if(section==="games"){await adminGamesPage();return}
    if(section==="sources"){await adminGameSourcesPage(subsection?decodeURIComponent(subsection):null);return}
    if(section==="seasons"){await adminSeasonsPage();return}
    if(section==="operators"){await adminGameOperatorsPage(subsection?decodeURIComponent(subsection):null);return}
    if(section==="announcements"){await adminAnnouncementsPage();return}
    if(section==="codes"){await adminCodesPage();return}
    if(section==="players"){await adminPlayersPage();return}
    if(section==="community"){await adminCommunityPage(["posts","comments","reviews","avatars"].includes(subsection)?subsection:"posts");return}
    if(section==="reports"){await adminContentReportsPage();return}
    if(section==="appeals"){await adminContentAppealsPage();return}
    if(section==="support"){await adminSupportTicketsPage();return}
    if(section==="audit"){await adminAuditPage();return}
    if(section==="stats"){await adminStatsPage(30);return}
    if(section==="shop"){await adminShopPage(["products","categories","orders","campaigns"].includes(subsection)?subsection:"overview");return}
    if(section!=="overview"){
      const moduleNames={stats:"数据统计"};
      app.innerHTML=`<section class="admin-shell">${adminPageHeader(moduleNames[section]||"管理模块","该模块将在第五阶段 5D 实施。") }<div class="admin-notice"><strong>尚未开放</strong><p>玩家管理与社区审核已在第五阶段 5C 开放；完整数据统计与趋势分析将在 5D 实施。</p></div></section>`;return;
    }
    const [{data:stats,error:statsError},{data:audit,error:auditError}]=await Promise.all([supabase.rpc("qy_admin_get_dashboard_stats"),supabase.from("qy_admin_audit_logs").select("id,action,entity_type,entity_id,created_at").order("created_at",{ascending:false}).limit(8)]);
    if(statsError)throw statsError;if(auditError)throw auditError;
    const cards=[["游戏资料",stats.games,"已发布 "+stats.published_games,"🎮","games"],["公告内容",stats.announcements,"已发布 "+stats.published_announcements,"📢","announcements"],["兑换码",stats.redeem_codes,"按游戏分别管理","🎟️","codes"],["玩家账号",stats.players,"封禁 "+stats.banned_players,"👥","players"],["社区帖子",stats.community_posts,"评论 "+stats.community_comments,"💬","community"],["游戏测评",stats.game_reviews,"头像待审核 "+stats.pending_avatar_requests,"⭐","community/reviews"]];
    const actionLabels={insert:"新增",update:"修改",delete:"删除",ban:"封禁玩家",unban:"解除封禁",role_change:"调整玩家角色",lock:"锁定帖子",unlock:"解除锁定",player_access_update:"修改玩家权限",approve:"通过头像审核",reject:"拒绝头像申请",status:"修改帖子状态",shop_order_processing:"订单开始处理",shop_order_fulfilled:"订单完成",shop_order_cancelled:"订单取消及退款",game_operator_credentials_update:"更新游戏运营账号"};
    app.innerHTML=`<section class="admin-shell"><header class="admin-header"><div><span class="admin-eyebrow">QINGYI CONTROL CENTER</span><h1>青衣网站管理后台</h1><p>欢迎回来，${safe(activeSession.user.email||"网站管理员")}。游戏后台链接仍属于各款游戏自身，本后台只管理青衣游戏平台。</p></div><span class="admin-secure-pill">管理员权限已验证</span></header>
      <div class="admin-source-banner"><span class="admin-source-dot"></span><div><strong>内容数据源：Supabase 数据库</strong><p>游戏、公告、兑换码、站点设置及商城目录均从 Supabase 读取；前台不使用本地 JSON 业务数据回退。</p></div></div>
      <div class="admin-stats-grid">${cards.map(([label,value,sub,icon,href])=>`<a class="admin-stat-card" href="#admin/${href}"><span class="admin-stat-icon">${icon}</span><strong>${Number(value||0).toLocaleString("zh-CN")}</strong><b>${label}</b><small>${safe(sub)}</small></a>`).join("")}</div>
      <div class="admin-module-grid" aria-label="其他管理工具">
        <a class="admin-stat-card admin-module-stat-card" href="#admin/operators"><span class="admin-stat-icon">🔐</span><strong>→</strong><b>游戏运营后台模板</b><small>集中保存游戏运营地址、账号及加密密码</small></a>
        <a class="admin-stat-card admin-module-stat-card" href="#admin/stats"><span class="admin-stat-icon">📈</span><strong>→</strong><b>数据统计</b><small>玩家、内容与社区活动趋势分析</small></a>
        <a class="admin-stat-card admin-module-stat-card" href="#admin/shop"><span class="admin-stat-icon">🛍️</span><strong>→</strong><b>青衣商城</b><small>商品目录、分类、积分定价、订单与库存</small></a>
        <a class="admin-stat-card admin-module-stat-card" href="#admin/reports"><span class="admin-stat-icon">🛡️</span><strong>→</strong><b>玩家举报与内容治理</b><small>审核举报、记录处理结果及跟进违规内容</small></a>
        <a class="admin-stat-card admin-module-stat-card" href="#admin/appeals"><span class="admin-stat-icon">⚖️</span><strong>→</strong><b>举报申诉与违规档案</b><small>复核申诉、记录重复违规历史</small></a>
        <a class="admin-stat-card admin-module-stat-card" href="#admin/support"><span class="admin-stat-icon">🎫</span><strong>→</strong><b>站内客服工单</b><small>工单编号、状态流转、客服回复与内部处理记录</small></a>
        <a class="admin-stat-card admin-module-stat-card" href="#admin/sources"><span class="admin-stat-icon">🔎</span><strong>→</strong><b>游戏资料来源管理</b><small>记录官方来源、核实状态和下次复核日期</small></a>
        <a class="admin-stat-card admin-module-stat-card" href="#admin/seasons"><span class="admin-stat-icon">🏆</span><strong>→</strong><b>赛季与徽章运营</b><small>创建赛季、重建排行榜并结算前三名限定徽章</small></a>
      </div>
      <section class="admin-audit-card"><div class="admin-section-heading"><div><h2>最近管理操作</h2><p>仅展示由管理员权限操作产生的记录。</p></div><a href="#admin/audit">查看全部 →</a></div>${audit?.length?`<div class="admin-audit-list">${audit.map(item=>`<div><span>${safe(actionLabels[item.action]||item.action)}</span><strong>${safe(item.entity_type)} · ${safe(item.entity_id||"—")}</strong><time>${safe(new Date(item.created_at).toLocaleString("zh-CN"))}</time></div>`).join("")}</div>`:'<p class="admin-empty-note">暂无管理操作记录。</p>'}</section></section>`;
  }catch(error){app.innerHTML=`<section class="panel empty"><h2>管理后台加载失败</h2><p>${safe(error.message||"请确认已执行第五阶段数据库迁移。")}</p><a href="#home">返回首页</a></section>`}
}

async function adminGameSourcesPage(gameId=null){
  await adminLoadGames();
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("游戏资料来源管理","记录游戏官方资料来源、核实状态与下次复核日期。来源备注仅管理员可见，不会输出到玩家端。")}<div class="admin-crud-toolbar"><label class="admin-search-field"><span>选择游戏</span><select id="adminSourceGameFilter" class="admin-toolbar-select"><option value="">全部游戏</option>${adminCache.games.map(game=>`<option value="${safe(game.id)}" ${game.id===gameId?"selected":""}>${safe(game.name)}</option>`).join("")}</select></label><button type="button" class="primary" id="adminSourceNew">＋ 新增来源</button></div><div class="admin-crud-card"><div class="admin-section-heading"><div><h2>来源记录</h2><p>优先处理待核实或已过复核日期的资料来源。</p></div></div><div id="adminSourceRows"><div class="profile-loading">正在读取来源台账…</div></div></div><div id="adminSourceFormHost"></div></section>`;
  const filter=$("#adminSourceGameFilter"),rowsHost=$("#adminSourceRows"),formHost=$("#adminSourceFormHost");
  let rows=[];
  async function loadRows(){
    rowsHost.innerHTML='<div class="profile-loading">正在读取来源台账…</div>';
    const {data,error}=await supabase.rpc("qy_admin_game_sources_list",{p_game_id:filter.value||null});
    if(error)throw error;rows=Array.isArray(data)?data:[];
    rowsHost.innerHTML=rows.length?`<div class="admin-table-wrap"><table class="admin-data-table"><thead><tr><th>游戏 / 来源</th><th>类型</th><th>状态</th><th>核实时间</th><th>下次复核</th><th>操作</th></tr></thead><tbody>${rows.map(row=>{let sourceHref="";try{const parsed=new URL(row.source_url);if(["https:","http:"].includes(parsed.protocol))sourceHref=parsed.href;}catch{}return `<tr><td><div class="admin-primary-cell"><strong>${safe((adminCache.games.find(g=>g.id===row.game_id)||{}).name||row.game_id)} · ${safe(row.source_name)}</strong>${sourceHref?`<a href="${safe(sourceHref)}" target="_blank" rel="noopener noreferrer">${safe(row.source_url)}</a>`:`<small>${safe(row.source_url)}</small>`}<small>${safe(row.notes||"无内部备注")}</small></div></td><td>${({official_site:"官方网站",publisher:"发行商",official_social:"官方社交账号",app_store:"应用商店",community:"社区资料",other:"其他"})[row.source_type]||"其他"}</td><td><span class="admin-status-pill ${row.verification_status==="verified"?"is-live":row.verification_status==="stale"?"is-off":""}">${({pending:"待核实",verified:"已核实",stale:"资料过期"})[row.verification_status]||row.verification_status}</span></td><td>${safe(row.verified_at?profileFormatDate(row.verified_at,true):"尚未核实")}</td><td>${safe(row.next_review_at||"未设置")}</td><td><div class="admin-row-actions"><button type="button" class="admin-small-btn" data-source-edit="${safe(row.id)}">编辑</button><button type="button" class="admin-small-btn is-danger" data-source-delete="${safe(row.id)}">删除</button></div></td></tr>`}).join("")}</tbody></table></div>`:'<p class="admin-empty-note">暂无资料来源。可以新增游戏官网、发行商或官方社交账号。</p>';
  }
  function openForm(source=null){
    const item=source||{};
    formHost.innerHTML=`<section class="admin-crud-card admin-editor-card"><div class="admin-section-heading"><div><h2>${source?"编辑资料来源":"新增资料来源"}</h2><p>只保存公开来源网址及内部核实记录，不要在这里保存账号密码。</p></div><button type="button" class="admin-small-btn" id="adminSourceClose">关闭</button></div><form id="adminSourceForm" class="admin-data-form"><div class="admin-form-grid"><input type="hidden" name="source_id" value="${safe(item.id||"")}"><label class="admin-form-field"><span>所属游戏</span><select name="game_id" required>${adminCache.games.map(game=>`<option value="${safe(game.id)}" ${(item.game_id||filter.value)===game.id?"selected":""}>${safe(game.name)}</option>`).join("")}</select></label><label class="admin-form-field"><span>来源类型</span><select name="source_type"><option value="official_site" ${item.source_type==="official_site"?"selected":""}>官方网站</option><option value="publisher" ${item.source_type==="publisher"?"selected":""}>发行商</option><option value="official_social" ${item.source_type==="official_social"?"selected":""}>官方社交账号</option><option value="app_store" ${item.source_type==="app_store"?"selected":""}>应用商店</option><option value="community" ${item.source_type==="community"?"selected":""}>社区资料</option><option value="other" ${item.source_type==="other"?"selected":""}>其他</option></select></label><label class="admin-form-field"><span>来源名称</span><input name="source_name" required maxlength="120" value="${safe(item.source_name||"")}" placeholder="例如：游戏官网"></label><label class="admin-form-field"><span>来源网址</span><input name="source_url" type="url" required maxlength="2048" value="${safe(item.source_url||"")}" placeholder="https://"></label><label class="admin-form-field"><span>核实状态</span><select name="verification_status"><option value="pending" ${item.verification_status==="pending"||!item.verification_status?"selected":""}>待核实</option><option value="verified" ${item.verification_status==="verified"?"selected":""}>已核实</option><option value="stale" ${item.verification_status==="stale"?"selected":""}>资料过期</option></select></label><label class="admin-form-field"><span>下次复核日期</span><input name="next_review_at" type="date" value="${safe(item.next_review_at||"")}"></label></div><label class="admin-form-field"><span>内部备注（仅管理员可见）</span><textarea name="notes" rows="3" maxlength="2000">${safe(item.notes||"")}</textarea></label><div class="admin-form-actions"><button class="primary" type="submit">保存来源记录</button><button class="admin-small-btn" type="button" id="adminSourceCancel">取消</button></div><p class="admin-form-message" data-admin-form-message role="status"></p></form></section>`;
    const close=adminMountEditorModal(formHost);$("#adminSourceClose")?.addEventListener("click",close);$("#adminSourceCancel")?.addEventListener("click",close);
    $("#adminSourceForm")?.addEventListener("submit",async event=>{
      event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]');button.disabled=true;
      try{
        const {data,error}=await supabase.rpc("qy_admin_game_source_upsert",{
          p_source_id:form.elements.source_id.value||null,p_game_id:form.elements.game_id.value,
          p_source_type:form.elements.source_type.value,p_source_name:form.elements.source_name.value.trim(),
          p_source_url:form.elements.source_url.value.trim(),p_notes:form.elements.notes.value,
          p_verification_status:form.elements.verification_status.value,p_next_review_at:form.elements.next_review_at.value||null
        });
        if(error)throw error;if(!data)throw new Error("数据库未返回来源记录编号");
        close();toast("游戏资料来源已保存。");await loadRows();
      }catch(error){adminSetMessage(form,adminErrorText(error),true);button.disabled=false;}
    });
  }
  try{await loadRows();}catch(error){rowsHost.innerHTML=`<p class="admin-table-error">${safe(adminErrorText(error))}</p>`;}
  filter?.addEventListener("change",async()=>{try{await loadRows();}catch(error){toast(adminErrorText(error));}});
  $("#adminSourceNew")?.addEventListener("click",()=>openForm());
  rowsHost.addEventListener("click",async event=>{
    const edit=event.target.closest("[data-source-edit]"),remove=event.target.closest("[data-source-delete]");
    if(edit){openForm(rows.find(row=>String(row.id)===edit.dataset.sourceEdit));return;}
    if(remove){if(!confirm("确定删除这条来源记录吗？"))return;remove.disabled=true;try{const {error}=await supabase.rpc("qy_admin_game_source_delete",{p_source_id:remove.dataset.sourceDelete});if(error)throw error;toast("来源记录已删除。");await loadRows();}catch(error){toast(adminErrorText(error));remove.disabled=false;}}
  });
}

async function adminSeasonsPage(){
  app.innerHTML=`<section class="admin-shell">${adminPageHeader("赛季与徽章运营","创建赛季、管理起止时间、重建赛季积分并在赛季结束后结算前三名限定徽章。赛季分数来源于赛季期间的经验流水。")}<div class="admin-crud-toolbar"><button type="button" class="primary" id="adminSeasonNew">＋ 创建赛季</button></div><div class="admin-crud-card"><div id="adminSeasonRows"><div class="profile-loading">正在读取赛季…</div></div></div><div id="adminSeasonFormHost"></div></section>`;
  const host=$("#adminSeasonRows"),formHost=$("#adminSeasonFormHost");let rows=[];
  async function load(){
    const {data,error}=await supabase.rpc("qy_admin_seasons_list");if(error)throw error;rows=Array.isArray(data)?data:[];
    host.innerHTML=rows.length?`<div class="admin-table-wrap"><table class="admin-data-table"><thead><tr><th>赛季</th><th>时间</th><th>状态</th><th>参与人数</th><th>前三名青衣币奖励</th><th>操作</th></tr></thead><tbody>${rows.map(row=>`<tr><td><div class="admin-primary-cell"><strong>${safe(row.name)}</strong><small>${safe(row.season_key)}</small></div></td><td>${safe(profileFormatDate(row.starts_at,true))}<br>至 ${safe(profileFormatDate(row.ends_at,true))}</td><td><span class="admin-status-pill ${row.status==="active"?"is-live":row.status==="completed"?"is-off":""}">${({draft:"草稿",active:"进行中",completed:"已结束"})[row.status]}</span></td><td>${Number(row.player_count)||0}</td><td>🥇 ${Number(row.reward_rank1_qingyi_coins||0).toLocaleString("zh-CN")}<br>🥈 ${Number(row.reward_rank2_qingyi_coins||0).toLocaleString("zh-CN")}<br>🥉 ${Number(row.reward_rank3_qingyi_coins||0).toLocaleString("zh-CN")}</td><td><div class="admin-row-actions">${row.status!=="completed"?`<button class="admin-small-btn" type="button" data-season-edit="${safe(row.id)}">编辑</button><button class="admin-small-btn" type="button" data-season-rebuild="${safe(row.id)}">重建积分</button>${row.status==="active"&&Date.parse(row.ends_at)<=Date.now()?`<button class="admin-small-btn is-danger" type="button" data-season-finalize="${safe(row.id)}">结算并发放奖励</button>`:""}`:"<small>已结算，排名与徽章已封存</small>"}</div></td></tr>`).join("")}</tbody></table></div>`:'<p class="admin-empty-note">还没有赛季。创建赛季后，将从设定的开始时间累计玩家经验。</p>';
  }
  function openForm(row=null){
    const item=row||{},toInput=value=>{if(!value)return "";const date=new Date(value);if(Number.isNaN(date.getTime()))return "";const local=new Date(date.getTime()-date.getTimezoneOffset()*60000);return local.toISOString().slice(0,16);};
    formHost.innerHTML=`<section class="admin-crud-card admin-editor-card"><div class="admin-section-heading"><div><h2>${row?"编辑赛季":"创建赛季"}</h2><p>只有进行中且处于有效时间范围内的赛季会接收新经验流水。建议提前创建为草稿，确认时间后再开启。</p></div><button type="button" class="admin-small-btn" id="adminSeasonClose">关闭</button></div><form id="adminSeasonForm" class="admin-data-form"><div class="admin-form-grid"><label class="admin-form-field"><span>赛季编号（唯一）</span><input name="season_key" required maxlength="32" pattern="[A-Za-z0-9_-]{2,32}" value="${safe(item.season_key||"")}" ${row?"readonly":""} placeholder="例如 S1"></label><label class="admin-form-field"><span>赛季名称</span><input name="name" required maxlength="80" value="${safe(item.name||"")}" placeholder="例如 青衣启元"></label><label class="admin-form-field"><span>开始时间</span><input name="starts_at" type="datetime-local" required value="${safe(toInput(item.starts_at))}"></label><label class="admin-form-field"><span>结束时间</span><input name="ends_at" type="datetime-local" required value="${safe(toInput(item.ends_at))}"></label><label class="admin-form-field"><span>赛季状态</span><select name="status"><option value="draft" ${item.status==="draft"||!item.status?"selected":""}>草稿</option><option value="active" ${item.status==="active"?"selected":""}>进行中</option></select></label>${adminHtmlField("第一名青衣币奖励","reward_rank1_qingyi_coins",item.reward_rank1_qingyi_coins??0,"number",'min="0" max="1000000000" step="1"')}${adminHtmlField("第二名青衣币奖励","reward_rank2_qingyi_coins",item.reward_rank2_qingyi_coins??0,"number",'min="0" max="1000000000" step="1"')}${adminHtmlField("第三名青衣币奖励","reward_rank3_qingyi_coins",item.reward_rank3_qingyi_coins??0,"number",'min="0" max="1000000000" step="1"')}</div><label class="admin-form-field"><span>赛季说明</span><textarea name="description" rows="3" maxlength="1000">${safe(item.description||"")}</textarea></label><div class="admin-form-actions"><button class="primary" type="submit">保存赛季</button><button class="admin-small-btn" type="button" id="adminSeasonCancel">取消</button></div><p class="admin-form-message" data-admin-form-message role="status"></p></form></section>`;
    const close=adminMountEditorModal(formHost);$("#adminSeasonClose")?.addEventListener("click",close);$("#adminSeasonCancel")?.addEventListener("click",close);
    $("#adminSeasonForm")?.addEventListener("submit",async event=>{
      event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]');button.disabled=true;
      try{
        const {data,error}=await supabase.rpc("qy_admin_season_save_with_coin_rewards",{
          p_season_key:form.elements.season_key.value.trim(),p_name:form.elements.name.value.trim(),p_description:form.elements.description.value,
          p_starts_at:adminLocalDateTimeToIso(form.elements.starts_at.value),p_ends_at:adminLocalDateTimeToIso(form.elements.ends_at.value),p_status:form.elements.status.value,
          p_reward_rank1_qingyi_coins:Number(form.elements.reward_rank1_qingyi_coins.value)||0,p_reward_rank2_qingyi_coins:Number(form.elements.reward_rank2_qingyi_coins.value)||0,p_reward_rank3_qingyi_coins:Number(form.elements.reward_rank3_qingyi_coins.value)||0
        });if(error)throw error;if(!data)throw new Error("数据库未确认赛季保存");
        close();toast("赛季资料已保存。");await load();
      }catch(error){adminSetMessage(form,adminErrorText(error),true);button.disabled=false;}
    });
  }
  try{await load();}catch(error){host.innerHTML=`<p class="admin-table-error">${safe(adminErrorText(error))}</p>`;}
  $("#adminSeasonNew")?.addEventListener("click",()=>openForm());
  host.addEventListener("click",async event=>{
    const edit=event.target.closest("[data-season-edit]"),rebuild=event.target.closest("[data-season-rebuild]"),finalize=event.target.closest("[data-season-finalize]");
    if(edit){openForm(rows.find(row=>row.id===edit.dataset.seasonEdit));return;}
    if(rebuild){rebuild.disabled=true;try{const {data,error}=await supabase.rpc("qy_admin_rebuild_season_scores",{p_season_id:rebuild.dataset.seasonRebuild});if(error)throw error;toast(`赛季积分重建完成，统计 ${Number(data)||0} 位玩家。`);await load();}catch(error){toast(adminErrorText(error));}finally{rebuild.disabled=false;}return;}
    if(finalize){const row=rows.find(item=>item.id===finalize.dataset.seasonFinalize);if(!confirm(`确定结算「${row?.name||"该赛季"}」吗？赛季前三名将获得限定徽章及配置的青衣币奖励，结算后不可撤销。`))return;finalize.disabled=true;try{const {data,error}=await supabase.rpc("qy_admin_season_finalize",{p_season_id:finalize.dataset.seasonFinalize});if(error)throw error;toast(`赛季结算完成：${Number(data?.badges_awarded)||0} 枚排名徽章、${Number(data?.qingyi_coins_awarded)||0} 青衣币已发放。`);await load();}catch(error){toast(adminErrorText(error));}finally{finalize.disabled=false;}}
  });
}

function supportCategoryLabel(value){
  return ({account:"账号问题",game:"游戏问题",payment:"充值与支付",order:"订单与商城",website:"网站功能",report:"举报与申诉",other:"其他问题"})[value]||"其他问题";
}
function supportStatusLabel(value){
  return ({open:"待客服处理",in_progress:"处理中",waiting_user:"等待玩家回复",resolved:"已解决",closed:"已关闭"})[value]||value||"未知状态";
}
function supportTime(value){
  const date=value?new Date(value):null;
  return date&&!Number.isNaN(date.getTime())?date.toLocaleString("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}):"时间未知";
}
function supportTicketCard(ticket,admin=false){
  return `<article class="support-ticket-card ${safe(ticket.status)}"><div class="support-ticket-card-top"><strong>${safe(ticket.ticket_code||`QY-${ticket.id}`)}</strong><span class="support-ticket-status ${safe(ticket.status)}">${safe(supportStatusLabel(ticket.status))}</span></div><h3>${safe(ticket.subject)}</h3><div class="support-ticket-meta"><span>${safe(supportCategoryLabel(ticket.category))}</span><span>${safe(supportTime(ticket.last_message_at||ticket.created_at))}</span>${admin?`<span>玩家：${safe(ticket.user_name||"青衣玩家")}</span>`:""}</div><p>${safe(ticket.last_message||"暂无消息")}</p><button class="secondary support-ticket-open" type="button" data-support-ticket-id="${safe(ticket.id)}">查看工单详情 →</button></article>`;
}
async function loadMySupportTickets(){
  const host=$("#supportTicketList");
  if(!host)return;
  if(!activeSession?.user?.id){host.innerHTML=`<div class="support-ticket-empty"><strong>登录后管理你的客服工单</strong><p>工单会绑定当前账号，可随时查看客服回复与处理状态。</p><button class="primary" id="supportTicketLogin" type="button">登录 / 注册</button></div>`;$("#supportTicketLogin")?.addEventListener("click",openAuth);return;}
  if(!supabase){host.innerHTML='<p class="support-ticket-empty">账号服务暂不可用，请刷新后重试。</p>';return;}
  host.innerHTML='<p class="profile-loading">正在读取你的工单…</p>';
  try{
    const {data:result,error}=await supabase.rpc("qy_support_list_my_tickets",{p_limit:30,p_offset:0});
    if(error)throw error;
    const items=Array.isArray(result?.items)?result.items:[];
    host.innerHTML=items.length?`<div class="support-ticket-list">${items.map(item=>supportTicketCard(item)).join("")}</div>`:'<div class="support-ticket-empty"><strong>暂时没有客服工单</strong><p>遇到账号、充值、游戏或网站问题时，可以在上方提交第一张工单。</p></div>';
    host.querySelectorAll("[data-support-ticket-id]").forEach(button=>button.addEventListener("click",()=>loadSupportTicketDetail(button.dataset.supportTicketId)));
  }catch(error){host.innerHTML=`<p class="support-ticket-empty is-error">工单列表读取失败：${safe(error.message||"请稍后重试")}</p>`;}
}
async function loadSupportTicketDetail(ticketId){
  const host=$("#supportTicketDetail");
  if(!host||!supabase)return;
  host.innerHTML='<p class="profile-loading">正在读取工单详情…</p>';
  try{
    const {data:result,error}=await supabase.rpc("qy_support_get_ticket",{p_ticket_id:Number(ticketId)});
    if(error)throw error;
    const ticket=result?.ticket;
    if(!ticket)throw new Error("工单资料不存在");
    const messages=Array.isArray(result.messages)?result.messages:[];
    host.innerHTML=`<section class="support-ticket-detail-card"><div class="support-ticket-card-top"><div><span class="profile-kicker">${safe(ticket.ticket_code)}</span><h2>${safe(ticket.subject)}</h2></div><span class="support-ticket-status ${safe(ticket.status)}">${safe(supportStatusLabel(ticket.status))}</span></div><div class="support-ticket-meta"><span>${safe(supportCategoryLabel(ticket.category))}</span><span>创建于 ${safe(supportTime(ticket.created_at))}</span></div><div class="support-ticket-thread">${messages.map(message=>`<article class="support-ticket-message ${message.sender_is_admin?"from-support":"from-player"}"><div><strong>${safe(message.sender_is_admin?"青衣客服":message.sender_name||"我")}</strong><time>${safe(supportTime(message.created_at))}</time></div><p>${safe(message.body).replace(/\n/g,"<br>")}</p></article>`).join("")||'<p class="support-ticket-empty">暂无处理记录。</p>'}</div>${ticket.status==="closed"?'<p class="support-ticket-closed-note">该工单已关闭。如需继续协助，请重新提交工单。</p>':`<form id="supportTicketReplyForm" class="support-ticket-reply-form"><label for="supportTicketReply">补充说明 / 回复客服</label><textarea id="supportTicketReply" name="message" maxlength="5000" required placeholder="请补充问题细节，客服会在这里回复你。"></textarea><div class="support-ticket-form-footer"><small>请勿发送账号密码、验证码或支付密码。</small><button class="primary" type="submit">发送回复</button></div><p id="supportTicketReplyStatus" class="profile-message" role="status"></p></form>`}</section>`;
    $("#supportTicketReplyForm")?.addEventListener("submit",async event=>{
      event.preventDefault();
      const form=event.currentTarget,button=form.querySelector("button[type=submit]"),status=$("#supportTicketReplyStatus");
      button.disabled=true;status.textContent="正在发送…";
      try{
        const {error:replyError}=await supabase.rpc("qy_support_reply_ticket",{p_ticket_id:Number(ticket.id),p_message:form.elements.message.value.trim(),p_is_internal:false});
        if(replyError)throw replyError;
        toast("工单回复已发送。");await loadSupportTicketDetail(ticket.id);await loadMySupportTickets();
      }catch(error){status.textContent=error.message||"发送失败，请稍后重试。";status.classList.add("error");button.disabled=false;}
    });
  }catch(error){host.innerHTML=`<p class="support-ticket-empty is-error">工单详情读取失败：${safe(error.message||"请稍后重试")}</p>`;}
}
function supportPage(){
  const c=data?.contact||{};
  const gameOptions=(data?.games||[]).map(game=>`<option value="${safe(game.id)}">${safe(game.name)}</option>`).join("");
  app.innerHTML=`<section class="support-page support-page-modern">
    <div class="support-hero support-hero-modern"><div class="support-hero-copy"><span class="home-section-eyebrow">QINGYI ONLINE SUPPORT</span><h1>游戏售后客服</h1><p>通过正式工单提交问题，获得专属编号，并在站内查看客服回复、处理状态及完整记录。</p><div class="support-status-line"><span class="support-status-dot"></span><span>服务时间</span><strong>${safe(c.hours||"每日在线处理留言")}</strong></div></div><div class="support-hero-art" aria-hidden="true"><span>青</span><i>QINGYI<br>SUPPORT</i></div></div>
    <section class="support-ticket-workspace"><div class="support-ticket-section-heading"><div><span class="profile-kicker">CREATE A SUPPORT TICKET</span><h2>提交新的客服工单</h2><p>一个问题建立一张工单，后续补充资料请在原工单中回复。</p></div><span class="support-ticket-limit">每账号每天最多 5 张新工单</span></div>
      <form id="supportTicketCreateForm" class="support-ticket-create-form"><div class="support-ticket-form-grid"><label>问题分类<select name="category" required><option value="account">账号问题</option><option value="game">游戏问题</option><option value="payment">充值与支付</option><option value="order">订单与商城</option><option value="website">网站功能</option><option value="report">举报与申诉</option><option value="other">其他问题</option></select></label><label>关联游戏（可选）<select name="game_id"><option value="">不关联特定游戏</option>${gameOptions}</select></label></div><label>问题标题<input name="subject" type="text" maxlength="120" minlength="3" required placeholder="例如：兑换码无法使用"></label><label>问题描述<textarea name="message" maxlength="5000" required placeholder="请说明问题发生的时间、涉及的游戏或订单，以及你已经尝试过的操作。"></textarea></label><div class="support-ticket-form-footer"><small>请勿填写登录密码、邮箱验证码、银行卡密码或支付密码。</small><button class="primary" type="submit">提交工单 →</button></div><p id="supportTicketCreateStatus" class="profile-message" role="status"></p></form>
    </section>
    <section class="support-ticket-workspace"><div class="support-ticket-section-heading"><div><span class="profile-kicker">MY SUPPORT REQUESTS</span><h2>我的工单</h2><p>查看处理状态、客服回复并继续补充信息。</p></div><button class="secondary" type="button" id="supportTicketRefresh">刷新列表</button></div><div id="supportTicketList"><p class="profile-loading">正在准备工单列表…</p></div><div id="supportTicketDetail"></div></section>
    <section class="support-internal-card"><span class="support-internal-icon">✉</span><div class="support-internal-copy"><span class="profile-kicker">IN-APP CUSTOMER SERVICE</span><h2>即时私信客服</h2><p>如需进行即时沟通，也可以直接进入站内客服私信。</p><button type="button" class="primary support-open-chat" id="supportOpenChat">私信网站客服 →</button><small class="support-internal-note">正式问题建议优先创建工单，以便获得编号并保留完整处理记录。</small><p class="profile-message" id="supportOpenChatStatus" role="status"></p></div></section>
    <aside class="support-safety-panel support-safety-panel-standalone"><span class="support-safety-icon">盾</span><span class="profile-kicker">ACCOUNT SAFETY</span><h2>账号安全提醒</h2><p>客服不会向你索取登录密码、邮箱验证码或支付密码。</p><ul><li>请通过网站内工单或客服私信联系官方人员。</li><li>涉及充值及账号归属问题，请只提供必要订单信息。</li><li>请勿相信私下承诺退款、代充或索取验证码的陌生账号。</li></ul></aside>
  </section>`;

  $("#supportTicketCreateForm")?.addEventListener("submit",async event=>{
    event.preventDefault();
    const form=event.currentTarget,button=form.querySelector("button[type=submit]"),status=$("#supportTicketCreateStatus");
    if(!activeSession?.user?.id){openAuth();status.textContent="请先登录后提交工单。";return;}
    if(!supabase){status.textContent="账号服务暂不可用，请稍后重试。";status.classList.add("error");return;}
    button.disabled=true;status.textContent="正在创建工单…";status.classList.remove("error");
    try{
      const {data:created,error}=await supabase.rpc("qy_support_create_ticket",{
        p_category:form.elements.category.value,p_subject:form.elements.subject.value.trim(),
        p_message:form.elements.message.value.trim(),p_game_id:form.elements.game_id.value||null
      });
      if(error)throw error;
      form.reset();toast(`工单 ${created?.ticket_code||"已创建"} 已提交。`);
      await loadMySupportTickets();if(created?.ticket_id)await loadSupportTicketDetail(created.ticket_id);
    }catch(error){status.textContent=error.message||"工单创建失败，请稍后重试。";status.classList.add("error");}
    finally{button.disabled=false;}
  });
  $("#supportTicketRefresh")?.addEventListener("click",loadMySupportTickets);
  $("#supportOpenChat")?.addEventListener("click",async event=>{
    const button=event.currentTarget,status=$("#supportOpenChatStatus");
    if(!activeSession){openAuth();return;}
    if(!supabase){status.textContent="消息服务暂不可用，请稍后重试。";status.classList.add("error");return;}
    button.disabled=true;status.textContent="正在连接网站客服…";status.classList.remove("error");
    try{
      const {data:contact,error}=await supabase.rpc("qy_get_website_support_user");
      if(error)throw error;
      const supportId=contact?.user_id||contact?.id;
      if(!supportId)throw new Error("网站客服账号尚未配置，请联系网站管理员。");
      if(String(supportId)===String(activeSession.user.id)){location.hash="#messages";toast("当前登录账号是网站客服账号，已为你打开消息中心。");return;}
      location.hash=`#messages/${encodeURIComponent(supportId)}`;
    }catch(error){status.textContent=error.message||"暂时无法连接网站客服，请稍后重试。";status.classList.add("error");button.disabled=false;}
  });
  loadMySupportTickets();
}
async function adminSupportTicketsPage(){
  app.innerHTML=`<section class="admin-shell"><a class="admin-back admin-back-fixed admin-support-back" href="#admin" aria-label="返回青衣网站管理总览">← 返回管理首页</a><header class="admin-page-header"><div><span class="admin-eyebrow">QINGYI CUSTOMER SERVICE</span><h1>客服工单管理</h1><p>按状态、分类或玩家名称检索工单，查看完整对话与内部处理记录。</p></div><span class="admin-secure-pill">管理员权限已验证</span></header><section class="admin-support-panel"><form id="adminSupportFilter" class="admin-support-filter"><label>状态<select name="status"><option value="">全部状态</option><option value="open">待处理</option><option value="in_progress">处理中</option><option value="waiting_user">等待玩家</option><option value="resolved">已解决</option><option value="closed">已关闭</option></select></label><label>分类<select name="category"><option value="">全部分类</option><option value="account">账号问题</option><option value="game">游戏问题</option><option value="payment">充值与支付</option><option value="order">订单与商城</option><option value="website">网站功能</option><option value="report">举报与申诉</option><option value="other">其他问题</option></select></label><label class="admin-support-search">搜索<input name="search" type="search" placeholder="工单编号、标题或玩家名称"></label><button class="primary" type="submit">筛选</button></form><div id="adminSupportList"><p class="profile-loading">正在读取客服工单…</p></div><div id="adminSupportDetail"></div></section></section>`;
  const filter=$("#adminSupportFilter");
  const load=async()=>{
    const host=$("#adminSupportList"),values=new FormData(filter);
    host.innerHTML='<p class="profile-loading">正在读取工单队列…</p>';
    try{
      const {data:result,error}=await supabase.rpc("qy_admin_list_support_tickets",{
        p_status:values.get("status")||null,p_category:values.get("category")||null,
        p_search:String(values.get("search")||"").trim(),p_limit:50,p_offset:0
      });
      if(error)throw error;
      const items=Array.isArray(result?.items)?result.items:[];
      host.innerHTML=`<div class="admin-support-summary">共 ${Number(result?.total||0).toLocaleString("zh-CN")} 张工单 · 当前显示 ${items.length} 张</div>${items.length?`<div class="admin-support-ticket-list">${items.map(item=>supportTicketCard(item,true)).join("")}</div>`:'<div class="support-ticket-empty">当前筛选条件下没有工单。</div>'}`;
      host.querySelectorAll("[data-support-ticket-id]").forEach(button=>button.addEventListener("click",()=>loadDetail(button.dataset.supportTicketId)));
    }catch(error){host.innerHTML=`<p class="support-ticket-empty is-error">工单队列读取失败：${safe(error.message||"请稍后重试")}</p>`;}
  };
  let closeSupportDetailModal=null;
  const loadDetail=async ticketId=>{
    const host=$("#adminSupportDetail");
    if(closeSupportDetailModal){closeSupportDetailModal();closeSupportDetailModal=null;}
    host.innerHTML='<p class="profile-loading">正在读取工单详情…</p>';
    try{
      const {data:result,error}=await supabase.rpc("qy_support_get_ticket",{p_ticket_id:Number(ticketId)});
      if(error)throw error;
      const ticket=result?.ticket,messages=Array.isArray(result?.messages)?result.messages:[];
      if(!ticket)throw new Error("工单不存在");
      host.innerHTML=`<section class="admin-support-detail-card"><div class="admin-support-detail-modal-head"><div class="support-ticket-section-heading"><div><span class="profile-kicker">${safe(ticket.ticket_code)}</span><h2>${safe(ticket.subject)}</h2><p>${safe(ticket.user_name)} · ${safe(supportCategoryLabel(ticket.category))} · 创建于 ${safe(supportTime(ticket.created_at))}</p></div><span class="support-ticket-status ${safe(ticket.status)}">${safe(supportStatusLabel(ticket.status))}</span></div><button type="button" class="ghost admin-support-detail-close" id="adminSupportDetailClose" aria-label="关闭工单详情">关闭 ✕</button></div><div class="support-ticket-thread">${messages.map(message=>`<article class="support-ticket-message ${message.is_internal?"is-internal":message.sender_is_admin?"from-support":"from-player"}"><div><strong>${message.is_internal?"内部处理记录":safe(message.sender_is_admin?"青衣客服":message.sender_name||"玩家")}</strong><time>${safe(supportTime(message.created_at))}</time></div><p>${safe(message.body).replace(/\n/g,"<br>")}</p></article>`).join("")||'<p class="support-ticket-empty">暂无处理记录。</p>'}</div><form id="adminSupportUpdateForm" class="admin-support-update-form"><div class="support-ticket-form-grid"><label>工单状态<select name="status"><option value="open" ${ticket.status==="open"?"selected":""}>待处理</option><option value="in_progress" ${ticket.status==="in_progress"?"selected":""}>处理中</option><option value="waiting_user" ${ticket.status==="waiting_user"?"selected":""}>等待玩家回复</option><option value="resolved" ${ticket.status==="resolved"?"selected":""}>已解决</option><option value="closed" ${ticket.status==="closed"?"selected":""}>已关闭</option></select></label><label>优先级<select name="priority"><option value="low" ${ticket.priority==="low"?"selected":""}>低</option><option value="normal" ${ticket.priority==="normal"?"selected":""}>普通</option><option value="high" ${ticket.priority==="high"?"selected":""}>高</option></select></label></div><label>内部处理记录（仅管理员可见）<textarea name="internal_note" maxlength="3000" placeholder="记录核查结果、处理步骤或交接信息；留空则不新增内部记录。"></textarea></label><button class="secondary" type="submit">保存状态与处理记录</button><p id="adminSupportUpdateStatus" class="profile-message" role="status"></p></form><form id="adminSupportReplyForm" class="support-ticket-reply-form"><label>回复玩家</label><textarea name="message" maxlength="5000" placeholder="输入玩家可见的客服回复；勾选内部备注则不会发送给玩家。"></textarea><label class="support-ticket-internal-toggle"><input type="checkbox" name="internal"> 作为内部备注保存，不发送给玩家</label><button class="primary" type="submit">发送 / 记录</button><p id="adminSupportReplyStatus" class="profile-message" role="status"></p></form></section>`;
      closeSupportDetailModal=adminMountEditorModal(host,"admin-support-detail-modal");
      $("#adminSupportDetailClose")?.addEventListener("click",()=>{if(closeSupportDetailModal){closeSupportDetailModal();closeSupportDetailModal=null;}});
      $("#adminSupportUpdateForm")?.addEventListener("submit",async event=>{
        event.preventDefault();const form=event.currentTarget,button=form.querySelector("button[type=submit]"),status=$("#adminSupportUpdateStatus"),values=new FormData(form);
        button.disabled=true;status.textContent="正在保存…";
        try{
          const {error:updateError}=await supabase.rpc("qy_admin_update_support_ticket",{p_ticket_id:Number(ticket.id),p_status:values.get("status"),p_priority:values.get("priority"),p_internal_note:String(values.get("internal_note")||"").trim()});
          if(updateError)throw updateError;toast("工单状态及处理记录已保存。");await loadDetail(ticket.id);await load();
        }catch(error){status.textContent=error.message||"保存失败";status.classList.add("error");button.disabled=false;}
      });
      $("#adminSupportReplyForm")?.addEventListener("submit",async event=>{
        event.preventDefault();const form=event.currentTarget,button=form.querySelector("button[type=submit]"),status=$("#adminSupportReplyStatus"),message=form.elements.message.value.trim();
        if(!message){status.textContent="请输入回复或内部备注内容。";return;}
        button.disabled=true;status.textContent="正在保存…";
        try{
          const {error:replyError}=await supabase.rpc("qy_support_reply_ticket",{p_ticket_id:Number(ticket.id),p_message:message,p_is_internal:!!form.elements.internal.checked});
          if(replyError)throw replyError;toast(form.elements.internal.checked?"内部备注已保存。":"客服回复已发送。");await loadDetail(ticket.id);await load();
        }catch(error){status.textContent=error.message||"保存失败";status.classList.add("error");button.disabled=false;}
      });
    }catch(error){host.innerHTML=`<p class="support-ticket-empty is-error">工单详情读取失败：${safe(error.message||"请稍后重试")}</p>`;}
  };
  filter.addEventListener("submit",event=>{event.preventDefault();load();});
  await load();
}
function appealStatusLabel(value){return ({pending:"等待管理员审核",accepted:"申诉已通过",rejected:"申诉未通过"})[value]||value||"未知状态";}
async function contentReportAppealsPage(){
  const loggedIn=!!activeSession?.user?.id;
  app.innerHTML=`<section class="support-page support-page-modern"><a class="profile-subpage-back" href="#services">← 返回玩家服务中心</a><header class="support-hero support-hero-modern"><div class="support-hero-copy"><span class="home-section-eyebrow">CONTENT GOVERNANCE APPEALS</span><h1>举报处理申诉</h1><p>对已处理举报结果有异议时，可以使用举报编号提交申诉。申诉会与原举报记录关联，并保留审核历史。</p></div><div class="support-hero-art" aria-hidden="true"><span>申</span><i>QINGYI<br>APPEALS</i></div></header>
    <section class="support-ticket-workspace"><div class="support-ticket-section-heading"><div><span class="profile-kicker">SUBMIT AN APPEAL</span><h2>提交申诉</h2><p>内容发布者可申诉“已采取措施”的举报；举报人可申诉“已驳回”的举报。</p></div></div><form id="contentReportAppealForm" class="support-ticket-create-form"><label>原举报编号<input type="number" name="report_id" min="1" step="1" required placeholder="输入提交举报后获得的编号"></label><label>申诉理由<input type="text" name="reason" minlength="3" maxlength="160" required placeholder="简要说明你认为原处理结果存在的问题"></label><label>补充说明<textarea name="details" maxlength="2000" placeholder="可补充背景、证据说明或希望管理员重新核查的内容"></textarea></label><div class="support-ticket-form-footer"><small>每个账号 24 小时内最多提交 5 次申诉；同一举报同时只能有一条待处理申诉。</small><button class="primary" type="submit">提交申诉</button></div><p id="contentReportAppealStatus" class="profile-message" role="status"></p></form></section>
    <section class="support-ticket-workspace"><div class="support-ticket-section-heading"><div><span class="profile-kicker">MY APPEALS</span><h2>我的申诉记录</h2><p>查看申诉进度及管理员给出的处理说明。</p></div><button class="secondary" type="button" id="contentReportAppealRefresh">刷新</button></div><div id="contentReportAppealList">${loggedIn?'<p class="profile-loading">正在读取申诉记录…</p>':'<div class="support-ticket-empty"><strong>请先登录</strong><p>登录后即可提交和查看账号关联的申诉记录。</p><button class="primary" id="contentReportAppealLogin" type="button">登录 / 注册</button></div>'}</div></section></section>`;
  $("#contentReportAppealLogin")?.addEventListener("click",openAuth);
  const list=$("#contentReportAppealList");
  const load=async()=>{
    if(!activeSession?.user?.id){list.innerHTML='<div class="support-ticket-empty"><strong>请先登录</strong><p>登录后即可查看申诉记录。</p></div>';return;}
    if(!supabase){list.innerHTML='<p class="support-ticket-empty is-error">账号服务暂时不可用。</p>';return;}
    list.innerHTML='<p class="profile-loading">正在读取申诉记录…</p>';
    try{
      const {data:result,error}=await supabase.rpc("qy_list_my_content_report_appeals",{p_limit:50,p_offset:0});if(error)throw error;
      const items=Array.isArray(result?.items)?result.items:[];
      list.innerHTML=items.length?`<div class="support-ticket-list">${items.map(item=>`<article class="support-ticket-card"><div class="support-ticket-card-top"><strong>申诉 #${Number(item.id)} · 举报 #${Number(item.report_id)}</strong><span class="support-ticket-status ${safe(item.status)}">${safe(appealStatusLabel(item.status))}</span></div><h3>${safe(item.target_title||"举报内容")}</h3><div class="support-ticket-meta"><span>${item.appeal_as==="content_owner"?"内容发布者申诉":"举报人申诉"}</span><span>${safe(supportTime(item.created_at))}</span></div><p><strong>申诉理由：</strong>${safe(item.reason)}</p>${item.admin_note?`<p><strong>管理员说明：</strong>${safe(item.admin_note)}</p>`:""}</article>`).join("")}</div>`:'<div class="support-ticket-empty">暂无申诉记录。</div>';
    }catch(error){list.innerHTML=`<p class="support-ticket-empty is-error">申诉记录读取失败：${safe(error.message||"请稍后重试")}</p>`;}
  };
  $("#contentReportAppealRefresh")?.addEventListener("click",load);
  $("#contentReportAppealForm")?.addEventListener("submit",async event=>{
    event.preventDefault();const form=event.currentTarget,button=form.querySelector("button[type=submit]"),status=$("#contentReportAppealStatus");
    if(!activeSession?.user?.id){openAuth();status.textContent="请先登录后提交申诉。";return;}
    button.disabled=true;status.textContent="正在提交申诉…";status.classList.remove("error");
    try{
      const {data:result,error}=await supabase.rpc("qy_submit_content_report_appeal",{p_report_id:Number(form.elements.report_id.value),p_reason:form.elements.reason.value.trim(),p_details:form.elements.details.value.trim()});
      if(error)throw error;toast(`申诉 #${result?.id||""} 已提交。`);form.reset();await load();
    }catch(error){status.textContent=error.message||"申诉提交失败，请稍后重试。";status.classList.add("error");}
    finally{button.disabled=false;}
  });
  if(loggedIn)load();
}

function servicesPage(){
  app.innerHTML=`<section class="player-services-page">
    <header class="player-services-hero"><span class="home-section-eyebrow">QINGYI PLAYER SERVICES</span><h1>玩家服务中心</h1><p>客服工单、站内聊天与举报申诉，所有玩家服务均可在青衣游戏网站内完成。</p></header>
    <div class="player-service-card-grid player-service-card-grid-compact">
      <a class="player-service-card service-support-card" href="#support"><span class="player-service-icon"><span class="icon">✆</span></span><span class="player-service-eyebrow">IN-SITE SUPPORT</span><h2>客服工单</h2><p>提交账号、游戏、订单或网站问题，查看处理进度与客服回复。</p><span class="player-service-meta">工单编号 · 分类处理 · 进度追踪</span><span class="player-service-action">进入客服中心 <b>→</b></span></a>
      <a class="player-service-card service-messages-card" href="#messages"><span class="player-service-icon"><span class="icon">✉</span></span><span class="player-service-eyebrow">MY CHATS</span><h2>我的聊天</h2><p>与玩家一对一私信，或在同一个列表中查看和进入群聊。</p><span class="player-service-meta">私信 · 群聊 · 未读提醒</span><span class="player-service-action">进入我的聊天 <b>→</b></span></a>
      <a class="player-service-card service-appeals-card" href="#appeals"><span class="player-service-icon"><span class="icon">⚖</span></span><span class="player-service-eyebrow">REPORT APPEALS</span><h2>举报与申诉</h2><p>查看举报处理结果，对符合条件的处理结果提交复核申诉。</p><span class="player-service-meta">申诉记录 · 处理复核</span><span class="player-service-action">进入申诉中心 <b>→</b></span></a>
    </div>
    <div class="player-services-tip"><strong>服务提示</strong><span>客服问题请使用站内工单；玩家交流请进入「我的聊天」；举报及处理结果申诉也可在站内完成，无需跳转 Discord、Telegram 等站外平台。</span></div>
  </section>`;
}
function communityLandingPage(){servicesPage();}
const notificationCategoryLabels={social:"社区互动",message:"私信",growth:"玩家成长",shop:"商城订单",system:"系统通知"};
const notificationTypeLabels={
  post_like:"帖子点赞",post_comment:"帖子评论",comment_reply:"评论回复",comment_like:"评论点赞",
  new_follower:"新粉丝",private_message:"私信提醒",daily_checkin:"每日签到",
  achievement_unlocked:"成就解锁",level_up:"等级提升",welcome:"欢迎通知",
  shop_order_created:"订单提交",shop_order_processing:"订单处理中",
  shop_order_fulfilled:"订单完成",shop_order_cancelled:"订单取消",campaign_reward:"活动奖励",
  game_announcement:"游戏公告更新",support_ticket_new:"新客服工单"
};
const notificationTypeIcons={
  post_like:"♥",post_comment:"✎",comment_reply:"↩",comment_like:"♥",
  new_follower:"♙",private_message:"✉",daily_checkin:"日",achievement_unlocked:"🏅",
  level_up:"⬆",welcome:"青",shop_order_created:"🛍",shop_order_processing:"◷",
  shop_order_fulfilled:"✓",shop_order_cancelled:"↶",campaign_reward:"🎁",
  game_announcement:"📢",support_ticket_new:"🎫"
};
function notificationDate(value){
  if(!value)return "";
  const d=new Date(value);
  return Number.isNaN(d.getTime())?"":d.toLocaleString("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"});
}
function renderNotificationRow(row){
  const read=!!row.read_at;
  const avatar=typeof row.actor_avatar_url==="string"&&/^https:\/\//i.test(row.actor_avatar_url)?`<img src="${safe(row.actor_avatar_url)}" alt="">`:`<span>${safe(row.actor_name?.[0]||notificationTypeIcons[row.notification_type]||"青")}</span>`;
  const target=typeof row.target_url==="string"&&/^#[a-z0-9/_-]+$/i.test(row.target_url)?row.target_url:"#notifications";
  return `<article class="notification-card ${read?"is-read":"is-unread"}" data-notification-row="${Number(row.id)}">
    <a class="notification-card-main" href="${safe(target)}" data-notification-open="${Number(row.id)}" data-notification-target="${safe(target)}">
      <span class="notification-actor-avatar">${avatar}</span>
      <span class="notification-card-copy"><span class="notification-card-meta"><span class="notification-category-tag category-${safe(row.category)}">${safe(notificationCategoryLabels[row.category]||"通知")}</span><small>${safe(notificationDate(row.created_at))}</small></span>
        <strong>${safe(row.title||"青衣游戏通知")}</strong><span class="notification-card-body">${safe(row.body||"")}</span>
        <small>${safe(notificationTypeLabels[row.notification_type]||"账号通知")}${row.actor_name?` · ${safe(row.actor_name)}`:""}</small>
      </span>
      <span class="notification-unread-dot" aria-label="${read?"已读":"未读"}"></span>
    </a>
    <div class="notification-card-actions">${!read?`<button type="button" class="ghost" data-notification-read="${Number(row.id)}">标为已读</button>`:""}<button type="button" class="ghost danger-text" data-notification-delete="${Number(row.id)}">删除</button></div>
  </article>`;
}
function notificationGroupKey(value){
  const date=new Date(value);
  if(Number.isNaN(date.getTime()))return "older";
  const today=new Date();today.setHours(0,0,0,0);
  const yesterday=new Date(today);yesterday.setDate(yesterday.getDate()-1);
  const sevenDaysAgo=new Date(today);sevenDaysAgo.setDate(sevenDaysAgo.getDate()-6);
  if(date>=today)return "today";
  if(date>=yesterday)return "yesterday";
  if(date>=sevenDaysAgo)return "week";
  return "older";
}
function renderNotificationGroups(rows){
  const groups=[
    {key:"today",label:"今天",open:true},
    {key:"yesterday",label:"昨天",open:true},
    {key:"week",label:"近7天",open:true},
    {key:"older",label:"更早",open:false}
  ];
  return groups.map(group=>{
    const items=rows.filter(row=>notificationGroupKey(row.created_at)===group.key);
    if(!items.length)return "";
    const unread=items.filter(row=>!row.read_at).length;
    return `<details class="notification-date-group" ${group.open?"open":""}>
      <summary><strong>${group.label}</strong><span>${items.length} 条${unread?` · ${unread} 条未读`:" · 全部已读"}</span></summary>
      <div class="notification-feed notification-group-feed">${items.map(renderNotificationRow).join("")}</div>
    </details>`;
  }).join("");
}
function normalizeNotificationPreferences(value){
  const source=value&&typeof value==="object"?value:{};
  const timeValue=(v,fallback)=>/^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(String(v||""))?String(v).slice(0,5):fallback;
  return {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    social_enabled:source.social_enabled!==false,
    message_enabled:source.message_enabled!==false,
    growth_enabled:source.growth_enabled!==false,
    shop_enabled:source.shop_enabled!==false,
    system_enabled:source.system_enabled!==false,
    quiet_hours_enabled:source.quiet_hours_enabled===true,
    quiet_start:timeValue(source.quiet_start,"22:00"),
    quiet_end:timeValue(source.quiet_end,"08:00")
  };
}
async function loadNotificationPreferences(userId=activeSession?.user?.id,force=false){
  if(!userId||!supabase)return {...DEFAULT_NOTIFICATION_PREFERENCES};
  if(!force&&notificationPreferencesUserId===userId)return notificationPreferences;
  if(notificationPreferencesLoadPromise?.userId===userId)return notificationPreferencesLoadPromise.promise;
  const promise=(async()=>{
    const {data,error}=await supabase.rpc("qy_notifications_get_preferences");
    if(error)throw error;
    if(activeSession?.user?.id!==userId)return {...DEFAULT_NOTIFICATION_PREFERENCES};
    notificationPreferences=normalizeNotificationPreferences(data);
    notificationPreferencesUserId=userId;
    return notificationPreferences;
  })();
  notificationPreferencesLoadPromise={userId,promise};
  try{return await promise;}finally{if(notificationPreferencesLoadPromise?.promise===promise)notificationPreferencesLoadPromise=null;}
}
function isNotificationCategoryEnabled(category){
  const key={social:"social_enabled",message:"message_enabled",growth:"growth_enabled",shop:"shop_enabled",system:"system_enabled"}[category];
  return key?notificationPreferences[key]!==false:true;
}
function isWithinNotificationQuietHours(){
  if(!notificationPreferences.quiet_hours_enabled)return false;
  const toMinutes=value=>{const parts=String(value||"").split(":").map(Number);return (parts[0]||0)*60+(parts[1]||0);};
  const start=toMinutes(notificationPreferences.quiet_start),end=toMinutes(notificationPreferences.quiet_end);
  if(start===end)return false;
  const now=new Date(),current=now.getHours()*60+now.getMinutes();
  return start<end?(current>=start&&current<end):(current>=start||current<end);
}
function renderNotificationPreferencesPanel(){
  const p=notificationPreferences;
  const categories=[
    ["social_enabled","社区互动","点赞、评论、回复及关注提醒"],
    ["message_enabled","私信","玩家发送的新私信提醒"],
    ["growth_enabled","玩家成长","签到、升级、成就及任务奖励"],
    ["shop_enabled","商城订单","订单提交、处理、完成及退款"],
    ["system_enabled","系统通知","你订阅的游戏公告及平台账号提醒"]
  ];
  return `<details class="notification-preferences-panel">
    <summary><span><strong>通知偏好设置</strong><small>管理接收类别与安静时段</small></span><b>展开设置⌄</b></summary>
    <form id="notificationPreferencesForm" class="notification-preferences-form">
      <div class="notification-preference-section"><div><strong>接收哪些通知</strong><p>关闭某类后，系统将停止生成该类新的个人通知；已有历史通知不会删除。</p></div>
        <div class="notification-preference-grid">${categories.map(([key,label,desc])=>`<label class="notification-preference-option"><input type="checkbox" name="${key}" ${p[key]!==false?"checked":""}><span><strong>${label}</strong><small>${desc}</small></span></label>`).join("")}</div>
      </div>
      <div class="notification-preference-section"><div><strong>安静时段</strong><p>安静时段内仍会保存通知并更新未读数量，只暂停站内弹出提示和浏览器桌面提醒。</p></div>
        <label class="notification-quiet-toggle"><input type="checkbox" name="quiet_hours_enabled" ${p.quiet_hours_enabled?"checked":""}><span>启用安静时段</span></label>
        <div class="notification-quiet-times"><label>开始时间<input type="time" name="quiet_start" value="${safe(p.quiet_start)}"></label><label>结束时间<input type="time" name="quiet_end" value="${safe(p.quiet_end)}"></label></div>
        <small class="notification-local-time-note">按照当前设备本地时间执行：${safe(Intl.DateTimeFormat().resolvedOptions().timeZone||"设备时区")}。</small>
      </div>
      <div class="notification-preference-actions"><button class="primary" type="submit" id="notificationPreferencesSave">保存通知设置</button><button class="ghost" type="button" id="notificationPreferencesReset">恢复默认</button><span id="notificationPreferencesStatus" role="status"></span></div>
    </form>
  </details>`;
}
function bindNotificationPreferencesPanel(){
  const form=$("#notificationPreferencesForm");
  if(!form)return;
  form.addEventListener("submit",async event=>{
    event.preventDefault();
    const quiet=form.elements.quiet_hours_enabled.checked;
    const start=form.elements.quiet_start.value||"22:00";
    const end=form.elements.quiet_end.value||"08:00";
    const status=$("#notificationPreferencesStatus"),save=$("#notificationPreferencesSave");
    if(quiet&&start===end){if(status)status.textContent="安静时段开始和结束时间不能相同。";return;}
    const payload={
      p_social_enabled:form.elements.social_enabled.checked,
      p_message_enabled:form.elements.message_enabled.checked,
      p_growth_enabled:form.elements.growth_enabled.checked,
      p_shop_enabled:form.elements.shop_enabled.checked,
      p_system_enabled:form.elements.system_enabled.checked,
      p_quiet_hours_enabled:quiet,p_quiet_start:start,p_quiet_end:end
    };
    if(save)save.disabled=true;if(status)status.textContent="正在保存…";
    const {data,error}=await supabase.rpc("qy_notifications_update_preferences",payload);
    if(save)save.disabled=false;
    if(error){if(status)status.textContent=error.message||"保存失败，请重试。";return;}
    notificationPreferences=normalizeNotificationPreferences(data);
    notificationPreferencesUserId=activeSession?.user?.id||null;
    const panel=$(".notification-preferences-panel");
    if(panel){panel.outerHTML=renderNotificationPreferencesPanel();}
    bindNotificationPreferencesPanel();
    $(".notification-preferences-panel")?.setAttribute("open","");
    toast("通知偏好已保存");
  });
  $("#notificationPreferencesReset")?.addEventListener("click",()=>{
    const defaults=DEFAULT_NOTIFICATION_PREFERENCES;
    for(const key of ["social_enabled","message_enabled","growth_enabled","shop_enabled","system_enabled","quiet_hours_enabled"])form.elements[key].checked=!!defaults[key];
    form.elements.quiet_start.value="22:00";form.elements.quiet_end.value="08:00";
    const status=$("#notificationPreferencesStatus");if(status)status.textContent="已恢复默认值，点击保存后生效。";
  });
}
async function notificationsPage(){
  app.innerHTML=`<section class="notifications-page notifications-page-modern">
    <header class="notifications-hero"><span class="home-section-eyebrow">NOTIFICATION CENTER</span><h1>我的通知</h1><p>社区互动、私信、玩家成长、商城订单，以及你订阅的游戏公告都会集中显示在这里。浏览器提醒需要单独授权；当前版本仅支持网站仍在浏览器中打开时的提醒，并非手机推送或关闭网页后的 Web Push。</p></header>
    <section class="notification-personal-panel"><div class="notification-section-heading"><div><span class="profile-kicker">PERSONAL ACTIVITY</span><h2>玩家个人通知</h2><p id="notificationPersonalSummary">正在读取未读通知…</p></div><div class="notification-heading-actions">${activeSession?'<button type="button" class="ghost" id="notificationDesktopToggle">开启桌面提醒</button>':""}<button type="button" class="ghost" id="notificationRefresh">刷新</button></div></div>
      <p class="notification-delivery-note">当前页面在前台时使用站内提示；页面进入后台时才尝试浏览器系统通知。手机通知栏提醒及关闭浏览器后继续接收通知，需要后续配置 PWA / Web Push 和服务器推送服务；仅开启此开关不能实现离线推送。</p>
      <div id="notificationPreferencesHost"></div>
      <div id="notificationCenterHost"><div class="profile-loading">正在载入通知…</div></div>
    </section>
  </section>`;

  const host=$("#notificationCenterHost");
  if(!activeSession){
    host.innerHTML=`<div class="notification-login-panel"><span>✉</span><strong>登录后查看你的个人通知</strong><p>关注、评论、私信、游戏公告订阅提醒、成就和商城订单提醒会保存在你的账号中。</p><button class="primary" id="notificationLogin">登录 / 注册</button></div>`;
    $("#notificationLogin")?.addEventListener("click",openAuth);
    $("#notificationPersonalSummary").textContent="登录后即可查看个人通知。";
    return;
  }
  if(!supabase){host.innerHTML='<div class="home-empty-card">通知服务暂不可用，请稍后重试。</div>';return;}
  paintDesktopNotificationControl();
  $("#notificationDesktopToggle")?.addEventListener("click",toggleDesktopNotifications);
  try{await loadNotificationPreferences(activeSession.user.id,true);}catch(error){console.debug("读取通知偏好失败，将暂时使用默认设置：",error?.message||error);notificationPreferences={...DEFAULT_NOTIFICATION_PREFERENCES};notificationPreferencesUserId=activeSession.user.id;}
  const preferencesHost=$("#notificationPreferencesHost");
  if(preferencesHost){preferencesHost.innerHTML=renderNotificationPreferencesPanel();bindNotificationPreferencesPanel();}

  let filter="all",rows=[],cursor=null,hasMore=false,loading=false;
  const render=()=>{
    const groupedHtml=renderNotificationGroups(rows);
    host.innerHTML=`<div class="notification-toolbar"><label><span>通知分类</span><select id="notificationFilter">
      <option value="all" ${filter==="all"?"selected":""}>全部通知</option>
      <option value="unread" ${filter==="unread"?"selected":""}>仅未读</option>
      <option value="social" ${filter==="social"?"selected":""}>社区互动</option>
      <option value="message" ${filter==="message"?"selected":""}>私信</option>
      <option value="growth" ${filter==="growth"?"selected":""}>玩家成长</option>
      <option value="shop" ${filter==="shop"?"selected":""}>商城订单</option>
      <option value="system" ${filter==="system"?"selected":""}>系统通知</option>
    </select></label><button type="button" class="ghost" id="notificationMarkAll">全部标为已读</button></div>
    <div class="notification-grouped-feed">${groupedHtml||'<div class="notification-empty-state"><span>✉</span><strong>这里暂时没有通知</strong><p>当有人关注你、发送私信，或你订阅的游戏发布新公告时，通知会出现在这里。</p></div>'}</div>
    ${hasMore?'<div class="notification-load-more-wrap"><button type="button" class="ghost" id="notificationLoadMore">加载更多</button></div>':""}`;
    $("#notificationFilter")?.addEventListener("change",async e=>{filter=e.target.value;await loadRows(true);});
    $("#notificationMarkAll")?.addEventListener("click",async()=>{
      const category=["social","message","growth","shop","system"].includes(filter)?filter:null;
      const {data:count,error}=await supabase.rpc("qy_notifications_mark_all_read",{p_category:category});
      if(error){toast(error.message||"标记失败");return;}
      toast(`已将 ${Number(count)||0} 条通知标为已读。`);
      await loadRows(true);await refreshNotificationBadge();
    });
    $("#notificationLoadMore")?.addEventListener("click",async()=>loadRows(false));
  };
  const loadRows=async(reset=true)=>{
    if(loading)return;loading=true;
    const currentHost=$("#notificationCenterHost");
    if(reset){rows=[];cursor=null;hasMore=false;if(currentHost)currentHost.innerHTML='<div class="profile-loading">正在读取通知…</div>';}
    const category=["social","message","growth","shop","system"].includes(filter)?filter:null;
    const {data:list,error}=await supabase.rpc("qy_notifications_list",{
      p_before_created_at:reset?null:cursor?.created_at||null,
      p_before_id:reset?null:cursor?.id||null,
      p_limit:30,p_category:category,p_unread_only:filter==="unread"
    });
    loading=false;
    if(error){
      if(currentHost)currentHost.innerHTML=`<div class="notification-error"><strong>无法读取个人通知</strong><p>${safe(error.message||"请确认通知中心 SQL 已成功执行。")}</p><small>需要部署 202611300029_qy_notifications_growth_link.sql。</small></div>`;
      return;
    }
    const batch=Array.isArray(list)?list:[];
    rows=reset?batch:[...rows,...batch];
    hasMore=batch.length===30;
    cursor=rows.length?{created_at:rows[rows.length-1].created_at,id:rows[rows.length-1].id}:null;
    render();
    const unread=await refreshNotificationBadge();
    const summary=$("#notificationPersonalSummary");
    if(summary)summary.textContent=`当前有 ${unread} 条未读通知。通知仅对你的账号可见。`;
  };

  $("#notificationRefresh")?.addEventListener("click",()=>loadRows(true));
  host.addEventListener("qy:notification-inserted",()=>loadRows(true));
  host.addEventListener("click",async e=>{
    const open=e.target.closest("[data-notification-open]");
    if(open){e.preventDefault();const id=Number(open.dataset.notificationOpen),target=open.dataset.notificationTarget||"#notifications";await openNotificationTarget({id,target_url:target});return;}
    const mark=e.target.closest("[data-notification-read]");
    if(mark){mark.disabled=true;const {error}=await supabase.rpc("qy_notifications_mark_read",{p_notification_id:Number(mark.dataset.notificationRead)});if(error){toast(error.message||"标记失败");mark.disabled=false;return;}await loadRows(true);await refreshNotificationBadge();return;}
    const del=e.target.closest("[data-notification-delete]");
    if(del){if(!confirm("确定删除这条通知吗？"))return;del.disabled=true;const {error}=await supabase.rpc("qy_notifications_delete",{p_notification_id:Number(del.dataset.notificationDelete)});if(error){toast(error.message||"删除失败");del.disabled=false;return;}await loadRows(true);await refreshNotificationBadge();}
  });
  await loadRows(true);
}

async function communityPostPage(postId){
  if(!supabase&&!await ensureSupabaseReady()){app.innerHTML='<div class="panel empty">社区服务暂时无法连接，请稍后重试。</div>';return;}
  app.innerHTML='<div class="profile-loading">正在加载帖子…</div>';
  try{
    const {data:p,error}=await supabase.from("community_posts").select("id,author_id,title,content,category,game_id,target_type,is_locked,created_at,view_count").eq("id",postId).single();
    if(error)throw error;
    await refreshViewerBanStatus();
    const canInteract=!!activeSession&&!currentViewerIsBanned;
    const [authorResult,commentsPageResult,likeCountResult,ownLikeResult]=await Promise.all([
      supabase.from("qy_profiles").select("display_name,role").eq("id",p.author_id).maybeSingle(),
      supabase.rpc("qy_get_community_comments_page",{p_post_id:Number(postId),p_limit:30}),
      supabase.from("community_likes").select("id",{count:"exact",head:true}).eq("post_id",postId),
      activeSession?supabase.from("community_likes").select("id").eq("post_id",postId).eq("user_id",activeSession.user.id).maybeSingle():Promise.resolve({data:null,error:null})
    ]);
    if(authorResult.error)throw authorResult.error;if(commentsPageResult.error)throw commentsPageResult.error;
    if(likeCountResult.error)throw likeCountResult.error;if(ownLikeResult.error)throw ownLikeResult.error;
    const author=authorResult.data,firstPage=commentsPageResult.data||{},comments=Array.isArray(firstPage.items)?firstPage.items:[];
    const likeCount=Number(likeCountResult.count)||0,liked=!!ownLikeResult.data;
    const commentLikes=[],nm=new Map(),playerCardMap=new Map();
    async function enrichCommentPage(rows){
      if(!rows.length)return;
      const commentIds=rows.map(c=>c.id),authorIds=[...new Set(rows.map(c=>c.author_id))];
      const [likesResult,authorsResult,cardsResult]=await Promise.all([
        supabase.from("community_comment_likes").select("id,comment_id,user_id").in("comment_id",commentIds),
        supabase.from("qy_profiles").select("id,display_name,role").in("id",authorIds),
        supabase.rpc("qy_get_public_player_cards",{p_user_ids:[...new Set([p.author_id,...authorIds])]})
      ]);
      if(likesResult.error)throw likesResult.error;if(authorsResult.error)throw authorsResult.error;if(cardsResult.error)throw cardsResult.error;
      commentLikes.push(...(likesResult.data||[]));(authorsResult.data||[]).forEach(x=>nm.set(x.id,x));
      (Array.isArray(cardsResult.data)?cardsResult.data:[]).forEach(x=>playerCardMap.set(x.user_id,x));
    }
    await enrichCommentPage(comments);
    const postAuthorCard=playerCardMap.get(p.author_id),own=!!activeSession&&p.author_id===activeSession.user.id,locked=!!p.is_locked;
    function renderComment(c){
      const ca=nm.get(c.author_id),card=playerCardMap.get(c.author_id),mineLiked=commentLikes.some(x=>x.comment_id===c.id&&x.user_id===activeSession?.user?.id),count=commentLikes.filter(x=>x.comment_id===c.id).length;
      return `<article class="community-comment" data-community-comment="${safe(c.id)}"><div class="community-post-meta"><strong><a class="player-name-link" href="#player/${c.author_id}">${safe(ca?.display_name||"青衣玩家")}</a>${card?.level?`<span class="mini-player-rank">Lv.${Number(card.level)} ${safe(card.level_title||"")}</span>`:""}${card?.featured_icon?`<span class="mini-featured-badge">${safe(card.featured_icon)} ${safe(card.featured_title)}</span>`:""}</strong><span>${safe(new Date(c.created_at).toLocaleString("zh-CN"))}</span></div><p>${safe(c.content).replace(/\n/g,"<br>")}</p>${c.parent_comment_id?'<small>回复评论</small>':""}${canInteract&&!locked?`<button class="ghost" data-comment-like="${c.id}">${mineLiked?"取消赞":"点赞"} · ${count}</button><button class="ghost" data-reply="${c.id}">回复</button>`:""}${activeSession&&!currentViewerIsBanned&&c.author_id===activeSession.user.id&&!locked?`<button class="ghost" data-comment-edit="${c.id}">编辑</button><button class="ghost" data-comment-delete="${c.id}">删除</button>`:""}${c.author_id!==activeSession?.user?.id?qyReportButtonMarkup("community_comment",c.id,"社区评论"):""}</article>`;
    }
    app.innerHTML=`<button class="ghost" onclick="location.hash='services'">← 返回玩家服务</button>
      <article class="panel community-post-detail"><div class="community-post-meta"><span><a class="player-name-link" href="#player/${p.author_id}">${safe(author?.display_name||"青衣玩家")}</a>${postAuthorCard?.level?`<span class="mini-player-rank">Lv.${Number(postAuthorCard.level)} ${safe(postAuthorCard.level_title||"")}</span>`:""}${postAuthorCard?.featured_icon?`<span class="mini-featured-badge">${safe(postAuthorCard.featured_icon)} ${safe(postAuthorCard.featured_title)}</span>`:""}</span><span>${safe(new Date(p.created_at).toLocaleString("zh-CN"))}</span>${locked?'<span class="pill">已锁定</span>':""}</div>
      <h1>${safe(p.title)}</h1><p class="community-post-category">${safe(communityCategoryLabel(p.category))} · 投递至：${safe(communityPostTargetLabel(p))}</p><div class="community-post-content">${safe(p.content).replace(/\n/g,"<br>")}</div>
      <div class="community-post-actions"><span>浏览 ${Number(p.view_count)||0}</span><span>点赞 ${likeCount}</span>${canInteract&&!locked?`<button class="ghost" id="detailLike">${liked?"取消点赞":"点赞"}</button>`:""}${own&&!currentViewerIsBanned&&!locked?`<button class="ghost" id="detailEdit">编辑帖子</button>`:""}${own&&!currentViewerIsBanned?`<button class="ghost danger-text" id="detailDelete">删除帖子</button>`:""}${!own?qyReportButtonMarkup("community_post",p.id,p.title||"社区帖子"):""}</div></article>
      <section class="community-comments"><h2>评论（${Number(firstPage.total_count)||comments.length}）</h2>
      ${canInteract&&!locked?`<form id="commentForm" class="panel community-compose"><textarea id="commentContent" rows="3" maxlength="3000" required placeholder="写下你的评论…"></textarea><button class="primary" type="submit">发表评论</button><p id="commentMessage" class="profile-message"></p></form>`:currentViewerIsBanned?'<div class="community-restriction-note">账号目前受到互动限制，不能发表评论、回复、点赞或修改社区内容。</div>':locked?'<div class="panel empty">帖子已锁定，暂时不能继续评论或回复。</div>':'<div class="panel empty">登录后即可发表评论。</div>'}
      <div class="community-comment-pagination"><button class="ghost" type="button" id="communityLoadOlderComments" ${firstPage.has_more?"":"hidden"}>加载更早评论</button><small id="communityCommentProgress">已显示 ${comments.length} / ${Number(firstPage.total_count)||comments.length} 条</small></div>
      <div class="community-comment-list">${comments.map(renderComment).join("")||'<div class="panel empty">还没有评论。</div>'}</div></section>`;
    let cursor={createdAt:firstPage.next_before_created_at||null,id:firstPage.next_before_id||null},hasMore=!!firstPage.has_more,loadingMore=false;
    $("#communityLoadOlderComments")?.addEventListener("click",async buttonEvent=>{
      const button=buttonEvent.currentTarget;if(loadingMore||!hasMore)return;loadingMore=true;button.disabled=true;button.textContent="正在读取…";
      try{
        const {data:page,error}=await supabase.rpc("qy_get_community_comments_page",{p_post_id:Number(postId),p_before_created_at:cursor.createdAt,p_before_id:cursor.id,p_limit:30});
        if(error)throw error;const rows=Array.isArray(page?.items)?page.items:[];await enrichCommentPage(rows);comments.push(...rows);
        const html=rows.map(renderComment).join("");if(html)$(".community-comment-list")?.insertAdjacentHTML("afterbegin",html);
        cursor={createdAt:page?.next_before_created_at||null,id:page?.next_before_id||null};hasMore=!!page?.has_more;button.hidden=!hasMore;button.textContent=hasMore?"加载更早评论":"已经没有更早评论了";
        $("#communityCommentProgress").textContent=`已显示 ${comments.length} / ${Number(firstPage.total_count)||comments.length} 条`;
      }catch(error){toast(error.message||"加载更早评论失败");button.textContent="重试加载";}
      finally{loadingMore=false;button.disabled=false;}
    });
    $("#detailLike")?.addEventListener("click",async()=>{try{const {data:x,error:e}=await supabase.from("community_likes").select("id").eq("post_id",postId).eq("user_id",activeSession.user.id).maybeSingle();if(e)throw e;const q=x?await supabase.from("community_likes").delete().eq("id",x.id):await supabase.from("community_likes").insert({post_id:postId,user_id:activeSession.user.id});if(q.error)throw q.error;invalidateProfileDashboardCache();await communityPostPage(postId);}catch(err){toast(err.message);}});
    $("#detailEdit")?.addEventListener("click",async()=>{const title=prompt("修改帖子标题",p.title);if(title===null)return;const content=prompt("修改帖子正文",p.content);if(content===null)return;try{const {error:editError}=await supabase.from("community_posts").update({title:title.trim(),content:content.trim()}).eq("id",postId);if(editError)throw editError;invalidateProfileDashboardCache();toast("帖子已更新");await communityPostPage(postId);}catch(error){toast(error.message||"帖子更新失败");}});
    $("#detailDelete")?.addEventListener("click",async()=>{if(confirm("确定删除帖子吗？")){const {error:e}=await supabase.from("community_posts").delete().eq("id",postId);if(e)toast(e.message);else{invalidateProfileDashboardCache();location.hash="services";}}});
    $("#commentForm")?.addEventListener("submit",async event=>{event.preventDefault();const msg=$("#commentMessage");try{const content=$("#commentContent").value.trim();if(!content)throw new Error("评论内容不能为空。");const {error:e}=await supabase.from("community_comments").insert({post_id:postId,author_id:activeSession.user.id,content});if(e)throw e;invalidateProfileDashboardCache();await communityPostPage(postId);}catch(err){msg.textContent=err.message;}});
    $(".community-comment-list")?.addEventListener("click",async event=>{
      const like=event.target.closest("[data-comment-like]"),reply=event.target.closest("[data-reply]"),edit=event.target.closest("[data-comment-edit]"),remove=event.target.closest("[data-comment-delete]");
      if(like){try{const cid=Number(like.dataset.commentLike);const {data:x,error:e}=await supabase.from("community_comment_likes").select("id").eq("comment_id",cid).eq("user_id",activeSession.user.id).maybeSingle();if(e)throw e;const q=x?await supabase.from("community_comment_likes").delete().eq("id",x.id):await supabase.from("community_comment_likes").insert({comment_id:cid,user_id:activeSession.user.id});if(q.error)throw q.error;invalidateProfileDashboardCache();await communityPostPage(postId);}catch(err){toast(err.message||"评论点赞失败");}}
      else if(reply){const content=prompt("回复内容");if(!content?.trim())return;const {error:e}=await supabase.from("community_comments").insert({post_id:postId,author_id:activeSession.user.id,parent_comment_id:Number(reply.dataset.reply),content:content.trim()});if(e)toast(e.message);else{invalidateProfileDashboardCache();await communityPostPage(postId);}}
      else if(edit){const cid=Number(edit.dataset.commentEdit),old=comments.find(x=>Number(x.id)===cid),content=prompt("修改评论",old?.content||"");if(content===null)return;const {error:e}=await supabase.from("community_comments").update({content:content.trim()}).eq("id",cid);if(e)toast(e.message);else{invalidateProfileDashboardCache();await communityPostPage(postId);}}
      else if(remove){if(!confirm("确定删除这条评论吗？"))return;const {error:e}=await supabase.from("community_comments").delete().eq("id",Number(remove.dataset.commentDelete));if(e)toast(e.message);else{invalidateProfileDashboardCache();await communityPostPage(postId);}}
    });
  }catch(err){app.innerHTML=`<div class="panel empty"><h3>帖子加载失败</h3><p>${safe(err.message||"请稍后重试")}</p><a href="#services">返回玩家服务</a></div>`;}
}

function route(){
  if(!bootDataReady||!data)return;
  stopHomeTimers();
  stopGameServerCountdown();
  stopGameDetailScrollTracking();
  const [page,id,subId]=location.hash.slice(1).split("/");
  const activePage=page||"home";
  const isGameSubpage=page==="game-content"||page==="game-announcement";
  const isSubpageReturn=page==="game"&&gameSubpageReturnContext?.gameId===id;
  if(gameSubpageReturnContext&&!isGameSubpage&&!isSubpageReturn)gameSubpageReturnContext=null;
  document.body.classList.toggle("is-game-detail",(page==="game"||page==="game-content")&&!!id);
  document.querySelectorAll("[data-nav-route]").forEach(link=>{
    const key=link.dataset.navRoute;
    const active=(key===activePage)||
      (key==="home"&&activePage==="home")||
      (key==="services"&&["services","support","appeals","community","community-post"].includes(activePage))||
      (key==="announcements"&&["announcements","new-game-announcement"].includes(activePage))||
      (key==="games"&&["games","game","game-content","game-announcement"].includes(activePage))||
      (key==="shop"&&activePage==="shop")||
      (key==="profile"&&["profile","achievements","checkin","messages","player-followers","player-following","seasons"].includes(activePage));
    link.classList.toggle("active",active);
    if(active)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");
  });
  if(page==="admin")adminPage(id||"overview",subId||null);
  else if(page==="shop"&&id==="orders")shopOrdersPage();
  else if(page==="shop"&&id==="campaigns")shopCampaignsPage();
  else if(page==="shop"&&id)shopProductPage(id);
  else if(page==="shop")shopPage();
  else if(page==="profile")profilePage(id||null,subId||null);
  else if(page==="achievements")achievementsPage();
  else if(page==="seasons")seasonPage();
  else if(page==="player"&&id)publicPlayerPage(id);
  else if(page==="player-followers"&&id)playerFollowListPage(id,"followers");
  else if(page==="player-following"&&id)playerFollowListPage(id,"following");
  else if(page==="messages"&&id==="group-details"&&subId)dmGroupDetailsPage(decodeURIComponent(subId));
  else if(page==="messages"&&id==="group"&&subId)messagesPage(null,decodeURIComponent(subId));
  else if(page==="messages")messagesPage(id||null);
  else if(page==="checkin")checkinPage();
  else if(page==="games")gamesPage();
  else if(page==="game"&&id){
    if(gameSubpageReturnContext?.gameId===id){pendingGameScrollRestore=Math.max(0,Number(gameSubpageReturnContext.scrollY)||0);gameSubpageReturnContext=null;}
    detail(id);
  }
  else if(page==="game-content"&&id&&subId)gameContentDetail(decodeURIComponent(id),decodeURIComponent(subId));
  else if(page==="announcements"&&id!==undefined)announcementDetail(id);
  else if(page==="announcements")announcementsPage();
  else if(page==="new-game-announcement"&&id&&subId!==undefined)newGameAnnouncementDetail(decodeURIComponent(id),subId);
  else if(page==="game-announcement"&&id&&subId!==undefined)gameAnnouncementDetail(decodeURIComponent(id),subId);
  else if(page==="services")servicesPage();
  else if(page==="support")supportPage();
  else if(page==="appeals")contentReportAppealsPage();
  else if(page==="notifications")notificationsPage();
  else if(page==="community"&&(id==="forum"||id==="groups")){
    location.hash=id==="groups"?"messages":"services";
    return;
  }
  else if(page==="community")communityLandingPage();
  else if(page==="community-post"&&id)communityPostPage(id);
  else {stopHomeTimers();home();}
  if(pendingGameScrollRestore!==null){const restoreY=pendingGameScrollRestore;pendingGameScrollRestore=null;requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo({top:restoreY,behavior:"auto"})));}
}
// Image errors do not bubble, so listen in capture phase and replace failed covers safely.
document.addEventListener("error", e => {
  const image = e.target;
  if (!(image instanceof HTMLImageElement) || !image.classList.contains("cover") || image.dataset.failed) return;
  image.dataset.failed = "1";
  const fallback = document.createElement("div");
  fallback.className = "cover cover-fallback";
  fallback.textContent = image.dataset.fallback || "青";
  fallback.setAttribute("aria-label", image.alt || "游戏封面");
  image.replaceWith(fallback);
}, true);
document.addEventListener("keydown",e=>{
  if(e.key!=="Enter"&&e.key!==" ")return;
  if(e.target.matches("[data-announcement]")){e.preventDefault();location.hash="announcements/"+e.target.dataset.announcement;return;}
  if(e.target.matches("[data-game]")){e.preventDefault();rememberGameNavigationOrigin();location.hash="game/"+e.target.dataset.game;}
});
document.addEventListener("click",e=>{
  const gameSubpageBack=e.target.closest("[data-game-subpage-back]");
  if(gameSubpageBack){e.preventDefault();const href=gameSubpageBack.getAttribute("href")||"";if(href.startsWith("#game/"))location.hash=href.slice(1);return;}
  const back=e.target.closest("[data-game-back]");if(back){e.preventDefault();returnFromGameDetail();return;}
  const sectionTab=e.target.closest("[data-game-section]");if(sectionTab){
    const section=document.getElementById(`game-section-${sectionTab.dataset.gameSection}`);
    if(section){section.scrollIntoView({behavior:window.matchMedia?.("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"start"});}
    return;
  }
  const announcement=e.target.closest("[data-announcement]");if(announcement){location.hash="announcements/"+announcement.dataset.announcement;return;}
  const enterGame=e.target.closest("[data-enter-game]");if(enterGame){rememberGameNavigationOrigin();location.hash="game/"+enterGame.dataset.enterGame;return;}
  const game=e.target.closest("[data-game]");if(game){rememberGameNavigationOrigin();location.hash="game/"+game.dataset.game;return;}
  const gameSubpageLink=e.target.closest('a[href^="#game-content/"],a[href^="#game-announcement/"]');
  if(gameSubpageLink){
    const parts=gameSubpageLink.getAttribute("href").slice(1).split("/");
    if(parts[1])rememberGameSubpageOrigin(decodeURIComponent(parts[1]));
    return;
  }
  const gameLink=e.target.closest('a[href^="#game/"]');if(gameLink){rememberGameNavigationOrigin();return;}
  const copy=e.target.closest("[data-copy]");if(copy){
    if(navigator.clipboard?.writeText)navigator.clipboard.writeText(copy.dataset.copy).then(()=>toast("已复制")).catch(()=>toast("复制失败，请手动复制"));
    else toast("当前浏览器不支持自动复制，请手动选择复制");
  }
});
function toast(t){const el=$("#toast");el.textContent=t;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),1800)}
let authMode="login", activeSession=null;
const authBackdrop=$("#authBackdrop"), authForm=$("#authForm"), authMessage=$("#authMessage");
function paintNotificationBadge(count){
  const n=Math.max(0,Number(count)||0);
  const badge=$("#notificationUnreadBadge"),menu=$("#notificationMenuUnreadCount");
  if(badge){badge.hidden=n<=0;badge.textContent=n>99?"99+":String(n);badge.setAttribute("aria-label",`${n} 条未读通知`);}
  if(menu){menu.hidden=n<=0;menu.textContent=n>99?"99+":String(n);}
  const button=$("#headerAvatarBtn");
  if(button)button.classList.toggle("has-unread-notifications",n>0);
}
function desktopNotificationPreferenceKey(){return `${DESKTOP_NOTIFICATION_PREF_KEY}:${activeSession?.user?.id||"guest"}`;}
function isDesktopNotificationEnabled(){
  if(!activeSession?.user?.id)return false;
  try{
    const key=desktopNotificationPreferenceKey();
    const current=localStorage.getItem(key);
    if(current!==null)return current==="on";
    const legacy=localStorage.getItem(DESKTOP_NOTIFICATION_PREF_KEY);
    if(legacy!==null){localStorage.setItem(key,legacy);localStorage.removeItem(DESKTOP_NOTIFICATION_PREF_KEY);return legacy==="on";}
    return false;
  }catch{return false;}
}
function setDesktopNotificationEnabled(enabled){
  try{if(activeSession?.user?.id)localStorage.setItem(desktopNotificationPreferenceKey(),enabled?"on":"off");}catch{}
  paintDesktopNotificationControl();
}
function paintDesktopNotificationControl(){
  const button=$("#notificationDesktopToggle");
  if(!button)return;
  if(!("Notification" in window)){
    button.disabled=true;button.textContent="此浏览器不支持系统通知";button.title="请使用支持系统通知的现代浏览器";return;
  }
  if(!window.isSecureContext){
    button.disabled=true;button.textContent="桌面提醒需要 HTTPS";button.title="请通过 HTTPS 安全连接访问青衣游戏";return;
  }
  if(Notification.permission==="denied"){
    button.disabled=true;button.textContent="浏览器已禁止通知";button.title="请在浏览器网站设置中重新允许通知";return;
  }
  button.disabled=false;
  button.textContent=Notification.permission==="granted"&&isDesktopNotificationEnabled()?"关闭桌面提醒":"开启桌面提醒";
  button.setAttribute("aria-pressed",String(Notification.permission==="granted"&&isDesktopNotificationEnabled()));
}
async function toggleDesktopNotifications(){
  if(!("Notification" in window)){toast("当前浏览器不支持系统通知");return;}
  if(!window.isSecureContext){toast("桌面提醒需要通过 HTTPS 访问");return;}
  if(Notification.permission==="denied"){toast("浏览器已禁止通知，请在网站权限设置中重新允许");return;}
  if(Notification.permission==="default"){
    try{
      const permission=await Notification.requestPermission();
      if(permission==="granted"){setDesktopNotificationEnabled(true);toast("桌面提醒已开启");}
      else{paintDesktopNotificationControl();toast("你尚未允许桌面提醒");}
    }catch{toast("无法请求浏览器通知权限");}
    return;
  }
  const enabled=!isDesktopNotificationEnabled();
  setDesktopNotificationEnabled(enabled);
  toast(enabled?"桌面提醒已开启":"桌面提醒已关闭");
}
async function openNotificationTarget(notification){
  const target=typeof notification?.target_url==="string"&&/^#[a-z0-9/_-]+$/i.test(notification.target_url)
    ?notification.target_url:"#notifications";
  const id=Number(notification?.id);
  if(Number.isSafeInteger(id)&&id>0&&supabase){
    try{await supabase.rpc("qy_notifications_mark_read",{p_notification_id:id});}catch{}
  }
  await refreshNotificationBadge();
  if(target.startsWith("#"))location.hash=target.slice(1);
}
function handleIncomingNotification(row,userId){
  if(!row||!activeSession?.user?.id||activeSession.user.id!==userId||String(row.recipient_id||"")!==String(userId))return;
  const id=Number(row.id);
  if(Number.isSafeInteger(id)&&id>0){
    if(notificationRealtimeSeenIds.has(id))return;
    notificationRealtimeSeenIds.add(id);
    if(notificationRealtimeSeenIds.size>160)notificationRealtimeSeenIds.delete(notificationRealtimeSeenIds.values().next().value);
  }
  refreshNotificationBadge();
  const host=$("#notificationCenterHost");
  if(host)host.dispatchEvent(new CustomEvent("qy:notification-inserted",{detail:row}));
  if(row.category==="message"&&row.notification_type==="private_message"){
    const senderId=row.actor_id||row.metadata?.sender_id||null;
    refreshLiveDmSurface(userId,senderId).catch(error=>console.debug("私信实时视图刷新失败：",error?.message||error));
  }
  if(!isNotificationCategoryEnabled(row.category))return;
  const title=String(row.title||"收到一条新通知").slice(0,160);
  const pageIsActive=document.visibilityState==="visible"&&document.hasFocus();
  if(isWithinNotificationQuietHours())return;
  if(pageIsActive){
    toast(`收到新通知：${title}`);
    return;
  }
  if(!isDesktopNotificationEnabled()||!("Notification" in window)||Notification.permission!=="granted")return;
  try{
    const isMessage=row.category==="message";
    const notice=new Notification(isMessage?"收到一条新私信":title,{
      body:isMessage?"有玩家向你发送了新消息。":String(row.body||"你收到一条新的青衣游戏通知。").slice(0,220),
      icon:"./images/brand/qingyi-app-icon-512.png",
      badge:"./images/brand/qingyi-favicon-32.png",
      tag:`qingyi-notification-${id||Date.now()}`,
      renotify:false,
      data:{target_url:row.target_url,id}
    });
    notice.onclick=()=>{
      notice.close();
      try{window.focus();}catch{}
      openNotificationTarget({id:notice.data?.id,target_url:notice.data?.target_url});
    };
  }catch(error){console.debug("桌面通知暂不可用：",error?.message||error);}
}
function stopNotificationRealtime(){
  if(notificationRealtimeChannel&&supabase){
    const channel=notificationRealtimeChannel;
    notificationRealtimeChannel=null;
    try{supabase.removeChannel(channel).catch(()=>{});}catch{}
  }
  notificationRealtimeUserId=null;
  notificationRealtimeStatus="CLOSED";
}
function startNotificationRealtime(userId){
  if(!supabase||!userId)return;
  if(notificationRealtimeUserId===userId&&notificationRealtimeChannel)return;
  stopNotificationRealtime();
  notificationRealtimeUserId=userId;
  try{
    notificationRealtimeChannel=supabase
      .channel(`qy-notifications:${userId}`)
      .on("postgres_changes",{
        event:"INSERT",schema:"public",table:"qy_notifications",
        filter:`recipient_id=eq.${userId}`
      },payload=>handleIncomingNotification(payload?.new,userId))
      .subscribe(status=>{
        notificationRealtimeStatus=status;
        if(status==="SUBSCRIBED"){
          refreshNotificationBadge();
          console.debug("青衣通知实时订阅已连接");
        }else if(["CHANNEL_ERROR","TIMED_OUT","CLOSED"].includes(status)){
          console.debug("青衣通知实时订阅状态：",status);
        }
      });
  }catch(error){
    notificationRealtimeStatus="CHANNEL_ERROR";
    notificationRealtimeChannel=null;
    console.debug("青衣通知实时订阅暂不可用，将使用轮询：",error?.message||error);
  }
}
async function refreshNotificationBadge(){
  const request=++notificationBadgeRequest;
  if(!activeSession?.user?.id||!supabase){paintNotificationBadge(0);return 0;}
  try{
    const {data,error}=await supabase.rpc("qy_notifications_unread_count");
    if(error)throw error;
    if(request!==notificationBadgeRequest||!activeSession?.user?.id)return 0;
    const count=Number(data)||0;paintNotificationBadge(count);return count;
  }catch(error){
    // SQL 029 未部署时不影响网站其他功能，只隐藏徽标并在控制台保留诊断信息。
    paintNotificationBadge(0);
    console.debug("个人通知未读数暂不可用：",error?.message||error);
    return 0;
  }
}
function syncNotificationPolling(userId){
  if(!userId){
    if(notificationPollingTimer){clearInterval(notificationPollingTimer);notificationPollingTimer=null;}
    stopNotificationRealtime();
    notificationPollingUserId=null;notificationBadgeRequest++;notificationRealtimeSeenIds.clear();paintNotificationBadge(0);
    notificationPreferences={...DEFAULT_NOTIFICATION_PREFERENCES};notificationPreferencesUserId=null;notificationPreferencesLoadPromise=null;return;
  }
  if(notificationPreferencesUserId!==userId){notificationPreferences={...DEFAULT_NOTIFICATION_PREFERENCES};notificationPreferencesUserId=null;loadNotificationPreferences(userId,true).catch(error=>console.debug("通知偏好读取失败，使用默认设置：",error?.message||error));}
  if(notificationPollingUserId===userId&&notificationPollingTimer){
    if(!notificationRealtimeChannel)startNotificationRealtime(userId);
    return;
  }
  if(notificationPollingTimer)clearInterval(notificationPollingTimer);
  stopNotificationRealtime();
  notificationPollingUserId=userId;
  startNotificationRealtime(userId);
  refreshNotificationBadge();
  // Realtime 已连接时不重复轮询；仅在未连接时每 45 秒兜底刷新。
  notificationPollingTimer=window.setInterval(()=>{
    if(document.visibilityState!=="visible"||activeSession?.user?.id!==notificationPollingUserId)return;
    if(notificationRealtimeStatus==="SUBSCRIBED")return;
    refreshNotificationBadge();
    stopNotificationRealtime();
    startNotificationRealtime(notificationPollingUserId);
    if(currentDmRoute())refreshLiveDmSurface(notificationPollingUserId).catch(error=>console.debug("私信兜底刷新失败：",error?.message||error));
  },45000);
}
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible"&&activeSession?.user?.id){
    touchPlayerActivity(activeSession.user.id,{force:true});
    refreshNotificationBadge();
    if(currentDmRoute())refreshLiveDmSurface(activeSession.user.id).catch(error=>console.debug("私信页面恢复刷新失败：",error?.message||error));
    if(!notificationRealtimeChannel)startNotificationRealtime(activeSession.user.id);
    else if(notificationRealtimeStatus!=="SUBSCRIBED"){
      stopNotificationRealtime();
      startNotificationRealtime(activeSession.user.id);
    }
  }
});
let playerActivityTimer=null;
let playerActivityUserId=null;
let playerActivityInFlight=false;
let playerActivityLastAttemptAt=0;
let playerActivityWarningShown=false;
const PLAYER_ACTIVITY_INTERVAL_MS=60000;
const PLAYER_ACTIVITY_MIN_INTERVAL_MS=15000;
function stopPlayerActivityTracking(){
  if(playerActivityTimer){window.clearInterval(playerActivityTimer);playerActivityTimer=null;}
  playerActivityUserId=null;playerActivityLastAttemptAt=0;playerActivityWarningShown=false;
}
async function touchPlayerActivity(userId,{force=false}={}){
  if(!supabase||!userId||activeSession?.user?.id!==userId||document.visibilityState!=="visible")return;
  const now=Date.now();
  if(playerActivityInFlight||now-playerActivityLastAttemptAt<(force?PLAYER_ACTIVITY_MIN_INTERVAL_MS:PLAYER_ACTIVITY_INTERVAL_MS-5000))return;
  playerActivityLastAttemptAt=now;playerActivityInFlight=true;
  try{
    const {error}=await supabase.rpc("qy_touch_player_activity");
    if(error)throw error;
    playerActivityWarningShown=false;
  }catch(error){
    if(!playerActivityWarningShown){console.debug("玩家最后活跃时间暂不可用；请确认已执行迁移 046：",error?.message||error);playerActivityWarningShown=true;}
  }finally{playerActivityInFlight=false;}
}
function syncPlayerActivityTracking(userId){
  if(!userId){stopPlayerActivityTracking();return;}
  if(playerActivityUserId===userId&&playerActivityTimer)return;
  stopPlayerActivityTracking();playerActivityUserId=userId;
  if(document.visibilityState==="visible")window.setTimeout(()=>touchPlayerActivity(userId,{force:true}),0);
  playerActivityTimer=window.setInterval(()=>{
    if(document.visibilityState==="visible"&&activeSession?.user?.id===userId)touchPlayerActivity(userId);
  },PLAYER_ACTIVITY_INTERVAL_MS);
}
let performanceCacheUserId=null;
function resetUserPerformanceCaches(userId){
  if(performanceCacheUserId===userId)return;
  performanceCacheUserId=userId||null;
  viewerBanCache={userId:userId||null,checkedAt:0,value:false,promise:null};
  adminPermissionCache={userId:userId||null,checkedAt:0,value:false,promise:null};
  adminDetailDataCache={userId:userId||null,loadedAt:0,promise:null};
}
function updateAuthUI(){
  const loginButton=$("#loginBtn");
  if(loginButton){loginButton.textContent=activeSession?"退出登录":"登录 / 注册";loginButton.title=activeSession?(activeSession.user?.email||"已登录"):"登录或注册";}
  const fallback=$("#headerAvatarFallback"),image=$("#headerAvatarImage");
  const uid=activeSession?.user?.id||null;
  resetUserPerformanceCaches(uid);
  syncPlayerActivityTracking(uid);
  if(!uid){
    syncNotificationPolling(null);
    headerProfileUserId=null;
    if($("#adminMenuLink"))$("#adminMenuLink").hidden=true;
    if(image){image.hidden=true;image.removeAttribute("src");}
    if(fallback){fallback.hidden=false;fallback.textContent="青";}
    return;
  }
  syncNotificationPolling(uid);
  if(headerProfileUserId===uid)return;
  headerProfileUserId=uid;
  if(fallback){fallback.hidden=false;fallback.textContent=activeSession?.user?.email?.trim()?.[0]?.toUpperCase()||"青";}
  if(image){image.hidden=true;image.removeAttribute("src");}
  supabase.from("qy_profiles").select("avatar_url,display_name,role").eq("id",uid).maybeSingle().then(({data:profile,error})=>{
    if(error||!profile||activeSession?.user?.id!==uid)return;
    const adminLink=$("#adminMenuLink");if(adminLink)adminLink.hidden=profile.role!=="admin";
    const avatar=typeof profile.avatar_url==="string"&&/^https?:\/\//i.test(profile.avatar_url)?profile.avatar_url:"";
    if(avatar&&image){image.src=avatar;image.alt=safe(profile.display_name||"玩家头像");image.hidden=false;if(fallback)fallback.hidden=true;image.onerror=()=>{image.hidden=true;if(fallback)fallback.hidden=false;};}
    if(profile.display_name&&$("#headerAvatarBtn"))$("#headerAvatarBtn").title=profile.display_name;
  }).catch(()=>{});
}
function handleAuthButton(){
  if(!activeSession){openAuth();return;}
  if(!authReady()){activeSession=null;updateAuthUI();return;}
  if(!confirm("确定退出当前账号吗？"))return;
  signOut().then(()=>{activeSession=null;updateAuthUI();if(location.hash.slice(1).split("/")[0]==="game")route();toast("已退出登录");})
    .catch(err=>toast(err.message||"退出失败，请稍后重试"));
}
function showAuthMessage(message,isError=false){authMessage.textContent=message;authMessage.classList.toggle("error",isError)}
function setAuthMode(mode){
  authMode=mode;
  const isSignup=mode==="signup";
  document.querySelectorAll("[data-auth-mode]").forEach(b=>b.classList.toggle("active",b.dataset.authMode===mode));
  const displayNameWrap=$("#displayNameWrap"),displayNameInput=$("#authDisplayName");
  displayNameWrap.hidden=!isSignup;
  displayNameInput.required=isSignup;
  $("#authPassword").autocomplete=isSignup?"new-password":"current-password";
  $("#authTitle").textContent=mode==="signup"?"创建青衣账号":"邮箱登录";
  $("#authSubmit").textContent=mode==="signup"?"注册并发送验证邮件":"登录";
  $("#authHint").textContent=mode==="signup"?"注册后必须完成邮箱验证，才能登录。":"请输入已验证的注册邮箱和密码。";
  showAuthMessage("");
}
function openAuth(){authBackdrop.hidden=false;setAuthMode("login");$("#authEmail").focus()}
function closeAuth(){authBackdrop.hidden=true}
$("#loginBtn").onclick=handleAuthButton;
$("#headerAvatarBtn")?.addEventListener("click",()=>{
  const menu=$("#userMenu"),button=$("#headerAvatarBtn");
  if(!menu||!button)return;
  const open=menu.hidden;menu.hidden=!open;button.setAttribute("aria-expanded",String(open));
});
document.addEventListener("click",e=>{
  const menu=$("#userMenu"),button=$("#headerAvatarBtn");
  if(menu&&!menu.hidden&&!menu.contains(e.target)&&!button?.contains(e.target)){menu.hidden=true;button?.setAttribute("aria-expanded","false");}
});
$("#userMenu")?.querySelectorAll("a").forEach(a=>a.addEventListener("click",()=>{$("#userMenu").hidden=true;$("#headerAvatarBtn")?.setAttribute("aria-expanded","false");}));
$("#authClose").onclick=closeAuth;
authBackdrop.addEventListener("click",e=>{if(e.target===authBackdrop)closeAuth()});
document.querySelectorAll("[data-auth-mode]").forEach(b=>b.addEventListener("click",()=>setAuthMode(b.dataset.authMode)));
authForm.addEventListener("submit",async e=>{
  e.preventDefault();
  const email=$("#authEmail").value.trim(),password=$("#authPassword").value;
  const submit=$("#authSubmit");submit.disabled=true;showAuthMessage("正在处理，请稍候…");
  try{
    const client=supabase||await ensureSupabaseReady();
    if(!client)throw new Error("账号服务暂时无法连接，请检查网络后重试。");
    if(authMode==="signup"){
      const displayName=$("#authDisplayName").value.trim();
      if(!displayName)throw new Error("请填写玩家昵称。");
      const result=await signUpWithEmail(email,password,displayName);
      if(result.session){activeSession=result.session;updateAuthUI();if(location.hash.slice(1).split("/")[0]==="game")route();showAuthMessage("注册成功，账号已登录。");}
      else showAuthMessage("注册申请已提交！请检查邮箱并点击验证链接，验证完成后再登录。");
    }else{
      const result=await signInWithEmail(email,password);
      activeSession=result.session;updateAuthUI();if(location.hash.slice(1).split("/")[0]==="game")route();showAuthMessage("登录成功！");setTimeout(closeAuth,900);
    }
  }catch(err){showAuthMessage(err.message||"操作失败，请稍后重试。",true)}
  finally{submit.disabled=false}
});
$("#authReset").onclick=async()=>{
  const email=$("#authEmail").value.trim();
  if(!email){showAuthMessage("请先填写注册邮箱。",true);$("#authEmail").focus();return}
  try{await sendPasswordReset(email);showAuthMessage("如果该邮箱已注册，系统会发送密码重置邮件，请检查收件箱。")}
  catch(err){showAuthMessage(err.message||"暂时无法发送重置邮件。",true)}
};
let qyPendingBuildVersion="";
let qyBuildReloadBanner=null;
function qyHasUnsavedFormChanges(){
  const root=document.querySelector("#app");
  if(!root)return false;
  const active=document.activeElement;
  if(active&&root.contains(active)&&/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName))return true;
  for(const field of root.querySelectorAll("input,textarea,select")){
    if(field.type==="file"&&field.files?.length)return true;
    if(field.type==="checkbox"||field.type==="radio"){if(field.checked!==field.defaultChecked)return true;continue;}
    if(field.tagName==="SELECT"){
      const current=[...field.options].map(option=>option.selected),initial=[...field.options].map(option=>option.defaultSelected);
      if(current.some((value,index)=>value!==initial[index]))return true;
      continue;
    }
    if(field.value!==field.defaultValue)return true;
  }
  return false;
}
function qyShowBuildReloadBanner(){
  if(qyBuildReloadBanner)return;
  qyBuildReloadBanner=document.createElement("div");
  qyBuildReloadBanner.className="qy-build-update-banner";
  qyBuildReloadBanner.setAttribute("role","status");
  qyBuildReloadBanner.innerHTML='<span>青衣游戏已更新。为避免继续使用旧版页面，请刷新。</span><button type="button">立即刷新</button>';
  qyBuildReloadBanner.querySelector("button").addEventListener("click",()=>{
    try{localStorage.setItem("qy_deployed_build_version",qyPendingBuildVersion)}catch{}
    location.reload();
  });
  document.body.appendChild(qyBuildReloadBanner);
}
function qyCheckPendingBuildReload(){
  if(!qyPendingBuildVersion)return;
  if(qyHasUnsavedFormChanges()){qyShowBuildReloadBanner();return;}
  try{localStorage.setItem("qy_deployed_build_version",qyPendingBuildVersion)}catch{}
  location.reload();
}
async function qyCheckBuildVersion(){
  try{
    const response=await fetch(`./version.txt?check=${Date.now()}`,{cache:"no-store",headers:{"Cache-Control":"no-cache"}});
    if(!response.ok)return;
    const remoteVersion=(await response.text()).trim();
    if(!remoteVersion)return;
    let stored="";
    try{stored=localStorage.getItem("qy_deployed_build_version")||""}catch{}
    if(!stored){try{localStorage.setItem("qy_deployed_build_version",remoteVersion)}catch{};return;}
    if(stored!==remoteVersion){
      qyPendingBuildVersion=remoteVersion;
      qyCheckPendingBuildReload();
    }
  }catch{}
}
function qyStartBuildVersionWatcher(){
  qyCheckBuildVersion();
  window.setInterval(qyCheckBuildVersion,90000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)qyCheckBuildVersion()});
  window.addEventListener("hashchange",()=>{if(qyPendingBuildVersion)window.setTimeout(qyCheckPendingBuildReload,250)});
  window.setInterval(()=>{if(qyPendingBuildVersion)qyCheckPendingBuildReload()},5000);
}
qyStartBuildVersionWatcher();

ensureSupabaseReady().then(client=>{
  if(!client)return;
  ensureActiveSession().then(session=>{
    const uid=session?.user?.id;
    if(uid)loadProfileDashboardCore(uid).catch(error=>console.debug("个人中心资料预热未完成：",error?.message||error));
    const page=location.hash.slice(1).split("/")[0]||"home";
    if(["shop","profile","messages","support","appeals","notifications","achievements","community-post"].includes(page)&&!hasBlockingEditor())route();
  }).catch(error=>console.debug("登录状态恢复失败：",error?.message||error));
  onAuthStateChange((_event,session)=>{
    const previousUserId=activeSession?.user?.id||null;
    activeSession=session;
    resetUserPerformanceCaches(activeSession?.user?.id||null);
    if(previousUserId!==activeSession?.user?.id){
      for(const key of gameReviewBundleCache.keys())if(key.endsWith(`:${previousUserId||"guest"}`))gameReviewBundleCache.delete(key);
    }
    updateAuthUI();
    if(activeSession?.user?.id)loadProfileDashboardCore(activeSession.user.id).catch(()=>{});
    if(["shop","notifications"].includes(location.hash.slice(1).split("/")[0]))route();
  });
}).catch(error=>console.debug("Supabase 启动初始化尚未完成，后台同步会重试：",error?.message||error));
updateAuthUI();
bindQyContentReportDelegation();

window.addEventListener("hashchange",route);
window.addEventListener("hashchange",()=>{if(activeSession?.user?.id)touchPlayerActivity(activeSession.user.id,{force:true});});
window.addEventListener("pageshow",()=>{if(activeSession?.user?.id)touchPlayerActivity(activeSession.user.id,{force:true});});
const CONTENT_SYNC_RETRY_DELAYS=[3500,8000,18000,40000,60000];
let contentSyncRetryTimer=null;
let contentSyncAttempt=0;
let contentSyncInFlight=null;
let lastPublicContentSyncAt=0;
const PUBLIC_CONTENT_SYNC_MIN_INTERVAL_MS=45_000;
let contentBootInFlight=null;
let pendingRemoteContentHydration=false;
function isRemoteContentRoute(){
  const page=(location.hash.slice(1).split("/")[0]||"home");
  return ["home","games","game","game-content","game-announcement","announcements","new-game-announcement"].includes(page);
}
function hasBlockingEditor(){
  if(document.querySelector(".qy-report-backdrop,.admin-modal-backdrop,[data-admin-editor-backdrop]"))return true;
  if(authBackdrop&&!authBackdrop.hidden)return true;
  // Protect real form edits, but do not let harmless search/filter inputs block
  // the Supabase hydration indefinitely.
  for(const form of app.querySelectorAll("form")){
    for(const field of form.elements||[]){
      if(field.disabled)continue;
      if(field.type==="file"&&field.files?.length)return true;
      if(field.type==="checkbox"||field.type==="radio"){
        if(field.checked!==field.defaultChecked)return true;
      }else if(field.tagName==="SELECT"){
        const current=[...field.options].map(option=>option.selected);
        const initial=[...field.options].map(option=>option.defaultSelected);
        if(current.some((value,index)=>value!==initial[index]))return true;
      }else if("defaultValue" in field&&field.value!==field.defaultValue)return true;
    }
  }
  const active=document.activeElement;
  return Boolean(active&&app.contains(active)&&active.closest("form")&&/^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
}
function captureContentPageState(){
  const page=(location.hash.slice(1).split("/")[0]||"home");
  return {
    page,scrollY:Math.max(0,window.scrollY||0),
    homeFilter:page==="home"?$("#homeGameFilters [data-home-filter].is-active")?.dataset.homeFilter:null,
    homeExpanded:page==="home"?Boolean($("#homeHallExpand")&&!$("#homeHallExpand").hidden&&$("#homeHallExpand").textContent.includes("收起")):false,
    gameSearch:page==="games"?$("#gameSearch")?.value:null,
    gameType:page==="games"?$("#gameType")?.value:null,
    gameStatus:page==="games"?$("#gameStatus")?.value:null,
    gameSort:page==="games"?$("#gameSort")?.value:null,
    gameNewsFilter:page==="game"?$("#gameAnnouncementFilters [data-game-news-filter].is-active")?.dataset.gameNewsFilter:null
  };
}
function restoreContentPageState(state){
  if(!state)return;
  if(state.page==="home"&&state.homeFilter){
    const filter=$(`#homeGameFilters [data-home-filter="${CSS.escape(state.homeFilter)}"]`);
    if(filter&&!filter.classList.contains("is-active"))filter.click();
    if(state.homeExpanded){const expand=$("#homeHallExpand");if(expand&&!expand.textContent.includes("收起"))expand.click();}
  }
  if(state.page==="games"){
    const search=$("#gameSearch"),type=$("#gameType"),status=$("#gameStatus"),sort=$("#gameSort");
    if(search&&state.gameSearch!==null)search.value=state.gameSearch;
    if(type&&state.gameType!==null)type.value=state.gameType;
    if(status&&state.gameStatus!==null)status.value=state.gameStatus;
    if(sort&&state.gameSort!==null)sort.value=state.gameSort;
    search?.dispatchEvent(new Event("input",{bubbles:true}));
    [type,status,sort].forEach(el=>el?.dispatchEvent(new Event("change",{bubbles:true})));
  }
  if(state.page==="game"&&state.gameNewsFilter){
    const button=[...app.querySelectorAll("[data-game-news-filter]")].find(item=>item.dataset.gameNewsFilter===state.gameNewsFilter);
    if(button&&!button.classList.contains("is-active"))button.click();
  }
  requestAnimationFrame(()=>requestAnimationFrame(()=>window.scrollTo({top:state.scrollY,behavior:"auto"})));
}
function applyRemoteContentHydration(){
  if(!pendingRemoteContentHydration||!bootDataReady||!isRemoteContentRoute())return false;
  if(document.visibilityState!=="visible"||hasBlockingEditor())return false;
  pendingRemoteContentHydration=false;
  const state=captureContentPageState();
  pendingGameScrollRestore=state.scrollY;
  route();
  restoreContentPageState(state);
  return true;
}
function publishRemoteContent(remoteData){
  if(!remoteData||remoteData===data)return;
  hydrateShopCatalogCache(remoteData);
  publicGameDetailCache.clear();
  const [page,id]=location.hash.slice(1).split("/");
  const currentGameId=decodeURIComponent(id||"");
  if(["game","game-content","game-announcement"].includes(page)&&currentGameId&&!(remoteData.games||[]).some(game=>String(game.id)===currentGameId)){
    data=remoteData;
    location.hash="games";
    return;
  }
  data=remoteData;
  publicGameDetailCache.clear();
  updateDatabaseContactLink();
  if(!isRemoteContentRoute())return;
  pendingRemoteContentHydration=true;
  if(!applyRemoteContentHydration()){
    console.debug("Supabase 内容已同步到内存；当前页面有未完成操作，稍后安全更新界面。");
  }
}
function updateDatabaseContactLink(){
  const link=$("#siteContactLink");
  if(!link)return;
  const email=String(data?.contact?.email||"").trim();
  if(email){
    link.href=`mailto:${email}`;
    link.removeAttribute("aria-disabled");
  }else{
    link.removeAttribute("href");
    link.setAttribute("aria-disabled","true");
  }
}
function renderDatabaseLoading(){
  if(!app)return;
  app.innerHTML=`<section class="qy-db-state" role="status" aria-live="polite">
    <span class="qy-db-state-spinner" aria-hidden="true"></span>
    <h2>正在连接青衣数据库</h2>
    <p>正在读取 Supabase 最新内容，请稍候。</p>
  </section>`;
}
function renderDatabaseLoadError(error){
  if(!app)return;
  app.innerHTML=`<section class="qy-db-state is-error" role="alert">
    <span class="qy-db-state-icon" aria-hidden="true">!</span>
    <h2>暂时无法连接青衣数据库</h2>
    <p>为了避免显示过期内容，网站不会使用本地 JSON 代替数据库数据。请检查网络后重试。</p>
    <small>${safe(error?.message||"Supabase 数据读取失败")}</small>
    <button class="primary" id="qyDatabaseRetry" type="button">重新连接数据库</button>
  </section>`;
  $("#qyDatabaseRetry")?.addEventListener("click",()=>{
    if(contentSyncRetryTimer){clearTimeout(contentSyncRetryTimer);contentSyncRetryTimer=null;}
    contentSyncAttempt=0;
    bootQingYiContent();
  },{once:true});
}
function scheduleContentSyncRetry(){
  if(contentSyncRetryTimer)clearTimeout(contentSyncRetryTimer);
  if(document.visibilityState!=="visible")return;
  const delay=CONTENT_SYNC_RETRY_DELAYS[Math.min(contentSyncAttempt,CONTENT_SYNC_RETRY_DELAYS.length-1)];
  contentSyncAttempt+=1;
  contentSyncRetryTimer=window.setTimeout(()=>{
    contentSyncRetryTimer=null;
    if(!bootDataReady)bootQingYiContent();
    else syncRemoteContent({force:true});
  },delay);
}
async function syncRemoteContent({force=false}={}){
  if(!bootDataReady||document.visibilityState!=="visible")return null;
  if(contentSyncInFlight)return contentSyncInFlight;
  if(!force&&Date.now()-lastPublicContentSyncAt<PUBLIC_CONTENT_SYNC_MIN_INTERVAL_MS)return null;
  contentSyncInFlight=(async()=>{
    try{
      const remoteData=await loadContentFromSupabase();
      publishRemoteContent(remoteData);
      lastPublicContentSyncAt=Date.now();
      contentSyncAttempt=0;
      if(contentSyncRetryTimer){clearTimeout(contentSyncRetryTimer);contentSyncRetryTimer=null;}
      return remoteData;
    }catch(error){
      console.warn("Supabase 内容同步失败，将自动重试：",error?.message||error);
      scheduleContentSyncRetry();
      return null;
    }
  })().finally(()=>{contentSyncInFlight=null;});
  return contentSyncInFlight;
}
async function bootQingYiContent(){
  if(contentBootInFlight)return contentBootInFlight;
  if(bootDataReady&&data)return syncRemoteContent();
  renderDatabaseLoading();
  contentBootInFlight=(async()=>{
    try{
      const remoteData=await loadContentFromSupabase();
      data=remoteData;
      hydrateShopCatalogCache(data);
      contentDataSource="supabase";
      bootDataReady=true;
      updateDatabaseContactLink();
      contentSyncAttempt=0;
      if(contentSyncRetryTimer){clearTimeout(contentSyncRetryTimer);contentSyncRetryTimer=null;}
      route();
      return data;
    }catch(error){
      bootDataReady=false;
      data=undefined;
      contentDataSource="unavailable";
      console.error("Supabase 首次数据读取失败：",error?.message||error);
      renderDatabaseLoadError(error);
      scheduleContentSyncRetry();
      return null;
    }
  })().finally(()=>{contentBootInFlight=null;});
  return contentBootInFlight;
}
window.addEventListener("online",()=>{
  contentSyncAttempt=0;
  if(contentSyncRetryTimer){clearTimeout(contentSyncRetryTimer);contentSyncRetryTimer=null;}
  if(bootDataReady)syncRemoteContent({force:true});
  else bootQingYiContent();
});
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible"){
    applyRemoteContentHydration();
    if(!bootDataReady){
      if(contentSyncRetryTimer){clearTimeout(contentSyncRetryTimer);contentSyncRetryTimer=null;}
      bootQingYiContent();
    }else if(!contentSyncInFlight){
      if(contentSyncRetryTimer){clearTimeout(contentSyncRetryTimer);contentSyncRetryTimer=null;}
      syncRemoteContent();
    }
  }
});
document.addEventListener("focusout",()=>window.setTimeout(applyRemoteContentHydration,0),true);
window.addEventListener("hashchange",()=>{
  // route() is registered immediately before this listener; the destination
  // route therefore already renders from the latest in-memory Supabase data.
  if(pendingRemoteContentHydration&&!hasBlockingEditor())pendingRemoteContentHydration=false;
});
window.qyPerformance={
  getLastPublicContentSync:()=>lastRemoteContentMetrics?JSON.parse(JSON.stringify(lastRemoteContentMetrics)):null,
  getPublicContentSource:()=>contentDataSource
};
bootQingYiContent();
