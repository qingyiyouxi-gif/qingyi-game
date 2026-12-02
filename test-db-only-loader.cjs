const assert=require("assert");
let contentDataSource="unavailable";
let lastRemoteResourceStatus={games:false,announcements:false,redeemCodes:false,settings:false,shopCategories:false,shopProducts:false};
let lastRemoteContentMetrics=null;
const PUBLIC_CONTENT_REQUEST_TIMEOUT_MS=8000;
const SUPABASE_URL="https://example.supabase.co";
const SUPABASE_ANON_KEY="public-test-key";
let restRequestCount=0;
const bundle={
  games:[{id:"g1",name:"游戏一",status:"public",status_label:"已公测",is_best:true,sort_order:1,content_data:{description:"来自数据库",adminUrl:"secret",announcements:[{title:"不应使用的旧公告"}],redeemCodes:[{code:"OLD"}]},created_at:"2026-01-01",published_at:"2026-01-01"}],
  announcements:[{source_key:"site-a",scope:"site",category:"平台公告",title:"数据库平台公告",date:"2026-12-02",publish_time:"10:00",content:"db",pinned:false,banner_images:[],sort_order:1,content_data:{}}],
  redeemCodes:[{id:3,game_id:"g1",code:"DB888",reward:"奖励",expires_at:null,source:"admin",sort_order:1,published_at:"2026-12-02",created_at:"2026-12-02",content_data:{}}],
  settings:{siteName:"青衣游戏",contact:{email:"db@example.com"}},
  shopCategories:[{id:1,name:"分类",slug:"cat",sort_order:1}],
  shopProducts:[{id:2,category_id:1,name:"商品",is_published:true}]
};
let mockMode="bundle";
async function fetchPublicContentTable(table,params){
  if(table==="rpc/qy_get_public_site_content"){
    if(mockMode==="bundle")return {data:bundle,elapsedMs:22,payloadBytes:2048};
    if(mockMode==="rpc-error"){
      const error=new Error('rpc/qy_get_public_site_content HTTP 503: {"code":"PGRST000","message":"upstream timeout"}');
      error.status=503;error.code="PGRST000";throw error;
    }
    const missing=new Error('rpc/qy_get_public_site_content HTTP 404: {"code":"PGRST202","message":"Could not find the function public.qy_get_public_site_content"}');
    missing.status=404;missing.code="PGRST202";throw missing;
  }
  restRequestCount+=1;
  if(mockMode==="rest"){
    const map={qy_games:bundle.games,qy_announcements:bundle.announcements,qy_redeem_codes:bundle.redeemCodes,qy_site_settings:[{value:bundle.settings}],qy_shop_categories:bundle.shopCategories,qy_shop_products:bundle.shopProducts};
    return {data:map[table],elapsedMs:30,payloadBytes:512};
  }
  throw new Error("mock database offline");
}
function sortGameRows(rows){return rows;}
function compareRedeemCodePublishOrder(a,b){return String(a.code||"").localeCompare(String(b.code||""));}
function isPublicBundleFunctionMissing(error){
  const code=String(error?.code||"");
  const message=String(error?.message||error||"");
  return code==="PGRST202"||code==="42883"||(Number(error?.status)===404&&/qy_get_public_site_content|function.+not exist|could not find the function/i.test(message));
}
async function loadContentFromSupabase(){
  const startedAt=performance.now();
  const fields={games:"id,name,status,status_label,is_best,sort_order,content_data,created_at,published_at",announcements:"source_key,scope,game_id,category,title,date,publish_time,content,pinned,banner_images,sort_order,content_data,created_at",redeemCodes:"id,game_id,code,reward,expires_at,source,sort_order,published_at,created_at,content_data",shopCategories:"id,name,slug,description,icon,sort_order",shopProducts:"id,category_id,sku,name,subtitle,short_description,product_type,image_url,price_points,is_price_pending,required_level,stock_quantity,is_featured,sort_order,created_at"};
  const specs=[
    {key:"games",table:"qy_games",params:{select:fields.games,is_published:"eq.true",order:"sort_order.asc,id.asc"}},
    {key:"announcements",table:"qy_announcements",params:{select:fields.announcements,is_published:"eq.true",order:"sort_order.asc"}},
    {key:"redeemCodes",table:"qy_redeem_codes",params:{select:fields.redeemCodes,is_published:"eq.true",order:"published_at.asc,id.asc"}},
    {key:"settings",table:"qy_site_settings",params:{select:"value",setting_key:"eq.main",limit:"1"}},
    {key:"shopCategories",table:"qy_shop_categories",params:{select:fields.shopCategories,is_active:"eq.true",order:"sort_order.asc,id.asc"}},
    {key:"shopProducts",table:"qy_shop_products",params:{select:fields.shopProducts,is_published:"eq.true",is_archived:"eq.false",order:"is_featured.desc,sort_order.asc,created_at.desc"}}
  ];
  let settled=null,aggregatePayloadBytes=null,requestMode="parallel-rest-fallback";
  try{
    const bundleResult=await fetchPublicContentTable("rpc/qy_get_public_site_content",{});
    const b=bundleResult.data;
    if(!b||typeof b!=="object"||!Array.isArray(b.games)||!Array.isArray(b.announcements)||!Array.isArray(b.redeemCodes)||!Array.isArray(b.shopCategories)||!Array.isArray(b.shopProducts)||!b.settings||typeof b.settings!=="object"||Array.isArray(b.settings))throw new Error("Supabase 公开内容聚合接口的数据结构不完整");
    aggregatePayloadBytes=bundleResult.payloadBytes;requestMode="rpc-bundle";
    settled=[b.games,b.announcements,b.redeemCodes,[{value:b.settings}],b.shopCategories,b.shopProducts].map(data=>({status:"fulfilled",value:{data,elapsedMs:bundleResult.elapsedMs,payloadBytes:0,transport:"rpc-bundle"}}));
  }catch(error){
    if(!isPublicBundleFunctionMissing(error)){
      lastRemoteContentMetrics={elapsedMs:Math.round(performance.now()-startedAt),complete:false,requestMode:"rpc-error",withinOneSecond:false,errors:[error.message]};
      throw new Error(`Supabase 公开数据聚合读取失败，未启动额外备用查询：${error.message}`);
    }
  }
  if(!settled){
    const responses=await Promise.allSettled(specs.map(spec=>fetchPublicContentTable(spec.table,spec.params)));
    settled=responses.map(r=>r.status==="fulfilled"?{status:"fulfilled",value:{data:r.value.data,elapsedMs:r.value.elapsedMs,payloadBytes:r.value.payloadBytes,transport:"rest"}}:{status:"rejected",reason:r.reason});
  }
  const results={},resourceMetrics={},failures=[];
  specs.forEach((spec,index)=>{
    const item=settled[index];
    if(item.status==="fulfilled"){
      const raw=item.value.data;
      const normalized=spec.key==="settings"?(Array.isArray(raw)?raw[0]?.value??null:raw?.value??raw??null):raw;
      results[spec.key]={ok:true,data:normalized};
      resourceMetrics[spec.key]={ms:item.value.elapsedMs,bytes:item.value.payloadBytes,via:item.value.transport};
    }else{results[spec.key]={ok:false,error:item.reason};resourceMetrics[spec.key]={error:item.reason?.message||String(item.reason)};failures.push(`${spec.key}: ${item.reason?.message||String(item.reason)}`);}
  });
  const valid={games:results.games?.ok&&Array.isArray(results.games.data),announcements:results.announcements?.ok&&Array.isArray(results.announcements.data),redeemCodes:results.redeemCodes?.ok&&Array.isArray(results.redeemCodes.data),settings:results.settings?.ok&&!!results.settings.data&&typeof results.settings.data==="object"&&!Array.isArray(results.settings.data),shopCategories:results.shopCategories?.ok&&Array.isArray(results.shopCategories.data),shopProducts:results.shopProducts?.ok&&Array.isArray(results.shopProducts.data)};
  Object.entries(valid).forEach(([key,ok])=>{if(!ok&&!failures.some(x=>x.startsWith(`${key}:`)))failures.push(`${key}: Supabase 未返回有效数据`);});
  lastRemoteResourceStatus={...valid};
  lastRemoteContentMetrics={elapsedMs:Math.round(performance.now()-startedAt),totalPayloadBytes:aggregatePayloadBytes??Object.values(resourceMetrics).reduce((sum,x)=>sum+(Number(x?.bytes)||0),0),requestMode,resources:resourceMetrics,resourceStatus:{...valid},complete:failures.length===0,targetMs:1000,withinOneSecond:failures.length===0&&Math.round(performance.now()-startedAt)<=1000,errors:failures};
  if(failures.length)throw new Error(`无法从 Supabase 读取完整网站数据。${failures.join("；")}`);
  const gameRows=results.games.data,announcementRows=results.announcements.data,codeRows=results.redeemCodes.data,announcementsByGame=new Map(),siteAnnouncements=[];
  announcementRows.forEach(row=>{const original=row.content_data&&typeof row.content_data==="object"?row.content_data:{};const item={...original,sourceKey:row.source_key,scope:row.scope,gameId:row.game_id||null,category:row.category,title:row.title,date:row.date,publishTime:row.publish_time,createdAt:row.created_at||original.createdAt||"",content:row.content,pinned:!!row.pinned,bannerImages:Array.isArray(row.banner_images)?row.banner_images:[]};if(row.scope==="site")siteAnnouncements.push(item);else if(row.game_id){if(!announcementsByGame.has(row.game_id))announcementsByGame.set(row.game_id,[]);announcementsByGame.get(row.game_id).push({order:Number(row.sort_order)||0,item});}});
  const codesByGame=new Map();codeRows.forEach(row=>{if(!codesByGame.has(row.game_id))codesByGame.set(row.game_id,[]);const original=row.content_data&&typeof row.content_data==="object"?row.content_data:{};codesByGame.get(row.game_id).push({item:{...original,id:row.id,publishedAt:row.published_at||"",createdAt:row.created_at||"",sortOrder:Number(row.sort_order)||0,code:row.code,reward:row.reward,expiresAt:row.expires_at,source:row.source}});});
  const games=sortGameRows(gameRows.map(row=>{const source=row.content_data&&typeof row.content_data==="object"?{...row.content_data}:{...row};delete source.adminUrl;const mappedAnnouncements=announcementsByGame.get(row.id)||[],mappedCodes=codesByGame.get(row.id)||[];return {...source,id:row.id,name:row.name||source.name,status:row.status||source.status,statusLabel:row.status_label||source.statusLabel,isBest:row.is_best===undefined?!!source.isBest:!!row.is_best,createdAt:row.created_at||source.createdAt||"",publishedAt:row.published_at||source.publishedAt||"",announcements:mappedAnnouncements.sort((a,b)=>a.order-b.order).map(x=>x.item),redeemCodes:mappedCodes.map(x=>x.item).sort(compareRedeemCodePublishOrder)};}));
  contentDataSource="supabase";
  return {...results.settings.data,games,announcements:siteAnnouncements,shopCatalog:{categories:results.shopCategories.data,products:results.shopProducts.data}};
}
(async()=>{
  const first=await loadContentFromSupabase();
  assert.equal(contentDataSource,"supabase");assert.equal(first.games.length,1);assert.equal(first.games[0].description,"来自数据库");assert.equal(first.games[0].adminUrl,undefined);assert.equal(first.games[0].announcements.length,0);assert.equal(first.games[0].redeemCodes[0].code,"DB888");assert.equal(first.announcements[0].title,"数据库平台公告");assert.equal(first.contact.email,"db@example.com");assert.equal(first.shopCatalog.products[0].name,"商品");assert.equal(lastRemoteContentMetrics.requestMode,"rpc-bundle");assert.equal(lastRemoteContentMetrics.complete,true);
  mockMode="rest";restRequestCount=0;const second=await loadContentFromSupabase();assert.equal(contentDataSource,"supabase");assert.equal(second.games[0].redeemCodes[0].code,"DB888");assert.equal(lastRemoteContentMetrics.requestMode,"parallel-rest-fallback");assert.equal(restRequestCount,6,"missing bundle function should issue exactly six parallel REST requests");
  mockMode="rpc-error";restRequestCount=0;let transientRejected=false;try{await loadContentFromSupabase();}catch(e){transientRejected=/未启动额外备用查询/.test(e.message);}assert.equal(transientRejected,true,"transient RPC errors must fail without fanning out six more requests");assert.equal(restRequestCount,0,"transient RPC errors must not create additional REST load");assert.equal(lastRemoteContentMetrics.complete,false);
  mockMode="offline";restRequestCount=0;let offlineRejected=false;try{await loadContentFromSupabase();}catch(e){offlineRejected=/无法从 Supabase 读取完整网站数据/.test(e.message);}assert.equal(offlineRejected,true,"offline must fail closed instead of using local data");assert.equal(restRequestCount,6);assert.equal(contentDataSource,"supabase","keep previous successful DB source for background failure");
  console.log("PASS: RPC bundle, six-table missing-function fallback, no retry fan-out on 503, fail-closed offline path, no local-data merge");
})().catch(error=>{console.error(error);process.exit(1);});
