
const assert=require("assert");
let contentDataSource="unavailable";
let lastRemoteResourceStatus={games:false,announcements:false,redeemCodes:false,settings:false,shopCategories:false,shopProducts:false};
let lastRemoteContentMetrics=null;
const PUBLIC_CONTENT_REQUEST_TIMEOUT_MS=8000;
const SUPABASE_URL="https://example.supabase.co";
const SUPABASE_ANON_KEY="public-test-key";
let supabase=null;
async function ensureSupabaseReady(){return null;}
function sortGameRows(rows){return rows;}
function compareRedeemCodePublishOrder(a,b){return String(a.code||"").localeCompare(String(b.code||""));}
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
    throw new Error("RPC unavailable");
  }
  if(mockMode==="rest"){
    const map={
      qy_games:bundle.games,
      qy_announcements:bundle.announcements,
      qy_redeem_codes:bundle.redeemCodes,
      qy_site_settings:[{value:bundle.settings}],
      qy_shop_categories:bundle.shopCategories,
      qy_shop_products:bundle.shopProducts
    };
    return {data:map[table],elapsedMs:30,payloadBytes:512};
  }
  throw new Error("mock database offline");
}
async function loadContentFromSupabase(){
  const startedAt=performance.now();
  const fields={
    games:"id,name,status,status_label,is_best,sort_order,content_data,created_at,published_at",
    announcements:"source_key,scope,game_id,category,title,date,publish_time,content,pinned,banner_images,sort_order,content_data,created_at",
    redeemCodes:"id,game_id,code,reward,expires_at,source,sort_order,published_at,created_at,content_data",
    shopCategories:"id,name,slug,description,icon,sort_order",
    shopProducts:"id,category_id,sku,name,subtitle,short_description,product_type,image_url,price_points,is_price_pending,required_level,stock_quantity,is_featured,sort_order,created_at"
  };
  const specs=[
    {key:"games",table:"qy_games",params:{select:fields.games,is_published:"eq.true",order:"sort_order.asc,id.asc"},sdk:client=>client.from("qy_games").select(fields.games).eq("is_published",true).order("sort_order",{ascending:true}).order("id",{ascending:true})},
    {key:"announcements",table:"qy_announcements",params:{select:fields.announcements,is_published:"eq.true",order:"sort_order.asc"},sdk:client=>client.from("qy_announcements").select(fields.announcements).eq("is_published",true).order("sort_order",{ascending:true})},
    {key:"redeemCodes",table:"qy_redeem_codes",params:{select:fields.redeemCodes,is_published:"eq.true",order:"published_at.asc,id.asc"},sdk:client=>client.from("qy_redeem_codes").select(fields.redeemCodes).eq("is_published",true).order("published_at",{ascending:true}).order("id",{ascending:true})},
    {key:"settings",table:"qy_site_settings",params:{select:"value",setting_key:"eq.main",limit:"1"},sdk:async client=>{
      const {data,error}=await client.from("qy_site_settings").select("value").eq("setting_key","main").maybeSingle();
      return {data:data?[data]:[],error};
    }},
    {key:"shopCategories",table:"qy_shop_categories",params:{select:fields.shopCategories,is_active:"eq.true",order:"sort_order.asc,id.asc"},sdk:client=>client.from("qy_shop_categories").select(fields.shopCategories).eq("is_active",true).order("sort_order",{ascending:true}).order("id",{ascending:true})},
    {key:"shopProducts",table:"qy_shop_products",params:{select:fields.shopProducts,is_published:"eq.true",is_archived:"eq.false",order:"is_featured.desc,sort_order.asc,created_at.desc"},sdk:client=>client.from("qy_shop_products").select(fields.shopProducts).eq("is_published",true).eq("is_archived",false).order("is_featured",{ascending:false}).order("sort_order",{ascending:true}).order("created_at",{ascending:false})}
  ];

  // 首选单次数据库聚合 RPC；如果迁移尚未部署/接口暂不可用，则只从 Supabase 表并行读取。
  // 两条路径都只读取数据库，不存在 JSON、本地静态数据或本地内容回退。
  let settled=null;
  let aggregatePayloadBytes=null;
  let requestMode="parallel-rest-fallback";
  try{
    const bundleResult=await fetchPublicContentTable("rpc/qy_get_public_site_content",{});
    const bundle=bundleResult.data;
    if(!bundle||typeof bundle!=="object"||
      !Array.isArray(bundle.games)||!Array.isArray(bundle.announcements)||
      !Array.isArray(bundle.redeemCodes)||!Array.isArray(bundle.shopCategories)||
      !Array.isArray(bundle.shopProducts)||
      !bundle.settings||typeof bundle.settings!=="object"||Array.isArray(bundle.settings)){
      throw new Error("Supabase 公开内容聚合接口的数据结构不完整");
    }
    aggregatePayloadBytes=bundleResult.payloadBytes;
    requestMode="rpc-bundle";
    settled=[
      {status:"fulfilled",value:{data:bundle.games,elapsedMs:bundleResult.elapsedMs,payloadBytes:0,transport:"rpc-bundle"}},
      {status:"fulfilled",value:{data:bundle.announcements,elapsedMs:bundleResult.elapsedMs,payloadBytes:0,transport:"rpc-bundle"}},
      {status:"fulfilled",value:{data:bundle.redeemCodes,elapsedMs:bundleResult.elapsedMs,payloadBytes:0,transport:"rpc-bundle"}},
      {status:"fulfilled",value:{data:[{value:bundle.settings}],elapsedMs:bundleResult.elapsedMs,payloadBytes:0,transport:"rpc-bundle"}},
      {status:"fulfilled",value:{data:bundle.shopCategories,elapsedMs:bundleResult.elapsedMs,payloadBytes:0,transport:"rpc-bundle"}},
      {status:"fulfilled",value:{data:bundle.shopProducts,elapsedMs:bundleResult.elapsedMs,payloadBytes:0,transport:"rpc-bundle"}}
    ];
  }catch(error){
    console.info("Supabase 聚合接口暂不可用，改为从 Supabase 六张公开表并行读取：",error?.message||error);
  }

  if(!settled){
    const directSettled=await Promise.allSettled(specs.map(spec=>fetchPublicContentTable(spec.table,spec.params)));
    settled=directSettled.map(item=>item.status==="fulfilled"
      ?{status:"fulfilled",value:{data:item.value.data,elapsedMs:item.value.elapsedMs,payloadBytes:item.value.payloadBytes,transport:"rest"}}
      :{status:"rejected",reason:item.reason});
    const failedIndexes=settled.map((item,index)=>item.status==="rejected"?index:-1).filter(index=>index>=0);
    // SDK 回退仍然只请求 Supabase，不使用任何本地业务数据。
    let sdkFallbackClient=null;
    if(failedIndexes.length){
      try{sdkFallbackClient=supabase||await ensureSupabaseReady();}
      catch(error){console.debug("Supabase SDK 兼容读取暂不可用：",error?.message||error);}
    }
    if(sdkFallbackClient){
      const fallbackResults=await Promise.allSettled(failedIndexes.map(index=>specs[index].sdk(sdkFallbackClient)));
      fallbackResults.forEach((item,position)=>{
        const index=failedIndexes[position];
        if(item.status==="fulfilled"&&!item.value?.error){
          settled[index]={status:"fulfilled",value:{data:item.value.data,elapsedMs:null,payloadBytes:null,transport:"sdk-fallback"}};
        }else{
          settled[index]={status:"rejected",reason:item.status==="rejected"?item.reason:item.value?.error};
        }
      });
    }
  }

  const results={};
  const resourceMetrics={};
  const failures=[];
  specs.forEach((spec,index)=>{
    const item=settled[index];
    if(item.status==="fulfilled"){
      const raw=item.value.data;
      const normalized=spec.key==="settings"
        ?(Array.isArray(raw)?raw[0]?.value??null:raw?.value??raw??null)
        :raw;
      results[spec.key]={ok:true,data:normalized};
      resourceMetrics[spec.key]={ms:item.value.elapsedMs,bytes:item.value.payloadBytes,via:item.value.transport};
    }else{
      results[spec.key]={ok:false,error:item.reason};
      resourceMetrics[spec.key]={error:item.reason?.message||String(item.reason)};
      failures.push(`${spec.key}: ${item.reason?.message||String(item.reason)}`);
    }
  });

  const valid={
    games:results.games?.ok&&Array.isArray(results.games.data),
    announcements:results.announcements?.ok&&Array.isArray(results.announcements.data),
    redeemCodes:results.redeemCodes?.ok&&Array.isArray(results.redeemCodes.data),
    settings:results.settings?.ok&&!!results.settings.data&&typeof results.settings.data==="object"&&!Array.isArray(results.settings.data),
    shopCategories:results.shopCategories?.ok&&Array.isArray(results.shopCategories.data),
    shopProducts:results.shopProducts?.ok&&Array.isArray(results.shopProducts.data)
  };
  Object.entries(valid).forEach(([key,ok])=>{if(!ok&&!failures.some(item=>item.startsWith(`${key}:`)))failures.push(`${key}: Supabase 未返回有效数据`);});
  lastRemoteResourceStatus={...valid};
  const elapsedMs=Math.round(performance.now()-startedAt);
  const totalPayloadBytes=aggregatePayloadBytes??Object.values(resourceMetrics).reduce((sum,item)=>sum+(Number(item?.bytes)||0),0);
  lastRemoteContentMetrics={
    elapsedMs,totalPayloadBytes,requestMode,resources:resourceMetrics,
    resourceStatus:{...lastRemoteResourceStatus},complete:failures.length===0,
    targetMs:1000,withinOneSecond:failures.length===0&&elapsedMs<=1000,
    errors:failures,measuredAt:new Date().toISOString()
  };

  if(failures.length){
    throw new Error(`无法从 Supabase 读取完整网站数据。${failures.join("；")}`);
  }

  const gameRows=results.games.data;
  const announcementRows=results.announcements.data;
  const codeRows=results.redeemCodes.data;
  const announcementsByGame=new Map();
  const siteAnnouncements=[];
  announcementRows.forEach(row=>{
    const original=row.content_data&&typeof row.content_data==="object"?row.content_data:{};
    const item={...original,sourceKey:row.source_key,scope:row.scope,gameId:row.game_id||null,category:row.category,title:row.title,date:row.date,publishTime:row.publish_time,createdAt:row.created_at||original.createdAt||"",content:row.content,pinned:!!row.pinned,bannerImages:Array.isArray(row.banner_images)?row.banner_images:[]};
    if(row.scope==="site")siteAnnouncements.push(item);
    else if(row.game_id){
      if(!announcementsByGame.has(row.game_id))announcementsByGame.set(row.game_id,[]);
      announcementsByGame.get(row.game_id).push({order:Number(row.sort_order)||0,item});
    }
  });

  const codesByGame=new Map();
  codeRows.forEach(row=>{
    if(!codesByGame.has(row.game_id))codesByGame.set(row.game_id,[]);
    const original=row.content_data&&typeof row.content_data==="object"?row.content_data:{};
    codesByGame.get(row.game_id).push({item:{...original,id:row.id,publishedAt:row.published_at||"",createdAt:row.created_at||"",sortOrder:Number(row.sort_order)||0,code:row.code,reward:row.reward,expiresAt:row.expires_at,source:row.source}});
  });

  const games=sortGameRows(gameRows.map(row=>{
    const source=row.content_data&&typeof row.content_data==="object"?{...row.content_data}:{...row};
    // 游戏运营后台 URL 与账号密码只存放在管理员专用模板，不进入公开游戏资料。
    delete source.adminUrl;
    const mappedAnnouncements=announcementsByGame.get(row.id)||[];
    const mappedCodes=codesByGame.get(row.id)||[];
    return {...source,id:row.id,name:row.name||source.name,status:row.status||source.status,statusLabel:row.status_label||source.statusLabel,isBest:row.is_best===undefined?!!source.isBest:!!row.is_best,createdAt:row.created_at||source.createdAt||"",publishedAt:row.published_at||source.publishedAt||"",
      announcements:mappedAnnouncements.sort((a,b)=>a.order-b.order).map(x=>x.item),
      redeemCodes:mappedCodes.map(x=>x.item).sort(compareRedeemCodePublishOrder)};
  }));

  const shopCatalog={categories:results.shopCategories.data,products:results.shopProducts.data};
  const remoteData={...results.settings.data,games,announcements:siteAnnouncements,shopCatalog};
  contentDataSource="supabase";
  console.info(`[青衣性能] Supabase 数据 ${elapsedMs} ms（目标 ≤1000 ms，响应约 ${(totalPayloadBytes/1024).toFixed(1)} KB；${requestMode}）`,resourceMetrics);
  if(elapsedMs>1000)console.info("[青衣性能] 远端读取超过 1 秒；请结合各表耗时和浏览器 Network 检查 RTT、数据库处理与响应体传输。");
  return remoteData;
}

(async()=>{
  const first=await loadContentFromSupabase();
  assert.equal(contentDataSource,"supabase");
  assert.equal(first.games.length,1);
  assert.equal(first.games[0].description,"来自数据库");
  assert.equal(first.games[0].adminUrl,undefined);
  assert.equal(first.games[0].announcements.length,0);
  assert.equal(first.games[0].redeemCodes[0].code,"DB888");
  assert.equal(first.announcements[0].title,"数据库平台公告");
  assert.equal(first.contact.email,"db@example.com");
  assert.equal(first.shopCatalog.products[0].name,"商品");
  assert.equal(lastRemoteContentMetrics.requestMode,"rpc-bundle");
  assert.equal(lastRemoteContentMetrics.complete,true);
  assert(Object.values(lastRemoteResourceStatus).every(Boolean));

  mockMode="rest";
  const second=await loadContentFromSupabase();
  assert.equal(contentDataSource,"supabase");
  assert.equal(second.games[0].redeemCodes[0].code,"DB888");
  assert.equal(lastRemoteContentMetrics.requestMode,"parallel-rest-fallback");

  mockMode="offline";
  let rejected=false;
  try{await loadContentFromSupabase();}catch(e){rejected=/无法从 Supabase 读取完整网站数据/.test(e.message);}
  assert.equal(rejected,true,"must fail closed instead of using local data");
  assert.equal(lastRemoteContentMetrics.complete,false);
  assert.equal(contentDataSource,"supabase","keep previous successful DB source for background failure");
  console.log("PASS: RPC bundle, six-table DB fallback, fail-closed path, no local-data merge");
})().catch(error=>{console.error(error);process.exit(1);});
