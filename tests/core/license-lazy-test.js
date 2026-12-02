/* 资质证照层按需加载回归（2026-11-27 架构升级）
   背景：license.js 原在首屏（8.5KB），低频入口却人人付费。改按需后最容易悄悄坏的是：
   L1 首屏没有 license 实现，但有 lazy.js 的入口代理能力
   L2 只浏览首页不会下载 license.js
   L3 点「资质证照」(#spLic) 才下载，下载后能打开完整证照页（不是静态占位）
   L4 点「用户协议」(#spAgr) 同样能打开完整正文
   L5 连点两次只发一次请求（lazy.js 去重 + 入口代理不重复安装）
   L6 加载失败时降级：点击不被吞，仍能打开 app.js 的静态占位子页
   L7 全程无脚本错误
   运行前：python -m http.server 8793 --bind 127.0.0.1（项目根，测 /deploy-cn/ 产物）*/
const BASE = process.env.YRB_BASE || "http://127.0.0.1:8793/deploy-cn/";
const { loadPlaywright, chromePath } = require("../helpers/pw.js");
const { chromium } = loadPlaywright();

let pass = 0, fail = 0;
function ck(name, ok, extra) {
  if (ok) { pass++; console.log("✓ " + name); }
  else { fail++; console.log("✗ " + name + "  → " + (extra || "")); }
}

(async () => {
  const b = await chromium.launch({ executablePath: chromePath() });
  const ctx = await b.newContext({ viewport: { width: 412, height: 900 }, serviceWorkers: "block" });
  await ctx.addInitScript("try{localStorage.setItem('yrb_autospeak','0');}catch(e){}");
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", e => errs.push(e.message));

  let licReqs = 0;
  p.on("request", r => { if (/\/assets\/license\.js/.test(r.url())) licReqs++; });

  await p.goto(BASE + "?liclazy=" + Date.now(), { waitUntil: "load", timeout: 45000 });
  await p.waitForTimeout(1200);
  await p.evaluate(() => { try { enterApp(); } catch (e) {} });
  await p.waitForTimeout(500);

  /* ---------- L1 首屏构成 ---------- */
  const l1 = await p.evaluate(() => ({
    lazy: !!(window.YRB_LAZY && typeof YRB_LAZY.load === "function" && YRB_LAZY.version === "2"),
    license: !!window.YRB_LICENSE,
    inMap: !!(window.YRB_LAZY && YRB_LAZY.layers().indexOf("license") >= 0),
    subpageFn: typeof window.openSubpage === "function"
  }));
  ck("首屏有 lazy.js v2（入口代理）", l1.lazy, JSON.stringify(l1));
  ck("首屏没有 license 实现（YRB_LICENSE 缺席）", l1.license === false, "license=" + l1.license);
  ck("license 已登记为按需层", l1.inMap, JSON.stringify(l1));
  ck("app.js 的 openSubpage 在位（降级基础）", l1.subpageFn, JSON.stringify(l1));

  /* ---------- L2 浏览首页不下载 ---------- */
  ck("只浏览首页不会下载 license.js", licReqs === 0, "请求数 " + licReqs);

  /* ---------- L3 点「资质证照」才下载 + 打开完整页 ---------- */
  await p.evaluate(() => { try { openSubpage("about"); } catch (e) {} });
  await p.waitForTimeout(200);
  const hasBtns = await p.evaluate(() => !!(document.querySelector("#spLic") && document.querySelector("#spAgr")));
  ck("关于页含资质证照/用户协议入口", hasBtns, "按钮缺失");

  await p.evaluate(() => { try { document.querySelector("#spLic").click(); } catch (e) {} });
  await p.waitForTimeout(1200);
  const l3 = await p.evaluate(() => ({
    loaded: !!window.YRB_LICENSE,
    reqs: 0,
    subOpen: !!document.querySelector("#subpage.open"),
    title: (document.querySelector("#spTitle") || {}).textContent || "",
    hasLicRow: !!document.querySelector("#spBody .lic-row"),
    hasNote: /证照由平台运营方上传/.test((document.querySelector("#spBody") || {}).textContent || "")
  }));
  ck("点资质证照后 license.js 已加载", l3.loaded, JSON.stringify(l3));
  ck("点资质证照触发了下载", licReqs >= 1, "请求数 " + licReqs);
  ck("资质证照子页打开", l3.subOpen && /资质证照/.test(l3.title), JSON.stringify(l3));
  ck("渲染的是完整证照页（有 lic-row / 平台公示说明）", l3.hasLicRow && l3.hasNote, JSON.stringify(l3));

  /* ---------- L5 连点只发一次 ---------- */
  const before = licReqs;
  await p.evaluate(() => { try { closeSubpage(); openSubpage("about"); } catch (e) {} });
  await p.waitForTimeout(150);
  await p.evaluate(() => { try { document.querySelector("#spLic").click(); document.querySelector("#spLic").click(); } catch (e) {} });
  await p.waitForTimeout(500);
  ck("已加载后连点不再重复下载", licReqs === before, "before=" + before + " after=" + licReqs);

  /* ---------- L4 用户协议 ---------- */
  await p.evaluate(() => { try { closeSubpage(); openSubpage("about"); } catch (e) {} });
  await p.waitForTimeout(150);
  await p.evaluate(() => { try { document.querySelector("#spAgr").click(); } catch (e) {} });
  await p.waitForTimeout(500);
  const l4 = await p.evaluate(() => ({
    subOpen: !!document.querySelector("#subpage.open"),
    title: (document.querySelector("#spTitle") || {}).textContent || "",
    hasTabs: !!document.querySelector("#spBody .lic-tab"),
    hasDoc: !!document.querySelector("#spBody .lic-doc")
  }));
  ck("用户协议打开且是完整正文（tab + 正文）", l4.subOpen && l4.hasTabs && l4.hasDoc, JSON.stringify(l4));

  /* ---------- L6 加载失败降级 ---------- */
  const p2 = await ctx.newPage();
  const errs2 = [];
  p2.on("pageerror", e => errs2.push(e.message));
  /* 拦掉 license.js 请求，模拟弱网加载失败 */
  await p2.route("**/assets/license.js*", route => route.abort());
  await p2.goto(BASE + "?licdeg=" + Date.now(), { waitUntil: "load", timeout: 45000 });
  await p2.waitForTimeout(1200);
  await p2.evaluate(() => { try { enterApp(); openSubpage("about"); } catch (e) {} });
  await p2.waitForTimeout(200);
  await p2.evaluate(() => { try { document.querySelector("#spLic").click(); } catch (e) {} });
  await p2.waitForTimeout(1000);
  const l6 = await p2.evaluate(() => ({
    subOpen: !!document.querySelector("#subpage.open"),
    title: (document.querySelector("#spTitle") || {}).textContent || "",
    fallback: /正在办理中|暂无已取得的证照/.test((document.querySelector("#spBody") || {}).textContent || "")
  }));
  ck("加载失败时打开静态占位子页（点击不被吞）", l6.subOpen && /资质证照/.test(l6.title) && l6.fallback, JSON.stringify(l6));
  ck("降级路径无脚本错误", errs2.length === 0, errs2.join(" | "));

  /* ---------- L7 零错误 ---------- */
  ck("全程无脚本错误", errs.length === 0, errs.join(" | "));

  console.log("\n" + (fail === 0 ? "✓" : "✗") + " license 按需加载 " + pass + "/" + (pass + fail));
  await b.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
