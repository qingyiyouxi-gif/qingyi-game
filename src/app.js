import { supabase, authReady, signUpWithEmail, signInWithEmail, sendPasswordReset, signOut, getSession, onAuthStateChange } from "./auth.js";

const $ = (s, root=document) => root.querySelector(s);
const app = $("#app");
let data, currentGame = null;
const safe = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dateKey = () => new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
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
function home(){const games=data.games||[],today=games.filter(g=>g.newGameDate===dateKey()),best=games.filter(g=>g.isBest).slice(0,4),latest=games.flatMap(g=>(g.redeemCodes||[]).map(c=>({...c,game:g}))).slice(0,5),pinned=(data.announcements||[]).find(a=>a.pinned),ann=(data.announcements||[]).slice(0,3);
app.innerHTML=`<div class="hero"><div><div class="eyebrow">WELCOME TO QINGYI GAMES</div><h1>发现好游戏<br>掌握第一手资讯</h1><p>游戏资讯、开服时间、福利兑换码与玩家交流，一站获取。</p><button class="primary" onclick="location.hash='games'">探索游戏大厅 →</button></div><div class="hero-art">🎮</div></div>
${pinned?`<a class="notice announcement-link" href="#announcements/${(data.announcements||[]).indexOf(pinned)}"><span class="tag">置顶公告</span><strong>${safe(pinned.title)}</strong><small>${safe(pinned.date||"")}</small><span>查看 →</span></a>`:""}
${section("今日上新游戏","仅展示明确标记为今天上架的游戏",today.length?`<div class="game-grid">${today.map(card).join("")}</div>`:`<div class="panel empty">今天暂时没有新上架的游戏</div>`)}
${section("编辑精选","值得关注的热门游戏",`<div class="game-grid">${best.map(card).join("")||'<div class="empty">暂无精选游戏</div>'}</div>`,'<a class="more" href="#games">全部游戏 →</a>')}
<div class="two-col">${section("最新公告","关注游戏活动与官方动态",`<div class="panel">${ann.map(a=>`<div class="list-row"><div><strong>${safe(a.title)}</strong><small>${safe(a.date||"")} · ${safe(a.category||"公告")}</small></div></div>`).join("")||'<div class="empty">暂无公告</div>'}</div>`)}${section("最新兑换码","及时领取游戏福利",`<div class="panel">${latest.map(c=>`<div class="list-row"><div><strong>${safe(c.game.name)}</strong><small>${safe(c.reward||"福利兑换码")}</small></div><button class="code-chip" data-copy="${safe(c.code)}">${safe(c.code)}</button></div>`).join("")||'<div class="empty">暂无兑换码</div>'}</div>`)}</div>
${section("热门游戏","浏览全部游戏与详细资料",`<div class="game-grid">${games.slice(0,8).map(card).join("")}</div>`,'<a class="more" href="#games">进入游戏大厅 →</a>')}
<div class="footer">© ${new Date().getFullYear()} 青衣游戏 · 游戏资讯分享站</div>`}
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
function renderVersionSettings(items){
  if(!Array.isArray(items)||!items.length)return "";
  return detailSection("版本与成长规划",items.map(s=>`<div class="info-block"><h4>${safe(s.title||"阶段说明")}</h4>${s.content?`<p>${safe(s.content)}</p>`:""}${Array.isArray(s.items)&&s.items.length?`<ul>${s.items.map(x=>`<li>${safe(x)}</li>`).join("")}</ul>`:""}${s.note?`<p class="muted-note">${safe(s.note)}</p>`:""}</div>`).join(""));
}
function renderRechargePackages(packages){
  if(!packages||!Array.isArray(packages.sections))return "";
  return detailSection("充值与礼包",`${packages.intro?`<p class="muted-note">${safe(packages.intro)}</p>`:""}${packages.sections.map(s=>`<div class="info-block"><h4>${safe(s.title||"礼包专区")}</h4>${s.subtitle?`<p class="muted-note">${safe(s.subtitle)}</p>`:""}<div class="package-grid">${(s.items||[]).map(item=>`<div class="package-card"><strong>${safe(item.name||"礼包")}</strong><p>${safe(item.reward||"奖励内容暂未提供")}</p>${item.note?`<small>${safe(item.note)}</small>`:""}</div>`).join("")}</div>${s.note?`<p class="muted-note">${safe(s.note)}</p>`:""}</div>`).join("")}`);
}
function detail(id){
  const g=data.games.find(x=>x.id===id);if(!g){route();return}
  currentGame=g;
  const codes=g.redeemCodes||[],servers=g.serverSchedule||[],anns=g.announcements||[];
  const intro=`<div class="detail-copy">${safe(g.longDescription||g.description||"暂无介绍").replace(/\n/g,"<br>")}</div>
    ${g.notice?`<div class="notice detail-notice">${safe(g.notice)}</div>`:""}
    <div class="game-facts">${[["游戏类型",g.type],["游戏状态",g.statusLabel||g.status],["运营地区",g.region],["游戏平台",Array.isArray(g.platforms)?g.platforms.join("、"):g.platforms],["游戏语言",g.language],["上架时间",g.newGameDate||"暂无资料"]].filter(x=>x[1]).map(x=>`<div><small>${safe(x[0])}</small><strong>${safe(x[1])}</strong></div>`).join("")}</div>
    ${renderVersionSettings(g.versionSettings)}
    ${g.dailyBenefits?detailSection("每日福利",`<p>${safe(g.dailyBenefits)}</p>`):""}
    ${renderRechargePackages(g.rechargePackages)}`;
  const serverHtml=servers.map(s=>`<div class="list-row"><div><strong>${safe(s.server||"新区")}</strong>${s.season?`<small>${safe(s.season)}</small>`:""}</div><span>${safe(s.time||s.opensAt||"时间待公布")}</span></div>`).join("")||'<div class="empty">暂无开服信息</div>';
  const codeHtml=codes.map(x=>`<div class="list-row"><div><strong>${safe(x.code)}</strong><small>${safe(x.reward||"奖励内容暂未提供")} · ${safe(x.expiryLabel||x.expiresAt||"有效期未注明")}</small></div><button class="code-chip" data-copy="${safe(x.code)}">复制</button></div>`).join("")||'<div class="empty">暂无兑换码</div>';
  const newsHtml=anns.map(x=>`<article class="game-news"><div class="announcement-meta"><span class="tag">${safe(x.category||"游戏公告")}</span><span>${safe(x.date||"")}${x.publishTime?` · ${safe(x.publishTime)}`:""}</span></div><h3>${safe(x.title||"游戏公告")}</h3><div>${safe(x.content||"暂无公告内容").replace(/\n/g,"<br>")}</div>${Array.isArray(x.bannerImages)?x.bannerImages.filter(src=>/^images\/[\w./-]+$/.test(src)&&!src.includes("..")).map(src=>`<img src="./${safe(src)}" alt="${safe(x.title||"公告图片")}" loading="lazy">`).join(""):""}</article>`).join("")||'<div class="empty">暂无游戏公告</div>';
  const links=[["游戏下载",g.downloadUrl],["PC游戏下载",g.pcDownloadUrl],["游戏注册",g.registerUrl],["游戏商城",g.shopUrl],["游戏官网/后台",g.adminUrl]].filter(x=>x[1]&&x[1]!=="#");
  app.innerHTML=`<button class="ghost" onclick="history.back()">← 返回</button><article class="detail">
    <div class="detail-head">${img(g)}<div><h1>${safe(g.name)}</h1><div class="type">${safe(g.type||"")} · ${safe(g.statusLabel||g.status||"")}</div><div class="meta"><span>★ ${safe(g.score??"暂无评分")}</span><span>上架时间：${safe(g.newGameDate||"暂无资料")}</span></div></div></div>
    <div class="detail-tabs"><button class="active" data-tab="intro">游戏介绍</button><button data-tab="servers">开服信息 (${servers.length})</button><button data-tab="codes">兑换码 (${codes.length})</button><button data-tab="news">游戏公告 (${anns.length})</button></div>
    <div id="detailContent" class="detail-body">${intro}</div>
    ${links.length?`<div class="game-links">${links.map(([label,url])=>`<a class="more" href="${safe(url)}" target="_blank" rel="noopener noreferrer">${safe(label)} ↗</a>`).join("")}</div>`:""}
  </article>`;
  document.querySelectorAll("[data-tab]").forEach(b=>b.onclick=()=>{
    document.querySelectorAll("[data-tab]").forEach(x=>x.classList.toggle("active",x===b));
    const c=$("#detailContent");
    c.innerHTML=b.dataset.tab==="intro"?intro:b.dataset.tab==="servers"?serverHtml:b.dataset.tab==="codes"?codeHtml:newsHtml;
  });
}
function announcementRelatedGames(a){
  const codes = Array.isArray(a.redeemCodes) ? a.redeemCodes : [];
  return (data.games||[]).filter(g =>
    (codes.length && (g.redeemCodes||[]).some(c=>codes.includes(c.code))) ||
    (a.title||"").includes(g.name)
  );
}
function announcementsPage(){
  const items = (data.announcements||[]).map((a,i)=>({...a,_index:i}));
  app.innerHTML = `${section("公告资讯","全站公告与活动信息，点击公告查看完整内容",
    `<div class="announcement-list">${items.map(a=>`<article class="announcement-card" data-announcement="${a._index}" tabindex="0" role="link">
      <div class="announcement-meta"><span class="tag">${safe(a.category||"公告")}</span><span>${safe(a.date||"")}${a.publishTime?` · ${safe(a.publishTime)}`:""}</span>${a.pinned?'<span class="pin-label">置顶</span>':""}</div>
      <h3>${safe(a.title||"未命名公告")}</h3><p>${safe((a.content||"").slice(0,180))}${(a.content||"").length>180?"…":""}</p><span class="more">阅读公告 →</span>
    </article>`).join("")||'<div class="panel empty">暂无公告</div>'}</div>`)}`
}
function announcementDetail(index){
  const a=(data.announcements||[])[Number(index)];
  if(!a){announcementsPage();return}
  const related=announcementRelatedGames(a);
  const codeItems=related.flatMap(g=>(g.redeemCodes||[]).filter(c=>(a.redeemCodes||[]).includes(c.code)).map(c=>({game:g,code:c})));
  app.innerHTML=`<button class="ghost" onclick="location.hash='announcements'">← 返回公告列表</button>
    <article class="announcement-detail panel">
      <div class="announcement-meta"><span class="tag">${safe(a.category||"公告")}</span><span>${safe(a.date||"")}${a.publishTime?` · ${safe(a.publishTime)}`:""}</span>${a.pinned?'<span class="pin-label">置顶公告</span>':""}</div>
      <h1>${safe(a.title||"未命名公告")}</h1>
      <div class="announcement-content">${safe(a.content||"暂无公告内容").replace(/\n/g,"<br>")}</div>
      ${a.bannerImages?.length?`<div class="announcement-banners">${a.bannerImages.map(src=>/^images\/[\w./-]+$/.test(src)&&!src.includes("..")?`<img src="./${safe(src)}" alt="${safe(a.title||"公告图片")}" loading="lazy">`:"").join("")}</div>`:""}
      ${codeItems.length?`<section class="related-codes"><h2>本公告相关兑换码</h2><p>兑换码资料直接读取对应游戏详情页，避免重复维护。</p>${codeItems.map(({game,code})=>`<div class="list-row"><div><strong>${safe(game.name)} · ${safe(code.code)}</strong><small>${safe(code.reward||"奖励内容暂未提供")} · ${safe(code.expiryLabel||code.expiresAt||"有效期未注明")}</small></div><button class="code-chip" data-copy="${safe(code.code)}">复制</button></div>`).join("")}<a class="more" href="#game/${safe(related[0].id)}">查看游戏详情 →</a></section>`:""}
      ${related.length?`<div class="related-games"><h2>相关游戏</h2>${related.map(g=>`<a class="related-game" href="#game/${safe(g.id)}">${safe(g.name)} →</a>`).join("")}</div>`:""}
    </article>`;
}

async function profilePage(){
  if(!activeSession){
    app.innerHTML=`<div class="panel empty"><h2>请先登录</h2><p>登录后即可查看个人资料。</p><button class="primary" id="profileLogin">登录 / 注册</button></div>`;
    $("#profileLogin").onclick=openAuth;
    return;
  }
  app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>个人中心</h2><p>查看你的等级、经验、青衣积分与账号资料</p></div></div><div class="panel profile-panel"><div class="profile-loading">正在读取玩家资料与成长数据…</div></div></section>`;
  const panel=$(".profile-panel");
  try{
    const uid=activeSession.user.id;
    const [{data:profile,error:profileError},{data:stats,error:statsError},{data:pointRows,error:pointError},{data:xpRows,error:xpError},{data:featuredBadge,error:featuredError}]=await Promise.all([
      supabase.from("qy_profiles").select("id,display_name,role,is_banned,created_at,avatar_url").eq("id",uid).single(),
      supabase.from("qy_player_stats").select("level,experience,points,lifetime_points_earned").eq("user_id",uid).single(),
      supabase.from("qy_point_transactions").select("amount,balance_after,transaction_type,description,created_at").eq("user_id",uid).order("created_at",{ascending:false}).limit(10),
      supabase.from("qy_experience_transactions").select("amount,source_type,description,created_at").eq("user_id",uid).order("created_at",{ascending:false}).limit(10),
      supabase.rpc("qy_get_my_featured_achievement")
    ]);
    if(profileError)throw profileError;
    if(statsError)throw statsError;
    if(pointError)throw pointError;
    if(xpError)throw xpError;
    if(featuredError)throw featuredError;
    const featured=featuredBadge||null;
    const joined=profile.created_at?new Date(profile.created_at).toLocaleDateString("zh-CN"):"暂无资料";
    const level=Math.max(1,Number(stats.level)||1);
    const exp=Math.max(0,Number(stats.experience)||0);
    const need=level*100;
    const progress=Math.min(100,Math.floor(exp/need*100));
    const levelTitle=level>=50?"青衣宗师":level>=30?"一代名侠":level>=20?"江湖高手":level>=10?"青衣侠客":level>=5?"江湖新秀":"初入江湖";
    const nextTitle=level>=50?"已达到当前最高称号":level>=30?"青衣宗师":level>=20?"一代名侠":level>=10?"江湖高手":level>=5?"青衣侠客":"江湖新秀";
    const fmtDate=value=>value?new Date(value).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"}):"";
    const pointHtml=pointRows.map(x=>`<div class="list-row"><div><strong>${safe(x.description||x.transaction_type||"积分变动")}</strong><small>${safe(fmtDate(x.created_at))} · 变动后余额 ${Number(x.balance_after)||0}</small></div><span class="${Number(x.amount)>=0?"ledger-positive":"ledger-negative"}">${Number(x.amount)>0?"+":""}${Number(x.amount)} 积分</span></div>`).join("")||'<div class="empty">暂时没有积分流水</div>';
    const xpHtml=xpRows.map(x=>`<div class="list-row"><div><strong>${safe(x.description||x.source_type||"经验获得")}</strong><small>${safe(fmtDate(x.created_at))}</small></div><span class="ledger-positive">+${Number(x.amount)||0} EXP</span></div>`).join("")||'<div class="empty">暂时没有经验流水</div>';
    panel.innerHTML=`<div class="profile-head"><div class="profile-avatar">${profile.avatar_url?`<img src="${safe(profile.avatar_url)}" alt="用户头像">`:"♙"}</div><div><h3>${safe(profile.display_name||"青衣玩家")}</h3><p>${safe(activeSession.user.email||"")}</p><span class="pill">${profile.role==="admin"?"管理员":"普通玩家"}</span>${featured?`<span class="featured-badge">${safe(featured.icon)} ${safe(featured.title)} · 展示徽章</span>`:""}</div></div>
    <section class="player-growth">
      <div class="player-level-row"><div><small>当前等级</small><strong class="player-level">Lv.${level}</strong><span class="player-rank-title">${levelTitle}</span></div><div class="player-exp-total"><strong>${exp} / ${need} EXP</strong><small>距离 Lv.${level+1} 还差 ${Math.max(0,need-exp)} EXP</small></div></div>
      <div class="player-rank-hint">${level>=50?"恭喜！你已达到当前最高称号。":`下一称号：${nextTitle} · 继续参与签到与社区互动，积累经验提升等级。`}</div>
      <div class="player-exp-track" role="progressbar" aria-label="升级进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><span style="width:${progress}%"></span></div>
      <div class="player-exp-caption">${progress}% 升级进度 · 每升一级所需经验为当前等级 × 100</div>
      <div class="player-currency-grid"><div><small>青衣积分</small><strong>${Number(stats.points)||0}</strong></div><div><small>累计获得积分</small><strong>${Number(stats.lifetime_points_earned)||0}</strong></div></div>
    </section>
    <form id="profileForm" class="profile-form"><label>玩家昵称<input id="profileName" maxlength="24" required value="${safe(profile.display_name||"")}" placeholder="请输入昵称"></label><label>注册时间<input value="${safe(joined)}" disabled></label><label>账号状态<input value="${profile.is_banned?"已封禁":"正常"}" disabled></label><button class="primary" type="submit">保存昵称</button><p class="profile-message" id="profileMessage" role="status"></p></form>
    <div class="profile-note">邮箱地址与账号权限由系统管理，不能在此页面自行修改。</div>
    <div class="profile-shortcuts"><a class="more" href="#checkin">每日签到与奖励 →</a><a class="more" href="#achievements">我的成就 →</a><a class="more" href="#messages">我的私信 →</a><a class="more" href="#community">玩家社区 →</a></div>
    <section class="profile-ledger"><div class="ledger-heading"><h3>最近经验记录</h3><span>最近 10 条</span></div>${xpHtml}</section>
    <section class="profile-ledger"><div class="ledger-heading"><h3>最近积分记录</h3><span>最近 10 条</span></div>${pointHtml}</section>`;
    $("#profileForm").addEventListener("submit",async e=>{
      e.preventDefault();
      const name=$("#profileName").value.trim(),msg=$("#profileMessage"),btn=e.currentTarget.querySelector("button");
      if(!name){msg.textContent="昵称不能为空。";msg.classList.add("error");return}
      btn.disabled=true;msg.textContent="正在保存…";msg.classList.remove("error");
      try{
        const {error:updateError}=await supabase.from("qy_profiles").update({display_name:name}).eq("id",uid);
        if(updateError)throw updateError;
        msg.textContent="昵称已保存。";
        const heading=panel.querySelector(".profile-head h3");if(heading)heading.textContent=name;
      }catch(err){msg.textContent=err.message||"保存失败，请稍后重试。";msg.classList.add("error")}
      finally{btn.disabled=false}
    });
  }catch(err){
    panel.innerHTML=`<div class="empty"><h3>暂时无法读取个人中心数据</h3><p>${safe(err.message||"请稍后重试。")}</p><p>请确认 qy_player_stats、qy_point_transactions 与 qy_experience_transactions 已部署，并允许玩家读取自己的记录。</p></div>`;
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
  app.innerHTML=`<section class="profile-page"><div class="section-head"><div><h2>玩家资料</h2><p>公开玩家资料</p></div></div><div class="panel public-player-panel"><div class="profile-loading">正在加载玩家资料…</div></div></section>`;
  const panel=$(".public-player-panel");
  try{
    const {data,error}=await supabase.rpc("qy_get_public_player_profile",{p_user_id:userId});
    if(error)throw error;
    if(!data)throw new Error("找不到该玩家，或该资料暂不可用。");
    const level=Math.max(1,Number(data.level)||1);
    const achievements=Array.isArray(data.achievements)?data.achievements:[];
    const levelTitle=level>=50?"青衣宗师":level>=30?"一代名侠":level>=20?"江湖高手":level>=10?"青衣侠客":level>=5?"江湖新秀":"初入江湖";
    // Follow metadata must never prevent the public profile itself from rendering.
    // If the follow RPC is temporarily unavailable, keep the profile visible and
    // show a neutral zero-count state; follow actions will still report real errors.
    let followInfo={follower_count:0,following_count:0,is_following:false};
    const {data:followData,error:followError}=await supabase.rpc("qy_get_player_follow_info",{p_target_user_id:userId});
    if(!followError&&followData){
      followInfo={
        follower_count:Number(followData.follower_count)||0,
        following_count:Number(followData.following_count)||0,
        is_following:followData.is_following===true
      };
    }else if(followError){
      console.warn("Player follow info unavailable:",followError.message);
    }
    const isSelf=!!activeSession&&activeSession.user.id===userId;
    panel.innerHTML=`<div class="profile-head"><div class="profile-avatar">${data.avatar_url?`<img src="${safe(data.avatar_url)}" alt="用户头像">`:"♙"}</div><div><h3>${safe(data.display_name||"青衣玩家")}</h3><p>公开玩家资料</p><span class="pill">${data.role==="admin"?"管理员":"普通玩家"}</span></div></div>
      <section class="player-growth"><div class="player-level-row"><div><small>玩家等级</small><strong class="player-level">Lv.${level}</strong><span class="player-rank-title">${levelTitle}</span></div><div class="player-exp-total"><strong>${Number(data.experience)||0} EXP</strong><small>累计经验</small></div></div>
      ${data.featured_icon?`<div class="public-featured-badge"><span>${safe(data.featured_icon)}</span><div><strong>${safe(data.featured_title)}</strong><small>玩家展示徽章</small></div></div>`:"<div class='player-rank-hint'>该玩家暂未设置展示徽章。</div>"}
      <div class="public-follow-row">
        <div class="public-follow-counts">
          <a href="#player-followers/${userId}"><strong>${Number(followInfo.follower_count)||0}</strong><small>粉丝</small></a>
          <a href="#player-following/${userId}"><strong>${Number(followInfo.following_count)||0}</strong><small>关注</small></a>
        </div>
        ${!isSelf?`<div class="public-player-actions"><button class="${followInfo.is_following?"ghost":"primary"}" id="playerFollowBtn">${followInfo.is_following?"已关注":"＋ 关注"}</button><button class="ghost" id="playerMessageBtn">发私信</button></div>`:""}
      </div>
      <div class="public-player-stats">
        <div><strong>${Number(data.post_count)||0}</strong><small>发布帖子</small></div>
        <div><strong>${Number(data.comment_count)||0}</strong><small>发表评论</small></div>
        <div><strong>${Number(data.received_like_count)||0}</strong><small>获得点赞</small></div>
        <div><strong>${Number(data.checkin_count)||0}</strong><small>签到次数</small></div>
      </div></section>
      <section class="profile-ledger"><div class="ledger-heading"><h3>已解锁成就</h3><span>${achievements.length} 枚徽章</span></div><div class="public-achievement-grid">${achievements.map(a=>`<div class="public-achievement"><span>${safe(a.icon||"🏅")}</span><div><strong>${safe(a.title)}</strong><small>${safe(a.description||"")}</small></div></div>`).join("")||'<div class="empty">该玩家暂未解锁成就。</div>'}</div></section>
      <div class="profile-shortcuts"><a class="more" href="#community">返回玩家社区 →</a></div>`;
    $("#playerFollowBtn")?.addEventListener("click",()=>togglePlayerFollow(userId,followInfo.is_following));
    $("#playerMessageBtn")?.addEventListener("click",()=>{if(!activeSession){openAuth();return}location.hash="messages/"+userId});
  }catch(err){panel.innerHTML=`<div class="empty"><h3>无法读取玩家资料</h3><p>${safe(err.message||"请稍后重试。")}</p><a href="#community">返回社区</a></div>`}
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

async function communityPage(){
  if(!authReady()){
    app.innerHTML=`<div class="panel empty"><h2>玩家社区暂不可用</h2><p>请先完成 Supabase 配置。</p></div>`;return;
  }
  const signed=!!activeSession;
  app.innerHTML=`<section class="community-page">
    <div class="section-head"><div><h2>玩家社区</h2><p>分享游戏心得，与其他玩家交流</p></div></div>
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
    app.innerHTML=`<button class="ghost" onclick="location.hash='community'">← 返回社区</button>
      <article class="panel community-post-detail"><div class="community-post-meta"><span><a class="player-name-link" href="#player/${p.author_id}">${safe(author?.display_name||"青衣玩家")}</a>${postAuthorCard?.level?`<span class="mini-player-rank">Lv.${Number(postAuthorCard.level)} ${safe(postAuthorCard.level_title||"")}</span>`:""}${postAuthorCard?.featured_icon?`<span class="mini-featured-badge">${safe(postAuthorCard.featured_icon)} ${safe(postAuthorCard.featured_title)}</span>`:""}</span><span>${safe(new Date(p.created_at).toLocaleString("zh-CN"))}</span>${locked?'<span class="pill">已锁定</span>':""}</div>
      <h1>${safe(p.title)}</h1><p class="community-post-category">${safe(({bug:"问题反馈",suggestion:"功能建议",discussion:"综合讨论",guide:"游戏攻略",news:"游戏资讯"}[p.category]||p.category||"综合讨论"))}</p><div class="community-post-content">${safe(p.content).replace(/\n/g,"<br>")}</div>
      <div class="community-post-actions"><span>浏览 ${Number(p.view_count)||0}</span><span>点赞 ${likeCount}</span>${activeSession&&!locked?`<button class="ghost" id="detailLike">${liked?"取消点赞":"点赞"}</button>`:""}${own&&!locked?`<button class="ghost" id="detailEdit">编辑帖子</button>`:""}${own?`<button class="ghost danger-text" id="detailDelete">删除帖子</button>`:""}</div></article>
      <section class="community-comments"><h2>评论（${comments?.length||0}）</h2>
      ${activeSession&&!locked?`<form id="commentForm" class="panel community-compose"><textarea id="commentContent" rows="3" maxlength="3000" required placeholder="写下你的评论…"></textarea><button class="primary" type="submit">发表评论</button><p id="commentMessage" class="profile-message"></p></form>`:locked?'<div class="panel empty">帖子已锁定，暂时不能继续评论或回复。</div>': '<div class="panel empty">登录后即可发表评论。</div>'}
      <div class="community-comment-list">${(comments||[]).map(c=>{const ca=nm.get(c.author_id);return `<article class="community-comment"><div class="community-post-meta"><strong><a class="player-name-link" href="#player/${c.author_id}">${safe(ca?.display_name||"青衣玩家")}</a>${playerCardMap.get(c.author_id)?.level?`<span class="mini-player-rank">Lv.${Number(playerCardMap.get(c.author_id).level)} ${safe(playerCardMap.get(c.author_id).level_title||"")}</span>`:""}${playerCardMap.get(c.author_id)?.featured_icon?`<span class="mini-featured-badge">${safe(playerCardMap.get(c.author_id).featured_icon)} ${safe(playerCardMap.get(c.author_id).featured_title)}</span>`:""}</strong><span>${safe(new Date(c.created_at).toLocaleString("zh-CN"))}</span></div><p>${safe(c.content).replace(/\n/g,"<br>")}</p>${c.parent_comment_id?'<small>回复评论</small>':""}${activeSession&&!locked?`<button class="ghost" data-comment-like="${c.id}">${(commentLikes||[]).some(x=>x.comment_id===c.id&&x.user_id===activeSession.user.id)?"取消赞":"点赞"} · ${(commentLikes||[]).filter(x=>x.comment_id===c.id).length}</button><button class="ghost" data-reply="${c.id}">回复</button>`:""}${activeSession&&c.author_id===activeSession.user.id&&!locked?`<button class="ghost" data-comment-edit="${c.id}">编辑</button><button class="ghost" data-comment-delete="${c.id}">删除</button>`:""}</article>`}).join("")||'<div class="panel empty">还没有评论。</div>'}</div></section>`;
    $("#detailLike")?.addEventListener("click",async()=>{try{const {data:x,error:e}=await supabase.from("community_likes").select("id").eq("post_id",postId).eq("user_id",activeSession.user.id).maybeSingle();if(e)throw e;const q=x?await supabase.from("community_likes").delete().eq("id",x.id):await supabase.from("community_likes").insert({post_id:postId,user_id:activeSession.user.id});if(q.error)throw q.error;await communityPostPage(postId)}catch(err){toast(err.message)}});
    $("#detailEdit")?.addEventListener("click",()=>editPost(postId).then(()=>communityPostPage(postId)));
    $("#detailDelete")?.addEventListener("click",async()=>{if(confirm("确定删除帖子吗？")){const {error:e}=await supabase.from("community_posts").delete().eq("id",postId);if(e)toast(e.message);else location.hash="community"}});
    $("#commentForm")?.addEventListener("submit",async e=>{e.preventDefault();const msg=$("#commentMessage");try{const content=$("#commentContent").value.trim();if(!content)throw Error("评论内容不能为空。");const {error:e}=await supabase.from("community_comments").insert({post_id:postId,author_id:activeSession.user.id,content});if(e)throw e;await communityPostPage(postId)}catch(err){msg.textContent=err.message}});
    document.querySelectorAll("[data-reply]").forEach(b=>b.onclick=async()=>{const content=prompt("回复内容");if(!content?.trim())return;const {error:e}=await supabase.from("community_comments").insert({post_id:postId,author_id:activeSession.user.id,parent_comment_id:Number(b.dataset.reply),content:content.trim()});if(e)toast(e.message);else await communityPostPage(postId)});
    document.querySelectorAll("[data-comment-like]").forEach(b=>b.onclick=async()=>{try{const cid=Number(b.dataset.commentLike);const {data:x,error:e}=await supabase.from("community_comment_likes").select("id").eq("comment_id",cid).eq("user_id",activeSession.user.id).maybeSingle();if(e)throw e;const q=x?await supabase.from("community_comment_likes").delete().eq("id",x.id):await supabase.from("community_comment_likes").insert({comment_id:cid,user_id:activeSession.user.id});if(q.error)throw q.error;await communityPostPage(postId)}catch(err){toast(err.message||"评论点赞失败")}});
    document.querySelectorAll("[data-comment-edit]").forEach(b=>b.onclick=async()=>{const cid=Number(b.dataset.commentEdit);const old=comments.find(x=>x.id===cid);const content=prompt("修改评论",old?.content||"");if(content===null)return;const {error:e}=await supabase.from("community_comments").update({content:content.trim()}).eq("id",cid);if(e)toast(e.message);else await communityPostPage(postId)});
    document.querySelectorAll("[data-comment-delete]").forEach(b=>b.onclick=async()=>{if(!confirm("确定删除这条评论吗？"))return;const {error:e}=await supabase.from("community_comments").delete().eq("id",Number(b.dataset.commentDelete));if(e)toast(e.message);else await communityPostPage(postId)});
  }catch(err){app.innerHTML=`<div class="panel empty"><h3>帖子加载失败</h3><p>${safe(err.message||"请稍后重试")}</p><a href="#community">返回社区</a></div>`}
}

function route(){
  const [page,id]=location.hash.slice(1).split("/");
  if(page==="profile")profilePage();
  else if(page==="achievements")achievementsPage();
  else if(page==="player"&&id)publicPlayerPage(id);
  else if(page==="player-followers"&&id)playerFollowListPage(id,"followers");
  else if(page==="player-following"&&id)playerFollowListPage(id,"following");
  else if(page==="messages")messagesPage(id||null);
  else if(page==="checkin")checkinPage();
  else if(page==="games")gamesPage();
  else if(page==="game"&&id)detail(id);
  else if(page==="announcements"&&id!==undefined)announcementDetail(id);
  else if(page==="announcements")announcementsPage();
  else if(page==="community")communityPage();
  else if(page==="community-post"&&id)communityPostPage(Number(id));
  else home();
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
document.addEventListener("keydown",e=>{if((e.key==="Enter"||e.key===" ")&&e.target.matches("[data-announcement]")){e.preventDefault();location.hash="announcements/"+e.target.dataset.announcement}});
document.addEventListener("click",e=>{const announcement=e.target.closest("[data-announcement]");if(announcement){location.hash="announcements/"+announcement.dataset.announcement;return}const game=e.target.closest("[data-game]");if(game){location.hash="game/"+game.dataset.game;return}const copy=e.target.closest("[data-copy]");if(copy){navigator.clipboard?.writeText(copy.dataset.copy).then(()=>toast("兑换码已复制")).catch(()=>toast("复制失败，请手动复制"));}});
function toast(t){const el=$("#toast");el.textContent=t;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),1800)}
let authMode="login", activeSession=null;
const authBackdrop=$("#authBackdrop"), authForm=$("#authForm"), authMessage=$("#authMessage");
function updateAuthUI(){
  const label=activeSession ? "退出登录" : "登录 / 注册";
  $("#loginBtn").textContent=label;
  $("#mobileLogin").innerHTML=activeSession ? '↪<span>退出</span>' : '♙<span>我的</span>';
  $("#loginBtn").title=activeSession ? (activeSession.user?.email||"已登录") : "登录或注册";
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
$("#loginBtn").onclick=$("#mobileLogin").onclick=handleAuthButton;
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
$("#menuBtn").onclick=()=>toast("请使用底部导航切换页面");
window.addEventListener("hashchange",route);
fetch("./data/data.json").then(r=>{if(!r.ok)throw Error("数据加载失败");return r.json()}).then(d=>{data=d;route()}).catch(err=>{app.innerHTML=`<div class="panel empty">网站数据加载失败：${safe(err.message)}</div>`});
