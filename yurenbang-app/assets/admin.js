/* =========================================================
   育人帮 · 运营控制台层（按需加载，2026-11-05 起）
   社区管理后台：概览统计 + 求助管理（下架/恢复/删除）+ 帮忙管理（删除）
                + 举报处理 / 案例管理 / 家教登记 / 资质证照 / 首页栏目 / 系统健康
   加载时机：点「我的 → 管理后台」或分享层「进入管理后台」或打开 #admin→
            由 share.js 的 YRB_CONSOLE.openAdmin() 用 lazy.js 拉起本文件。
   前置：分享层与管理员身份判定在 share.js（第一屏），本层不再重复实现。
   权限：界面入口按管理员身份显示；真正的权限由数据库 RLS（is_admin()）把关，
        普通账号即使误入也只能看到数据，操作会被数据库拒绝。
   依赖：cloud.js（YRB_CLOUD，登录/云数据库）、share.js（身份/复制）；不改 app.js/refine23.js 结构
   ========================================================= */
(function () {
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------- 工具 ---------- */
function db() {
  const c = window.YRB_CLOUD;
  try { return (c && c.enabled() && c.client && c.client.database) || null; } catch (e) { return null; }
}
function me() {
  try { return (window.YRB_CLOUD && YRB_CLOUD.who && YRB_CLOUD.who()) || null; } catch (e) { return null; }
}
/* 管理员判定搬去了 share.js（含问库 is_admin()、按账号缓存、换账号作废）。
   这里统一问 YRB_CONSOLE.isAdmin()：一是单一口径，二是测试里
   `YRB_CONSOLE.isAdmin = () => true` 这种打桩仍然生效。 */
function isAdmin() {
  try { return !!(window.YRB_CONSOLE && YRB_CONSOLE.isAdmin && YRB_CONSOLE.isAdmin()); } catch (e) { return false; }
}
function meLabel() {
  try { return (window.YRB_SHARE && YRB_SHARE.meLabel && YRB_SHARE.meLabel()) || "未登录"; } catch (e) { return "未登录"; }
}
function copyText(t) {
  try { return (window.YRB_SHARE && YRB_SHARE.copyText) ? YRB_SHARE.copyText(t) : Promise.resolve(false); }
  catch (e) { return Promise.resolve(false); }
}
function relTime(iso) {
  const t = new Date(iso).getTime(); if (!t) return "";
  const d = Math.max(0, (Date.now() - t) / 1000);
  if (d < 60) return "刚刚";
  if (d < 3600) return Math.floor(d / 60) + "分钟前";
  if (d < 86400) return Math.floor(d / 3600) + "小时前";
  if (d < 604800) return Math.floor(d / 86400) + "天前";
  try { return new Date(t).toLocaleDateString("zh-CN"); } catch (e) { return ""; }
}
function kindLabel(k) { return { text: "文字", voice: "语音", video: "视频", image: "图片" }[k] || (k || "文字"); }

/* ---------- DOM 注入（一次性） ----------
   只注入后台自己的容器。分享层与引导弹层的 DOM 在 share.js（第一屏就在用）。 */
function ensureShell() {
  const phone = $("#phone"); if (!phone || $("#adLayer")) return;
  phone.insertAdjacentHTML("beforeend", `
  <div id="adLayer">
    <div class="ad-head"><button class="ad-back" id="adBack">‹</button><b>🛠 管理后台</b><button class="ad-refresh" id="adRefresh">刷新</button></div>
    <div class="ad-body" id="adBody"></div>
    <div id="adCaseEdit" hidden></div>
  </div>`);
}

/* ---------- 管理后台：数据 ---------- */
let AD = { posts: [], comments: [], tutors: [], teachers: [], teachersErr: "", cases: [], reports: [], reportsErr: "", users: [], usersErr: "", userQ: "", qrRow: null, licRows: {}, chipsRow: null, chipDraft: null, tab: "content", loading: false, deep: null, deepBusy: false, errs: null };
async function fetchAll() {
  const c = db(); if (!c) throw new Error("云服务未就绪");
  const [p, cm, tj, tt, st, ls, cs, rp, us] = await Promise.all([
    c.from("yb_posts").select("*").order("created_at", { ascending: false }).limit(200),
    c.from("yb_comments").select("*").order("created_at", { ascending: false }).limit(200),
    c.from("yb_tutor_req").select("*").order("created_at", { ascending: false }).limit(300),
    /* 教师登记表 2026-11-07 新增：未建表时只降级提示，不拖挂后台 */
    c.from("yb_tutor_teacher").select("*").order("created_at", { ascending: false }).limit(300),
    c.from("yb_settings").select("key,value").eq("key", "jiaojiao_qr").maybeSingle(),
    c.from("yb_settings").select("key,value"),
    c.from("yb_cases").select("*").order("created_at", { ascending: false }).limit(200),
    /* 举报表 2026-10-28 新增：未建表时只降级提示，不能把整个后台拖挂 */
    c.from("yb_reports").select("*").order("created_at", { ascending: false }).limit(200),
    /* 注册家长（2026-11-13）：只取用户名与注册时间。手机号等敏感字段一律不碰，
       密保答案在独立表（RLS 零 policy），后台也读不到。 */
    c.from("yb_profiles").select("user_name,created_at").order("created_at", { ascending: false }).limit(500)
  ]);
  if (p && p.error) throw p.error;
  if (cm && cm.error) throw cm.error;
  /* 家教表读不到不算致命（老版本无 admin 策略时），只提示 */
  if (tj && tj.error) console.warn("[后台] 家教登记读取失败：", tj.error.message || tj.error);
  if (tt && tt.error) AD.teachersErr = String(tt.error.message || tt.error.code || "读取失败");
  if (st && st.error) console.warn("[后台] 二维码设置读取失败：", st.error.message || st.error);
  if (ls && ls.error) console.warn("[后台] 资质证照读取失败：", ls.error.message || ls.error);
  if (cs && cs.error) console.warn("[后台] 案例读取失败：", cs.error.message || cs.error);
  if (rp && rp.error) console.warn("[后台] 举报读取失败（可能尚未建表）：", rp.error.message || rp.error);
  AD.usersErr = (us && us.error) ? String(us.error.message || us.error.code || "读取失败") : "";
  if (us && us.error) console.warn("[后台] 注册家长读取失败：", us.error.message || us.error);
  AD.posts = (p && p.data) || [];
  AD.comments = (cm && cm.data) || [];
  AD.tutors = (tj && tj.data) || [];
  AD.teachers = (tt && tt.data) || [];
  AD.cases = (cs && cs.data) || [];
  AD.reports = (rp && rp.data) || [];
  AD.users = (us && us.data) || [];
  AD.reportsErr = (rp && rp.error) ? String(rp.error.message || rp.error.code || "读取失败") : "";
  AD.qrRow = (st && st.data) || null;
  AD.licRows = {};
  ((ls && ls.data) || []).forEach(x => {
    if (String(x.key || "").indexOf("license_") === 0) AD.licRows[x.key] = x.value || "";
    if (String(x.key || "") === "home_chips") AD.chipsRow = x;
  });
}
function stats() {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t0 = today.getTime();
  const media = { image: 0, video: 0, voice: 0 };
  AD.posts.forEach(x => (x.media || []).forEach(m => { if (media[m.kind] !== undefined) media[m.kind]++; }));
  AD.comments.forEach(x => (x.media || []).forEach(m => { if (media[m.kind] !== undefined) media[m.kind]++; }));
  const tags = {};
  AD.posts.forEach(x => { const k = x.tag || "未分类"; tags[k] = (tags[k] || 0) + 1; });
  const tagArr = Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 6);
  /* 注册家长：今日 / 近 7 日都按注册时间算（北京时间的自然日，与"求助今日"同口径） */
  const users = AD.users || [];
  const weekAgo = t0 - 6 * 86400000;
  return {
    users: users.length,
    usersToday: users.filter(x => x.created_at && new Date(x.created_at).getTime() >= t0).length,
    usersWeek: users.filter(x => x.created_at && new Date(x.created_at).getTime() >= weekAgo).length,
    posts: AD.posts.length,
    today: AD.posts.filter(x => new Date(x.created_at).getTime() >= t0).length,
    helps: AD.comments.length,
    media, tagArr,
    hidden: AD.posts.filter(x => x.hidden).length
  };
}

/* ---------- 管理后台：页签 ---------- */
const TABS = [["content", "📚 社区内容"], ["users", "👥 注册家长"], ["reports", "🛡 举报处理"], ["cases", "🎬 案例管理"], ["tutor", "🎓 家教登记"], ["license", "📜 资质证照"], ["homechips", "🧩 首页栏目"], ["health", "🩺 系统健康"]];
function tabBarHTML() {
  return `<div class="ad-tabs">${TABS.map(([k, t]) =>
    `<button class="ad-tab ${AD.tab === k ? "on" : ""}" data-adtab="${k}">${t}</button>`).join("")}</div>`;
}

/* ---------- 注册家长页签（2026-11-13） ----------
   站长要能看到「有多少注册家长、今天新增几个、都是谁」。
   只读 yb_profiles 的 user_name + created_at：
   · 手机号不在这个表里（平台只存伪邮箱），本来就没有可泄露的
   · 密保答案在独立表 yb_security（RLS 零 policy），后台也读不到
   今日 / 近 7 日按注册时间算，与「求助今日」同一口径（本地自然日）。 */
function usersTabHTML() {
  const rows = AD.users || [];
  if (AD.usersErr) {
    return `<div class="ad-sec">👥 注册家长</div>
      <div class="ad-gate"><span class="e">⚠️</span>注册名单读取失败：${esc(AD.usersErr)}
      <div class="ad-note" style="margin-top:6px">不影响其它页签；稍后点「刷新」再试。</div></div>`;
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const t0 = today.getTime(), weekAgo = t0 - 6 * 86400000;
  const cnt = (from) => rows.filter(x => x.created_at && new Date(x.created_at).getTime() >= from).length;
  return `
    <div class="ad-cards">
      <div class="ad-card"><b>${rows.length}</b><span>注册家长总数</span></div>
      <div class="ad-card"><b>+${cnt(t0)}</b><span>今日新增</span></div>
      <div class="ad-card"><b>+${cnt(weekAgo)}</b><span>近 7 日新增</span></div>
    </div>
    <div class="ad-sec">👥 注册家长名单 <span class="n" id="adUserN">${rows.length}</span></div>
    <div class="lg-field" style="margin:0 0 10px">
      <input id="adUserQ" maxlength="20" placeholder="按用户名搜索（家长报不出名字时可翻名单）" aria-label="搜索家长用户名" value="${esc(AD.userQ || "")}">
    </div>
    <div id="adUserList">${userListHTML()}</div>
    <div class="ad-note">说明：这里只是注册名单（用户名 + 注册时间），不含手机号与密码。家长忘记密码时：① 让他自己在登录页「忘记密码」答密保找回；② 答不上来的，点这一行「🔑 重置密码」设个临时密码，用微信或电话告诉他。<br>
      名单按注册时间倒序，最多显示最近 500 位。</div>`;
}
/* 搜索过滤只重画名单（不整页重渲染，输入不丢焦点） */
function userListHTML() {
  const q = String(AD.userQ || "").trim().toLowerCase();
  const all = AD.users || [];
  const rows = q ? all.filter(x => String(x.user_name || "").toLowerCase().includes(q)) : all;
  if (!rows.length) return `<div class="ad-empty">${q ? "没有匹配的家长，换个字试试" : "还没有注册家长"}</div>`;
  return rows.map(x => `<div class="ad-item">
      <div class="ad-t">👤 ${esc(x.user_name || "（未设置用户名）")}</div>
      <div class="ad-meta"><span>🕘 注册于 ${relTime(x.created_at)}</span>
      <span>${(x.created_at || "").slice(0, 10)}</span></div>
      ${x.user_name ? `<button class="ad-act" data-ad="resetuser" data-n="${esc(x.user_name)}">🔑 重置密码</button>` : ""}
    </div>`).join("");
}

/* ---------- 举报处理页签（2026-10-28）：原前端只弹窗不落库，此页是真正的受理端 ---------- */
function reportsTabHTML() {
  const rows = AD.reports || [];
  const open = rows.filter(x => x.status === "open");
  const done = rows.filter(x => x.status !== "open");
  const label = (x) => x.target_type === "case" ? "案例" : x.target_type === "comment" ? "帮忙" : "求助";
  const one = (x) => `<div class="ad-item">
      <div class="ad-t">🛡 ${esc(x.reason || "（未填理由）")} · ${esc(String(x.target_title || "（无标题）").slice(0, 40))}</div>
      <div class="ad-meta">
        <span>${esc(x.reporter_name || "家长")}</span>
        <span>${label(x)} #${esc(String(x.target_id || ""))}</span>
        <span>🕘 ${relTime(x.created_at)}</span>
        <span class="ad-tag">${x.status === "open" ? "待处理" : x.status === "handled" ? "已处理" : "不成立"}</span>
      </div>
      ${x.snapshot ? `<div class="ad-note" style="margin:6px 2px;white-space:pre-wrap;max-height:5.4em;overflow:hidden">${esc(String(x.snapshot).slice(0, 300))}</div>` : ""}
      ${x.note ? `<div class="ad-note" style="margin:6px 2px">用户补充：${esc(x.note)}</div>` : ""}
      ${x.status === "open"
        ? `<div class="ad-acts">
             <button class="ad-act warn" data-ad="rpdone" data-id="${esc(String(x.id))}">✅ 已处理</button>
             <button class="ad-act" data-ad="rpreject" data-id="${esc(String(x.id))}">🚫 不成立</button>
           </div>`
        : `<div class="ad-note" style="margin:6px 2px">处理记录：${esc(x.handle_note || "—")}${x.handled_at ? " · " + relTime(x.handled_at) : ""}</div>`}
    </div>`;

  if (!rows.length) {
    return `<div class="ad-sec">🛡 举报处理 <span class="n">0</span></div>
      <div class="ad-empty">${AD.reportsErr
        ? `举报表还没建立：${esc(AD.reportsErr)}<br>恢复云端后执行 db/schema.sql §2.1 即可启用。`
        : "还没有人举报，很好。"}</div>`;
  }
  return `
    <div class="ad-sec">🛡 举报处理 <span class="n">${open.length} 待处理 / ${rows.length} 合计</span></div>
    <div class="ad-note" style="margin:0 2px 8px">处理是<b>打标记，不删行</b>——举报记录永久保留作为审计痕迹。看到举报请先核实内容：属实的到「社区内容」下架或删除。</div>
    ${open.map(one).join("") || `<div class="ad-empty">没有待处理的举报</div>`}
    ${done.length ? `<div class="ad-sec" style="margin-top:14px">已处理 <span class="n">${done.length}</span></div>${done.slice(0, 20).map(one).join("")}` : ""}`;
}

/* ---------- 案例管理页签（2026-10-24）：查看 + 删除 ---------- */
function casesTabHTML() {
  const rows = AD.cases.map(x => {
    const ms = x.media || [];
    const kinds = ms.length
      ? ms.map(m => ({ image: "🖼", img: "🖼", video: "🎬", voice: "🎤", file: "📄", ppt: "📊" }[m.kind] || "📎")).join("")
      : "（无素材）";
    return `<div class="ad-item">
      <div class="ad-t">🎬 ${esc(x.title || "（无标题案例）")}</div>
      <div class="ad-meta">
        <span>${esc(x.owner_name || "家长")}</span>
        <span>${esc(x.type || "img")}</span>
        <span>${kinds}</span>
        <span>🕘 ${relTime(x.created_at)}</span>
        <span class="ad-tag">#${x.id}</span>
      </div>
      <div class="ad-acts">
        <button class="ad-act" data-ad="caseedit" data-id="${x.id}">✏️ 编辑内容</button>
        <button class="ad-act warn" data-ad="casedel" data-id="${x.id}">🗑 删除案例</button>
      </div>
    </div>`;
  }).join("") || `<div class="ad-empty">案例广场还没有内容</div>`;
  return `
    <div class="ad-sec">🎬 案例广场管理 <span class="n">${AD.cases.length}</span></div>
    <div class="ad-note" style="margin:0 2px 8px">「编辑内容」可改<b>标题、正文、图片和排版</b>：正文支持小标题/加粗/居中/居左/列表/分隔线；图片可<b>换图、加图、调顺序、删除</b>（正文里的图会跟着同步，不会错位）。删除整条案例会<b>同时清掉素材文件</b>，不可撤销。普通账号操作会被数据库拒绝（RLS 保护）。</div>
    ${rows}`;
}

/* ---------- 案例二次编辑（2026-11-03） ----------
   需求：后台除删除外，还要能改已发布案例的标题与正文（错别字、补充说明、重排段落）。
   范围：只改 title + content_html。素材（media）不在此处变更——正文里的图片用
         data-yrb-media 序号原样引用，换图请删了重发，避免产生孤儿文件。
   权限：数据库 yb_cases_update_own（作者本人 or is_admin()）；改不动时明确告知。 */
const CE_ALLOW = { P: 1, H3: 1, B: 1, STRONG: 1, U: 1, EM: 1, I: 1, BR: 1, HR: 1, UL: 1, OL: 1, LI: 1 };
let CE = null;   /* 正在编辑的案例：{ id, media } */

/* 保存前的白名单清洗：优先用 casedit 层的实现（同一套规则，避免两处漂移）；
   扩展层万一没加载，用本层这份兜底。图片只保留 data-yrb-media 序号。 */
function ceCleanNode(src, dst) {
  for (let n = src.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.nodeValue)); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName;
    if (tag === "IMG") {
      const k = n.getAttribute && n.getAttribute("data-yrb-media");
      if (k != null) {
        const im = document.createElement("img");
        im.setAttribute("data-yrb-media", String(k)); im.setAttribute("alt", "");
        dst.appendChild(im);
      }
      continue;
    }
    if (!CE_ALLOW[tag]) { ceCleanNode(n, dst); continue; }
    const el = document.createElement(tag);
    const st = (n.getAttribute && n.getAttribute("style")) || "";
    /* 与 casedit.js 的 cleanInto 逐字同规则：对齐只认左/中/右，其余 style 全丢 */
    if (tag === "P" || tag === "H3") {
      const al = /(?:^|;)\s*text-align\s*:\s*(left|center|right)/i.exec(st);
      if (al && al[1].toLowerCase() !== "left") el.style.textAlign = al[1].toLowerCase();
    }
    dst.appendChild(el);
    ceCleanNode(n, el);
  }
}
function ceClean(html) {
  const C = window.YRB_CASED;
  if (C && typeof C.sanitize === "function") {
    try { return C.sanitize(html); } catch (e) {}
  }
  const box = document.createElement("div");
  const src = document.createElement("div");
  src.innerHTML = String(html || "");
  ceCleanNode(src, box);
  return box.innerHTML;
}
/* 载入：先清洗（防库里的脏数据带事件属性），再把图片序号换成签名地址显示。
   保存时再清洗一次，签名地址被去掉、序号保留 —— 闭环，素材不会被动到。 */
function ceHydrate(html, media) {
  const box = document.createElement("div");
  box.innerHTML = ceClean(html || "");
  [...box.querySelectorAll("img[data-yrb-media]")].forEach(im => {
    const k = +im.getAttribute("data-yrb-media");
    const m = (media || [])[k] || {};
    im.setAttribute("alt", "");
    if (m.url) im.setAttribute("src", m.url);
    else im.classList.add("ce-miss");
  });
  return box.innerHTML;
}

/* ---------- 案例素材管理（2026-11-07） ----------
   数据契约：正文里的 <img data-yrb-media="k"> 引用 media[k]，k 是数组下标。
   所以增删 / 换序必须同步重排正文序号，否则图会错位甚至整张消失：
     · 换图    → 只替换 media[k]，序号不动（正文自动换成新图，最省事也最安全）
     · 删除    → 正文删掉 k 这一张，大于 k 的序号整体减 1
     · 前/后移 → 两张交换，正文里对应的两个序号随之互换
   只改 media 不改正文是不行的：用户端按序号取图，错一位就是「图跑到别人段落里」。 */
let CE_FIG_BUSY = false;
let CE_SWAP_K = -1;          /* 「🔄 换图」正在替换第几张 */

function ceFigBusy(on) {
  CE_FIG_BUSY = !!on;
  const bar = $("#ceFigBar");
  if (bar) bar.classList.toggle("busy", !!on);
  const sv = $("#ceSave2");
  if (sv) sv.disabled = !!on;
}

function ceRenderFigs() {
  const box = $("#ceFigs");
  if (!box || !CE) return;
  const list = CE.media || [];
  if (!list.length) {
    box.innerHTML = `<div class="ad-ce-noimg">还没有图片。点下面「➕ 添加图片」上传，图片会自动加到正文末尾。</div>`;
    return;
  }
  box.innerHTML = list.map((m, i) => {
    const src = m.thumbUrl || m.url || "";
    const pic = src ? `<img src="${esc(src)}" alt="" loading="lazy">` : `<span class="ad-ce-nopv">无预览</span>`;
    return `
    <div class="ad-ce-fig">
      <div class="ad-ce-figimg">${pic}</div>
      <div class="ad-ce-figno">第 ${i + 1} 张</div>
      <div class="ad-ce-figops">
        <button type="button" class="ad-ce-figb" data-figact="up" data-i="${i}"${i === 0 ? " disabled" : ""} title="往前挪一位">⬆</button>
        <button type="button" class="ad-ce-figb" data-figact="down" data-i="${i}"${i === list.length - 1 ? " disabled" : ""} title="往后挪一位">⬇</button>
        <button type="button" class="ad-ce-figb" data-figact="swap" data-i="${i}" title="换成另一张图">🔄</button>
        <button type="button" class="ad-ce-figb del" data-figact="del" data-i="${i}" title="删除这张">🗑</button>
      </div>
    </div>`;
  }).join("");
}

/* 正文序号重排：fn(旧序号) 返回新序号，返回 -1 表示把这张删掉 */
function ceRemap(fn) {
  const pa = $("#cePaper2");
  if (!pa) return;
  const list = pa.querySelectorAll("img[data-yrb-media]");
  for (let i = 0; i < list.length; i++) {
    const im = list[i];
    const k = parseInt(im.getAttribute("data-yrb-media"), 10);
    if (isNaN(k)) continue;
    const nk = fn(k);
    if (nk < 0) { if (im.parentNode) im.parentNode.removeChild(im); }
    else im.setAttribute("data-yrb-media", String(nk));
  }
}
/* 换图后把正文里引用第 k 张的地方换成新地址（序号没变，只是地址变了） */
function ceRefreshImg(k) {
  const pa = $("#cePaper2");
  if (!pa || !CE) return;
  const m = (CE.media || [])[k] || {};
  const list = pa.querySelectorAll('img[data-yrb-media="' + k + '"]');
  for (let i = 0; i < list.length; i++) {
    const im = list[i];
    if (m.url) { im.setAttribute("src", m.url); im.classList.remove("ce-miss"); }
    else { im.removeAttribute("src"); im.classList.add("ce-miss"); }
  }
}

/* 上传前压到 1600px：手机原图 3–8MB，后台多在 4G 下操作，直传极易超时；
   1600px/q0.82 单张约 200–400KB，放大看细节仍够。makeThumb 不放大，小图原样保留。 */
async function ceUpload(files, mode, k) {
  const C = window.YRB_CLOUD;
  if (!CE) return;
  if (!(C && C.uploadCaseImages)) { toast && toast("云服务还没就绪，请等几秒再试"); return; }
  if (CE_FIG_BUSY) { toast && toast("上一张还在上传，请稍等一下"); return; }
  const picked = [];
  const want = mode === "add" ? 9 : 1;          /* 换图 / 插图一次一张，添加可多选 */
  for (let i = 0; i < files.length && picked.length < want; i++) {
    const f = files[i];
    if (f && /^image\//i.test(f.type || "")) picked.push(f);
  }
  if (!picked.length) { toast && toast("请选择图片文件"); return; }
  ceFigBusy(true);
  try {
    const items = [];
    for (let i = 0; i < picked.length; i++) {
      const f = picked[i];
      let blob = f;
      try {
        const small = await C.makeThumb(f, 1600, 0.82);
        if (small) blob = small;
      } catch (e) { /* 压缩失败就传原图，不让它阻断 */ }
      items.push({ blob: blob, kind: "img", name: f.name || "" });
    }
    const r = await C.uploadCaseImages(items);
    if (!r || !r.ok) {
      toast && toast((r && r.message) || "上传失败，请检查网络后重试");
      if (r && r.reason === "auth" && C.openLogin) setTimeout(() => { try { C.openLogin(); } catch (e) {} }, 500);
      return;
    }
    const added = r.media || [];
    if (!added.length) { toast && toast("上传没有返回结果，请重试"); return; }
    if (mode === "swap") {
      if (!CE.media[k]) return;
      CE.media[k] = Object.assign({}, added[0], { kind: CE.media[k].kind || "img" });
      ceRefreshImg(k);
      toast && toast("已换图 ✅ 正文里这张会自动更新，记得点保存");
    } else {
      const start = CE.media.length;
      for (let i = 0; i < added.length; i++) CE.media.push(added[i]);
      const pa = $("#cePaper2");
      if (pa) {
        for (let i = 0; i < added.length; i++) {
          const im = document.createElement("img");
          im.setAttribute("data-yrb-media", String(start + i));
          im.setAttribute("alt", "");
          if (added[i].url) im.setAttribute("src", added[i].url);
          pa.appendChild(im);
        }
      }
      toast && toast("已添加 " + added.length + " 张，放在正文末尾");
    }
    ceRenderFigs();
  } catch (e) {
    toast && toast("上传失败：" + ((e && e.message) || "请稍后重试"));
  } finally {
    ceFigBusy(false);
  }
}

/* 素材操作：前移 / 后移 / 换图 / 删除 */
function ceFigAct(act, k) {
  if (!CE || !CE.media[k]) return;
  const n = CE.media.length;
  if (act === "up" && k > 0) {
    const t = CE.media[k - 1]; CE.media[k - 1] = CE.media[k]; CE.media[k] = t;
    ceRemap(i => (i === k ? k - 1 : (i === k - 1 ? k : i)));
    ceRenderFigs();
    toast && toast("已前移，正文里的图片跟着换位了");
  } else if (act === "down" && k < n - 1) {
    const t = CE.media[k + 1]; CE.media[k + 1] = CE.media[k]; CE.media[k] = t;
    ceRemap(i => (i === k ? k + 1 : (i === k + 1 ? k : i)));
    ceRenderFigs();
    toast && toast("已后移，正文里的图片跟着换位了");
  } else if (act === "del") {
    if (!confirm("删除第 " + (k + 1) + " 张图片？正文里这张也会一起去掉，保存后生效。")) return;
    CE.media.splice(k, 1);
    ceRemap(i => (i === k ? -1 : (i > k ? i - 1 : i)));
    ceRenderFigs();
    toast && toast("已删除，后面的图片序号已自动接上");
  } else if (act === "swap") {
    CE_SWAP_K = k;
    const inp = $("#ceFileSwap");
    if (inp) { try { inp.value = ""; } catch (e) {} inp.click(); }
  }
}

async function openCaseEdit(id) {
  const x = AD.cases.find(t => String(t.id) === String(id));
  if (!x) { toast && toast("这条案例不在当前列表里，点右上角刷新后再试"); return; }
  const host = $("#adCaseEdit"); if (!host) return;
  const C = window.YRB_CLOUD || {};
  host.hidden = false;
  host.innerHTML = `<div class="ad-ce-loading">正在打开案例…</div>`;
  /* 后台读的是原始行，media 里只有 path：先批量签一次地址，
     否则正文里的图在面板里全是灰块（这也是过去「后台看不到图」的原因） */
  let media = [];
  try {
    media = (typeof C.signMedia === "function") ? await C.signMedia(x.media || []) : (x.media || []);
  } catch (e) { media = x.media || []; }
  CE = { id: x.id, media: media || [], type: x.type || "img" };
  CE_SWAP_K = -1;
  host.innerHTML = `
    <div class="ad-ce-head">
      <button class="ad-back" data-ceact="close">‹</button>
      <b>✏️ 编辑案例</b>
      <span class="ad-ce-id">#${esc(String(x.id))}</span>
    </div>
    <div class="ad-ce-body">
      <div class="ad-ce-lab">标题</div>
      <input id="ceTitle2" class="ad-ce-title" maxlength="80" placeholder="案例标题">

      <div class="ad-ce-lab">图片 <span class="ad-ce-hint" id="ceFigHint"></span></div>
      <div class="ad-ce-figs" id="ceFigs"></div>
      <div class="ad-ce-figbar" id="ceFigBar">
        <button type="button" class="ad-ce-b main" data-ceact="addimg">➕ 添加图片</button>
        <span class="ad-ce-figbusy">正在上传…</span>
      </div>
      <div class="ad-ce-tip2">换图只替换画面、位置不变；上移/下移/删除会自动同步正文里的图片顺序。</div>

      <div class="ad-ce-lab">正文 <span class="ad-ce-hint">先选中文字，再点按钮</span></div>
      <div class="ad-ce-bar">
        <button type="button" class="ad-ce-b" data-ceact="h3">小标题</button>
        <button type="button" class="ad-ce-b" data-ceact="body">正文</button>
        <button type="button" class="ad-ce-b" data-ceact="bold"><b>B</b> 加粗</button>
      </div>
      <div class="ad-ce-bar">
        <button type="button" class="ad-ce-b" data-ceact="center">居中</button>
        <button type="button" class="ad-ce-b" data-ceact="left">居左</button>
        <button type="button" class="ad-ce-b" data-ceact="ul">• 列表</button>
        <button type="button" class="ad-ce-b" data-ceact="hr">— 分隔线</button>
      </div>
      <div id="cePaper2" class="ad-ce-paper" contenteditable="true" data-ph="在这里改正文…"></div>
      <div class="ad-ce-tip" id="ceTip2">改完点右下角「保存修改」，用户端立即生效。想把图挪到段落中间：选中图片剪切，点目标位置粘贴。</div>
    </div>
    <div class="ad-ce-foot">
      <button type="button" class="ad-act ghost" data-ceact="close">取消</button>
      <button type="button" class="ad-act" id="ceSave2" data-ceact="save">💾 保存修改</button>
    </div>
    <input type="file" id="ceFileAdd" accept="image/*" multiple hidden>
    <input type="file" id="ceFileSwap" accept="image/*" hidden>`;
  const ti = $("#ceTitle2"), pa = $("#cePaper2");
  if (ti) ti.value = x.title || "";
  if (pa) pa.innerHTML = ceHydrate(x.content_html || "", CE.media);
  ceRenderFigs();
  const hint = $("#ceFigHint");
  if (hint) hint.textContent = CE.media.length ? ("共 " + CE.media.length + " 张 · 正文按序号对位") : "还没有图片";

  /* 添加图片（可多选，追加到正文末尾） */
  const fAdd = $("#ceFileAdd");
  if (fAdd) fAdd.addEventListener("change", e => {
    const fs = (e.target && e.target.files) || [];
    if (fs.length) ceUpload(fs, "add", -1);
  });
  /* 换图（单张，替换指定序号） */
  const fSwap = $("#ceFileSwap");
  if (fSwap) fSwap.addEventListener("change", e => {
    const fs = (e.target && e.target.files) || [];
    const k = CE_SWAP_K;
    if (fs.length && k >= 0) ceUpload(fs, "swap", k);
  });

  /* 粘贴：外链图一律拦下（后台不重传外部图片，保存时也会被清洗掉），
     但「本站正文里的图片节点」必须放行 —— 把图从一个段落挪到另一个段落靠它 */
  if (pa) pa.addEventListener("paste", e => {
    const cd = e.clipboardData; if (!cd) return;
    const html = cd.getData("text/html") || "";
    if (/data-yrb-media/i.test(html)) return;
    const hasFile = cd.files && cd.files.length;
    const hasImg = /<img/i.test(html);
    if (!hasFile && !hasImg) return;
    e.preventDefault();
    const t = cd.getData("text/plain") || "";
    try { document.execCommand("insertText", false, t); } catch (e2) {}
    toast && toast("外来的图片不能直接粘进来：请用上方「➕ 添加图片」上传");
  });

  /* 工具栏按钮按下时不抢焦点：contenteditable 一失焦选区就没了，
     加粗 / 居中会落在错误的位置甚至整段。用 onmousedown 覆盖式绑定，
     避免反复打开面板叠加监听（addEventListener 在重建后的 host 上会累积）。 */
  const CE_CMD_ACTS = { h3: 1, body: 1, bold: 1, center: 1, left: 1, ul: 1, hr: 1 };
  host.onmousedown = e => {
    const b = (e.target && e.target.closest) ? e.target.closest("[data-ceact]") : null;
    if (b && CE_CMD_ACTS[b.dataset.ceact]) e.preventDefault();
  };
  try { host.scrollTop = 0; } catch (e) {}
}
function closeCaseEdit() {
  const host = $("#adCaseEdit");
  if (host) { host.hidden = true; host.innerHTML = ""; }   /* 清空才能释放签名图片 */
  CE = null;
}
function ceCmd(cmd) {
  const pa = $("#cePaper2"); if (!pa) return;
  try { pa.focus(); } catch (e) {}
  try {
    if (cmd === "bold") document.execCommand("bold", false, null);
    else if (cmd === "center") document.execCommand("justifyCenter", false, null);
    else if (cmd === "left") document.execCommand("justifyLeft", false, null);
    else if (cmd === "h3") document.execCommand("formatBlock", false, "H3");
    else if (cmd === "body") document.execCommand("formatBlock", false, "P");
    else if (cmd === "ul") document.execCommand("insertUnorderedList", false, null);
    else if (cmd === "hr") document.execCommand("insertHorizontalRule", false, null);
  } catch (e) {}
  try { pa.focus(); } catch (e) {}
}
async function saveCaseEdit() {
  if (!CE) return;
  const ti = $("#ceTitle2"), pa = $("#cePaper2"), btn = $("#ceSave2");
  const title = String((ti && ti.value) || "").replace(/\s+/g, " ").trim();
  if (!title) { toast && toast("标题不能为空"); return; }
  if (title.length > 80) { toast && toast("标题最多 80 个字"); return; }
  const chars = ((pa && pa.textContent) || "").replace(/\s+/g, "").length;
  const imgs = pa ? pa.querySelectorAll("img").length : 0;
  if (!chars && !imgs) { toast && toast("正文是空的，写点内容再保存"); return; }
  /* 越界序号会在用户端变成破图（渲染端按 media 取地址，取不到就整张撤掉）。
     这里先纠掉，保证入库的正文与 media 严格对齐 —— 宁可少一张图，不留坏数据。 */
  if (pa) {
    const list = pa.querySelectorAll("img[data-yrb-media]");
    for (let i = list.length - 1; i >= 0; i--) {
      const k = parseInt(list[i].getAttribute("data-yrb-media"), 10);
      if (!(k >= 0 && k < (CE.media || []).length)) {
        if (list[i].parentNode) list[i].parentNode.removeChild(list[i]);
      }
    }
  }
  const html = ceClean(pa ? pa.innerHTML : "");
  const C = window.YRB_CLOUD;
  if (!(C && C.updateCase)) { toast && toast("云层还没就绪，请等几秒再试"); return; }
  if (btn) { btn.disabled = true; btn.textContent = "保存中…"; }
  const id = CE.id;
  try {
    /* media 一起提交：url / thumbUrl 是临时签名地址，cloud.updateCase 只抄
       kind|path|dur|name|thumb 五个字段，地址不会写进库（否则一小时后全站破图） */
    const r = await C.updateCase(id, { title: title, content_html: html, media: CE.media || [] });
    if (!r || !r.ok) {
      const m = (r && r.reason === "denied")
        ? "没有修改权限：只有管理员或案例作者本人能改"
        : ((r && r.message) || "保存失败，请检查网络后重试");
      toast && toast(m);
      if (r && r.reason === "auth" && C.openLogin) setTimeout(() => { try { C.openLogin(); } catch (e) {} }, 500);
      return;
    }
    const row = AD.cases.find(t => String(t.id) === String(id));
    if (row) {
      row.title = title;
      row.content_html = html;
      /* 本地缓存同步成库里那份（只留持久字段），刷新前再点开也不会看到旧图 */
      row.media = (CE.media || []).map(m => ({
        kind: m.kind || "img", path: m.path, dur: m.dur || "", name: m.name || "",
        ...(m.thumb ? { thumb: m.thumb } : {})
      }));
    }
    toast && toast("案例已更新 ✅ 用户端已生效");
    closeCaseEdit();
    render();
  } catch (e) {
    toast && toast("保存失败：" + ((e && e.message) || "请稍后重试"));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "💾 保存修改"; }
  }
}

/* ---------- 家教登记页签 ---------- */
function tutorCardHTML(x) {
  const rows = [
    ["称呼", x.name], ["微信号/手机号", x.contact], ["居住小区", x.community],
    ["年级", x.grade], ["科目", [x.subjects, x.other_subject].filter(Boolean).join("、其他：" + x.other_subject).replace("、其他：", x.other_subject ? "、其他：" : "")],
    ["频次", x.freq], ["老师类型", x.teacher_types], ["线上", x.online], ["目标", x.goals]
  ].filter(([, v]) => v);
  return `<div class="ad-item jj-ad-item">
    <div class="ad-t">🎓 ${esc(x.grade || "年级未填")} · ${esc(x.subjects || "")}</div>
    <div class="ad-meta">
      <span>${esc(x.owner_name || "家长")}</span>
      <span>🕘 ${relTime(x.created_at)}</span>
      <span class="ad-tag">#${x.id}</span>
    </div>
    <div class="jj-ad-rows">${rows.map(([k, v]) => `<div><b>${esc(k)}</b><span>${esc(v)}</span></div>`).join("")}</div>
    <div class="ad-acts">
      <button class="ad-act" data-ad="jjcopy" data-id="${x.id}">📋 复制联系方式</button>
      <button class="ad-act warn" data-ad="jjdel" data-id="${x.id}">🗑 删除登记</button>
    </div>
  </div>`;
}
/* ---------- 教师信息登记（棕黄表格的落库数据） ---------- */
function teacherCardHTML(x) {
  const rows = [
    ["姓名", x.name], ["性别", x.gender], ["年龄", x.age ? x.age + " 岁" : ""],
    ["年级科目", x.grade_subject], ["空闲时间", x.free_time],
    ["服务类型", x.serve_type], ["类型", x.job_type],
    ["电话", x.phone], ["方便的位置", x.area]
  ].filter(([, v]) => v);
  return `<div class="ad-item jj-ad-item">
    <div class="ad-t">👩‍🏫 ${esc(x.name || "未填姓名")} · ${esc(x.grade_subject || "")}</div>
    <div class="ad-meta">
      <span>${esc(x.owner_name || "老师")}</span>
      <span>🕘 ${relTime(x.created_at)}</span>
      <span class="ad-tag">#${x.id}</span>
      ${x.job_type ? `<span class="ad-tag">${esc(x.job_type)}</span>` : ""}
    </div>
    <div class="jj-ad-rows">${rows.map(([k, v]) => `<div><b>${esc(k)}</b><span>${esc(String(v))}</span></div>`).join("")}</div>
    <div class="ad-acts">
      <button class="ad-act" data-ad="jtcopy" data-id="${x.id}">📋 复制教师资料</button>
      <button class="ad-act warn" data-ad="jtdel" data-id="${x.id}">🗑 删除登记</button>
    </div>
  </div>`;
}
function tutorTabHTML() {
  const list = AD.tutors.map(tutorCardHTML).join("") || `<div class="ad-empty">还没有家教登记</div>`;
  const tList = AD.teachersErr
    ? `<div class="ad-empty">教师登记表还没建好（${esc(AD.teachersErr)}）</div>`
    : (AD.teachers.map(teacherCardHTML).join("") || `<div class="ad-empty">还没有教师登记</div>`);
  const cur = (AD.qrRow && AD.qrRow.value) || "assets/jiaojiao-qr.png";
  const isCustom = !!(AD.qrRow && AD.qrRow.value);
  return `
    <div class="ad-sec">🎓 家教需求登记 <span class="n">${AD.tutors.length}</span></div>
    <div class="ad-note" style="margin:0 2px 8px">家长的联系方式<b>只有管理员能看到</b>（数据库只放行管理员读取）；「复制联系方式」会进剪贴板，方便直接加微信。</div>
    ${list}
    <div class="ad-sec">👩‍🏫 教师信息登记 <span class="n">${AD.teachers.length}</span></div>
    <div class="ad-note" style="margin:0 2px 8px">来自家教页的<b>棕黄登记表</b>（老师自填）。同样只有管理员能看；「复制教师资料」会把整份资料排成一段文字，方便转发给家长。</div>
    ${tList}
    <div class="ad-sec">💬 扫码卡二维码 <span class="n">${isCustom ? "自定义" : "默认"}</span></div>
    <div class="jj-ad-qr">
      <img id="adQrImg" src="${esc(cur)}" alt="当前二维码">
      <div class="jj-ad-qr-d">
        <div class="t">家教页底部「扫码咨询」卡</div>
        <div class="d">${isCustom ? "当前为你在后台上传的二维码" : "当前为默认二维码（指向育人帮.cn 首页）"}。上传你的个人微信群二维码后，所有访客看到的扫码卡立即更换（下次进入生效，已在页面上的人刷新后生效）。</div>
        <input type="file" id="adQrFile" accept="image/*" hidden>
        <div class="acts">
          <button class="ad-act" id="adQrUp">📤 上传 / 更换二维码</button>
          ${isCustom ? `<button class="ad-act warn" id="adQrReset">↩️ 恢复默认</button>` : ""}
        </div>
      </div>
    </div>`;
}

/* ---------- 资质证照页签 ---------- */
const LIC_DEFS = [
  ["license_business", "🏢", "营业执照", "运营主体工商登记"],
  ["license_icp", "🌐", "ICP 备案", "网站备案信息"],
  ["license_edi", "📡", "EDI 许可证", "在线数据处理与交易处理"],
  ["license_culture", "🎭", "网络文化经营许可证", "网络文化产品经营"],
  ["license_copyright", "©️", "软件著作权", "平台软件著作权登记"]
];
function licSrc(key) { return (AD.licRows && AD.licRows[key]) || ""; }
function licenseTabHTML() {
  const cards = LIC_DEFS.map(([key, ic, name, desc]) => {
    const src = licSrc(key);
    return `<div class="ad-item lic-ad" data-key="${key}">
      <div class="ad-t">${ic} ${esc(name)}</div>
      <div class="ad-meta"><span>${esc(desc)}</span><span class="ad-tag">${src ? "已上传" : "未上传"}</span></div>
      <div class="lic-ad-thumb">${src
        ? `<img src="${esc(src)}" alt="${esc(name)}">`
        : `<span class="lic-ad-empty">尚未上传，用户端显示「待上传」</span>`}</div>
      <input type="file" id="adLicFile_${key}" data-licfile="${key}" accept="image/*" hidden>
      <div class="ad-acts">
        <button class="ad-act" data-licup="${key}">📤 ${src ? "更换" : "上传"}</button>
        ${src ? `<button class="ad-act warn" data-licdel="${key}">🗑 清除</button>` : ""}
      </div>
    </div>`;
  }).join("");
  return `
    <div class="ad-sec">📜 资质证照公示 <span class="n">${LIC_DEFS.length}</span></div>
    <div class="ad-note" style="margin:0 2px 8px">上传后<b>立即对访客生效</b>（设置 →「资质证照」可查看）。图片会压缩到长边 1400px 内，建议上传清晰的扫描件或照片。</div>
    ${cards}
    <div class="ad-note">证照属于公示信息，请确认无误再上传；清除后用户端该条目显示「待上传」。</div>`;
}

/* ---------- 首页栏目页签（2026-10-23） ---------- */
/* 与 chips.js / app.js 的能力清单保持一致 */
const CHIP_CORE = [
  ["foryou", "📌", "推荐", "默认栏目，不可移除"],
  ["hot", "🔥", "爆火", "按点赞排序的热门求助"],
  ["cases", "🎬", "案例", "案例广场精选"]
  /* 成长录已从可选栏目撤下（2026-10-30）：无数据源、永远空态，等记录功能上线再恢复 */
];
const CHIP_EXTRA = [
  ["名师课堂", "🧑‍🏫"], ["心理树洞", "🌳"], ["爱心集市", "🎁"], ["亲子地图", "🗺️"], ["公益图谱", "❤️"]
];
const CHIPS_DEFAULT = { funcs: ["foryou", "cases"], extra: [] };
function chipsCurrent() {
  /* 优先云端行 → 本层缓存 → 默认 */
  try {
    const raw = AD.chipsRow && AD.chipsRow.value;
    if (raw) return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (e) {}
  try {
    if (window.YRB_CHIPS) return YRB_CHIPS.get();
  } catch (e2) {}
  return CHIPS_DEFAULT;
}
function ensureChipDraft() {
  if (!AD.chipDraft) {
    const c = chipsCurrent();
    AD.chipDraft = {
      funcs: (c.funcs || []).slice(),
      extra: (c.extra || []).slice()
    };
  }
  return AD.chipDraft;
}
function chipsTabHTML() {
  const d = ensureChipDraft();
  const coreRows = CHIP_CORE.map(([k, ic, name, desc]) => {
    const on = d.funcs.indexOf(k) >= 0;
    const fixed = k === "foryou";
    return `<div class="ad-item chip-ad">
      <div class="ad-t">${ic} ${esc(name)} ${fixed ? `<span class="ad-tag">必选</span>` : ""}</div>
      <div class="ad-meta"><span>${esc(desc)}</span></div>
      <div class="ad-acts">
        ${fixed
          ? `<button class="ad-act" disabled style="opacity:.5">✅ 显示中</button>`
          : `<button class="ad-act ${on ? "" : "warn"}" data-chipup="funcs:${k}">${on ? "✅ 显示中（点击隐藏）" : "🚫 已隐藏（点击显示）"}</button>`}
      </div>
    </div>`;
  }).join("");
  const extraRows = CHIP_EXTRA.map(([name, ic]) => {
    const on = d.extra.indexOf(name) >= 0;
    return `<div class="ad-item chip-ad">
      <div class="ad-t">${ic} ${esc(name)}</div>
      <div class="ad-meta"><span>拓展模块（预留升级架构）</span></div>
      <div class="ad-acts">
        <button class="ad-act ${on ? "" : "warn"}" data-chipup="extra:${esc(name)}">${on ? "✅ 已开放（点击关闭）" : "🚫 未开放（点击开放）"}</button>
      </div>
    </div>`;
  }).join("");
  return `
    <div class="ad-sec">🧩 首页功能栏目</div>
    <div class="ad-note" style="margin:0 2px 8px">控制<b>所有访客</b>首页顶部的功能按钮。推荐为固定栏目；保存后新访客立即生效，已在页面上的用户刷新后生效。</div>
    ${coreRows}
    <div class="ad-sec">✨ 拓展模块（用户端「＋」面板可选）</div>
    <div class="ad-note" style="margin:0 2px 8px">开放的模块会出现在首页拓展区，用户也可在首页「＋」面板中自行添加；未开放的模块用户端不显示。</div>
    ${extraRows}
    <div class="ad-acts" style="padding:10px 2px">
      <button class="ad-btn" id="adChipsSave">💾 保存栏目配置</button>
      <button class="ad-act warn" id="adChipsReset">♻️ 恢复默认（推荐 + 案例）</button>
    </div>`;
}
/* ---------- 🩺 系统健康（免疫系统仪表盘） ----------
   为什么放在后台：以前"某个功能悄悄没了"只能靠用户反馈才发现。
   这里把 health.js 的探针结果、自愈记录、构建号直接摊开，管理员随时可自查。 */
const HEALTH_NAMES = {
  app: ["应用骨架", "核心"], cloud: ["云服务与登录", "核心"],
  refine23: ["发布与详情", "重要"], access: ["长辈模式与个人页", "重要"],
  jiaojiao: ["家教栏目", "重要"], food: ["美食答谢", "重要"],
  gate: ["登录门槛", "重要"], chips: ["首页栏目配置", "重要"],
  capture: ["素材采集", "增强"], reward: ["激励与玫瑰", "增强"],
  pptview: ["案例 PPT 浏览", "增强"], admin: ["管理后台", "增强"],
  adminguard: ["后台密码门", "增强"], license: ["资质证照", "增强"],
  profile: ["个人资料编辑", "增强"], rose: ["玫瑰答谢", "增强"],
  account: ["账号中心", "增强"], protect: ["内容保护", "增强"],
  mediafull: ["媒体全屏", "增强"], cover: ["案例封面", "增强"],
  guard: ["错误监控上报", "增强"]
};
const HEALTH_EVTS = {
  boot: "启动", state: "状态", heal: "补载", recovered: "恢复", giveup: "放弃重试",
  "res-error": "资源失败", "js-error": "脚本报错", promise: "异步报错",
  sweep: "巡检", rebuild: "重建骨架", mute: "稍后提醒", manual: "手动修复"
};

function healthTabHTML() {
  const H = window.YRB_HEALTH;
  const U = window.YRB_UPGRADE;
  const build = (U && U.build) || document.documentElement.dataset.yrbBuild || "未知";
  const pkg = (U && U.pkgBuild) || "";
  const st = H ? H.status() : { total: 0, ok: 0, bad: [], detail: {}, healthy: false };
  const raw = H ? H.log() : [];
  const logs = raw.slice(-12).reverse();

  const rows = Object.keys(HEALTH_NAMES).map(k => {
    const d = st.detail[k] || { state: "fail", severity: "minor" };
    const ok = d.state === "ok";
    const healing = d.state === "healing";
    const color = ok ? "#1FA47F" : healing ? "#E9A23B" : "#E8404C";
    const label = ok ? "正常" : healing ? "修复中" : "未就绪";
    return `<div class="hl-row">
      <span class="hl-dot" style="background:${color}"></span>
      <span class="hl-n">${HEALTH_NAMES[k][0]}</span>
      <span class="hl-s" style="color:${color}">${label}</span>
      <span class="hl-lv">${HEALTH_NAMES[k][1]}</span>
    </div>`;
  }).join("");

  const logRows = logs.length ? logs.map(x => {
    const t = new Date(x.t);
    const hh = ("0" + t.getHours()).slice(-2) + ":" + ("0" + t.getMinutes()).slice(-2);
    return `<div class="hl-log">
      <span class="hl-lt">${hh}</span>
      <b>${HEALTH_EVTS[x.evt] || x.evt}</b>
      <span class="hl-lm">${x.layer ? esc(x.layer) + " · " : ""}${esc(x.msg)}</span>
    </div>`;
  }).join("") : `<div class="ad-empty">暂无异常记录，系统运行平稳 ✅</div>`;

  return `
    <div class="hl-hero ${st.healthy ? "ok" : "bad"}">
      <div class="hl-big">${st.ok}<span>/${st.total}</span></div>
      <div class="hl-cap">${st.healthy ? "全部功能运行正常" : "有 " + st.bad.length + " 项正在自动修复"}</div>
      <div class="hl-meta">构建号 ${esc(build || "未知")}${pkg && pkg !== build ? " · ⚠️ 资源包 " + esc(pkg) : ""}</div>
    </div>
    <div class="ad-acts" style="padding:10px 2px">
      <button class="ad-btn" data-heal="check">🔄 立即体检并修复</button>
      <button class="ad-btn" data-heal="deep">${AD.deepBusy ? "⏳ 深度体检中…" : "☁️ 云端深度体检"}</button>
      <button class="ad-act" data-heal="copyreport">📋 复制体检报告</button>
      <button class="ad-act warn" data-heal="clearerrs">🧹 清理旧错误日志</button>
      <button class="ad-act warn" data-heal="clear">清空记录</button>
    </div>
    <div id="adDeep">${AD.deep ? deepHTML(AD.deep) : `<div class="ad-note">☁️ 云端深度体检：检查云数据库表结构 / RLS 防线 / 数据规模 / 边缘安全头，并拉取用户端真实错误日志。建议每周做一次。</div>`}</div>
    <div class="ad-sec">📮 用户端真实错误 <span class="n">${AD.errs ? AD.errs.length : ""}</span></div>
    <div id="adErrs">${AD.errs ? errsHTML(AD.errs) : `<div class="ad-note">点「☁️ 云端深度体检」后自动拉取最近 20 条用户端上报的错误（用户手机上的脚本报错会自动送到这里）。</div>`}</div>
    <div class="ad-sec">🧩 功能层状态</div>
    <div class="hl-grid">${rows}</div>
    <div class="ad-sec">🩹 最近自愈记录 <span class="n">${raw.length}</span></div>
    <div class="hl-logs">${logRows}</div>
    <div class="ad-note">系统每 90 秒自检一次，页面回到前台也会自检。发现某层缺失会按依赖顺序
      自动补载（最多 4 轮）；补不回来会在页面顶部明确提示，不会让功能无声消失。
      这里显示的是<b>当前这台设备</b>的运行状况；「☁️ 云端深度体检」覆盖云端数据与<b>所有用户手机</b>上报的真实错误，
      两边都看才算真正掌握系统全貌。</div>`;
}

/* ---------- ☁️ 云端深度体检（2026-10-25 后台升级） ----------
   服务端 yb_admin_health / yb_admin_recent_errs / yb_admin_clear_errs
   均为 SECURITY DEFINER + is_admin() 校验，普通账号调用直接 42501。 */
const ERR_KIND_NAMES = { "js-error": "⚠️ 脚本报错", "promise": "🌀 异步报错", "res-error": "📥 资源失败", "manual": "✍️ 人工记录" };
function deepHTML(h) {
  if (h.error) {
    return `<div class="ad-note">⚠️ 深度体检失败：${esc(String(h.error).slice(0, 120))}<br>多为网络波动或登录过期，重进后台再试。</div>`;
  }
  const tbl = (h.tables || []).map(t =>
    `<span class="ad-chip ${t.rls ? "" : "top"}">${esc(t.name)}${t.rls ? " 🔒" : " ⚠️未开RLS"}</span>`).join("");
  const noRls = (h.tables || []).filter(t => !t.rls).map(t => t.name);
  const stat = (v, name) => `<div class="ad-card"><b>${v < 0 ? "缺失" : v}</b><span>${name}</span></div>`;
  return `
    <div class="ad-cards">
      ${stat(h.posts, "求助总数")}${stat(h.comments, "帮忙总数")}${stat(h.cases, "案例数")}${stat(h.errlog, "错误日志累计")}
    </div>
    <div class="ad-note" style="margin-top:8px">🗂 云表与 RLS 防线（🔒=已开启行级安全）：<br><span class="ad-chips" style="display:inline-flex;flex-wrap:wrap;gap:6px">${tbl || "无"}</span></div>
    ${noRls.length ? `<div class="ad-note">⚠️ 有 ${noRls.length} 张表未开启 RLS：${esc(noRls.join("、"))}——需要尽快处理！</div>` : `<div class="ad-note">✅ 全部云表 RLS 防线开启，匿名/普通账号无法越权读写。</div>`}
    ${h.errlog24h > 10 ? `<div class="ad-note">⚠️ 最近 24 小时用户端上报错误 ${h.errlog24h} 条，明显偏多，请查看下方明细定位。</div>` : h.errlog24h >= 0 ? `<div class="ad-note">✅ 最近 24 小时用户端错误 ${h.errlog24h} 条（≤10 为平稳）。</div>` : ""}
    <div class="ad-meta" style="margin-top:6px">🕘 体检时间：${esc(h.checked_at || "")}</div>`;
}
function errsHTML(rows) {
  if (!rows.length) return `<div class="ad-empty">没有用户端错误上报，运行平稳 ✅</div>`;
  return rows.map(x => {
    const t = x.created_at ? new Date(x.created_at) : null;
    const hh = t ? `${t.getMonth() + 1}-${t.getDate()} ${("0" + t.getHours()).slice(-2)}:${("0" + t.getMinutes()).slice(-2)}` : "";
    return `<div class="hl-log"><span class="hl-lt">${hh}</span><b>${ERR_KIND_NAMES[x.kind] || esc(x.kind || "")}</b>
      <span class="hl-lm">${esc(String(x.msg || "").slice(0, 90))}${x.src ? " · " + esc(String(x.src).slice(0, 40)) : ""}${x.build ? " · 构建" + esc(x.build) : ""}</span></div>`;
  }).join("");
}
async function runDeep(alsoErrs) {
  AD.deepBusy = true; render();
  let failed = null;
  try {
    const r = await rpcT("yb_admin_health", {}, 20000);
    if (r && r.error) { failed = (r.error.message || r.error.error_description || "没有权限") + ""; AD.deep = { error: failed }; }
    else { AD.deep = r.data || { error: "云端返回为空" }; }
  } catch (e) { AD.deep = { error: (e && e.message) || "网络异常" }; }
  AD.deepBusy = false;
  if (alsoErrs !== false) {
    try {
      const r2 = await rpcT("yb_admin_recent_errs", { p_limit: 20 }, 20000);
      AD.errs = (r2 && !r2.error && r2.data) || [];
      if (r2 && r2.error) { console.warn("[错误日志] 读取失败：", r2.error && (r2.error.message || r2.error)); }
    } catch (e) {}
  }
  render();
  toast && toast(failed ? "深度体检失败：" + failed.slice(0, 50) : "云端深度体检完成 ✅");
}

async function chipsSave(cfgOverride) {
  const d = cfgOverride || ensureChipDraft();
  const payload = JSON.stringify({ funcs: d.funcs || [], extra: d.extra || [] });
  const r = await licRpc("admin_set_setting", { p_key: "home_chips", p_value: payload });
  if (r && r.error) {
    toast && toast("保存失败：" + ((r.error.message || r.error.error_description || "没有权限") + "").slice(0, 60));
    return false;
  }
  /* 同步到本层缓存并通知当前页面立即生效 */
  try { localStorage.setItem("yrb_chips_v1", payload); } catch (e) {}
  try { window.dispatchEvent(new CustomEvent("yrb-chips", { detail: d })); } catch (e2) {}
  toast && toast("首页栏目已更新 ✅ 新访客立即生效");
  return true;
}


/* ---------- 管理后台：渲染 ---------- */
function gateHTML(msg, sub, btnLabel, btnId) {
  return `<div class="ad-gate"><span class="e">🔐</span>${msg}<br><span style="font-size:12px">${sub || ""}</span>
    <div><button class="ad-btn" id="${btnId || "adLogin"}">${esc(btnLabel || "📱 登录管理员账号")}</button></div>
    <div class="ad-note">管理后台仅对管理员账号开放。登录后若仍无权限，说明当前账号不是管理员。</div></div>`;
}
function render() {
  const body = $("#adBody"); if (!body) return;
  if (!window.YRB_CLOUD || !YRB_CLOUD.enabled()) {
    body.innerHTML = gateHTML("云服务未就绪", "请检查网络后点右上角「刷新」"); return;
  }
  if (!YRB_CLOUD.signedIn()) { body.innerHTML = gateHTML("请先登录管理员账号", "登录后即可查看社区数据并进行内容管理"); return; }
  if (!isAdmin()) {
    body.innerHTML = gateHTML("当前账号不是管理员",
      `本后台仅对管理员开放（当前账号：${esc(meLabel())}）。请用管理员账号登录；若刚被设为管理员，点右上角「刷新」重试。`,
      "🔁 切换管理员账号登录", "adSwitch");
    return;
  }

  if (AD.loading) { body.innerHTML = `<div class="ad-gate"><span class="e">⏳</span>正在加载社区数据…</div>`; return; }
  const s = stats();
  const chips = s.tagArr.length
    ? s.tagArr.map(([t, n], i) => `<span class="ad-chip ${i === 0 ? "top" : ""}">${esc(t)} · ${n}</span>`).join("")
    : `<span class="ad-chip">暂无数据</span>`;

  const posts = AD.posts.map(x => `
    <div class="ad-item ${x.hidden ? "off" : ""}">
      <div class="ad-t">${x.hidden ? "🚫 " : ""}${esc(x.title || x.body || "（无标题）")}</div>
      <div class="ad-meta">
        <span class="ad-tag">${esc(x.tag || "求助")}</span>
        <span>${esc(x.owner_name || "家长")}</span>
        <span>${kindLabel(x.type)}</span>
        <span>🕘 ${relTime(x.created_at)}</span>
        <span>🤝 ${x.helps || 0}</span>
        ${x.hidden ? `<span class="ad-hide">已下架</span>` : ""}
      </div>
      <div class="ad-acts">
        <button class="ad-act" data-ad="toggle" data-id="${x.id}" data-v="${x.hidden ? 0 : 1}">${x.hidden ? "👁 恢复展示" : "🚫 下架"}</button>
        <button class="ad-act warn" data-ad="delpost" data-id="${x.id}">🗑 删除</button>
      </div>
    </div>`).join("") || `<div class="ad-empty">还没有求助</div>`;

  const comments = AD.comments.map(x => `
    <div class="ad-item">
      <div class="ad-t">${esc(x.body || (x.kind !== "text" ? `[${kindLabel(x.kind)}帮忙]` : "（无文字）"))}</div>
      <div class="ad-meta">
        <span>${esc(x.owner_name || "家长")}</span>
        <span>${kindLabel(x.kind)}</span>
        <span>🕘 ${relTime(x.created_at)}</span>
        <span>帖子 #${x.post_id}</span>
      </div>
      <div class="ad-acts"><button class="ad-act warn" data-ad="delcm" data-id="${x.id}">🗑 删除该帮忙</button></div>
    </div>`).join("") || `<div class="ad-empty">还没有帮忙记录</div>`;

  const head = tabBarHTML();
  if (AD.tab === "users") {
    body.innerHTML = head + usersTabHTML() + adminFooterHTML();
    return;
  }
  if (AD.tab === "reports") {
    body.innerHTML = head + reportsTabHTML() + adminFooterHTML();
    return;
  }
  if (AD.tab === "cases") {
    body.innerHTML = head + casesTabHTML() + adminFooterHTML();
    return;
  }
  if (AD.tab === "tutor") {
    body.innerHTML = head + tutorTabHTML() + adminFooterHTML();
    return;
  }
  if (AD.tab === "license") {
    body.innerHTML = head + licenseTabHTML() + adminFooterHTML();
    return;
  }
  if (AD.tab === "homechips") {
    body.innerHTML = head + chipsTabHTML() + adminFooterHTML();
    return;
  }
  if (AD.tab === "health") {
    body.innerHTML = head + healthTabHTML() + adminFooterHTML();
    return;
  }

  body.innerHTML = head + `
    <div class="ad-cards">
      <div class="ad-card"><b>${s.users}</b><span>注册家长（今日 +${s.usersToday} · 近 7 日 +${s.usersWeek}）</span></div>
      <div class="ad-card"><b>${s.posts}</b><span>求助总数（今日 +${s.today}）</span></div>
      <div class="ad-card"><b>${s.helps}</b><span>帮忙总数</span></div>
      <div class="ad-card"><b>${s.media.image + s.media.video + s.media.voice}</b><span>素材：图片${s.media.image}·视频${s.media.video}·语音${s.media.voice}</span></div>
      <div class="ad-card"><b>${s.hidden}</b><span>已下架内容</span></div>
    </div>
    <div class="ad-sec">📚 分类分布</div>
    <div class="ad-chips">${chips}</div>
    <div class="ad-sec">📄 求助管理 <span class="n">${AD.posts.length}</span></div>
    ${posts}
    <div class="ad-sec">🤝 帮忙管理 <span class="n">${AD.comments.length}</span></div>
    ${comments}
    <div class="ad-note">说明：下架内容立即从信息流隐藏但保留数据，可随时恢复；删除不可撤销。普通账号的操作会被数据库拒绝（RLS 保护）。<br>
      🔐 进入本后台需通过<b>管理员二次验证</b>（管理密码），验证通过后 15 分钟内有效，切换账号立即失效。</div>
    ${adminFooterHTML()}`;
}
/* ---------- 重置家长密码（2026-11-01 迁移自建库后新增） ----------
   自建库没有短信通道，家长忘记密码无法自助找回，只能由站长代为重置。
   密码由数据库里的 SECURITY DEFINER 函数修改（admin_reset_password，
   见 db/supabase/02-recovery.sql），前端拿不到任何密码哈希。 */
function adRpc(fn, args) {
  const c = db();
  if (!c || !c.rpc) return Promise.resolve({ error: { message: "云服务未就绪" } });
  return c.rpc(fn, args).catch(e => ({ error: e }));
}
function openResetUser(prefillName) {
  if (typeof window.modal !== "function") { toast && toast("界面未就绪，请刷新页面再试"); return; }
  window.modal(`<div class="md-title">重置家长密码</div>
    <div style="font-size:13px;color:var(--muted);margin:-4px 0 10px">
      家长忘记密码时用：输入他的登录用户名，设一个新密码，再微信或电话告诉他。</div>
    <div class="lg-label">家长的登录用户名</div>
    <div class="lg-field"><input id="ruName" maxlength="20" placeholder="例如 小明妈妈" value="${esc(prefillName || "")}" aria-label="家长用户名"></div>
    <div class="lg-label">新密码（至少 6 位）</div>
    <div class="lg-field"><input id="ruPwd" maxlength="32" placeholder="临时密码" aria-label="新密码"></div>
    <div class="lg-err" id="ruErr"></div>
    <div class="md-acts"><button class="btn-g" data-x="close">取消</button><button class="btn-a" id="ruOk">确认重置</button></div>`);
  const errEl = $("#ruErr");
  const say = m => { if (errEl) errEl.textContent = m || ""; };
  const btn = $("#ruOk"); if (!btn) return;
  btn.onclick = async () => {
    const name = String(($("#ruName") || {}).value || "").trim();
    const pwd = String(($("#ruPwd") || {}).value || "").trim();
    if (!name) { say("请先填家长的登录用户名"); return; }
    if (pwd.length < 6) { say("新密码至少 6 位"); return; }
    say(""); btn.disabled = true; btn.textContent = "重置中…";
    const r = await adRpc("admin_reset_password", { p_username: name, p_new: pwd });
    btn.disabled = false; btn.textContent = "确认重置";
    if (r && r.error) {
      const msg = String((r.error.message || "")).slice(0, 80);
      say(/not_admin|permission/i.test(msg) ? "当前账号不是管理员，无法重置" : ("重置失败：" + (msg || "没有权限")));
      return;
    }
    const d = r && r.data;
    const ok = d === true || (d && d.ok === true);
    if (!ok) {
      say((d && d.reason === "user_not_found") ? "没有找到这个用户名，请确认他注册时用的名字" : "重置失败，请稍后重试");
      return;
    }
    if (typeof window.closeModal === "function") window.closeModal();
    toast && toast("密码已重置，请把新密码告诉家长 🔑");
  };
}
function adminFooterHTML() {
  return `<div class="ad-acts" style="padding:0 0 6px">
      <button class="ad-act" id="adResetUser">🔑 重置家长密码</button>
      <button class="ad-act" id="adChangePwd">🔑 修改管理密码</button>
      <button class="ad-act" id="adLockNow">🔒 立即锁定后台</button>
    </div>`;
}
async function loadAndRender() {
  AD.loading = true; AD.chipDraft = null; render();
  try { await fetchAll(); } catch (e) {
    const body = $("#adBody");
    if (body) body.innerHTML = `<div class="ad-gate"><span class="e">⚠️</span>加载失败：${esc((e && e.message) || "网络异常")}<div><button class="ad-btn" id="adRetry">重试</button></div></div>`;
  }
  AD.loading = false; render();
}
function openAdmin() {
  ensureShell();
  /* 身份判定在 share.js：本层被拉起前，YRB_CONSOLE.openAdmin() 已经问过一遍库；
     这里再问一次是幂等的（share 侧有并发去重与会话内缓存），
     换来的是「后台自己也能独立打开」（#admin 直达、测试直接调）。 */
  const S = window.YRB_SHARE;
  (S && S.probeAdmin ? S.probeAdmin() : Promise.resolve(true)).then(() => openAdminNow());
}
function openAdminNow() {
  /* 二次验证：管理员账号登录后，进后台还需输入管理密码（见 adminguard.js）
     未登录 / 非管理员不在这里拦——交给后台自己的提示页，避免用户看不到"该怎么登录" */
  const G = window.YRB_ADMINGUARD;
  if (G && G.needed() && !G.unlocked()) { G.prompt(openAdmin); return; }
  $("#adLayer").classList.add("open");
  loadAndRender();
}
function closeAdmin() {
  closeCaseEdit();                                  /* 编辑面板不跨次残留（含签名图片） */
  const l = $("#adLayer"); if (l) l.classList.remove("open");
}

/* ---------- 操作 ---------- */
async function act(el) {
  const id = el.dataset.id, op = el.dataset.ad;
  /* 注册家长名单里就地重置密码（2026-11-13）：家长报不出用户名时，
     站长先搜索定位，再一键带入重置弹窗，少一步手打 */
  if (op === "resetuser") { openResetUser(el.dataset.n || ""); return; }
  const c = db(); if (!c) return;
  if (op === "toggle") {
    const v = el.dataset.v === "1";
    el.textContent = v ? "下架中…" : "恢复中…";
    try {
      const r = await c.from("yb_posts").update({ hidden: v }).eq("id", id);
      if (r && r.error) throw r.error;
      toast && toast(v ? "已下架，信息流不再展示" : "已恢复展示");
    } catch (e) { toast && toast("操作失败：" + ((e && e.message) || "没有权限")); }
    loadAndRender();
  } else if (op === "rpdone" || op === "rpreject") {
    /* 举报处理：只改状态、不删行（保留审计痕迹） */
    const st = op === "rpdone" ? "handled" : "rejected";
    el.textContent = "处理中…";
    try {
      const w = me() || {};
      const r = await c.from("yb_reports").update({
        status: st,
        handled_at: new Date().toISOString(),
        handled_by: String(w.name || "管理员"),
        handle_note: op === "rpdone" ? "已核实处理" : "核实后不成立"
      }).eq("id", id);
      if (r && r.error) throw r.error;
      toast && toast(op === "rpdone" ? "已标记为处理完成" : "已标记为不成立");
    } catch (e) { toast && toast("操作失败：" + ((e && e.message) || "没有权限")); }
    loadAndRender();
  } else if (op === "delpost" || op === "delcm") {
    if (!confirm("确定删除？删除后不可恢复。")) return;
    try {
      const r = await c.from(op === "delpost" ? "yb_posts" : "yb_comments").delete().eq("id", id);
      if (r && r.error) throw r.error;
      toast && toast("已删除");
    } catch (e) { toast && toast("删除失败：" + ((e && e.message) || "没有权限")); }
    loadAndRender();
  } else if (op === "caseedit") {
    openCaseEdit(id);
  } else if (op === "casedel") {
    if (!confirm("确定删除这个案例？素材文件会一并清理，删除后不可恢复。")) return;
    el.textContent = "删除中…";
    const x = AD.cases.find(t => String(t.id) === String(id));
    const C = window.YRB_CLOUD;
    try {
      if (!(C && C.deleteCase)) throw new Error("云层未就绪");
      const r = await C.deleteCase(id, (x && x.media) || []);
      if (!r || !r.ok) throw new Error(r && r.message || "没有权限");
      toast && toast("案例已删除");
      try { C.loadCases && C.loadCases(); } catch (e2) {}   /* 用户端案例广场同步刷新 */
    } catch (e) { toast && toast("删除失败：" + ((e && e.message) || "没有权限")); }
    loadAndRender();
  } else if (op === "jjdel") {
    if (!confirm("确定删除这条家教登记？删除后不可恢复。")) return;
    try {
      const r = await c.from("yb_tutor_req").delete().eq("id", id);
      if (r && r.error) throw r.error;
      toast && toast("已删除该登记");
    } catch (e) { toast && toast("删除失败：" + ((e && e.message) || "没有权限")); }
    loadAndRender();
  } else if (op === "jjcopy") {
    const x = AD.tutors.find(t => String(t.id) === String(id));
    if (!x) return;
    const txt = [x.name ? "称呼：" + x.name : "", "联系方式：" + (x.contact || ""), x.community ? "小区：" + x.community : ""]
      .filter(Boolean).join("\n") + `\n（家教登记 #${x.id}，${x.grade || ""}${x.subjects ? " · " + x.subjects : ""}）`;
    copyText(txt).then(ok => toast && toast(ok ? "联系方式已复制，去添加家长吧 ✅" : "复制失败，请长按记录手动复制"));
  } else if (op === "jtdel") {
    if (!confirm("确定删除这条教师登记？删除后不可恢复。")) return;
    try {
      const r = await c.from("yb_tutor_teacher").delete().eq("id", id);
      if (r && r.error) throw r.error;
      toast && toast("已删除该教师登记");
    } catch (e) { toast && toast("删除失败：" + ((e && e.message) || "没有权限")); }
    loadAndRender();
  } else if (op === "jtcopy") {
    const x = AD.teachers.find(t => String(t.id) === String(id));
    if (!x) return;
    const txt = [
      "【教师登记】" + (x.name || ""),
      [x.gender, x.age ? x.age + "岁" : ""].filter(Boolean).join(" · "),
      "年级科目：" + (x.grade_subject || ""),
      x.free_time ? "空闲时间：" + x.free_time : "",
      "服务类型：" + (x.serve_type || "") + "｜类型：" + (x.job_type || ""),
      "电话：" + (x.phone || ""),
      x.area ? "位置：" + x.area : ""
    ].filter(Boolean).join("\n");
    copyText(txt).then(ok => toast && toast(ok ? "教师资料已复制，可直接发给家长 ✅" : "复制失败，请长按记录手动复制"));
  }
}

/* ---------- 二维码上传（家教页扫码卡） ---------- */
function shrinkImage(file, maxPx) { return shrinkToBudget(file, maxPx, Infinity); }
/* 压到「体积预算」内的 dataURL。
   2026-10-21 排障结论：admin_set_setting 走 .cn 代理，大体积 dataURL（几百 KB~1MB）
   会被网关拦掉（yb_settings 全空 = 二维码/证照从来就没写进去过，之前全靠 localStorage 缓存假象）。
   所以这里必须把 dataURL 压到 ~200KB 以内：先降质量再缩边，循环到达标为止。 */
function shrinkToBudget(file, maxPx, budgetKB, preferPng) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("读取文件失败"));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("不是有效图片"));
      img.onload = () => {
        try {
          let w = img.width, h = img.height;
          const r0 = Math.min(1, maxPx / Math.max(w, h));
          w = Math.max(1, Math.round(w * r0)); h = Math.max(1, Math.round(h * r0));
          let q = 0.85;
          const paint = (ww, hh, type, qq) => {
            const cv = document.createElement("canvas");
            cv.width = ww; cv.height = hh;
            cv.getContext("2d").drawImage(img, 0, 0, ww, hh);
            return cv.toDataURL(type, qq);
          };
          /* 二维码：先试无损 PNG（干净二维码本来就小），超预算再转 JPEG */
          if (preferPng) {
            const png = paint(w, h, "image/png");
            if (png.length <= budgetKB * 1365) return resolve(png);   /* base64 膨胀 4/3，再留余量 */
          }
          for (let round = 0; round < 7; round++) {
            const out = paint(w, h, "image/jpeg", q);
            if (out.length <= budgetKB * 1365) return resolve(out);
            if (q > 0.5) q -= 0.12;                                    /* 先降质量 */
            else { w = Math.round(w * 0.78); h = Math.round(h * 0.78); } /* 再缩边 */
            if (w < 200 || h < 200) return resolve(out);               /* 到底了，用最好的一版 */
          }
          resolve(paint(w, h, "image/jpeg", 0.5));
        } catch (e) { reject(e); }
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}
/* RPC 带超时 + 原始错误进控制台（大 payload 被网关拦时浏览器只看到挂起/吞错误，必须自己兜） */
function rpcT(fn, args, ms) {
  const c = db();
  if (!c || !c.rpc) return Promise.resolve({ error: { message: "云服务未就绪" } });
  let done = false;
  return Promise.race([
    c.rpc(fn, args).then(r => { done = true; return r; }).catch(e => { done = true; return { error: e }; }),
    new Promise(res => setTimeout(() => {
      if (!done) {
        console.warn("[" + fn + "] RPC " + ms + "ms 无响应（疑似被网关拦截或网络挂起）");
        res({ error: { message: "TIMEOUT:云端 " + ms / 1000 + " 秒没有响应" } });
      }
    }, ms))
  ]);
}
async function qrUpload(file) {
  if (!file) return;
  /* 写库要管理员身份：先明确校验，避免"图选了、也提示成功感，但云端没写进去" */
  try {
    const C = window.YRB_CLOUD;
    if (!C || !C.signedIn || !C.signedIn()) {
      toast && toast("请先用管理员手机号登录，再上传二维码");
      return;
    }
  } catch (e) {}
  if (file.size > 15 * 1024 * 1024) { toast && toast("图片太大，请选 15MB 以内的"); return; }
  toast && toast("正在处理二维码…");
  let dataUrl;
  try { dataUrl = await shrinkToBudget(file, 560, 150, true); }
  catch (e) { toast && toast("图片处理失败：" + e.message); return; }
  const rpc = (fn, args) => rpcT(fn, args, 20000);
  const r = await rpc("admin_set_setting", { p_key: "jiaojiao_qr", p_value: dataUrl });
  if (r && r.error) {
    const raw = String(r.error.message || r.error.error_description || r.error || "");
    try { console.warn("[二维码上传] 原始错误：", r.error && (r.error.code || r.error.status), raw.slice(0, 200)); } catch (e2) {}
    toast && toast(/42501|仅管理员|permission|policy/i.test(raw)
      ? "保存失败：当前登录账号不是管理员（需用 180****5855 登录）"
      : /TIMEOUT/i.test(raw)
        ? "保存失败：云端 20 秒没响应，请检查网络后再试一次"
        : "保存失败：" + raw.slice(0, 60));
    return;
  }
  /* 回读校验：确认云端真的写进去了（防止"接口报成功但实际没落库"） */
  try {
    const D = db();
    if (D && D.from) {
      const chk = await D.from("yb_settings").select("key,value").eq("key", "jiaojiao_qr").maybeSingle();
      const got = chk && chk.data ? chk.data.value : null;
      if (chk && !chk.error && got !== dataUrl) {
        toast && toast("云端未生效（可能权限被拦截），请刷新后台后重试");
        return;
      }
    }
  } catch (e) {}
  AD.qrRow = { key: "jiaojiao_qr", value: dataUrl };
  try { localStorage.setItem("yrb_jj_qr", dataUrl); } catch (e) {}
  window.dispatchEvent(new CustomEvent("yrb-jj-qr", { detail: { value: dataUrl } }));   /* 正开着的家教页立即换新 */
  toast && toast("二维码已更换 ✅ 家教页已生效");
  render();
}
async function qrReset() {
  if (!confirm("恢复为默认二维码（指向育人帮.cn 首页）？")) return;
  const rpc = (fn, args) => {
    const c = db();
    if (!c || !c.rpc) return Promise.resolve({ error: { message: "云服务未就绪" } });
    return c.rpc(fn, args).catch(e => ({ error: e }));
  };
  const r = await rpc("admin_set_setting", { p_key: "jiaojiao_qr", p_value: "" });
  if (r && r.error) { toast && toast("操作失败：" + ((r.error.message || "没有权限").slice(0, 60))); return; }
  AD.qrRow = { key: "jiaojiao_qr", value: "" };
  try { localStorage.removeItem("yrb_jj_qr"); } catch (e) {}
  window.dispatchEvent(new CustomEvent("yrb-jj-qr"));   /* 让当前家教页立即回默认 */
  toast && toast("已恢复默认二维码");
  render();
}

/* ---------- 资质证照上传 / 清除 ---------- */
function licRpc(fn, args) {
  const c = db();
  if (!c || !c.rpc) return Promise.resolve({ error: { message: "云服务未就绪" } });
  return c.rpc(fn, args).catch(e => ({ error: e }));
}
function syncLicCache() {
  try { localStorage.setItem("yrb_license_v1", JSON.stringify(AD.licRows)); } catch (e) {}
  try { window.dispatchEvent(new CustomEvent("yrb-license")); } catch (e) {}
}
async function licUpload(key, file) {
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) { toast && toast("图片太大，请选 20MB 以内的"); return; }
  const def = LIC_DEFS.find(d => d[0] === key) || [];
  const name = def[2] || "证照";
  toast && toast("正在处理" + name + "…");
  let dataUrl;
  try { dataUrl = await shrinkToBudget(file, 1000, 200, false); }
  catch (e) { toast && toast("图片处理失败：" + e.message); return; }
  const r = await licRpc("admin_set_setting", { p_key: key, p_value: dataUrl });
  if (r && r.error) {
    const raw = String(r.error.message || r.error.error_description || r.error || "");
    try { console.warn("[证照上传:" + key + "] 原始错误：", r.error && (r.error.code || r.error.status), raw.slice(0, 200)); } catch (e2) {}
    toast && toast(/TIMEOUT/i.test(raw) ? "保存失败：云端 20 秒没响应，请检查网络后再试一次"
      : "保存失败：" + ((raw || "没有权限").slice(0, 60)));
    return;
  }
  AD.licRows[key] = dataUrl;
  syncLicCache();
  toast && toast(name + "已更新 ✅ 用户端「设置 → 资质证照」即可查看");
  render();
}
async function licClear(key) {
  const def = LIC_DEFS.find(d => d[0] === key) || [];
  if (!confirm("清除「" + (def[2] || "该证照") + "」？清除后用户端该条目显示「待上传」。")) return;
  const r = await licRpc("admin_set_setting", { p_key: key, p_value: "" });
  if (r && r.error) { toast && toast("操作失败：" + ((r.error.message || "没有权限").slice(0, 60))); return; }
  AD.licRows[key] = "";
  syncLicCache();
  toast && toast("已清除");
  render();
}

/* ---------- 事件 ---------- */
/* 注册家长搜索：只重画名单区，不整页渲染（否则输入框失焦、长辈打字会被打断） */
document.addEventListener("input", e => {
  if (!e.target || e.target.id !== "adUserQ") return;
  AD.userQ = e.target.value;
  const list = $("#adUserList");
  if (list) list.innerHTML = userListHTML();
});
/* 只管后台自己的元素：分享层与「我的」页入口的点击在 share.js。 */
document.addEventListener("click", e => {
  const b = e.target.closest("[data-ad]");
  if (b) { e.stopPropagation(); act(b); return; }
  /* 案例编辑面板内部动作（工具栏 / 保存 / 取消 / 添加图片） */
  const ce = e.target.closest("[data-ceact]");
  if (ce) {
    const k = ce.dataset.ceact;
    if (k === "close") closeCaseEdit();
    else if (k === "save") saveCaseEdit();
    else if (k === "addimg") {
      const inp = $("#ceFileAdd");
      if (inp) { try { inp.value = ""; } catch (err) {} inp.click(); }
    }
    else ceCmd(k);
    return;
  }
  /* 案例素材按钮：前移 / 后移 / 换图 / 删除 */
  const fg = e.target.closest("[data-figact]");
  if (fg) {
    ceFigAct(fg.dataset.figact, parseInt(fg.dataset.i, 10));
    return;
  }
  /* 页签切换 */
  const tb = e.target.closest("[data-adtab]");
  if (tb) { AD.tab = tb.dataset.adtab; render(); return; }
  /* 系统健康：立即体检 / 清空自愈记录 */
  const hl = e.target.closest("[data-heal]");
  if (hl) {
    if (hl.dataset.heal === "check") {
      if (window.YRB_HEALTH) { window.YRB_HEALTH.sweep("后台手动体检"); }
      toast && toast("正在体检并修复…");
      setTimeout(render, 1400);
    } else if (hl.dataset.heal === "deep") {
      runDeep();
    } else if (hl.dataset.heal === "clearerrs") {
      if (confirm("清理 7 天前的用户端错误日志？最近 7 天的会保留。")) {
        rpcT("yb_admin_clear_errs", { p_days: 7 }, 20000).then(r => {
          if (r && r.error) { toast && toast("清理失败：" + String(r.error.message || r.error).slice(0, 50)); }
          else { toast && toast("已清理 " + (r.data === undefined ? "" : r.data) + " 条旧日志"); if (AD.deep) runDeep(); else render(); }
        });
      }
    } else if (hl.dataset.heal === "copyreport") {
      const H = window.YRB_HEALTH, G = window.YRB_GUARD;
      const s = H ? H.summary() : {};
      const lines = ["【育人帮 系统体检报告】", "时间：" + new Date().toLocaleString(),
        "构建号：" + ((window.YRB_UPGRADE && window.YRB_UPGRADE.build) || document.documentElement.dataset.yrbBuild || "未知"),
        "功能层：" + (s.ok || "") + (s.healthy ? " 全部正常" : " 异常层：" + (s.bad || []).join(",")),
        "本机监控：已上报 " + (G ? G.status().sent : 0) + " 条 / 待发 " + (G ? G.status().pending : 0) + " 条"];
      if (AD.deep && !AD.deep.error) {
        lines.push("云端数据：求助" + AD.deep.posts + " · 帮忙" + AD.deep.comments + " · 案例" + AD.deep.cases,
          "云表 RLS：" + ((AD.deep.tables || []).filter(t => t.rls).length) + "/" + (AD.deep.tables || []).length + " 开启",
          "24h 用户端错误：" + AD.deep.errlog24h + " 条");
      }
      if (AD.errs && AD.errs.length) {
        lines.push("最近错误：");
        AD.errs.slice(0, 10).forEach(x => lines.push("  [" + x.kind + "] " + String(x.msg || "").slice(0, 80)));
      }
      copyText(lines.join("\n")).then(ok => toast && toast(ok ? "体检报告已复制，可粘贴给技术支持 📋" : "复制失败，请手动截图"));
    } else {
      if (confirm("清空这台设备的自愈记录？不影响功能。")) {
        if (window.YRB_HEALTH) { window.YRB_HEALTH.clearLog(); }
        render();
      }
    }
    return;
  }
  /* 二维码上传 / 恢复默认 */
  if (e.target.closest("#adQrUp")) { const f = $("#adQrFile"); if (f) f.click(); return; }
  if (e.target.closest("#adQrReset")) { qrReset(); return; }
  /* 资质证照上传 / 清除 */
  if (e.target.closest("[data-licup]")) {
    const k = e.target.closest("[data-licup]").dataset.licup;
    const f = $("#adLicFile_" + k);
    if (f) f.click();
    return;
  }
  if (e.target.closest("[data-licdel]")) {
    licClear(e.target.closest("[data-licdel]").dataset.licdel);
    return;
  }
  /* 首页栏目：切换 / 保存 / 恢复默认 */
  const cu = e.target.closest("[data-chipup]");
  if (cu) {
    const d = ensureChipDraft();
    const [kind, name] = cu.dataset.chipup.split(":");
    const arr = kind === "funcs" ? d.funcs : d.extra;
    const i = arr.indexOf(name);
    if (i >= 0) arr.splice(i, 1); else arr.push(name);
    render();
    return;
  }
  if (e.target.closest("#adChipsSave")) { chipsSave(); return; }
  if (e.target.closest("#adChipsReset")) {
    AD.chipDraft = JSON.parse(JSON.stringify(CHIPS_DEFAULT));
    chipsSave(AD.chipDraft).then(ok => { if (ok) { AD.chipsRow = { key: "home_chips", value: JSON.stringify(AD.chipDraft) }; render(); } });
    return;
  }
  if (e.target.closest("#adBack")) { closeAdmin(); return; }
  if (e.target.closest("#adRefresh") || e.target.closest("#adRetry")) { loadAndRender(); return; }
  if (e.target.closest("#adLogin")) {
    if (window.YRB_CLOUD && YRB_CLOUD.openLogin) YRB_CLOUD.openLogin();
    else toast && toast("云服务未就绪，请稍后再试");
    return;
  }
  if (e.target.closest("#adSwitch")) {
    (async () => {
      if (window.YRB_CLOUD && YRB_CLOUD.signOut) await YRB_CLOUD.signOut();
      loadAndRender();
      if (window.YRB_CLOUD && YRB_CLOUD.openLogin) YRB_CLOUD.openLogin();
    })();
    return;
  }
  /* 二次验证相关：改密码 / 立即锁定 */
  if (e.target.closest("#adResetUser")) { openResetUser(); return; }
  if (e.target.closest("#adChangePwd")) {
    const G = window.YRB_ADMINGUARD;
    if (G) G.changePassword(); else toast && toast("功能未加载，请刷新页面");
    return;
  }
  if (e.target.closest("#adLockNow")) {
    const G = window.YRB_ADMINGUARD;
    if (G) G.lock();
    closeAdmin();
    toast && toast("已锁定后台，下次进入需重新输入管理密码 🔒");
    return;
  }
}, true);
/* 二维码文件选择（change 事件不冒泡到 click 委托里，单独绑） */
document.addEventListener("change", e => {
  if (e.target && e.target.id === "adQrFile" && e.target.files && e.target.files[0]) {
    qrUpload(e.target.files[0]);
    e.target.value = "";
  }
  /* 资质证照：某个槽位选了图片 */
  if (e.target && e.target.dataset && e.target.dataset.licfile && e.target.files && e.target.files[0]) {
    licUpload(e.target.dataset.licfile, e.target.files[0]);
    e.target.value = "";
  }
}, true);

/* 登录 / 退出后自动刷新后台：入口显隐与身份判定在 share.js，
   这里只负责「后台正开着就重新拉一次数据」。 */
window.addEventListener("yrb-auth", () => {
  const l = $("#adLayer");
  if (l && l.classList.contains("open")) loadAndRender();
});
document.addEventListener("click", e => {
  if (!e.target.closest("#lgX, #loginMask, #loginClose, #clOut")) return;
  setTimeout(() => {
    if ($("#adLayer") && $("#adLayer").classList.contains("open")) loadAndRender();
  }, 600);
}, true);

/* 对外接口：share.js 的 YRB_CONSOLE.openAdmin() 加载完本层后调这里。
   名字用 YRB_ADMIN_CONSOLE，避免与第一屏的 YRB_CONSOLE 门面混淆；
   它同时是 health.js 判断「本层是否就位」的标记（lazy:true）。 */
window.YRB_ADMIN_CONSOLE = {
  open: openAdmin,
  close: closeAdmin,
  reload: loadAndRender,
  /* 自测钩子：后台「系统健康」面板的渲染入口（便于自动化验证，不参与业务） */
  healthHTML: healthTabHTML,
  /* 自测钩子：注册家长页（可灌假数据渲染，验证统计口径与降级提示） */
  usersPreview: function (list) { AD.users = list || []; AD.usersErr = ""; return usersTabHTML(); }
};
})();
