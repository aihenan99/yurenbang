/* 育人帮 · 按需加载器（lazy.js，2026-11-05）
   ------------------------------------------------------------------
   为什么需要它：20 个功能层原本全部拼进 bundle.js，首开要下载并解析
   814.7KB（gzip 274KB），其中有些层只在特定操作时才用得上——比如
   pptview（只有打开 PPT 案例才需要）、casedit（只有编辑案例才需要）。
   把它们留在首屏包里，等于让每个人替少数操作付下载与解析成本。

   这一层只做一件事：给「按需层」一个统一入口，把它们的下载与解析
   推迟到真正用到的那一刻。它不改变任何业务层的内部结构。

   用法：
     YRB_LAZY.load("pptview").then(function(){ window.YRB_PPT.mount(...) })
     .catch(function(){ 走各层原有的降级分支 })
   约定：
     · 同一个层并发调用只发一次请求；成功后复用，失败后清掉缓存允许重试；
     · 加载地址带当前构建号（?v=），与 bundle 同版本，避免错层；
     · 不主动预热——预热就等于没按需，省流量是这一层存在的意义之一。

   入口代理（delegate，2026-11-27 新增）：
     有些层是「加载即自绑监听」结构（license/jiaojiao 等），直接移出首屏会让
     「第一次点入口」没人接——因为监听还没绑上。delegate 在首屏用一条捕获阶段
     委托守着这些入口：命中时先拦下点击 → 加载目标层 → 加载完成后重放这次点击，
     于是目标层自己的监听照常接管，业务代码一行不用改。这是让「自绑层」也能
     按需化的通用能力，新增时只需在 ENTRY 表加一条。
   ------------------------------------------------------------------ */
(function () {
  if (window.YRB_LAZY) { return; }

  var BUILD = String(window.YRB_BUILD || "").replace(/[^\d]/g, "");

  /* 按需层登记表：id → 文件 + 就位标记（与 health.js 的 LAYERS 同名同标记） */
  var MAP = {
    pptview: { js: "assets/pptview.js", flag: "YRB_PPT" },
    /* 后台管理（2026-11-05 从 admin.js 拆出分享层后）：只有管理员会打开，
       63.9KB 原始 / 21KB gzip，不该让每个家长替它付首屏成本 */
    admin: { js: "assets/admin.js", flag: "YRB_ADMIN_CONSOLE" },
    /* 资质证照 / 用户协议（2026-11-27）：低频入口，8.5KB。自绑层，靠下面的
       ENTRY 入口代理接住第一次点击；逻辑全在 license.js 内，app.js 不碰它。 */
    license: { js: "assets/license.js", flag: "YRB_LICENSE" }
  };

  /* 入口代理表：CSS 选择器 → { id: 按需层, act: 重放方式, sub: 降级子页 }
     act="click"：加载后把原事件重新派发一次（目标层自绑的监听会接管）。
     sub：加载失败时直接打开的内置子页（app.js 的静态占位），避免吞掉点击后
          界面毫无反应——注意 app.js 本身不监听这些入口按钮，只能靠 openSubpage。
     新增自绑层的按需化只需在此加一行，业务层无需感知。 */
  var ENTRY = [
    { sel: "#spLic", id: "license", act: "click", sub: "license" },
    { sel: "#spAgr", id: "license", act: "click", sub: "agreement" }
  ];

  var PENDING = {};   /* id → Promise（成功后保留） */
  var REQ = {};       /* id → 1（调用过，health 用它区分「没加载」与「加载失败」） */

  function load(id) {
    REQ[id] = 1;
    if (PENDING[id]) { return PENDING[id]; }

    var m = MAP[id];
    if (!m) { return Promise.reject(new Error("未知的按需层：" + id)); }
    /* 已经在包里（老缓存整包、或别处手动加载过）→ 直接当成功 */
    if (window[m.flag]) { return (PENDING[id] = Promise.resolve(window[m.flag])); }

    PENDING[id] = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = m.js + (BUILD ? "?v=" + BUILD : "");
      s.async = true;
      s.onload = function () {
        if (window[m.flag]) { resolve(window[m.flag]); }
        else { reject(new Error(m.flag + " 未就位")); }
      };
      s.onerror = function () { reject(new Error("加载失败：" + m.js)); };
      (document.head || document.documentElement).appendChild(s);
    });

    /* 失败不锁死：清掉缓存，下次调用还能再试（弱网下的常规路径） */
    PENDING[id].catch(function () { delete PENDING[id]; });
    return PENDING[id];
  }

  /* ---------- 入口代理：让「自绑层」也能按需化 ----------
     捕获阶段拦在 document 上（早于目标层自己绑的冒泡/捕获监听）：
       · 目标层已加载 → 放行，交给它自己的监听（正常路径）；
       · 未加载 → 拦下点击、加载目标层、完成后把事件重新派发一次；
       · 加载失败 → 不吞点击，冒泡给 app.js 的 openSubpage 走静态占位降级。
     __yrbLazyReplay 标记：重放的点击直接放行，避免再次进入代理造成死循环。 */
  function installEntries() {
    if (!ENTRY.length || document.__yrbLazyEntryReady) { return; }
    document.__yrbLazyEntryReady = true;
    document.addEventListener("click", function (e) {
      if (e.__yrbLazyReplay) { return; }
      var t = e.target && e.target.closest ? e.target : (e.target && e.target.parentElement);
      if (!t || !t.closest) { return; }
      for (var i = 0; i < ENTRY.length; i++) {
        var en = ENTRY[i];
        if (!t.closest(en.sel)) { continue; }
        var m = MAP[en.id];
        if (!m) { continue; }
        /* 已加载（或曾经请求过且已就位）→ 别插手，目标层自己的监听会处理 */
        if (window[m.flag]) { return; }
        /* 首次命中：拦下，加载，完成后重放 */
        e.preventDefault();
        e.stopImmediatePropagation();
        var target = e.target, evType = e.type;
        load(en.id).then(function () {
          if (en.act === "click" && target && target.dispatchEvent) {
            var ev = new MouseEvent(evType, { bubbles: true, cancelable: true });
            ev.__yrbLazyReplay = true;
            target.dispatchEvent(ev);
          }
        }).catch(function () {
          /* 加载失败：app.js 不监听这些入口按钮，重放点击也不会有人接管。
             直接调 openSubpage 打开 app.js 的静态占位子页，让用户至少看到内容，
             而不是点了没反应。license.js 带 localStorage 缓存，重进仍可能在位。 */
          try {
            if (typeof window.openSubpage === "function" && en.sub) { window.openSubpage(en.sub); }
          } catch (err) {}
        });
        return;
      }
    }, true /* 捕获阶段，抢在目标层自绑监听之前 */);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", installEntries);
  } else { installEntries(); }

  window.YRB_LAZY = {
    load: load,
    isLoaded: function (id) { var m = MAP[id]; return !!(m && window[m.flag]); },
    isRequested: function (id) { return !!REQ[id]; },
    layers: function () { return Object.keys(MAP); },
    version: "2"
  };
})();
