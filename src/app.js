import { supabase, authReady, signUpWithEmail, signInWithEmail, sendPasswordReset, signOut, getSession, onAuthStateChange } from "./auth.js";

const $ = (s, root=document) => root.querySelector(s);
const app = $("#app");
let data, currentGame = null;
let contentDataSource = "json";
let homeCarouselTimer = null;
let homeTickerTimers = [];
let headerProfileUserId = null;
let gameReturnContext = null;
let gameSubpageReturnContext = null;
let pendingGameScrollRestore = null;
let gameDetailScrollHandler = null;
const safe = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dateKey = () => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
async function loadContentFromSupabase(fallback){
  if(!supabase)return fallback;
  try{
    const [gamesResult,announcementsResult,codesResult,settingsResult]=await Promise.all([
      supabase.from("qy_games").select("id,name,status,status_label,is_best,sort_order,is_published,content_data").eq("is_published",true).order("sort_order",{ascending:true}),
      supabase.from("qy_announcements").select("source_key,scope,game_id,category,title,date,publish_time,content,pinned,banner_images,sort_order,is_published,content_data").eq("is_published",true).order("sort_order",{ascending:true}),
      supabase.from("qy_redeem_codes").select("game_id,code,reward,expires_at,source,sort_order,is_published,content_data").eq("is_published",true).order("sort_order",{ascending:true}),
      supabase.from("qy_site_settings").select("value").eq("setting_key","main").maybeSingle()
    ]);
    const failed=[gamesResult,announcementsResult,codesResult,settingsResult].find(result=>result.error);
    if(failed)throw failed.error;
    if(!Array.isArray(gamesResult.data)||gamesResult.data.length===0)throw new Error("Supabase 内容库尚无已发布游戏，继续使用本地资料。");
    const rows=announcementsResult.data||[];
    const byGame=new Map();
    const siteAnnouncements=[];
    rows.forEach(row=>{
      const original=row.content_data&&typeof row.content_data==="object"?row.content_data:{};
      const item={...original,category:row.category,title:row.title,date:row.date,publishTime:row.publish_time,content:row.content,pinned:!!row.pinned,bannerImages:Array.isArray(row.banner_images)?row.banner_images:[]};
      if(row.scope==="site")siteAnnouncements.push(item);
      else if(row.game_id){if(!byGame.has(row.game_id))byGame.set(row.game_id,[]);byGame.get(row.game_id).push({order:Number(row.sort_order)||0,item});}
    });
    const codesByGame=new Map();
    (codesResult.data||[]).forEach(row=>{
      if(!codesByGame.has(row.game_id))codesByGame.set(row.game_id,[]);
      const original=row.content_data&&typeof row.content_data==="object"?row.content_data:{};
      codesByGame.get(row.game_id).push({order:Number(row.sort_order)||0,item:{...original,code:row.code,reward:row.reward,expiresAt:row.expires_at,source:row.source}});
    });
    const games=gamesResult.data.map(row=>{
      const source=row.content_data&&typeof row.content_data==="object"?row.content_data:{};
      return {...source,id:row.id,name:row.name,status:row.status,statusLabel:row.status_label,isBest:!!row.is_best,
        announcements:(byGame.get(row.id)||[]).sort((a,b)=>a.order-b.order).map(x=>x.item),
        redeemCodes:(codesByGame.get(row.id)||[]).sort((a,b)=>a.order-b.order).map(x=>x.item)};
    });
    const settings=settingsResult.data?.value&&typeof settingsResult.data.value==="object"?settingsResult.data.value:{};
    contentDataSource="supabase";
    return {...fallback,...settings,games,announcements:siteAnnouncements};
  }catch(error){
    contentDataSource="json";
    console.warn("青衣内容库读取失败，已回退至本地 JSON：",error?.message||error);
    return fallback;
  }
}

function img(g){
  const fallback = safe((g.name || "青")[0]);
  // Only load local image assets from the project's images directory.
  const avatar = typeof g.avatar === "string" && /^images\/[\w./-]+$/.test(g.avatar) && !g.avatar.includes("..") ? g.avatar : "";
  return avatar
    ? `<img class="cover" src="./${safe(avatar)}" alt="${safe(g.name || "游戏封面")}" loading="lazy" data-fallback="${fallback}">`
    : `<div class="cover cover-fallback" aria-label="${safe(g.name || "游戏封面")}">${fallback}</div>`;
}
function card(g){return `<article class="game-card" data-game="${safe(g.id)}"><div class="game-top">${img(g)}<div style="min-width:0"><h3>${safe(g.name)}</h3><div class="type">${safe(g.type||"游戏")}</div></div></div><p class="game-desc">${safe(g.description)}</p><div class="meta"><span>${safe(g.statusLabel||g.status||"")}</span><span>★ ${safe(g.score??"暂无评分")}</span></div></article>`}
function section(title,sub,body,more=""){return `<section class="section"><div class="section-head"><div><h2>${title}</h2><p>${sub}</p></div>${more}</div>${body}</section>`}
function localGameImage(g){
  const src=typeof g?.avatar==="string"&&/^images\/[\w./-]+$/.test(g.avatar)&&!g.avatar.includes("..")?g.avatar:"";
  return src?`./${safe(src)}`:"";
}
function stopHomeTimers(){
  if(homeCarouselTimer){clearInterval(homeCarouselTimer);homeCarouselTimer=null;}
  homeTickerTimers.forEach(timer=>clearInterval(timer));homeTickerTimers=[];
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
      href:`#new-game-announcement/${encodeURIComponent(game.id)}/${index}`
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
function home(){
  stopHomeTimers();
  const games=data.games||[];
  const featured=games.filter(g=>g.isBest);
  const heroGames=(featured.length?featured:games).slice(0,5);
  const best=featured;
  const announcements=siteAnnouncementItems();
  const pinned=announcements.filter(x=>x.item.pinned);
  const latest=announcements.filter(x=>!x.item.pinned);
  const statusGroup=g=>{
    const status=String(g.status||"").toLowerCase();
    const label=String(g.statusLabel||"");
    if(["public","open","launched"].includes(status))return "public";
    if(["beta","testing","internal_test"].includes(status))return "beta";
    if(["stopping","stopped","closed","shutdown","offline","maintenance"].includes(status)||/停服|下架|关闭/.test(label))return "stopped";
    if(status==="preparing"||/准备中|等待公测|即将上线/.test(label))return "preparing";
    return "other";
  };
  const filterDefs=[
    {key:"all",label:"全部"},
    {key:"public",label:"已公测"},
    {key:"beta",label:"内测中"},
    {key:"preparing",label:"准备中"},
    {key:"stopped",label:"准备停服 / 停服"}
  ];
  const statusCounts=Object.fromEntries(filterDefs.map(f=>[f.key,f.key==="all"?games.length:games.filter(g=>statusGroup(g)===f.key).length]));
  const heroSlides=heroGames.length?heroGames.map((g,i)=>{
    const src=localGameImage(g);
    const badgeText=g.newGameDate?"最新上架":"编辑精选";
    return `<article class="home-hero-slide ${i===0?"is-active":""}" data-hero-slide="${i}" aria-hidden="${i!==0}">
      ${src?`<img class="home-hero-image" src="${src}" alt="${safe(g.name)}" ${i===0?'fetchpriority="high"':'loading="lazy"'}>`:`<div class="home-hero-image home-hero-placeholder"></div>`}
      <div class="home-hero-scrim"></div>
      <div class="home-hero-copy"><span class="home-hero-kicker">青衣精选 · ${safe(g.type||"精品游戏")}</span>
        <div class="home-hero-badges"><span>${safe(g.isBest?"编辑精选":"推荐游戏")}</span><span>${safe(badgeText)}</span></div>
        <h1>${safe(g.name)}</h1><p>${safe(g.description||"探索游戏世界，开启全新旅程。")}</p>
        <button class="home-hero-cta" type="button" data-enter-game="${safe(g.id)}">进入游戏 <span aria-hidden="true">→</span></button>
      </div><span class="home-hero-index">${String(i+1).padStart(2,"0")} / ${String(heroGames.length).padStart(2,"0")}</span>
    </article>`;
  }).join(""):'<div class="home-hero-slide is-active"><div class="home-hero-scrim"></div><div class="home-hero-copy"><span class="home-hero-kicker">QINGYI GAME</span><h1>发现值得体验的游戏</h1><p>持续整理游戏资讯、开服信息和玩家福利。</p><a class="home-hero-cta" href="#games">探索游戏大厅 →</a></div></div>';
  const dots=heroGames.map((g,i)=>`<button class="home-hero-dot ${i===0?"is-active":""}" type="button" data-hero-dot="${i}" aria-label="切换到第 ${i+1} 款游戏" aria-pressed="${i===0}"></button>`).join("");
  const picks=best.map(g=>{
    const src=localGameImage(g);
    return `<article class="editor-pick-card" data-game="${safe(g.id)}" tabindex="0" role="link" aria-label="查看${safe(g.name)}详情">
      <div class="editor-pick-cover">${src?`<img src="${src}" alt="${safe(g.name)}封面" loading="lazy">`:'<div class="cover-fallback">青</div>'}<span class="editor-pick-tag">编辑精选</span></div>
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
      <div class="home-section-heading"><div><span class="home-section-eyebrow">EXPLORE GAMES</span><h2>游戏大厅 <small>共 ${games.length} 款</small></h2><p>按游戏状态浏览，找到你感兴趣的作品。</p></div><a href="#games" class="home-section-more">全部游戏 <span>→</span></a></div>
      <div class="home-game-filters" id="homeGameFilters">${filterDefs.map((f,i)=>`<button type="button" class="home-filter ${i===0?"is-active":""}" data-home-filter="${f.key}" aria-pressed="${i===0}">${f.label}<span>${statusCounts[f.key]}</span></button>`).join("")}</div>
      <div class="home-game-grid" id="homeGameGrid"></div>
      <div class="home-hall-expand-wrap"><button type="button" class="home-hall-expand" id="homeHallExpand">展开剩余游戏 <span aria-hidden="true">⌄</span></button></div>
      <p class="home-filter-note" id="homeFilterNote" hidden>当前没有该状态的游戏，新增或调整游戏资料后会自动显示。</p>
    </section>

    <footer class="home-footer">
      <div class="home-footer-brand"><img src="./images/brand/qingyi-app-icon-512.png" alt="青衣游戏品牌图标" loading="lazy"><div><strong>青衣游戏 QINGYI GAME</strong><span>以游戏为桥 · 汇聚热爱玩家</span></div></div>
      <p>本网站所展示的游戏资料、图片、下载链接及其他文件仅供学习、交流与信息分享使用，不代表本站拥有相关内容的版权或知识产权。相关内容的版权及知识产权均归原权利人所有。若您认为本站所展示的内容侵犯了您的合法权益，请将侵权内容说明、相关权属证明及具体页面链接发送至邮箱 <a href="mailto:${safe(data.contact?.email||"qingyiyouxi@gmail.com")}">${safe(data.contact?.email||"qingyiyouxi@gmail.com")}</a>。本站收到通知后将尽快核实；如确认存在侵权或收到有效权利通知，将及时删除、屏蔽或下架相关内容。</p>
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
    return `<article class="home-game-card" data-game="${safe(g.id)}" tabindex="0" role="link" aria-label="查看${safe(g.name)}详情">
      ${src?`<img class="home-game-icon cover" src="${src}" alt="${safe(g.name)}" loading="lazy" data-fallback="${safe((g.name||"青")[0])}">`:`<div class="home-game-icon cover cover-fallback">${safe((g.name||"青")[0])}</div>`}
      <div class="home-game-copy"><div class="home-game-title-row"><h3>${safe(g.name)}</h3>${g.newGameDate?'<span class="home-new-badge">新</span>':""}</div><p>${safe(g.description||"暂无游戏简介")}</p><span class="home-game-status">${safe(label)}</span></div>
    </article>`;
  };
  const filteredGames=()=>games.filter(g=>activeFilter==="all"||statusGroup(g)===activeFilter);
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
  app.innerHTML=`<section><div class="section-head"><div><h2>游戏大厅</h2><p>按名称、类型、状态查找游戏，并查看开服与专属福利</p></div><span class="pill">${data.games.length} 款游戏</span></div>
  <div class="game-tools"><input class="search" id="gameSearch" placeholder="搜索游戏名称、类型或关键词…" aria-label="搜索游戏">
  <div class="filter-row"><select id="gameType" aria-label="游戏类型"><option value="">全部类型</option>${types.map(t=>`<option value="${safe(t)}">${safe(t)}</option>`).join("")}</select>
  <select id="gameStatus" aria-label="游戏状态"><option value="">全部状态</option>${[...new Set(data.games.map(g=>g.statusLabel||g.status).filter(Boolean))].map(s=>`<option value="${safe(s)}">${safe(s)}</option>`).join("")}</select>
  <select id="gameSort" aria-label="排序方式"><option value="default">默认排序</option><option value="score">评分优先</option><option value="name">名称排序</option><option value="newest">上架时间优先</option></select></div></div>
  <div class="filter-summary" id="gameCount"></div><div class="game-grid" id="gameGrid"></div></section>`;
  const search=$("#gameSearch"),type=$("#gameType"),status=$("#gameStatus"),sort=$("#gameSort");
  function update(){
    const q=search.value.trim().toLowerCase();
    let list=data.games.filter(g=>(`${g.name||""} ${g.type||""} ${g.description||""} ${g.region||""} ${(g.platforms||[]).join(" ")}`).toLowerCase().includes(q)
      &&(!type.value||g.type===type.value)&&(!status.value||(g.statusLabel||g.status)===status.value));
    if(sort.value==="score")list.sort((a,b)=>(Number(b.score)||0)-(Number(a.score)||0));
    if(sort.value==="name")list.sort((a,b)=>(a.name||"").localeCompare(b.name||"","zh-CN"));
    if(sort.value==="newest")list.sort((a,b)=>(b.newGameDate||"").localeCompare(a.newGameDate||""));
    $("#gameGrid").innerHTML=list.map(card).join("")||'<div class="empty">没有找到符合条件的游戏</div>';
    $("#gameCount").textContent=`显示 ${list.length} / ${data.games.length} 款游戏`;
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
function gameContentDetail(gameId,token){
  const game=(data.games||[]).find(item=>item.id===gameId);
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
  if(code.expiresAt){
    const stamp=Date.parse(code.expiresAt);
    const date=Number.isFinite(stamp)?new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(stamp)):String(code.expiresAt);
    return {label:explicit||`有效期至 ${date}`,status:Number.isFinite(stamp)&&stamp<Date.now()?"expired":"active",statusText:Number.isFinite(stamp)&&stamp<Date.now()?"已过期":"有效"};
  }
  const label=explicit||(/有效期至内测结束/.test(source)?"有效期至内测结束":"有效期未注明");
  if(/有效期至内测结束/.test(label)||/有效期至内测结束/.test(source))return {label,status:"test-period",statusText:"内测期间"};
  if(/永久有效|长期有效/.test(label))return {label,status:"active",statusText:"有效"};
  return {label,status:"unknown",statusText:"状态待确认"};
}
function renderRedeemCodes(codes){
  if(!Array.isArray(codes)||!codes.length)return '<div class="game-detail-empty">这款游戏暂时没有可展示的兑换码。</div>';
  return `<div class="redeem-code-list">${codes.map((code,index)=>{
    const expiry=codeExpiryInfo(code);
    return `<article class="redeem-code-row"><div class="redeem-code-main"><div class="redeem-code-top"><span class="redeem-code-index">${String(index+1).padStart(2,"0")}</span><code class="redeem-code-text" aria-label="兑换码，可手动选择复制">${safe(code.code||"未命名兑换码")}</code><span class="redeem-code-status is-${expiry.status}">${safe(expiry.statusText)}</span></div><p class="redeem-code-reward">${safe(code.reward||"奖励内容暂未提供").replace(/\n/g,"<br>")}</p><small class="redeem-code-expiry">${safe(expiry.label)}</small></div><button type="button" class="code-chip redeem-copy-btn" data-copy="${safe(code.code||"")}">复制兑换码</button></article>`;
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
function detail(id){
  const g=data.games.find(x=>x.id===id);if(!g){route();return}
  currentGame=g;
  const codes=Array.isArray(g.redeemCodes)?g.redeemCodes:[];
  const servers=Array.isArray(g.serverSchedule)?g.serverSchedule:[];
  const anns=Array.isArray(g.announcements)?g.announcements:[];
  const gameNewsItems=anns.map((item,index)=>({item,index})).filter(({item})=>!isNewGameAnnouncement(item))
    .sort((a,b)=>`${b.item.date||""} ${b.item.publishTime||""}`.localeCompare(`${a.item.date||""} ${a.item.publishTime||""}`));
  const packageGroups=splitGamePackages(g);
  const heroSrc=localGameImage(g);
  const introHtml=`<div class="game-intro-copy">${formatGameText(g.longDescription||g.description||"暂无介绍")}</div>${g.notice?`<aside class="game-detail-notice"><strong>温馨提示</strong><p>${safe(g.notice)}</p></aside>`:""}`;
  const serverHtml=`${g.serverScheduleNote?`<p class="game-section-note">${safe(g.serverScheduleNote)}</p>`:""}${servers.length?`<div class="game-server-list">${servers.map((server,index)=>`<article class="game-server-row"><div class="game-server-name"><span>${String(index+1).padStart(2,"0")}</span><div><strong>${safe(server.server||"新区")}</strong>${server.season?`<small>${safe(server.season)}</small>`:""}</div></div><div class="game-server-time"><strong>${safe(server.time||server.opensAt||"时间待公布")}</strong><small>开服时间以游戏实际公告为准</small></div></article>`).join("")}</div>`:'<div class="game-detail-empty">暂无开服时间表，后续有新区资料时会在这里更新。</div>'}`;
  const newsHtml=gameNewsItems.length?`<div class="game-news-list">${gameNewsItems.map(({item,index})=>{
    const excerpt=String(item.content||"").replace(/\s+/g," ").trim();
    const banner=Array.isArray(item.bannerImages)&&item.bannerImages.length;
    return `<article class="game-news-card"><div class="announcement-meta"><span class="tag">${safe(item.category||"游戏公告")}</span><span>${safe(item.date||"")}${item.publishTime?` · ${safe(item.publishTime)}`:""}</span></div><h3>${safe(item.title||"游戏公告")}</h3><p>${safe(excerpt.slice(0,138)|| (banner?"本公告包含图片内容，请进入详情查看。":"公告详情请进入阅读全文查看。"))}${excerpt.length>138?"…":""}</p><a class="more" href="#game-announcement/${encodeURIComponent(g.id)}/${index}">阅读全文 <span aria-hidden="true">→</span></a></article>`;
  }).join("")}</div>`:'<div class="game-detail-empty">暂无游戏公告。游戏更新、活动和福利公告会显示在这里。</div>';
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
    {label:"游戏语言",value:g.language||"暂未提供"},
    {label:"游戏状态",value:g.statusLabel||g.status||"暂未提供"}
  ];
  const infoHtml=`<div class="game-info-grid">${facts.map(f=>`<div class="game-info-item"><small>${safe(f.label)}</small><strong>${safe(f.value)}</strong></div>`).join("")}</div>${validGameExternalUrl(g.pcDownloadUrl)?`<a class="game-pc-download" href="${safe(validGameExternalUrl(g.pcDownloadUrl))}" target="_blank" rel="noopener noreferrer">PC 版本下载 ↗</a>`:""}`;
  const adminUrl=validGameExternalUrl(g.adminUrl);
  app.innerHTML=`<article class="game-detail-page">
    <div class="game-detail-backbar"><button class="game-back-button" type="button" data-game-back><span aria-hidden="true">←</span> 返回</button><span class="game-detail-backbar-label">游戏详情</span><span class="game-detail-backbar-spacer" aria-hidden="true"></span></div>
    <header class="game-detail-hero" ${heroSrc?`style="--game-hero-art:url('${safe(heroSrc)}')"`:""}>
      <div class="game-detail-hero-content">
        <div class="game-detail-avatar">${img(g)}</div>
        <div class="game-detail-identity"><div class="game-detail-status"><span>${safe(g.statusLabel||g.status||"游戏")}</span>${g.newGameDate?`<span>上架 ${safe(g.newGameDate)}</span>`:""}</div><h1>${safe(g.name)}</h1><p>${safe(g.description||"游戏详情与最新资讯")}</p><div class="game-detail-type">${safe(g.type||"游戏")}</div></div>
      </div>
    </header>
    <nav class="game-detail-tabs" aria-label="游戏详情导航">
      <button type="button" class="is-active" data-game-section="intro" aria-current="location">游戏介绍</button>
      <button type="button" data-game-section="servers">开服时间表</button>
      <button type="button" data-game-section="news">游戏公告</button>
      <button type="button" data-game-section="version">版本设定</button>
      <button type="button" data-game-section="gifts">玩家礼包</button>
      <button type="button" data-game-section="crown">冠名规则与奖励</button>
      <button type="button" data-game-section="codes">游戏兑换码</button>
    </nav>
    ${adminUrl?`<div class="game-admin-entry"><a href="${safe(adminUrl)}" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">⚙</span> 后台修改</a></div>`:""}
    <div class="game-detail-sections">
      <section class="game-detail-section" id="game-section-intro" data-game-detail-section="intro"><div class="game-section-heading"><span>01 / INTRODUCTION</span><h2>游戏介绍</h2><p>了解游戏背景与核心玩法。</p></div><div class="game-detail-panel">${introHtml}</div></section>
      <section class="game-detail-section" id="game-section-servers" data-game-detail-section="servers"><div class="game-section-heading"><span>02 / SERVER SCHEDULE</span><h2>开服时间表</h2><p>查看新区开放安排及相关说明。</p></div><div class="game-detail-panel">${serverHtml}</div></section>
      <section class="game-detail-section" id="game-section-news" data-game-detail-section="news"><div class="game-section-heading"><span>03 / GAME NEWS</span><h2>游戏公告</h2><p>查看这款游戏的更新、活动与福利通知。</p></div><div class="game-detail-panel">${newsHtml}</div></section>
      <section class="game-detail-section" id="game-section-version" data-game-detail-section="version"><div class="game-section-heading"><span>04 / VERSION GUIDE</span><h2>版本设定</h2><p>游戏版本、成长阶段及相关设定。</p></div><div class="game-detail-panel">${renderVersionSettings(g.versionSettings,g.id)}</div></section>
      <section class="game-detail-section" id="game-section-gifts" data-game-detail-section="gifts"><div class="game-section-heading"><span>05 / PLAYER BENEFITS</span><h2>玩家礼包</h2><p>查看现有礼包及福利资料。</p></div><div class="game-detail-panel">${giftHtml}</div></section>
      <section class="game-detail-section" id="game-section-crown" data-game-detail-section="crown"><div class="game-section-heading"><span>06 / SERVER NAMING</span><h2>冠名规则与奖励</h2><p>查看区服冠名条件及对应奖励。</p></div><div class="game-detail-panel">${crownHtml}</div></section>
      <section class="game-detail-section" id="game-section-codes" data-game-detail-section="codes"><div class="game-section-heading"><span>07 / REDEEM CODES</span><h2>游戏兑换码 <small>共 ${codes.length} 个</small></h2><p>直接选择兑换码复制，或使用右侧一键复制。</p></div><div class="game-detail-panel game-code-panel">${renderRedeemCodes(codes)}</div></section>
    </div>
    <section class="game-detail-info-section"><div class="game-section-heading"><span>GAME INFORMATION</span><h2>游戏信息</h2><p>类型、标签、平台及其他游戏资料。</p></div><div class="game-detail-panel">${infoHtml}</div></section>
  </article>
  <aside class="game-detail-actions" aria-label="游戏快捷操作"><div class="game-detail-action-inner">${gameAction("立即注册",g.registerUrl,"register","✎")}${gameAction("下载游戏",g.downloadUrl,"download","↓")}${gameAction("游戏商城",g.shopUrl,"shop","▣")}</div></aside>`;
  if(pendingGameScrollRestore===null)window.scrollTo({top:0,behavior:"auto"});
  bindGameDetailNavigation();
}
function announcementRelatedGames(a){
  const codes = Array.isArray(a.redeemCodes) ? a.redeemCodes : [];
  return (data.games||[]).filter(g =>
    (codes.length && (g.redeemCodes||[]).some(c=>codes.includes(c.code))) ||
    (a.title||"").includes(g.name)
  );
}
function announcementsPage(){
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
      ${categories.map((category,index)=>`<button type="button" class="announcement-filter ${index===0?"is-active":""}" data-announcement-filter="${safe(category)}" aria-pressed="${index===0}">${safe(category)} <span>${counts[category]}</span></button>`).join("")}
    </div>
    <div class="announcement-list" id="announcementList">
      ${items.map(({item,category,href})=>`<article class="announcement-card ${item.pinned?"is-pinned":""}" data-announcement-card data-category="${safe(category)}">
        <div class="announcement-meta"><span class="announcement-category-tag">${safe(category)}</span></div>
        <h2>${safe(item.title||"未命名公告")}</h2>
        <a class="announcement-read" href="${safe(href)}">阅读全文 <span aria-hidden="true">→</span></a>
      </article>`).join("")||'<div class="announcement-empty"><strong>暂时没有公告</strong><p>新游上架及青衣游戏网站公告会在这里发布。</p></div>'}
    </div>
  </section>`;
  const filterButtons=[...app.querySelectorAll("[data-announcement-filter]")];
  const cards=[...app.querySelectorAll("[data-announcement-card]")];
  filterButtons.forEach(button=>button.addEventListener("click",()=>{
    const selected=button.dataset.announcementFilter;
    filterButtons.forEach(item=>{const active=item===button;item.classList.toggle("is-active",active);item.setAttribute("aria-pressed",String(active));});
    let visible=0;
    cards.forEach(card=>{const show=selected==="全部"||card.dataset.category===selected;card.hidden=!show;if(show)visible++;});
    let empty=$("#announcementFilterEmpty");
    if(!visible){
      if(!empty){empty=document.createElement("div");empty.id="announcementFilterEmpty";empty.className="announcement-empty";$("#announcementList")?.append(empty);}
      empty.innerHTML=`<strong>该分类暂时没有公告</strong><p>有新的${safe(selected)}时，会在这里显示。</p>`;
    }else empty?.remove();
  }));
}
function announcementDetail(index){
  const a=(data.announcements||[])[Number(index)];
  if(!a){announcementsPage();return}
  const related=announcementRelatedGames(a);
  const codeItems=related.flatMap(g=>(g.redeemCodes||[]).filter(c=>(a.redeemCodes||[]).includes(c.code)).map(c=>({game:g,code:c})));
  app.innerHTML=`<section class="announcement-detail-page">
    <nav class="announcement-breadcrumb" aria-label="面包屑"><a href="#home">首页</a><span>/</span><a href="#announcements">游戏公告</a><span>/</span><span>${safe(a.title||"公告详情")}</span></nav>
    <a class="announcement-back" href="#announcements">← 返回公告列表</a>
    <article class="announcement-detail panel">
      <div class="announcement-detail-meta"><span class="announcement-category-tag">${safe(globalAnnouncementCategory(a))}</span>${a.pinned?'<span class="announcement-pinned-tag">置顶</span>':""}<time>${safe(a.date||"")}${a.publishTime?` · ${safe(a.publishTime)}`:""}</time></div>
      <h1>${safe(a.title||"未命名公告")}</h1>
      <div class="announcement-content">${safe(a.content||"暂无公告内容").replace(/\n/g,"<br>")}</div>
      ${Array.isArray(a.bannerImages)&&a.bannerImages.length?`<div class="announcement-banners">${a.bannerImages.map(src=>/^images\/[\w./-]+$/.test(src)&&!src.includes("..")?`<img src="./${safe(src)}" alt="${safe(a.title||"公告图片")}" loading="lazy">`:"").join("")}</div>`:""}
      ${codeItems.length?`<section class="related-codes"><h2>本公告相关兑换码</h2><p>兑换码资料直接读取对应游戏详情页，避免重复维护。</p>${codeItems.map(({game,code})=>`<div class="list-row"><div><strong>${safe(game.name)} · ${safe(code.code)}</strong><small>${safe(code.reward||"奖励内容暂未提供")} · ${safe(code.expiryLabel||code.expiresAt||"有效期未注明")}</small></div><button class="code-chip" data-copy="${safe(code.code)}">复制</button></div>`).join("")}<a class="more" href="#game/${safe(related[0].id)}">查看游戏详情 →</a></section>`:""}
      ${related.length?`<div class="related-games"><h2>相关游戏</h2>${related.map(g=>`<a class="related-game" href="#game/${safe(g.id)}">${safe(g.name)} →</a>`).join("")}</div>`:""}
    </article>
  </section>`;
}
function newGameAnnouncementDetail(gameId,index){
  const game=(data.games||[]).find(item=>item.id===gameId);
  const announcement=game?.announcements?.[Number(index)];
  if(!game||!announcement||!isNewGameAnnouncement(announcement)){announcementsPage();return;}
  const validImages=Array.isArray(announcement.bannerImages)?announcement.bannerImages.filter(src=>typeof src==="string"&&/^images\/[\w./-]+$/.test(src)&&!src.includes("..")):[];
  app.innerHTML=`<section class="announcement-detail-page">
    <nav class="announcement-breadcrumb" aria-label="面包屑"><a href="#home">首页</a><span>/</span><a href="#announcements">游戏公告</a><span>/</span><span>${safe(announcement.title||"新游上架")}</span></nav>
    <a class="announcement-back" href="#announcements">← 返回公告列表</a>
    <article class="announcement-detail panel">
      <div class="announcement-detail-meta"><span class="announcement-category-tag">${safe(globalAnnouncementCategory(announcement))}</span><time>${safe(announcement.date||"")}${announcement.publishTime?` · ${safe(announcement.publishTime)}`:""}</time></div>
      <h1>${safe(announcement.title||"新游上架")}</h1>
      <div class="announcement-content">${safe(announcement.content||"暂无公告内容").replace(/\n/g,"<br>")}</div>
      ${validImages.length?`<div class="announcement-banners">${validImages.map(src=>`<img src="./${safe(src)}" alt="${safe(announcement.title||"新游上架图片")}" loading="lazy">`).join("")}</div>`:""}
      <section class="related-games"><h2>游戏资料</h2><a class="related-game" href="#game/${safe(game.id)}">${safe(game.name)} → 查看游戏详情</a></section>
    </article>
  </section>`;
}
function gameAnnouncementDetail(gameId,index){
  const game=(data.games||[]).find(item=>item.id===gameId);
  const announcement=game?.announcements?.[Number(index)];
  if(!game||!announcement){if(game)location.hash=`game/${encodeURIComponent(game.id)}`;else announcementsPage();return;}
  const validImages=Array.isArray(announcement.bannerImages)?announcement.bannerImages.filter(src=>typeof src==="string"&&/^images\/[\w./-]+$/.test(src)&&!src.includes("..")):[];
  const codes=(Array.isArray(announcement.redeemCodes)?announcement.redeemCodes:[])
    .map(code=>(game.redeemCodes||[]).find(item=>item.code===code)).filter(Boolean);
  app.innerHTML=`<section class="announcement-detail-page game-announcement-detail-page">
    <nav class="announcement-breadcrumb" aria-label="面包屑"><a href="#home">首页</a><span>/</span><a href="#games">游戏大厅</a><span>/</span><a href="#game/${safe(game.id)}">${safe(game.name)}</a><span>/</span><span>游戏公告</span></nav>
    <a class="announcement-back" href="#game/${safe(game.id)}" data-game-subpage-back>← 返回${safe(game.name)}</a>
    <article class="announcement-detail panel">
      <div class="announcement-detail-meta"><span class="announcement-category-tag game-category-tag">${safe(announcement.category||"游戏公告")}</span><time>${safe(announcement.date||"")}${announcement.publishTime?` · ${safe(announcement.publishTime)}`:""}</time></div>
      <h1>${safe(announcement.title||"游戏公告")}</h1>
      <div class="announcement-content">${safe(announcement.content||"暂无公告内容").replace(/\n/g,"<br>")}</div>
      ${validImages.length?`<div class="announcement-banners">${validImages.map(src=>`<img src="./${safe(src)}" alt="${safe(announcement.title||"公告图片")}" loading="lazy">`).join("")}</div>`:""}
      ${codes.length?`<section class="related-codes"><h2>本公告相关兑换码</h2><p>兑换码读取对应游戏资料，避免重复维护。</p>${codes.map(code=>`<div class="list-row"><div><strong>${safe(code.code)}</strong><small>${safe(code.reward||"奖励内容暂未提供")} · ${safe(code.expiryLabel||code.expiresAt||"有效期未注明")}</small></div><button class="code-chip" data-copy="${safe(code.code)}">复制</button></div>`).join("")}<a class="more" href="#game/${safe(game.id)}">查看游戏详情及全部兑换码 →</a></section>`:""}
      <div class="related-games"><h2>所属游戏</h2><a class="related-game" href="#game/${safe(game.id)}">${safe(game.name)} →</a></div>
    </article>
  </section>`;
  window.scrollTo({top:0,behavior:"auto"});
}

async function profilePage(){
  if(!activeSession){
    app.innerHTML=`<section class="profile-page"><div class="profile-login-panel panel empty"><span class="profile-kicker">PLAYER CENTER</span><h2>登录青衣账号</h2><p>登录后查看个人资料、玩家成长、帖子与游戏测评。</p><button class="primary" id="profileLogin">登录 / 注册</button></div></section>`;
    $("#profileLogin").onclick=openAuth;
    return;
  }
  app.innerHTML=`<section class="profile-page profile-page-modern"><div class="profile-page-heading"><div><span class="profile-kicker">PLAYER CENTER</span><h1>个人中心</h1><p>管理你的玩家身份，回顾社区分享与游戏评价。</p></div><a class="profile-view-public" href="#player/${activeSession.user.id}">查看公开主页 <span aria-hidden="true">→</span></a></div><div class="panel profile-panel"><div class="profile-loading">正在读取玩家资料与成长数据…</div></div></section>`;
  const panel=$(".profile-panel");
  try{
    const uid=activeSession.user.id;
    const [{data:profile,error:profileError},{data:stats,error:statsError},{data:pointRows,error:pointError},{data:xpRows,error:xpError},{data:featuredBadge,error:featuredError},{data:publicInfo,error:publicInfoError},{data:myPosts,error:postsError},{data:myReviews,error:reviewsError}]=await Promise.all([
      supabase.from("qy_profiles").select("id,display_name,role,is_banned,created_at,avatar_url").eq("id",uid).single(),
      supabase.from("qy_player_stats").select("level,experience,points,lifetime_points_earned").eq("user_id",uid).single(),
      supabase.from("qy_point_transactions").select("amount,balance_after,transaction_type,description,created_at").eq("user_id",uid).order("created_at",{ascending:false}).limit(10),
      supabase.from("qy_experience_transactions").select("amount,source_type,description,created_at").eq("user_id",uid).order("created_at",{ascending:false}).limit(10),
      supabase.rpc("qy_get_my_featured_achievement"),
      supabase.rpc("qy_get_public_player_profile",{p_user_id:uid}),
      supabase.from("community_posts").select("id,game_id,category,title,content,status,is_locked,created_at,view_count,like_count").eq("author_id",uid).order("created_at",{ascending:false}).limit(8),
      supabase.from("game_reviews").select("id,game_id,user_id,display_name,rating,comment,created_at,updated_at").eq("user_id",uid).order("updated_at",{ascending:false}).limit(8)
    ]);
    if(profileError)throw profileError;
    if(statsError)throw statsError;
    if(pointError)throw pointError;
    if(xpError)throw xpError;
    if(featuredError)throw featuredError;
    const featured=featuredBadge||null;
    const bio=typeof publicInfo?.bio==="string"?publicInfo.bio:"";
    const joined=profile.created_at?new Date(profile.created_at).toLocaleDateString("zh-CN"):"暂无资料";
    const level=Math.max(1,Number(stats.level)||1);
    const exp=Math.max(0,Number(stats.experience)||0);
    const need=level*100;
    const progress=Math.min(100,Math.floor(exp/need*100));
    const levelTitle=level>=50?"青衣宗师":level>=30?"一代名侠":level>=20?"江湖高手":level>=10?"青衣侠客":level>=5?"江湖新秀":"初入江湖";
    const nextTitle=level>=50?"已达到当前最高称号":level>=30?"青衣宗师":level>=20?"一代名侠":level>=10?"江湖高手":level>=5?"青衣侠客":"江湖新秀";
    const fmtDate=value=>value?new Date(value).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}):"";
    const avatar=typeof profile.avatar_url==="string"&&/^https?:\/\//i.test(profile.avatar_url)?profile.avatar_url:"";
    const posts=Array.isArray(myPosts)?myPosts:[];
    const reviews=Array.isArray(myReviews)?myReviews:[];
    const pointHtml=pointRows.map(x=>`<div class="list-row"><div><strong>${safe(x.description||x.transaction_type||"积分变动")}</strong><small>${safe(fmtDate(x.created_at))} · 变动后余额 ${Number(x.balance_after)||0}</small></div><span class="${Number(x.amount)>=0?"ledger-positive":"ledger-negative"}">${Number(x.amount)>0?"+":""}${Number(x.amount)} 积分</span></div>`).join("")||'<div class="empty">暂时没有积分流水</div>';
    const xpHtml=xpRows.map(x=>`<div class="list-row"><div><strong>${safe(x.description||x.source_type||"经验获得")}</strong><small>${safe(fmtDate(x.created_at))}</small></div><span class="ledger-positive">+${Number(x.amount)||0} EXP</span></div>`).join("")||'<div class="empty">暂时没有经验流水</div>';
    panel.innerHTML=`
      <section class="profile-identity-hero">
        <div class="profile-head profile-head-modern"><div class="profile-avatar">${avatar?`<img src="${safe(avatar)}" alt="玩家头像">`:'<span aria-hidden="true">青</span>'}</div><div class="profile-identity-copy"><span class="profile-kicker">QINGYI PLAYER</span><h2>${safe(profile.display_name||"青衣玩家")}</h2><p>${profile.role==="admin"?"平台管理员":"青衣游戏玩家"} · 加入于 ${safe(joined)}</p><div class="profile-badge-row"><span class="pill">${profile.role==="admin"?"管理员":"普通玩家"}</span>${featured?`<span class="featured-badge">${safe(featured.icon)} ${safe(featured.title)} · 展示徽章</span>`:""}</div></div><a class="profile-public-link" href="#player/${uid}">公开主页 ↗</a></div>
        <div class="profile-bio-preview"><span>我的简介</span><p>${safe(bio||"还没有填写个人简介，介绍一下自己，让其他玩家更了解你。")}</p></div>
      </section>
      <section class="profile-overview-stats" aria-label="玩家活动统计">
        <div><strong>${posts.length}${posts.length===8?"+":""}</strong><span>最近帖子</span></div><div><strong>${reviews.length}${reviews.length===8?"+":""}</strong><span>游戏测评</span></div><div><strong>${Number(stats.points)||0}</strong><span>青衣积分</span></div><div><strong>Lv.${level}</strong><span>${levelTitle}</span></div>
      </section>
      <section class="player-growth profile-growth-modern">
        <div class="player-level-row"><div><small>玩家成长等级</small><strong class="player-level">Lv.${level}</strong><span class="player-rank-title">${levelTitle}</span></div><div class="player-exp-total"><strong>${exp} / ${need} EXP</strong><small>距离 Lv.${level+1} 还差 ${Math.max(0,need-exp)} EXP</small></div></div>
        <div class="player-rank-hint">${level>=50?"恭喜！你已达到当前最高称号。":`下一称号：${nextTitle} · 继续签到与参与社区互动，积累经验提升等级。`}</div>
        <div class="player-exp-track" role="progressbar" aria-label="升级进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>
        <div class="player-exp-caption">${progress}% 升级进度 · 每升一级所需经验为当前等级 × 100</div>
        <div class="player-currency-grid"><div><small>青衣积分</small><strong>${Number(stats.points)||0}</strong></div><div><small>累计获得积分</small><strong>${Number(stats.lifetime_points_earned)||0}</strong></div></div>
      </section>
      <section class="profile-edit-section"><div class="profile-section-heading"><div><span class="profile-kicker">PROFILE SETTINGS</span><h3>个人资料</h3></div><span>公开资料</span></div>
        <form id="profileForm" class="profile-form profile-form-modern"><label>玩家昵称<input id="profileName" maxlength="24" required value="${safe(profile.display_name||"")}" placeholder="请输入昵称"></label><label class="profile-bio-field">个人简介 <small>最多 160 字，会显示在你的公开主页</small><textarea id="profileBio" maxlength="160" rows="3" placeholder="介绍一下你喜欢的游戏或玩家身份…">${safe(bio)}</textarea></label><div class="profile-form-meta"><label>注册时间<input value="${safe(joined)}" disabled></label><label>账号状态<input value="${profile.is_banned?"已封禁":"正常"}" disabled></label></div><button class="primary" type="submit">保存个人资料</button><p class="profile-message" id="profileMessage" role="status"></p></form>
        ${publicInfoError?'<p class="profile-inline-note">个人简介功能需要先执行本次新增的数据库迁移。</p>':""}
      </section>
      <section class="profile-content-section"><div class="profile-section-heading"><div><span class="profile-kicker">MY ACTIVITY</span><h3>我的内容</h3></div><span>帖子与游戏测评</span></div>
        <div class="profile-content-tabs" role="tablist" aria-label="我的内容"><button type="button" class="is-active" data-profile-tab="posts" role="tab" aria-selected="true">我的帖子 <span>${posts.length}</span></button><button type="button" data-profile-tab="reviews" role="tab" aria-selected="false">游戏测评 <span>${reviews.length}</span></button></div>
        <div class="profile-tab-content" id="profileTabContent" role="tabpanel"></div>
        ${postsError?`<p class="profile-inline-note">帖子列表暂时无法读取：${safe(postsError.message||"请稍后重试")}</p>`:""}
        ${reviewsError?`<p class="profile-inline-note">游戏测评暂时无法读取：${safe(reviewsError.message||"请稍后重试")}</p>`:""}
      </section>
      <div class="profile-shortcuts profile-shortcuts-modern"><a class="profile-shortcut-card" href="#checkin"><span>签到奖励</span><strong>每日签到与奖励 →</strong></a><a class="profile-shortcut-card" href="#achievements"><span>成长收藏</span><strong>我的成就 →</strong></a><a class="profile-shortcut-card" href="#messages"><span>玩家联系</span><strong>我的私信 →</strong></a><a class="profile-shortcut-card" href="#community"><span>社区交流</span><strong>进入玩家社区 →</strong></a></div>
      <section class="profile-ledger profile-ledger-modern"><div class="ledger-heading"><h3>最近经验记录</h3><span>最近 10 条</span></div>${xpHtml}</section>
      <section class="profile-ledger profile-ledger-modern"><div class="ledger-heading"><h3>最近积分记录</h3><span>最近 10 条</span></div>${pointHtml}</section>`;

    async function renderProfileTab(tab){
      const host=$("#profileTabContent");if(!host)return;
      panel.querySelectorAll("[data-profile-tab]").forEach(btn=>{const active=btn.dataset.profileTab===tab;btn.classList.toggle("is-active",active);btn.setAttribute("aria-selected",String(active));});
      if(tab==="reviews"){
        host.innerHTML=reviews.length?`<div class="profile-activity-list">${reviews.map(row=>{
          const game=(data.games||[]).find(g=>g.id===row.game_id);
          const rating=Math.max(1,Math.min(5,Number(row.rating)||0));
          const reviewDate=fmtDate(row.updated_at||row.created_at);
          return `<article class="profile-review-card"><div class="profile-review-top"><div><span class="profile-review-game">${safe(game?.name||"游戏资料已更新")}</span><small>${safe(reviewDate)}</small></div><strong class="profile-review-stars" aria-label="${rating} 星">${"★".repeat(rating)}${"☆".repeat(5-rating)} <small>${rating}/5</small></strong></div><p>${safe(row.comment||"（未填写文字评价）")}</p>${game?`<a href="#game/${encodeURIComponent(row.game_id)}">查看游戏详情 →</a>`:""}</article>`;
        }).join("")}</div>`:'<div class="profile-empty-state"><span>☆</span><strong>还没有游戏测评记录</strong><p>已有的游戏评分与评价记录会集中显示在这里。</p></div>';
        return;
      }
      host.innerHTML=posts.length?`<div class="profile-activity-list">${posts.map(row=>{
        const game=(data.games||[]).find(g=>g.id===row.game_id);
        const postDate=fmtDate(row.created_at);
        return `<article class="profile-post-card"><div class="profile-post-meta"><span>${safe(({bug:"问题反馈",suggestion:"功能建议",discussion:"综合讨论",guide:"游戏攻略",news:"游戏资讯"}[row.category]||row.category||"社区帖子"))}</span><small>${safe(postDate)}</small></div><a class="profile-post-title" href="#community-post/${row.id}">${safe(row.title||"未命名帖子")}</a><p>${safe((row.content||"").slice(0,180))}${(row.content||"").length>180?"…":""}</p><div class="profile-post-footer"><span>${safe(game?.name||"青衣游戏社区")}</span><span>浏览 ${Number(row.view_count)||0} · 点赞 ${Number(row.like_count)||0}</span><a href="#community-post/${row.id}">查看帖子 →</a></div></article>`;
      }).join("")}</div>`:'<div class="profile-empty-state"><span>✎</span><strong>还没有发布帖子</strong><p>分享你的游戏心得、攻略或问题反馈。</p><a href="#community/forum">发布第一篇帖子 →</a></div>';
    }
    panel.querySelectorAll("[data-profile-tab]").forEach(btn=>btn.addEventListener("click",()=>renderProfileTab(btn.dataset.profileTab)));
    await renderProfileTab("posts");
    $("#profileForm").addEventListener("submit",async e=>{
      e.preventDefault();
      const name=$("#profileName").value.trim(),newBio=$("#profileBio").value.trim(),msg=$("#profileMessage"),btn=e.currentTarget.querySelector("button[type=submit]");
      if(!name){msg.textContent="昵称不能为空。";msg.classList.add("error");return}
      if(newBio.length>160){msg.textContent="个人简介不能超过 160 字。";msg.classList.add("error");return}
      btn.disabled=true;msg.textContent="正在保存…";msg.classList.remove("error");
      try{
        const {error:updateError}=await supabase.from("qy_profiles").update({display_name:name}).eq("id",uid);
        if(updateError)throw updateError;
        const {error:bioError}=await supabase.rpc("qy_update_my_public_bio",{p_bio:newBio});
        if(bioError)throw bioError;
        const heading=panel.querySelector(".profile-identity-copy h2");if(heading)heading.textContent=name;
        const bioText=panel.querySelector(".profile-bio-preview p");if(bioText)bioText.textContent=newBio||"还没有填写个人简介，介绍一下自己，让其他玩家更了解你。";
        msg.textContent="个人资料已保存。";
      }catch(err){msg.textContent=err.message||"保存失败，请稍后重试。";msg.classList.add("error")}
      finally{btn.disabled=false}
    });
  }catch(err){
    panel.innerHTML=`<div class="empty"><h3>暂时无法读取个人中心数据</h3><p>${safe(err.message||"请稍后重试。")}</p><p>请确认玩家积分、经验及相关基础功能已正常部署。</p></div>`;
  }
}
async function messagesPage(otherUserId=null){
  if(!activeSession){
    app.innerHTML=`<div class="panel empty"><h2>请先登录</h2><p>登录后才能使用玩家私信。</p><button class="primary" id="messagesLogin">登录 / 注册</button></div>`;
    $("#messagesLogin").onclick=openAuth;return;
  }
  if(!otherUserId){
    app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>我的私信</h2><p>与其他青衣玩家进行一对一交流</p></div></div><div class="panel dm-inbox"><div class="profile-loading">正在加载会话…</div></div></section>`;
    const box=$(".dm-inbox");
    try{
      const {data,error}=await supabase.rpc("qy_dm_get_inbox");
      if(error)throw error;
      const rows=Array.isArray(data)?data:[];
      box.innerHTML=rows.length?rows.map(x=>`<a class="dm-thread" href="#messages/${x.other_user_id}"><div class="dm-avatar">${x.avatar_url?`<img src="${safe(x.avatar_url)}" alt="">`:"♙"}</div><div class="dm-thread-main"><div class="dm-thread-top"><strong>${safe(x.display_name||"青衣玩家")}</strong><small>${safe(dmDate(x.last_message_at))}</small></div><p>${safe(x.last_message||"")}</p></div>${Number(x.unread_count)>0?`<span class="dm-unread">${Number(x.unread_count)}</span>`:""}</a>`).join(""):'<div class="empty">还没有私信会话。进入其他玩家主页，点击「发私信」即可开始交流。</div>';
    }catch(err){box.innerHTML=`<div class="empty">私信列表加载失败：${safe(err.message||"请稍后重试")}</div>`}
    return;
  }
  if(otherUserId===activeSession.user.id){location.hash="messages";return}
  app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>玩家私信</h2><p><a href="#messages">← 返回收件箱</a></p></div></div><div class="panel dm-chat"><div class="profile-loading">正在打开会话…</div></div></section>`;
  const box=$(".dm-chat");
  try{
    const [{data:profile,error:profileError},{data:messages,error:messagesError},{data:blockInfo,error:blockError}]=await Promise.all([
      supabase.rpc("qy_get_dm_peer",{p_other_user_id:otherUserId}),
      supabase.rpc("qy_dm_get_messages",{p_other_user_id:otherUserId}),
      supabase.rpc("qy_dm_get_block_status",{p_other_user_id:otherUserId})
    ]);
    if(profileError)throw profileError;if(messagesError)throw messagesError;if(blockError)throw blockError;
    if(!profile)throw new Error("找不到该玩家。");
    const rows=Array.isArray(messages)?messages:[];
    const blocked=!!blockInfo?.i_blocked,blockedBy=!!blockInfo?.blocked_by;
    const renderMessages=items=>items.map(m=>`<div class="dm-message ${m.sender_id===activeSession.user.id?"mine":"theirs"}"><div class="dm-bubble">${safe(m.content).replace(/\n/g,"<br>")}</div><small>${safe(dmDate(m.created_at))}${m.sender_id===activeSession.user.id?" · 我":""}</small><button class="dm-delete" data-dm-delete="${m.id}">删除</button></div>`).join("")||'<div class="empty">还没有消息，发送第一条私信吧。</div>';
    box.innerHTML=`<div class="dm-chat-head"><div class="dm-avatar">${profile.avatar_url?`<img src="${safe(profile.avatar_url)}" alt="">`:"♙"}</div><div><strong>${safe(profile.display_name||"青衣玩家")}</strong><small>一对一私信</small></div><button class="ghost" id="dmBlockBtn">${blocked?"取消屏蔽":"屏蔽玩家"}</button></div>
      <div class="dm-messages" id="dmMessages">${renderMessages(rows)}</div>
      ${blockedBy?'<div class="dm-block-note">你已被对方屏蔽，无法发送消息。</div>':blocked?'<div class="dm-block-note">你已屏蔽该玩家，取消屏蔽后才能继续发送消息。</div>':`<form id="dmSendForm" class="dm-send-form"><textarea id="dmMessageText" maxlength="4000" rows="3" required placeholder="输入私信内容…"></textarea><div><small>请勿发送个人敏感信息或骚扰内容。</small><button class="primary" type="submit">发送</button></div><p id="dmSendStatus" class="profile-message" role="status"></p></form>`}`;
    const msgBox=$("#dmMessages");if(msgBox)msgBox.scrollTop=msgBox.scrollHeight;
    box.querySelectorAll("[data-dm-delete]").forEach(btn=>btn.addEventListener("click",async()=>{
      if(!confirm("确定从自己的会话中删除这条消息吗？"))return;
      try{const {error}=await supabase.rpc("qy_dm_delete_message",{p_message_id:Number(btn.dataset.dmDelete)});if(error)throw error;await messagesPage(otherUserId)}catch(err){toast(err.message||"删除失败")}
    }));
    $("#dmBlockBtn")?.addEventListener("click",async()=>{
      try{const {error}=await supabase.rpc(blocked?"qy_dm_unblock_user":"qy_dm_block_user",{p_other_user_id:otherUserId});if(error)throw error;toast(blocked?"已取消屏蔽":"已屏蔽该玩家");await messagesPage(otherUserId)}catch(err){toast(err.message||"操作失败")}
    });
    $("#dmSendForm")?.addEventListener("submit",async e=>{
      e.preventDefault();const button=e.currentTarget.querySelector("button"),input=$("#dmMessageText"),status=$("#dmSendStatus"),content=input.value.trim();
      if(!content)return;button.disabled=true;status.textContent="正在发送…";
      try{const {error}=await supabase.rpc("qy_dm_send_message",{p_recipient_id:otherUserId,p_content:content});if(error)throw error;await messagesPage(otherUserId)}
      catch(err){status.textContent=err.message||"发送失败";status.classList.add("error");button.disabled=false}
    });
  }catch(err){box.innerHTML=`<div class="empty">无法打开私信：${safe(err.message||"请稍后重试")}</div>`}
}
function dmDate(value){return value?new Date(value).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}):""}

async function achievementsPage(){
  if(!activeSession){
    app.innerHTML=`<div class="panel empty"><h2>请先登录</h2><p>登录后即可查看和解锁玩家成就。</p><button class="primary" id="achievementLogin">登录 / 注册</button></div>`;
    $("#achievementLogin").onclick=openAuth;
    return;
  }
  app.innerHTML=`<section class="profile-page achievements-page"><div class="section-head"><div><h2>我的成就</h2><p>通过签到、社区参与和等级成长，逐步收集青衣徽章</p></div></div><div class="panel achievements-panel"><div class="profile-loading">正在核对成就进度…</div></div></section>`;
  const panel=$(".achievements-panel");
  try{
    const [{data,error},{data:featured,error:featuredError}]=await Promise.all([
      supabase.rpc("qy_refresh_my_achievements"),
      supabase.rpc("qy_get_my_featured_achievement")
    ]);
    if(error)throw error;
    if(featuredError)throw featuredError;
    const rows=Array.isArray(data)?data:[];
    const unlocked=rows.filter(x=>x.unlocked_at).length;
    const cards=rows.map(x=>`<article class="achievement-card ${x.unlocked_at?"is-unlocked":"is-locked"}">
      <div class="achievement-icon" aria-hidden="true">${safe(x.icon||"🏅")}</div>
      <div class="achievement-copy"><div class="achievement-title-row"><h3>${safe(x.title)}</h3><span class="achievement-state">${x.unlocked_at?"已解锁":"未解锁"}</span></div><p>${safe(x.description||"完成指定目标即可解锁")}</p><small>${x.unlocked_at?`解锁时间：${safe(new Date(x.unlocked_at).toLocaleDateString("zh-CN"))}`:"继续参与游戏社区，达成目标后自动解锁"}</small>${x.unlocked_at?`<button class="ghost achievement-feature-btn" data-feature-achievement="${safe(x.achievement_key)}">${featured?.achievement_key===x.achievement_key?"取消展示":"设为展示徽章"}</button>`:""}</div>
    </article>`).join("");
    panel.innerHTML=`<div class="achievement-summary"><div><strong>${unlocked} / ${rows.length}</strong><small>已解锁成就</small></div><div class="achievement-summary-track"><span style="width:${rows.length?Math.round(unlocked/rows.length*100):0}%"></span></div><small>${rows.length?Math.round(unlocked/rows.length*100):0}% 收集进度</small></div>
    <div class="achievement-grid">${cards||'<div class="empty">暂时没有可展示的成就。</div>'}</div>
    <p class="achievement-footnote">成就会根据你的签到、发帖、评论、帖子获赞和玩家等级自动核对。解锁成就目前只记录徽章，不会额外发放经验或积分。你可以选择一个已解锁的徽章展示在个人资料和社区帖子旁边。</p>`;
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
        msg.textContent=`签到成功！连续第 ${reward.streak_day} 天，获得 ${reward.experience_awarded} 经验和 ${reward.points_awarded} 积分。${reward.milestone_awarded?"恭喜达成30天连续签到，已包含额外里程碑奖励！":""}`;
        toast("签到成功");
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
      supabase.from("community_posts").select("id,game_id,category,title,content,status,is_locked,created_at,view_count,like_count").eq("author_id",userId).order("created_at",{ascending:false}).limit(5),
      supabase.from("game_reviews").select("id,game_id,rating,comment,created_at,updated_at").eq("user_id",userId).order("updated_at",{ascending:false}).limit(5)
    ]);
    const publicPosts=postsResult.error?[]:(postsResult.data||[]);
    const publicReviews=reviewsResult.error?[]:(reviewsResult.data||[]);
    const isSelf=!!activeSession&&activeSession.user.id===userId;
    const avatar=typeof playerData.avatar_url==="string"&&/^https?:\/\//i.test(playerData.avatar_url)?playerData.avatar_url:"";
    const postHtml=publicPosts.length?publicPosts.map(row=>{
      const game=(data.games||[]).find(g=>g.id===row.game_id);
      return `<article class="profile-post-card"><div class="profile-post-meta"><span>${safe(({bug:"问题反馈",suggestion:"功能建议",discussion:"综合讨论",guide:"游戏攻略",news:"游戏资讯"}[row.category]||row.category||"社区帖子"))}</span><small>${safe(row.created_at?new Date(row.created_at).toLocaleDateString("zh-CN"):"")}</small></div><a class="profile-post-title" href="#community-post/${row.id}">${safe(row.title||"未命名帖子")}</a><p>${safe((row.content||"").slice(0,150))}${(row.content||"").length>150?"…":""}</p><div class="profile-post-footer"><span>${safe(game?.name||"青衣游戏社区")}</span><span>浏览 ${Number(row.view_count)||0} · 点赞 ${Number(row.like_count)||0}</span><a href="#community-post/${row.id}">查看 →</a></div></article>`;
    }).join(""):'<div class="profile-empty-state"><span>✎</span><strong>暂时没有公开帖子</strong><p>该玩家发布的社区帖子会展示在这里。</p></div>';
    const reviewHtml=publicReviews.length?publicReviews.map(row=>{
      const game=(data.games||[]).find(g=>g.id===row.game_id);
      const rating=Math.max(1,Math.min(5,Number(row.rating)||0));
      return `<article class="profile-review-card"><div class="profile-review-top"><div><span class="profile-review-game">${safe(game?.name||"游戏资料已更新")}</span><small>${safe(row.updated_at?new Date(row.updated_at).toLocaleDateString("zh-CN"):"")}</small></div><strong class="profile-review-stars">${"★".repeat(rating)}${"☆".repeat(5-rating)} <small>${rating}/5</small></strong></div><p>${safe(row.comment||"（未填写文字评价）")}</p>${game?`<a href="#game/${encodeURIComponent(row.game_id)}">查看游戏详情 →</a>`:""}</article>`;
    }).join(""):'<div class="profile-empty-state"><span>☆</span><strong>暂时没有公开游戏测评</strong><p>该玩家发表的游戏评分与评价会展示在这里。</p></div>';
    panel.innerHTML=`<section class="profile-identity-hero public-profile-identity"><div class="profile-head profile-head-modern"><div class="profile-avatar">${avatar?`<img src="${safe(avatar)}" alt="用户头像">`:'<span aria-hidden="true">青</span>'}</div><div class="profile-identity-copy"><span class="profile-kicker">QINGYI PLAYER</span><h2>${safe(playerData.display_name||"青衣玩家")}</h2><p>${playerData.role==="admin"?"平台管理员":"青衣游戏玩家"}</p><div class="profile-badge-row"><span class="pill">Lv.${level} · ${levelTitle}</span>${playerData.featured_icon?`<span class="featured-badge">${safe(playerData.featured_icon)} ${safe(playerData.featured_title)}</span>`:""}</div></div>${isSelf?`<a class="profile-public-link" href="#profile">编辑个人资料 ↗</a>`:""}</div><div class="profile-bio-preview"><span>个人简介</span><p>${safe(playerData.bio||"这位玩家还没有填写个人简介。")}</p></div></section>
      <section class="player-growth profile-growth-modern"><div class="player-level-row"><div><small>玩家成长等级</small><strong class="player-level">Lv.${level}</strong><span class="player-rank-title">${levelTitle}</span></div><div class="player-exp-total"><strong>${Number(playerData.experience)||0} EXP</strong><small>累计经验</small></div></div>
      <div class="public-follow-row"><div class="public-follow-counts"><a href="#player-followers/${userId}"><strong>${Number(followInfo.follower_count)||0}</strong><small>粉丝</small></a><a href="#player-following/${userId}"><strong>${Number(followInfo.following_count)||0}</strong><small>关注</small></a></div>${!isSelf?`<div class="public-player-actions"><button class="${followInfo.is_following?"ghost":"primary"}" id="playerFollowBtn">${followInfo.is_following?"已关注":"＋ 关注"}</button><button class="ghost" id="playerMessageBtn">发私信</button></div>`:""}</div>
      <div class="public-player-stats"><div><strong>${Number(playerData.post_count)||0}</strong><small>发布帖子</small></div><div><strong>${Number(playerData.comment_count)||0}</strong><small>发表评论</small></div><div><strong>${Number(playerData.received_like_count)||0}</strong><small>获得点赞</small></div><div><strong>${Number(playerData.checkin_count)||0}</strong><small>签到次数</small></div></div></section>
      <section class="profile-public-section"><div class="profile-section-heading"><div><span class="profile-kicker">COMMUNITY POSTS</span><h3>最近发布的帖子</h3></div><span>${Number(playerData.post_count)||0} 篇</span></div><div class="profile-activity-list">${postHtml}</div></section>
      <section class="profile-public-section"><div class="profile-section-heading"><div><span class="profile-kicker">GAME REVIEWS</span><h3>游戏测评</h3></div><span>${publicReviews.length} 条近期评价</span></div><div class="profile-activity-list">${reviewHtml}</div></section>
      <section class="profile-public-section"><div class="profile-section-heading"><div><span class="profile-kicker">ACHIEVEMENTS</span><h3>已解锁成就</h3></div><span>${achievements.length} 枚徽章</span></div><div class="public-achievement-grid">${achievements.map(a=>`<div class="public-achievement"><span>${safe(a.icon||"🏅")}</span><div><strong>${safe(a.title)}</strong><small>${safe(a.description||"")}</small></div></div>`).join("")||'<div class="empty">该玩家暂未解锁成就。</div>'}</div></section>
      <div class="profile-shortcuts"><a class="more" href="#community">返回玩家社区 →</a></div>`;
    $("#playerFollowBtn")?.addEventListener("click",()=>togglePlayerFollow(userId,followInfo.is_following));
    $("#playerMessageBtn")?.addEventListener("click",()=>{if(!activeSession){openAuth();return}location.hash="messages/"+userId});
  }catch(err){panel.innerHTML=`<div class="empty"><h3>无法读取玩家资料</h3><p>${safe(err.message||"请稍后重试。")}</p><a href="#community/forum">返回社区</a></div>`}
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
  app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>${title}</h2><p>查看玩家的社交关系</p></div></div><div class="panel follow-list-panel"><div class="profile-loading">正在加载…</div></div><div class="profile-shortcuts"><a class="more" href="#player/${userId}">返回玩家主页 →</a></div></section>`;
  const panel=$(".follow-list-panel");
  try{
    const {data,error}=await supabase.rpc("qy_get_player_follow_list",{p_target_user_id:userId,p_mode:mode});
    if(error)throw error;
    const rows=Array.isArray(data)?data:[];
    panel.innerHTML=rows.length?rows.map(x=>`<a class="follow-user-row" href="#player/${x.user_id}"><div class="profile-avatar">${x.avatar_url?`<img src="${safe(x.avatar_url)}" alt="">`:"♙"}</div><div><strong>${safe(x.display_name||"青衣玩家")}</strong><small>${safe(x.level_title||"初入江湖")} · Lv.${Number(x.level)||1}</small></div><span>查看主页 →</span></a>`).join(""):'<div class="empty">这里暂时没有玩家。</div>';
  }catch(err){panel.innerHTML=`<div class="empty">加载失败：${safe(err.message||"请稍后重试")}</div>`}
}

async function adminPage(section="overview"){
  if(!supabase||!activeSession?.user?.id){
    app.innerHTML=`<section class="panel empty"><h2>青衣网站管理后台</h2><p>请先登录具有网站管理员权限的账号。</p><button class="primary" id="adminLoginBtn" type="button">登录 / 注册</button></section>`;
    $("#adminLoginBtn")?.addEventListener("click",openAuth);
    return;
  }
  app.innerHTML=`<section class="panel empty"><div class="loading-spinner"></div><p>正在验证管理员权限…</p></section>`;
  try{
    const {data:isAdmin,error:adminError}=await supabase.rpc("qy_is_admin");
    if(adminError)throw adminError;
    if(isAdmin!==true){
      app.innerHTML=`<section class="panel empty"><h2>无权访问</h2><p>当前账号没有青衣网站管理员权限。游戏运营后台与本管理后台相互独立。</p><a class="primary" href="#home">返回首页</a></section>`;
      return;
    }
    if(section!=="overview"){
      const moduleNames={games:"游戏管理",announcements:"公告管理",codes:"兑换码管理",players:"玩家管理",community:"社区管理",stats:"数据统计",audit:"操作日志"};
      app.innerHTML=`<section class="admin-shell"><header class="admin-header"><div><span class="admin-eyebrow">QINGYI CONTROL CENTER</span><h1>${safe(moduleNames[section]||"管理模块")}</h1><p>管理模块基础数据层已就绪，具体编辑功能将分子阶段启用。</p></div><a class="admin-back" href="#admin">返回管理总览</a></header><div class="admin-notice"><strong>模块准备中</strong><p>该区域将在第五阶段对应子阶段开放。当前不会开放未完成的写入操作，避免误改线上数据。</p></div></section>`;
      return;
    }
    const [{data:stats,error:statsError},{data:audit,error:auditError}]=await Promise.all([
      supabase.rpc("qy_admin_get_dashboard_stats"),
      supabase.from("qy_admin_audit_logs").select("id,action,entity_type,entity_id,created_at").order("created_at",{ascending:false}).limit(8)
    ]);
    if(statsError)throw statsError;
    if(auditError)throw auditError;
    const cards=[
      ["游戏资料",stats.games,"已发布 "+stats.published_games,"🎮","games"],
      ["公告内容",stats.announcements,"已发布 "+stats.published_announcements,"📢","announcements"],
      ["兑换码",stats.redeem_codes,"按游戏分别管理","🎟️","codes"],
      ["玩家账号",stats.players,"封禁 "+stats.banned_players,"👥","players"],
      ["社区帖子",stats.community_posts,"评论 "+stats.community_comments,"💬","community"],
      ["游戏测评",stats.game_reviews,"头像待审核 "+stats.pending_avatar_requests,"⭐","stats"]
    ];
    const actionLabels={insert:"新增",update:"修改",delete:"删除",ban:"封禁玩家",unban:"解除封禁",role_change:"调整玩家角色",lock:"锁定帖子",unlock:"解除锁定",player_access_update:"修改玩家权限"};
    app.innerHTML=`<section class="admin-shell">
      <header class="admin-header"><div><span class="admin-eyebrow">QINGYI CONTROL CENTER</span><h1>青衣网站管理后台</h1><p>欢迎回来，${safe(activeSession.user.email||"网站管理员")}。游戏后台链接仍属于各款游戏自身，本后台只管理青衣游戏平台。</p></div><span class="admin-secure-pill">管理员权限已验证</span></header>
      <div class="admin-source-banner"><span class="admin-source-dot"></span><div><strong>内容数据源：${contentDataSource==="supabase"?"Supabase 内容库":"本地 JSON 回退"}</strong><p>${contentDataSource==="supabase"?"前台已读取 Supabase 中的游戏、公告及兑换码资料。":"当前页面使用本地 JSON 资料；请先执行内容库迁移并确认导入成功。"}</p></div></div>
      <div class="admin-stats-grid">${cards.map(([label,value,sub,icon,href])=>`<a class="admin-stat-card" href="#admin/${href}"><span class="admin-stat-icon">${icon}</span><strong>${Number(value||0).toLocaleString("zh-CN")}</strong><b>${label}</b><small>${safe(sub)}</small></a>`).join("")}</div>
      <div class="admin-module-grid"><a href="#admin/games"><strong>游戏管理</strong><span>游戏资料、状态、封面及外部链接</span><b>进入模块 →</b></a><a href="#admin/announcements"><strong>公告管理</strong><span>网站公告、游戏公告、置顶及发布状态</span><b>进入模块 →</b></a><a href="#admin/codes"><strong>兑换码管理</strong><span>按游戏维护兑换码、奖励及有效期</span><b>进入模块 →</b></a><a href="#admin/players"><strong>玩家管理</strong><span>账号、角色、封禁状态及成长资料</span><b>进入模块 →</b></a><a href="#admin/community"><strong>社区管理</strong><span>帖子、评论、游戏测评及头像审核</span><b>进入模块 →</b></a><a href="#admin/stats"><strong>数据统计</strong><span>玩家、内容与社区活动概览</span><b>进入模块 →</b></a></div>
      <section class="admin-audit-card"><div class="admin-section-heading"><div><h2>最近管理操作</h2><p>仅展示由管理员权限操作产生的记录。</p></div><a href="#admin/audit">查看全部 →</a></div>${audit?.length?`<div class="admin-audit-list">${audit.map(item=>`<div><span>${safe(actionLabels[item.action]||item.action)}</span><strong>${safe(item.entity_type)} · ${safe(item.entity_id||"—")}</strong><time>${safe(new Date(item.created_at).toLocaleString("zh-CN"))}</time></div>`).join("")}</div>`:'<p class="admin-empty-note">暂无管理操作记录。</p>'}</section>
    </section>`;
  }catch(error){
    app.innerHTML=`<section class="panel empty"><h2>管理后台加载失败</h2><p>${safe(error.message||"请确认已执行第五阶段数据库迁移。")}</p><a href="#home">返回首页</a></section>`;
  }
}

function supportPage(){
  const c=data?.contact||{};
  const available=v=>typeof v==="string"&&v.trim()&&v.trim()!=="暂无";
  const cards=[];
  if(available(c.email))cards.push(`<article class="support-contact-card support-contact-primary"><span class="support-contact-icon">✉</span><div class="support-contact-copy"><small>EMAIL SUPPORT</small><h3>客服邮箱</h3><p>${safe(c.email)}</p></div><div class="support-contact-actions"><a href="mailto:${safe(c.email)}" class="support-action-primary">发送邮件 ↗</a><button type="button" class="support-action-copy" data-copy="${safe(c.email)}" aria-label="复制客服邮箱">复制</button></div></article>`);
  if(available(c.wechat))cards.push(`<article class="support-contact-card"><span class="support-contact-icon">微</span><div class="support-contact-copy"><small>WECHAT</small><h3>微信联系</h3><p>${safe(c.wechat)}</p></div><button class="support-action-copy" type="button" data-copy="${safe(c.wechat)}">复制微信号</button></article>`);
  if(available(c.telegramSupport))cards.push(`<article class="support-contact-card"><span class="support-contact-icon">✈</span><div class="support-contact-copy"><small>TELEGRAM</small><h3>Telegram 客服</h3><p>${safe(c.telegramSupport)}</p></div><button class="support-action-copy" type="button" data-copy="${safe(c.telegramSupport)}">复制账号</button></article>`);
  if(available(c.qq))cards.push(`<article class="support-contact-card"><span class="support-contact-icon">Q</span><div class="support-contact-copy"><small>QQ SERVICE</small><h3>QQ 客服</h3><p>${safe(c.qq)}</p></div><button class="support-action-copy" type="button" data-copy="${safe(c.qq)}">复制账号</button></article>`);
  const groups=[];
  if(available(c.groupDiscord)&&/^https?:\/\//i.test(c.groupDiscord))groups.push(`<a class="support-community-link" href="${safe(c.groupDiscord)}" target="_blank" rel="noopener noreferrer"><span class="support-community-icon">D</span><span><strong>Discord 玩家群</strong><small>进入青衣 Discord 社区</small></span><b>↗</b></a>`);
  if(available(c.groupTelegram)&&/^https?:\/\//i.test(c.groupTelegram))groups.push(`<a class="support-community-link" href="${safe(c.groupTelegram)}" target="_blank" rel="noopener noreferrer"><span class="support-community-icon">✈</span><span><strong>Telegram 玩家群</strong><small>加入 Telegram 交流群</small></span><b>↗</b></a>`);
  app.innerHTML=`<section class="support-page support-page-modern">
    <div class="support-hero support-hero-modern"><div class="support-hero-copy"><span class="home-section-eyebrow">PLAYER SUPPORT CENTER</span><h1>售后客服中心</h1><p>遇到游戏、账号或平台使用问题？通过以下现有渠道联系青衣客服。</p><div class="support-status-line"><span class="support-status-dot"></span><span>服务时间</span><strong>${safe(c.hours||"请通过客服渠道确认")}</strong></div></div><div class="support-hero-art" aria-hidden="true"><span>青</span><i>QINGYI<br>SUPPORT</i></div></div>
    <div class="support-section-heading support-heading-modern"><div><span class="profile-kicker">CONTACT CHANNELS</span><h2>选择适合你的联系方式</h2><p>联系方式沿用网站现有资料，点击按钮即可发送邮件或复制账号。</p></div><span class="support-contact-count">${cards.length} 个渠道</span></div>
    <div class="support-contact-grid">${cards.join("")||'<div class="home-empty-card">暂无客服联系方式。</div>'}</div>
    <div class="support-lower-grid"><section class="support-community-panel"><div class="support-section-heading"><div><span class="profile-kicker">PLAYER COMMUNITY</span><h2>玩家交流群</h2><p>加入玩家群组，获取交流与互助渠道。</p></div></div><div class="support-community-list">${groups.join("")||'<div class="home-empty-card">暂无交流群链接。</div>'}</div><a class="support-community-more" href="#community">查看全部玩家社区 →</a></section>
      <aside class="support-safety-panel"><span class="support-safety-icon">盾</span><span class="profile-kicker">ACCOUNT SAFETY</span><h2>账号安全提醒</h2><p>请妥善保管自己的账号信息，谨慎核实联系对象。</p><ul><li>请勿向任何人透露账号密码。</li><li>不要提供邮箱验证码或登录验证码。</li><li>涉及充值及账号归属问题，请先通过客服渠道核实。</li></ul></aside></div>
  </section>`;
}
function communityLandingPage(){
  const c=data?.contact||{};
  const groups=[];
  if(typeof c.groupDiscord==="string"&&/^https?:\/\//i.test(c.groupDiscord))groups.push(`<a class="community-group-link" href="${safe(c.groupDiscord)}" target="_blank" rel="noopener noreferrer"><span class="community-group-icon">D</span><span><strong>Discord 玩家交流群</strong><small>加入 Discord 社区</small></span><b>↗</b></a>`);
  if(typeof c.groupTelegram==="string"&&/^https?:\/\//i.test(c.groupTelegram))groups.push(`<a class="community-group-link" href="${safe(c.groupTelegram)}" target="_blank" rel="noopener noreferrer"><span class="community-group-icon">✈</span><span><strong>Telegram 玩家交流群</strong><small>加入 Telegram 群组</small></span><b>↗</b></a>`);
  app.innerHTML=`<section class="community-portal community-portal-modern">
    <div class="community-portal-heading community-portal-heading-modern"><span class="home-section-eyebrow">QINGYI COMMUNITY</span><h1>玩家社区</h1><p>分享游戏体验、交流攻略，或加入群组认识更多志同道合的玩家。</p><div class="community-portal-tags"><span>游戏讨论</span><span>攻略分享</span><span>玩家互助</span></div></div>
    <div class="community-entry-grid community-entry-grid-modern">
      <a class="community-entry-card forum-entry" href="#community/forum"><span class="community-entry-icon" aria-hidden="true">✎</span><span class="community-entry-kicker">DISCUSSION FORUM</span><h2>玩家论坛</h2><p>发布游戏心得、交流攻略、提出建议，与青衣玩家一起讨论游戏中的新发现。</p><span class="community-entry-features"><span>发布帖子</span><span>评论回复</span><span>关注动态</span></span><span class="community-entry-action">进入玩家论坛 <b>→</b></span></a>
      <section class="community-entry-card group-entry"><span class="community-entry-icon" aria-hidden="true">◎</span><span class="community-entry-kicker">PLAYER GROUPS</span><h2>玩家交流群</h2><p>加入群组，寻找游戏伙伴，获取玩家之间的实时交流渠道。</p><div class="community-group-links">${groups.join("")||'<span class="muted-note">暂无交流群链接</span>'}</div></section>
    </div>
    <div class="community-portal-tip"><strong>社区互动说明</strong><span>游客可以浏览公开内容；发布帖子、点赞、评论、关注及私信等互动功能需要登录青衣游戏账号。</span><a href="#profile">进入个人中心 →</a></div>
  </section>`;
}
function notificationsPage(){
  const items=(data?.announcements||[]).slice().sort((a,b)=>`${b.date||""} ${b.publishTime||""}`.localeCompare(`${a.date||""} ${a.publishTime||""}`));
  app.innerHTML=`<section class="notifications-page"><div class="support-hero"><span class="home-section-eyebrow">NOTIFICATION CENTER</span><h1>我的通知</h1><p>系统公告及与账号相关的通知将集中展示在这里。</p></div>
    ${items.length?`<div class="notification-list">${items.map((a,i)=>`<a class="notification-item" href="#announcements/${(data.announcements||[]).indexOf(a)}"><span class="notification-dot"></span><span><strong>${safe(a.title||"青衣游戏公告")}</strong><small>${safe(a.date||"")} · ${safe(a.category||"公告")}</small></span><b>→</b></a>`).join("")}</div>`:'<div class="home-empty-card notification-empty"><span>♧</span><strong>暂时没有新通知</strong><p>后续版本将逐步接入私信提醒、社区互动及系统消息。</p></div>'}
  </section>`;
}

async function communityPage(){
  if(!authReady()){
    app.innerHTML=`<div class="panel empty"><h2>玩家社区暂不可用</h2><p>请先完成 Supabase 配置。</p></div>`;return;
  }
  const signed=!!activeSession;
  app.innerHTML=`<section class="community-page community-page-modern">
    <div class="community-forum-hero"><span class="home-section-eyebrow">DISCUSSION FORUM</span><h1>玩家论坛</h1><p>分享游戏心得、交流攻略、提出建议，与青衣玩家一起讨论。</p><a href="#community" class="community-forum-back">← 返回社区入口</a></div>
    ${signed?`<form id="communityPostForm" class="panel community-compose">
      <h3>发布新帖子</h3>
      <input id="communityTitle" maxlength="80" required placeholder="帖子标题">
      <div class="community-compose-row"><select id="communityCategory"><option value="discussion">综合讨论</option><option value="guide">游戏攻略</option><option value="bug">问题反馈</option><option value="suggestion">功能建议</option><option value="news">游戏资讯</option></select></div>
      <textarea id="communityContent" maxlength="10000" rows="5" required placeholder="分享你的想法或游戏经验…"></textarea>
      <div class="community-compose-foot"><span class="muted-note">请遵守社区规则，禁止灌水与刷互动。</span><button class="primary" type="submit">发布帖子</button></div>
      <p id="communityPostMessage" class="profile-message" role="status"></p>
    </form>`:`<div class="panel community-login"><strong>登录后参与社区</strong><p>游客可以浏览帖子，登录后才能发布、点赞和评论。</p><button class="primary" id="communityLogin">登录 / 注册</button></div>`}
    <div class="community-toolbar"><h3 id="communityFeedTitle">最新帖子</h3><div class="community-toolbar-actions">${signed?'<button class="ghost" id="followingFeedBtn">关注动态</button>':""}<button class="ghost" id="communityRefresh">刷新</button></div></div>
    <div id="communityFeed"><div class="profile-loading">正在加载社区内容…</div></div>
  </section>`;
  $("#communityLogin")?.addEventListener("click",openAuth);
  $("#communityRefresh").onclick=communityPage;
  $("#followingFeedBtn")?.addEventListener("click",()=>loadCommunityFeed(true));
  $("#communityPostForm")?.addEventListener("submit",async e=>{
    e.preventDefault();const btn=e.currentTarget.querySelector("button[type=submit]"),msg=$("#communityPostMessage");
    btn.disabled=true;msg.classList.remove("error");msg.textContent="正在发布…";
    try{
      const title=$("#communityTitle").value.trim(),content=$("#communityContent").value.trim();
      if(!title||!content)throw new Error("请填写标题和正文。");
      const {error}=await supabase.from("community_posts").insert({
        author_id:activeSession.user.id,title,content,category:$("#communityCategory").value,status:"normal"
      });
      if(error)throw error;
      toast("帖子发布成功");await communityPage();
    }catch(err){msg.classList.add("error");msg.textContent=err.message||"发布失败。";btn.disabled=false}
  });
  await loadCommunityFeed();
}
async function loadCommunityFeed(followOnly=false){
  const feed=$("#communityFeed");if(!feed)return;
  try{
    let followedIds=null;
    if(followOnly){
      if(!activeSession){openAuth();return}
      const {data:following,error:followingError}=await supabase.rpc("qy_get_my_following_ids");
      if(followingError)throw followingError;
      followedIds=Array.isArray(following)?following:[];
      $("#communityFeedTitle").textContent="关注动态";
      $("#followingFeedBtn").textContent="查看全部帖子";
      $("#followingFeedBtn").onclick=()=>loadCommunityFeed(false);
    }else{
      $("#communityFeedTitle").textContent="最新帖子";
      const b=$("#followingFeedBtn");if(b){b.textContent="关注动态";b.onclick=()=>loadCommunityFeed(true)}
    }
    let query=supabase.from("community_posts")
      .select("id,author_id,game_id,category,title,content,status,is_locked,created_at,view_count,like_count")
      .order("created_at",{ascending:false}).limit(100);
    if(followOnly){
      if(!followedIds.length){feed.innerHTML='<div class="panel empty">你还没有关注任何玩家。进入玩家主页关注感兴趣的玩家吧。</div>';return}
      query=query.in("author_id",followedIds);
    }
    const {data:posts,error}=await query;
    if(error)throw error;
    if(!posts?.length){feed.innerHTML=followOnly?'<div class="panel empty">你关注的玩家暂时还没有发布帖子。</div>':'<div class="panel empty">还没有帖子，来发布第一篇吧。</div>';return}
    const ids=[...new Set(posts.map(p=>p.author_id))];
    const [{data:profiles,error:pe},{data:likes,error:le},{data:comments,error:ce},{data:playerCards,error:playerError}]=await Promise.all([
      supabase.from("qy_profiles").select("id,display_name,role").in("id",ids),
      supabase.from("community_likes").select("post_id,user_id").in("post_id",posts.map(p=>p.id)),
      supabase.from("community_comments").select("post_id").in("post_id",posts.map(p=>p.id)),
      supabase.rpc("qy_get_public_player_cards",{p_user_ids:ids})
    ]);
    if(pe)throw pe;if(le)throw le;if(ce)throw ce;if(playerError)throw playerError;
    const names=new Map((profiles||[]).map(x=>[x.id,x]));
    const cards=new Map((Array.isArray(playerCards)?playerCards:[]).map(x=>[x.user_id,x]));
    const likeCounts=new Map(),commentCounts=new Map(),mine=new Set();
    (likes||[]).forEach(x=>{likeCounts.set(x.post_id,(likeCounts.get(x.post_id)||0)+1);if(activeSession&&x.user_id===activeSession.user.id)mine.add(x.post_id)});
    (comments||[]).forEach(x=>commentCounts.set(x.post_id,(commentCounts.get(x.post_id)||0)+1));
    feed.innerHTML=posts.map(p=>{
      const author=names.get(p.author_id),own=activeSession&&p.author_id===activeSession.user.id;
      return `<article class="panel community-post">
        <div class="community-post-meta"><span><a class="player-name-link" href="#player/${p.author_id}">${safe(author?.display_name||"青衣玩家")}</a>${author?.role==="admin"?' · 管理员':""}${cards.get(p.author_id)?.level?`<span class="mini-player-rank">Lv.${Number(cards.get(p.author_id).level)} ${safe(cards.get(p.author_id).level_title||"")}</span>`:""}${cards.get(p.author_id)?.featured_icon?`<span class="mini-featured-badge">${safe(cards.get(p.author_id).featured_icon)} ${safe(cards.get(p.author_id).featured_title)}</span>`:""}</span><span>${safe(new Date(p.created_at).toLocaleString("zh-CN"))}</span>${p.is_locked?'<span class="pill">已锁定</span>':""}</div>
        <a class="community-post-title" href="#community-post/${p.id}">${safe(p.title)}</a>
        <p>${safe((p.content||"").slice(0,220))}${(p.content||"").length>220?"…":""}</p>
        <div class="community-post-meta"><span>${safe(({bug:"问题反馈",suggestion:"功能建议",discussion:"综合讨论",guide:"游戏攻略",news:"游戏资讯"}[p.category]||p.category||"综合讨论"))}</span><span>浏览 ${Number(p.view_count)||0}</span><span>点赞 ${likeCounts.get(p.id)||0}</span><span>评论 ${commentCounts.get(p.id)||0}</span></div>
        <div class="community-post-actions">
          ${activeSession&&!p.is_locked?`<button class="ghost" data-post-like="${p.id}">${mine.has(p.id)?"取消点赞":"点赞"}</button>`:""}
          <a class="ghost" href="#community-post/${p.id}">查看讨论 →</a>
          ${own&&!p.is_locked?`<button class="ghost" data-post-edit="${p.id}">编辑</button>`:""}
          ${own?`<button class="ghost danger-text" data-post-delete="${p.id}">删除</button>`:""}
        </div>
      </article>`;
    }).join("");
    feed.querySelectorAll("[data-post-like]").forEach(b=>b.onclick=()=>togglePostLike(Number(b.dataset.postLike)));
    feed.querySelectorAll("[data-post-delete]").forEach(b=>b.onclick=()=>deletePost(Number(b.dataset.postDelete)));
    feed.querySelectorAll("[data-post-edit]").forEach(b=>b.onclick=()=>editPost(Number(b.dataset.postEdit)));
  }catch(err){feed.innerHTML=`<div class="panel empty"><h3>社区内容加载失败</h3><p>${safe(err.message||"请检查数据库权限与 RLS。")}</p></div>`}
}
async function togglePostLike(postId){
  if(!activeSession){openAuth();return}
  try{
    const {data:existing,error}=await supabase.from("community_likes").select("id").eq("post_id",postId).eq("user_id",activeSession.user.id).maybeSingle();
    if(error)throw error;
    const result=existing
      ?await supabase.from("community_likes").delete().eq("id",existing.id)
      :await supabase.from("community_likes").insert({post_id:postId,user_id:activeSession.user.id});
    if(result.error)throw result.error;
    await loadCommunityFeed();
  }catch(err){toast(err.message||"点赞操作失败")}
}
async function deletePost(postId){
  if(!confirm("确定删除这篇帖子吗？"))return;
  try{const {error}=await supabase.from("community_posts").delete().eq("id",postId);if(error)throw error;toast("帖子已删除");await loadCommunityFeed()}
  catch(err){toast(err.message||"删除失败")}
}
async function editPost(postId){
  const {data:p,error}=await supabase.from("community_posts").select("title,content,category").eq("id",postId).single();
  if(error){toast(error.message);return}
  const title=prompt("修改帖子标题",p.title);if(title===null)return;
  const content=prompt("修改帖子正文",p.content);if(content===null)return;
  try{const {error:e}=await supabase.from("community_posts").update({title:title.trim(),content:content.trim()}).eq("id",postId);if(e)throw e;toast("帖子已更新");await loadCommunityFeed()}
  catch(err){toast(err.message||"更新失败")}
}
async function communityPostPage(postId){
  if(!authReady()){app.innerHTML='<div class="panel empty">社区服务尚未配置。</div>';return}
  app.innerHTML='<div class="profile-loading">正在加载帖子…</div>';
  try{
    const {data:p,error}=await supabase.from("community_posts").select("*").eq("id",postId).single();if(error)throw error;
    const [{data:author},{data:comments,error:ce},{data:likes,error:le}]=await Promise.all([
      supabase.from("qy_profiles").select("display_name,role").eq("id",p.author_id).maybeSingle(),
      supabase.from("community_comments").select("id,post_id,author_id,content,parent_comment_id,created_at").eq("post_id",postId).order("created_at",{ascending:true}),
      supabase.from("community_likes").select("user_id").eq("post_id",postId)
    ]);
    if(ce)throw ce;if(le)throw le;
    const commentIds=(comments||[]).map(c=>c.id);
    const {data:commentLikes,error:cle}=commentIds.length?await supabase.from("community_comment_likes").select("id,comment_id,user_id").in("comment_id",commentIds):{data:[],error:null};
    if(cle)throw cle;
    const authorIds=[...new Set((comments||[]).map(c=>c.author_id))];
    const {data:commentAuthors,error:ae}=authorIds.length?await supabase.from("qy_profiles").select("id,display_name,role").in("id",authorIds):{data:[],error:null};
    if(ae)throw ae;
    const nm=new Map((commentAuthors||[]).map(x=>[x.id,x]));
    const allPlayerIds=[...new Set([p.author_id,...authorIds])];
    const {data:publicCards,error:publicCardsError}=await supabase.rpc("qy_get_public_player_cards",{p_user_ids:allPlayerIds});
    if(publicCardsError)throw publicCardsError;
    const playerCardMap=new Map((Array.isArray(publicCards)?publicCards:[]).map(x=>[x.user_id,x]));
    const postAuthorCard=playerCardMap.get(p.author_id);
    const likeCount=likes?.length||0,liked=!!activeSession&&likes?.some(x=>x.user_id===activeSession.user.id);
    const own=!!activeSession&&p.author_id===activeSession.user.id;
    const locked=!!p.is_locked;
    app.innerHTML=`<button class="ghost" onclick="location.hash='community/forum'">← 返回社区</button>
      <article class="panel community-post-detail"><div class="community-post-meta"><span><a class="player-name-link" href="#player/${p.author_id}">${safe(author?.display_name||"青衣玩家")}</a>${postAuthorCard?.level?`<span class="mini-player-rank">Lv.${Number(postAuthorCard.level)} ${safe(postAuthorCard.level_title||"")}</span>`:""}${postAuthorCard?.featured_icon?`<span class="mini-featured-badge">${safe(postAuthorCard.featured_icon)} ${safe(postAuthorCard.featured_title)}</span>`:""}</span><span>${safe(new Date(p.created_at).toLocaleString("zh-CN"))}</span>${locked?'<span class="pill">已锁定</span>':""}</div>
      <h1>${safe(p.title)}</h1><p class="community-post-category">${safe(({bug:"问题反馈",suggestion:"功能建议",discussion:"综合讨论",guide:"游戏攻略",news:"游戏资讯"}[p.category]||p.category||"综合讨论"))}</p><div class="community-post-content">${safe(p.content).replace(/\n/g,"<br>")}</div>
      <div class="community-post-actions"><span>浏览 ${Number(p.view_count)||0}</span><span>点赞 ${likeCount}</span>${activeSession&&!locked?`<button class="ghost" id="detailLike">${liked?"取消点赞":"点赞"}</button>`:""}${own&&!locked?`<button class="ghost" id="detailEdit">编辑帖子</button>`:""}${own?`<button class="ghost danger-text" id="detailDelete">删除帖子</button>`:""}</div></article>
      <section class="community-comments"><h2>评论（${comments?.length||0}）</h2>
      ${activeSession&&!locked?`<form id="commentForm" class="panel community-compose"><textarea id="commentContent" rows="3" maxlength="3000" required placeholder="写下你的评论…"></textarea><button class="primary" type="submit">发表评论</button><p id="commentMessage" class="profile-message"></p></form>`:locked?'<div class="panel empty">帖子已锁定，暂时不能继续评论或回复。</div>': '<div class="panel empty">登录后即可发表评论。</div>'}
      <div class="community-comment-list">${(comments||[]).map(c=>{const ca=nm.get(c.author_id);return `<article class="community-comment"><div class="community-post-meta"><strong><a class="player-name-link" href="#player/${c.author_id}">${safe(ca?.display_name||"青衣玩家")}</a>${playerCardMap.get(c.author_id)?.level?`<span class="mini-player-rank">Lv.${Number(playerCardMap.get(c.author_id).level)} ${safe(playerCardMap.get(c.author_id).level_title||"")}</span>`:""}${playerCardMap.get(c.author_id)?.featured_icon?`<span class="mini-featured-badge">${safe(playerCardMap.get(c.author_id).featured_icon)} ${safe(playerCardMap.get(c.author_id).featured_title)}</span>`:""}</strong><span>${safe(new Date(c.created_at).toLocaleString("zh-CN"))}</span></div><p>${safe(c.content).replace(/\n/g,"<br>")}</p>${c.parent_comment_id?'<small>回复评论</small>':""}${activeSession&&!locked?`<button class="ghost" data-comment-like="${c.id}">${(commentLikes||[]).some(x=>x.comment_id===c.id&&x.user_id===activeSession.user.id)?"取消赞":"点赞"} · ${(commentLikes||[]).filter(x=>x.comment_id===c.id).length}</button><button class="ghost" data-reply="${c.id}">回复</button>`:""}${activeSession&&c.author_id===activeSession.user.id&&!locked?`<button class="ghost" data-comment-edit="${c.id}">编辑</button><button class="ghost" data-comment-delete="${c.id}">删除</button>`:""}</article>`}).join("")||'<div class="panel empty">还没有评论。</div>'}</div></section>`;
    $("#detailLike")?.addEventListener("click",async()=>{try{const {data:x,error:e}=await supabase.from("community_likes").select("id").eq("post_id",postId).eq("user_id",activeSession.user.id).maybeSingle();if(e)throw e;const q=x?await supabase.from("community_likes").delete().eq("id",x.id):await supabase.from("community_likes").insert({post_id:postId,user_id:activeSession.user.id});if(q.error)throw q.error;await communityPostPage(postId)}catch(err){toast(err.message)}});
    $("#detailEdit")?.addEventListener("click",()=>editPost(postId).then(()=>communityPostPage(postId)));
    $("#detailDelete")?.addEventListener("click",async()=>{if(confirm("确定删除帖子吗？")){const {error:e}=await supabase.from("community_posts").delete().eq("id",postId);if(e)toast(e.message);else location.hash="community/forum"}});
    $("#commentForm")?.addEventListener("submit",async e=>{e.preventDefault();const msg=$("#commentMessage");try{const content=$("#commentContent").value.trim();if(!content)throw Error("评论内容不能为空。");const {error:e}=await supabase.from("community_comments").insert({post_id:postId,author_id:activeSession.user.id,content});if(e)throw e;await communityPostPage(postId)}catch(err){msg.textContent=err.message}});
    document.querySelectorAll("[data-reply]").forEach(b=>b.onclick=async()=>{const content=prompt("回复内容");if(!content?.trim())return;const {error:e}=await supabase.from("community_comments").insert({post_id:postId,author_id:activeSession.user.id,parent_comment_id:Number(b.dataset.reply),content:content.trim()});if(e)toast(e.message);else await communityPostPage(postId)});
    document.querySelectorAll("[data-comment-like]").forEach(b=>b.onclick=async()=>{try{const cid=Number(b.dataset.commentLike);const {data:x,error:e}=await supabase.from("community_comment_likes").select("id").eq("comment_id",cid).eq("user_id",activeSession.user.id).maybeSingle();if(e)throw e;const q=x?await supabase.from("community_comment_likes").delete().eq("id",x.id):await supabase.from("community_comment_likes").insert({comment_id:cid,user_id:activeSession.user.id});if(q.error)throw q.error;await communityPostPage(postId)}catch(err){toast(err.message||"评论点赞失败")}});
    document.querySelectorAll("[data-comment-edit]").forEach(b=>b.onclick=async()=>{const cid=Number(b.dataset.commentEdit);const old=comments.find(x=>x.id===cid);const content=prompt("修改评论",old?.content||"");if(content===null)return;const {error:e}=await supabase.from("community_comments").update({content:content.trim()}).eq("id",cid);if(e)toast(e.message);else await communityPostPage(postId)});
    document.querySelectorAll("[data-comment-delete]").forEach(b=>b.onclick=async()=>{if(!confirm("确定删除这条评论吗？"))return;const {error:e}=await supabase.from("community_comments").delete().eq("id",Number(b.dataset.commentDelete));if(e)toast(e.message);else await communityPostPage(postId)});
  }catch(err){app.innerHTML=`<div class="panel empty"><h3>帖子加载失败</h3><p>${safe(err.message||"请稍后重试")}</p><a href="#community/forum">返回社区</a></div>`}
}

function route(){
  stopHomeTimers();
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
      (key==="community"&&["community","community-post"].includes(activePage))||
      (key==="announcements"&&["announcements","new-game-announcement"].includes(activePage))||
      (key==="games"&&["games","game","game-content","game-announcement"].includes(activePage));
    link.classList.toggle("active",active);
    if(active)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");
  });
  if(page==="admin")adminPage(id||"overview");
  else if(page==="profile")profilePage();
  else if(page==="achievements")achievementsPage();
  else if(page==="player"&&id)publicPlayerPage(id);
  else if(page==="player-followers"&&id)playerFollowListPage(id,"followers");
  else if(page==="player-following"&&id)playerFollowListPage(id,"following");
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
  else if(page==="support")supportPage();
  else if(page==="notifications")notificationsPage();
  else if(page==="community"&&id==="forum")communityPage();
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
function updateAuthUI(){
  const loginButton=$("#loginBtn");
  if(loginButton){loginButton.textContent=activeSession?"退出登录":"登录 / 注册";loginButton.title=activeSession?(activeSession.user?.email||"已登录"):"登录或注册";}
  const fallback=$("#headerAvatarFallback"),image=$("#headerAvatarImage");
  const uid=activeSession?.user?.id||null;
  if(!uid){
    headerProfileUserId=null;
    if($("#adminMenuLink"))$("#adminMenuLink").hidden=true;
    if(image){image.hidden=true;image.removeAttribute("src");}
    if(fallback){fallback.hidden=false;fallback.textContent="青";}
    return;
  }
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
  signOut().then(()=>{activeSession=null;updateAuthUI();toast("已退出登录");})
    .catch(err=>toast(err.message||"退出失败，请稍后重试"));
}
function showAuthMessage(message,isError=false){authMessage.textContent=message;authMessage.classList.toggle("error",isError)}
function setAuthMode(mode){
  authMode=mode;
  document.querySelectorAll("[data-auth-mode]").forEach(b=>b.classList.toggle("active",b.dataset.authMode===mode));
  $("#displayNameWrap").hidden=mode!=="signup";
  $("#authPassword").autocomplete=mode==="signup"?"new-password":"current-password";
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
    if(!authReady())throw new Error("账号系统尚未启用：请先配置 src/supabase-config.js 中的 Supabase URL 和 anon/public key。");
    if(authMode==="signup"){
      const displayName=$("#authDisplayName").value.trim();
      if(!displayName)throw new Error("请填写玩家昵称。");
      const result=await signUpWithEmail(email,password,displayName);
      if(result.session){activeSession=result.session;updateAuthUI();showAuthMessage("注册成功，账号已登录。");}
      else showAuthMessage("注册申请已提交！请检查邮箱并点击验证链接，验证完成后再登录。");
    }else{
      const result=await signInWithEmail(email,password);
      activeSession=result.session;updateAuthUI();showAuthMessage("登录成功！");setTimeout(closeAuth,900);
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
if(authReady()){
  getSession().then(s=>{activeSession=s;updateAuthUI()}).catch(()=>{});
  onAuthStateChange((_event,session)=>{activeSession=session;updateAuthUI()});
}
updateAuthUI();

window.addEventListener("hashchange",route);
fetch("./data/data.json").then(r=>{if(!r.ok)throw Error("数据加载失败");return r.json()}).then(async localData=>{data=await loadContentFromSupabase(localData);route()}).catch(err=>{app.innerHTML=`<div class="panel empty">网站数据加载失败：${safe(err.message)}</div>`});
