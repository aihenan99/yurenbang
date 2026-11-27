/* 生产端注册流程真机验证（2026-11-27 注册完善后）
   实测三件事：
   1) 登录面板能打开，注册模式出现「再输一次密码」确认框
   2) 重名用户名（爱河南99）实时查重 → 红字提示
   3) 可用用户名 → hint 显示 ✓
   只读操作：不提交注册、不发验证码。 */
const fs = require("fs");
const path = require("path");

function findChrome() {
  const c = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  ];
  for (const x of c) { try { if (fs.existsSync(x)) return x; } catch (e) {} }
  return null;
}

const { chromium } = require(path.join(process.cwd(), "temp", "pw", "node_modules", "playwright-core"));
const SITE = "https://xn--gmqq09al6z.cn/";

(async () => {
  const b = await chromium.launch({ executablePath: findChrome(), headless: true, args: ["--no-sandbox"] });
  const ctx = await b.newContext({
    userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36",
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push("PAGEERROR: " + e.message.slice(0, 120)));
  await p.goto(SITE + "?t=" + Date.now(), { waitUntil: "domcontentloaded", timeout: 45000 });
  await p.waitForFunction(() => window.YRB_CLOUD && YRB_CLOUD.ready && YRB_CLOUD.ready(), null, { timeout: 30000 }).catch(() => {});
  const build = await p.evaluate(() => window.YRB_BUILD || "");
  await p.evaluate(() => YRB_CLOUD.openLogin());
  await p.waitForTimeout(800);
  await p.evaluate(() => { const g = document.querySelector("#lgGoReg"); if (g) g.click(); });
  await p.waitForTimeout(500);

  const r1 = await p.evaluate(() => {
    const cw = document.querySelector("#lgPwdCkWrap");
    return {
      sheetOpen: !!document.querySelector("#loginSheet.open"),
      btnText: (document.querySelector("#lgPwdSubmit") || {}).textContent || "",
      confirmVisible: !!cw && cw.style.display !== "none",
      confirmField: !!document.querySelector("#lgPwdCk")
    };
  });
  console.log("1) 注册模式与确认框:", JSON.stringify(r1));

  /* 重名：爱河南99 是库里的真实用户名 */
  await p.fill("#lgAcct", "爱河南99");
  await p.waitForTimeout(2200);
  const r2 = await p.evaluate(() => ({
    err: (document.querySelector("#lgErr") || {}).textContent || "",
    hint: (document.querySelector("#lgHint") || {}).textContent || ""
  }));
  console.log("2) 重名查重（爱河南99）:", JSON.stringify(r2), "=> 判定:", /已有人用/.test(r2.err) ? "✓ 正确拦截" : "✗ 未拦截");

  /* 可用名：随机后缀避免环境差异 */
  const free = "验证家长" + String(Date.now()).slice(-6);
  await p.fill("#lgAcct", free);
  await p.waitForTimeout(2200);
  const r3 = await p.evaluate(() => ({
    err: (document.querySelector("#lgErr") || {}).textContent || "",
    hint: (document.querySelector("#lgHint") || {}).textContent || ""
  }));
  console.log("3) 可用名查重（" + free + "）:", JSON.stringify(r3), "=> 判定:", /✓/.test(r3.hint) && !r3.err ? "✓ 正确放行" : "✗ 未放行");

  console.log("线上构建号:", build);
  console.log("页面错误:", errs.length ? errs.join(" | ") : "无");
  await b.close();
})().catch((e) => { console.error("FATAL:", e.message); process.exit(1); });
