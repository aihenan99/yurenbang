/* 旧云端孤立文件清理 · 第 1 步：向站长手机发送验证码（复用 step1_send_proxy.js 链路） */
const ADM = require("./_admin");
const PK = "wbpk_Lt4Zxzyd4j1x3DZdRFyFF9_mGfhreB3aiE9eS2lsMIzIG6z3V4E1O01";
const PROXY = "https://xn--gmqq09al6z.cn/yrbapi/.cloud/auth";
(async () => {
  if (!ADM.spaced) { console.log("NO_PHONE"); return; }
  try {
    const r = await fetch(PROXY + "/v1/verification", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-wb-webapp-access-key": PK,
        "origin": "https://xn--gmqq09al6z.cn",
        "referer": "https://xn--gmqq09al6z.cn/",
        "user-agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36"
      },
      body: JSON.stringify({ phone_number: ADM.spaced, target: "ANY" })
    });
    const t = await r.text();
    console.log("status:", r.status);
    console.log("body:", t.slice(0, 400));
  } catch (e) {
    console.log("NET-ERR:", e.message, e.cause ? e.cause.message : "");
  }
})();
