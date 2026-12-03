--13cd2ff073dede68c552c23faecf80555857ade28e661c410c920365d3d6
Content-Disposition: form-data; name="worker.js"

/* ============================================================
 * tv-relay v5.0 纯转发机 【2026-11-16 清尸瘦身手术】
 * ------------------------------------------------------------
 * 职责一句话：tv.efcc.cc 的门卫 + 取货快递员（挂载方式：自定义域名）
 *
 *   ①门卫：页面/后台等保留区路径 → 301 送工具站新家 tl.efcc.cc
 *           （三仓分家既定边界，防旧管理面在本域复活）
 *   ②取货：其余一切路径 → GitHub 私仓 zhufenghua313/tv
 *           （2026-11-16 通仓开放，站长拍板：网站模式=凭地址取件、
 *            无目录列表、GitHub 侧私仓照旧全锁）
 *
 * 历史沿革：
 *   v4.9-v4.59  巨无霸时代（门卫+转发+旧后台+运动会+共享盘+123盘管理）
 *   2026-11-14  三仓分家——功能全部搬进 tl 新家，tv-relay 里的旧代码
 *               成了无人可达的尸体（43处运动会/191处共享盘/23处123盘）
 *   2026-11-16  通仓开放（白名单→保留区制）+ 清尸瘦身 v5.0（193KB→约6KB）
 *   2026-11-16  v5.1 根路径直通：/ 与 /index.html 不再送工具站，改为直读
 *               私仓 tv/index.html（应用下载门户，站长拍板）
 *   2026-11-16  v5.2 页面全放行：一切 .html/.htm 直读 tv 仓（一域一仓，
 *               保留区只剩别名与四目录，站长拍板"放行所有的文件页面"）
 *   2026-11-16  v5.3 保留地解禁：apps/soft/tool/share 四条历史改址
 *               通知撕除（老链接全失效，站长确认），保留区仅剩
 *               /portal /about 两条别名
 *   2026-11-16  v5.4 别名跳转 301→302+no-store（站长报"地址栏输入
 *               tv.efcc.cc 打开 tl"=浏览器缓存旧 301 实锤；服务器侧
 *               v5.3 已验证 / → 200 首页，病根在浏览器记性）
 *   2026-11-16  v5.5 内容类型修正（站长 QQ 浏览器"弹下载框 2.58KB
 *               download"实锤：GitHub vnd.github.raw 类型+nosniff
 *               禁猜=浏览器必下载；按扩展名改写 Content-Type，zh v2
 *               同款手术）
 *
 * 依赖绑定：secret_text GH_TV_TOKEN（私仓 tv 读取令牌）
 *           （旧绑定 TV_CONFIG/RESEND_API_KEY/SPORTS_PASSWORD 随尸体
 *             一并退役；KV 数据本体无损，tl 新家有自己的门牌）
 * 回滚保险：work/tvrelay_tongcang_20261116.js（手术前通仓完整版，
 *           可用完整 PUT 一键还原）
 * ============================================================ */

// ---- 模块①【取货通道表】主通道=私仓tv（contents API 带永久令牌）----
//      备胎：旧公仓33 raw + cnb镜像（封存期内兜底，按顺序轮询，命中即回）
const UPSTREAMS = [
  "https://api.github.com/repos/zhufenghua313/tv/contents/",
  "https://raw.githubusercontent.com/zhufenghua313/33/main/",
  "https://cnb.cool/zhufenghua313/zhufenghua313/-/raw/main/",
];

// ---- 模块②【门卫保留区清单】这些路径一律 301 → tl.efcc.cc ----
//      v5.3 起仅剩两条别名（/portal /about → 工具站介绍页）；
//      apps/soft/tool/share 四条历史改址通知已撕（站长确认老链接
//      全部失效，2026-11-16），四个名字解禁，tv 仓目录随便起名；
//      （取件地址必须是具体文件名——没有目录列表这扇门）
function isReserved(p) {
  return p === "/portal" || p === "/portal/" || p === "/about";
}

// ---- 模块②b【内容类型修正表】按扩展名改写 Content-Type ----
//      v5.5 新增：GitHub contents API 对 vnd.github.raw 送来的
//      类型是自造的 application/vnd.github.raw，浏览器不认识且
//      nosniff 禁猜 → 弹下载框（16:38 站长 QQ 浏览器实锤）。
//      按扩展名修成浏览器认的类型；不在表里的保持上游原样
const MIME = {
  "html": "text/html; charset=utf-8",
  "htm":  "text/html; charset=utf-8",
  "png":  "image/png",
  "jpg":  "image/jpeg",
  "jpeg": "image/jpeg",
  "gif":  "image/gif",
  "svg":  "image/svg+xml",
  "css":  "text/css; charset=utf-8",
  "js":   "application/javascript; charset=utf-8",
  "json": "application/json; charset=utf-8",
  "txt":  "text/plain; charset=utf-8",
  "md":   "text/plain; charset=utf-8",
  "m3u":  "audio/x-mpegurl; charset=utf-8",
  "m3u8": "audio/x-mpegurl; charset=utf-8",
  "conf": "text/plain; charset=utf-8",
  "yaml": "text/plain; charset=utf-8",
  "yml":  "text/plain; charset=utf-8",
  "apk":  "application/vnd.android.package-archive",
  "ico":  "image/x-icon",
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let p = url.pathname;

    // 【根路径直通 v5.1】/ 视同 /index.html（空路径在contents API=目录，需改写）
    if (p === "/") p = "/index.html";

    // 【门卫上岗】保留区→工具站新家，其余全部进取货通道
    //      v5.4 起用 302+禁缓存标签：301 会被浏览器永久记住（无
    //      Cache-Control 时更甚），改名/改向时旧记性甩不掉——
    //      16:36 站长"tv.efcc.cc 打开变 tl"实锤=浏览器缓存旧 301，
    //      服务器早已改好。别名属临时路牌，302 让浏览器每次来问
    if (isReserved(p)) {
      return new Response(null, {
        status: 302,
        headers: {
          "Location": 'https://tl.efcc.cc' + p + url.search,
          "Cache-Control": "no-store",
        },
      });
    }

    // 【取货上岗】按通道表轮询：命中即回；404 换下一家；全倒则报 404/502
    let saw404 = false;
    for (const base of UPSTREAMS) {
      try {
        let upstreamUrl = base + p.replace(/^\//, "");
        const _hdrs = base.startsWith("https://api.github.com")
          ? { "Authorization": "Bearer " + (env.GH_TV_TOKEN || ""),
              "User-Agent": "tv-relay",
              "Accept": "application/vnd.github.raw" }
          : undefined;
        const resp = await fetch(upstreamUrl, {
          redirect: "follow",
          cf: { cacheTtl: 0, cacheEverything: false },  // 每次回源，防陈旧（10-52事故教训）
          headers: _hdrs,
        });

        if (resp.ok) {
          // 【堵目录洞】contents API 对"目录路径"返回 JSON 清单（无 .raw 类型），
          // 对"文件"返回 vnd.github.raw——命中 JSON 即目录探底，一律拒绝；
          // 无后缀文件（如 cang/readme）不受影响
          const _ct = (resp.headers.get("content-type") || "");
          if (_ct.indexOf("application/json") >= 0 && _ct.indexOf("vnd.github.raw") < 0) {
            saw404 = true;
            continue;
          }
          const headers = new Headers(resp.headers);
          headers.delete("Content-Security-Policy");  // v5.6：GitHub API 防注入保险丝(default-src 'none')转发时摘除，否则内联样式全被掐死（2026-11-18 站长白版实锤）
          const ext = p.split(".").pop().toLowerCase();
          if (MIME[ext]) headers.set("Content-Type", MIME[ext]);  // v5.5：类型修正（治下载框）
          headers.set("Cache-Control", "public, max-age=60");
          headers.set("X-Relay-From", base.split("/")[2]);  // 出货通道铭牌（诊断用）
          return new Response(resp.body, { status: 200, headers });
        }

        if (resp.status === 404) saw404 = true;
      } catch (e) { /* 本通道故障，换下一家 */ }
    }

    return saw404
      ? new Response("Not Found", { status: 404 })
      : new Response("all upstreams failed", { status: 502 });
  },
};

--13cd2ff073dede68c552c23faecf80555857ade28e661c410c920365d3d6--
