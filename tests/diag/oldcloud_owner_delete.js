/* 旧云端孤立文件清理 · 第 2 步：验证码登录（文件所有者=站长）→ storage.remove 删除
   用法：node temp/oldcloud_delete_step2_run.js <验证码>
   删除目标（7 个）：
     shared/2110319594408247296/video/ 3 个 webm（无引用孤儿）
     shared/2110319594408247296/case/ 3 个 PPT webm（案例记录已删）
     shared/2111759818686472192/case/ 1 个 PPT webm（他人名下，预计 403，单独尝试） */
const fs = require("fs");
const path = require("path");

const CODE = process.argv[2] || "";
if (!/^\d{4,6}$/.test(CODE)) { console.error("用法：node temp/oldcloud_delete_step2_run.js <4-6位验证码>"); process.exit(1); }

const ADM = require("./_admin");
const PK = "wbpk_Lt4Zxzyd4j1x3DZdRFyFF9_mGfhreB3aiE9eS2lsMIzIG6z3V4E1O01";
const SITE = "https://xn--gmqq09al6z.cn/";

const CHAL_FP = path.join(process.cwd(), "temp", "oldcloud_otp_challenge.json");
const chal = JSON.parse(fs.readFileSync(CHAL_FP, "utf8"));
const VERIFICATION_ID = chal.verification_id || chal.verificationId;
if (!VERIFICATION_ID) { console.error("挑战凭证缺失，请先重跑第 1 步"); process.exit(1); }

const OWNED = [
  "shared/2110319594408247296/video/1791975829835-0-5vzmyr.webm",
  "shared/2110319594408247296/video/1791983574123-0-auh6wc.webm",
  "shared/2110319594408247296/video/1792542230158-0-34a5dc.webm",
  "shared/2110319594408247296/case/1792588839752-0-ttdiga.webm",
  "shared/2110319594408247296/case/1792635855950-0-9101c9.webm",
  "shared/2110319594408247296/case/1792747222236-0-x2yqtt.webm",
];
const FOREIGN = "shared/2111759818686472192/case/1792758913458-0-kuli04.webm";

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

(async () => {
  const b = await chromium.launch({ executablePath: findChrome(), headless: true, args: ["--no-sandbox"] });
  const ctx = await b.newContext({
    userAgent: "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36",
    viewport: { width: 390, height: 844 },
    serviceWorkers: "block",
  });
  const p = await ctx.newPage();
  await p.goto(SITE + "?t=" + Date.now(), { waitUntil: "domcontentloaded", timeout: 45000 });

  /* 用站点自带的 vendored SDK（0.1.4-dev，含 storage.remove），客户端指向旧云端 /yrbapi 代理 */
  const boot = await p.evaluate(async () => {
    if (!window.WorkBuddyCloud || !window.WorkBuddyCloud.createWorkBuddyCloud) {
      await new Promise((res) => {
        const s = document.createElement("script");
        s.src = "/assets/vendor/cloud-sdk.global.js";
        s.onload = res; s.onerror = res;
        document.head.appendChild(s);
      });
    }
    if (!window.WorkBuddyCloud || !window.WorkBuddyCloud.createWorkBuddyCloud) return { err: "SDK 加载失败" };
    window.__cl = window.WorkBuddyCloud.createWorkBuddyCloud({
      endpoint: location.origin + "/yrbapi",
      oauthRelayBaseUrl: "https://www.workbuddy.cn/v2/as/genie-baas/oauth",
      publishableKey: "wbpk_Lt4Zxzyd4j1x3DZdRFyFF9_mGfhreB3aiE9eS2lsMIzIG6z3V4E1O01",
    });
    return { ok: true, hasRemove: typeof (window.__cl.storage && window.__cl.storage.remove) === "function" };
  });
  console.log("boot:", JSON.stringify(boot));
  if (!boot.ok) { await b.close(); process.exit(1); }

  /* 验证码登录 */
  const login = await p.evaluate(async (payload) => {
    try {
      const r = await window.__cl.auth.verifyOtp(payload);
      if (r && r.error) return { err: (r.error.message || r.error.error_description || JSON.stringify(r.error)).slice(0, 200) };
      const s = await window.__cl.auth.getSession();
      const u = s && s.data && s.data.user;
      return { ok: true, uid: u && u.id, name: u && u.name };
    } catch (e) { return { err: String(e.message).slice(0, 200) }; }
  }, { phone: ADM.phone, verificationId: VERIFICATION_ID, isExistingUser: true, token: CODE });
  console.log("login:", JSON.stringify(login));
  if (!login.ok) { await b.close(); process.exit(1); }
  if (login.uid !== "2110319594408247296") {
    console.log("WARN: 登录身份不是文件所有者 2110319594408247296，删除可能被拒");
  }

  /* 删除：自己名下 6 个一批；他人名下 1 个单独试 */
  const delOwn = await p.evaluate(async (paths) => {
    try {
      const r = await window.__cl.storage.remove(paths);
      return { raw: JSON.stringify(r && (r.data || r.error || r)).slice(0, 300) };
    } catch (e) { return { err: String(e.message).slice(0, 200) }; }
  }, OWNED);
  console.log("delete_owned:", JSON.stringify(delOwn));

  const delForeign = await p.evaluate(async (pth) => {
    try {
      const r = await window.__cl.storage.remove([pth]);
      return { raw: JSON.stringify(r && (r.data || r.error || r)).slice(0, 300) };
    } catch (e) { return { err: String(e.message).slice(0, 200) }; }
  }, FOREIGN);
  console.log("delete_foreign:", JSON.stringify(delForeign));

  /* 登出，不留会话 */
  await p.evaluate(async () => { try { await window.__cl.auth.signOut(); } catch (e) {} });
  await b.close();
  console.log("done");
})().catch((e) => { console.error("FATAL:", e.message); process.exit(1); });
