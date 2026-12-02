/* 部署包冒烟测试（bundle-test）
   断言版：失败时 process.exit(1)，可进 npm run verify --e2e
   依赖：8793 服务（项目根，跑 /deploy-cn/index.html）+ 已 sync 的部署包
   验的是「打包产物能不能独立活起来」——和源码 8796 那条线互补：
   1) 8 个核心功能层标记全部在位（缺一层就是打包漏了）
   2) 本地资源无 404（chunk/bundle 路径必须与 html 对得上）
   3) 未触发自愈补载脚本（script[data-heal] === 0，说明一次加载成功）
   4) 点按进入：遮罩收起、栏目行渲染
   5) 全程无 pageerror

   注意：云端额度耗尽期间 /yrbapi 请求必然失败（402），属环境噪声，
   本测试只判本地同源资源，不把云端失败算作缺陷。
*/
const { chromium } = require("../helpers/pw.js").loadPlaywright();
const fs = require("node:fs");
/* 审核 H7（2026-10-29）：不能硬编码盘符路径（E:/...）——CI 是 Linux，
   existsSync 恒 false，SW 预缓存的根绝对路径 404 会被误判成部署包缺文件 */
const DEPLOY = require("node:path").resolve(__dirname, "..", "..", "deploy-cn");

/* 注意：这里不能叫 URL——会遮蔽全局 URL 构造函数（与项目里 var S 遮蔽词法 S 同类坑） */
const PAGE = "http://127.0.0.1:8793/deploy-cn/index.html?bt=" + Date.now();
const LAYERS = [
  ["app", "YRB_APP"], ["r23", "YRB_R23"], ["jj", "YRB_JJ"], ["gate", "YRB_GATE"],
  ["cloud", "YRB_CLOUD"], ["food", "YRB_FOOD"], ["access", "YRB_MYLIST"],
  /* 2026-11-05：pptview 改为按需层（首屏不该有），首屏包完整性改由 lazy.js 代表 */
  ["lazy", "YRB_LAZY"],
  /* 分享层从 admin.js 拆出来后，它是全员要用的那一半，必须在首屏 */
  ["share", "YRB_SHARE"]
];

let pass = 0, fail = 0;
function ck(name, cond, info) {
  if (cond) { pass++; console.log("  ✓ " + name + (info ? "  [" + info + "]" : "")); }
  else { fail++; console.log("  ✗ " + name + "  [" + (info || "") + "]"); }
}

(async () => {
  const b = await chromium.launch({ executablePath: require("../helpers/pw.js").chromePath() });
  const p = await b.newPage({ viewport: { width: 412, height: 900 } });

  const errs = [];
  const missing = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("response", (r) => {
    const u = new URL(r.url());
    if (u.origin !== "http://127.0.0.1:8793") return;   /* 云端 402 属环境噪声，不看 */
    if (r.status() < 400) return;
    /* 站点生产环境在根路径，本地却挂在 /deploy-cn/ 下：
       绝对路径 /assets/x 在本地必然 404。这类不算缺陷——
       只要 deploy-cn 里确实有这个文件，就是路径前缀造成的假象。 */
    if (fs.existsSync(DEPLOY + u.pathname)) return;
    /* 2026-11-04：/sbapi 是「同源云代理」，只有 _worker.js / nginx 才提供。
       本地 python -m http.server 必然 404，这是环境差异不是部署包缺文件，
       否则冒烟测试永远假红（2026-11-01 迁移到自建 Supabase 后就一直如此）。 */
    if (u.pathname.indexOf("/sbapi/") === 0) return;
    missing.push(u.pathname + " " + r.status());
  });

  await p.goto(PAGE, { waitUntil: "load", timeout: 30000 });
  await p.waitForTimeout(2500);

  /* 1. 功能层标记 */
  const s1 = await p.evaluate((list) => {
    const out = {};
    for (const item of list) out[item[0]] = !!window[item[1]];
    return {
      marks: out,
      heal: document.querySelectorAll("script[data-heal]").length,
      scripts: document.querySelectorAll("script[src]").length
    };
  }, LAYERS.map((x) => [x[0], x[1]]));
  const missingLayers = LAYERS.filter((x) => !s1.marks[x[0]]).map((x) => x[0]);
  ck("8 个核心功能层全部就位", missingLayers.length === 0,
    missingLayers.length ? "缺 " + missingLayers.join(",") : s1.scripts + " 个外链脚本");

  /* 2. 资源完整性 */
  ck("本地资源无 404", missing.length === 0, missing.slice(0, 4).join(", "));

  /* 2b. 按需层确实不在首屏——它们若又回到首屏，等于按需白做 */
  const s2b = await p.evaluate(() => ({
    ppt: !!window.YRB_PPT, adm: !!window.YRB_ADMIN_CONSOLE, lic: !!window.YRB_LICENSE
  }));
  ck("pptview 未进首屏包（按需加载生效）", s2b.ppt === false, "YRB_PPT=" + s2b.ppt);
  ck("admin 未进首屏包（点入口才加载）", s2b.adm === false, "YRB_ADMIN_CONSOLE=" + s2b.adm);
  ck("license 未进首屏包（2026-11-27 按需）", s2b.lic === false, "YRB_LICENSE=" + s2b.lic);

  /* 3. 一次加载成功，无需自愈 */
  ck("未触发自愈补载", s1.heal === 0, "data-heal 脚本 " + s1.heal + " 个");

  /* 4. 点按进入 */
  await p.mouse.click(206, 450);
  await p.waitForTimeout(1500);
  const s2 = await p.evaluate(() => {
    const sp = document.getElementById("splash");
    return {
      splashHidden: !!(sp && sp.classList.contains("hidden")),
      chips: [...document.querySelectorAll("#funcrow .f-chip")].map((e) => e.textContent.trim()),
      hasFeed: !!document.getElementById("feed")
    };
  });
  ck("点按收起遮罩进入主界面", s2.splashHidden);
  ck("栏目行渲染出按钮", s2.chips.length >= 2, JSON.stringify(s2.chips));
  ck("信息流容器在位", s2.hasFeed);

  /* 5. 无脚本错误 */
  ck("全程无 pageerror", errs.length === 0, errs.slice(0, 2).join(" | ").slice(0, 200));

  console.log("\n结果: " + pass + " 通过, " + fail + " 失败");
  await b.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL", e.message); process.exit(1); });
