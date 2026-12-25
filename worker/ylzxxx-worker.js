const UPSTREAMS = [
  /* 【2026-11-14 IP工具日】主货源升级：api contents 通道（带令牌，今晚实测最稳）
     保险绳：tl raw → 33 仓 raw → cnb 镜像 */
  "https://api.github.com/repos/zhufenghua313/tl/contents/",
  "https://raw.githubusercontent.com/zhufenghua313/tl/main/",
  "https://raw.githubusercontent.com/zhufenghua313/33/main/",
  /* 【2026-11-15 01:00 cnb 镜像已踢除：其内容是分家前旧版（带 tv.efcc.cc 旧字样）——
     回退到它=给用户看错版页面，宁可 502 让用户重试。站长实测抓到现行 */
];

/* 【v4.20】M3 报名：默认项目表（管理员以后可在 KV events_json 覆盖）
   grades: "all"=全员 / "3-5"=仅三至五年级（需求第3条） */
const DEFAULT_EVENTS = [
  { name: "60米", type: "径赛", grades: "all" },
  { name: "200米", type: "径赛", grades: "all" },
  { name: "400米", type: "径赛", grades: "3-5" },
  { name: "4×100米混合接力", type: "径赛", grades: "3-5", team: true },
  { name: "跳高", type: "田赛", grades: "all" },
  { name: "跳远", type: "田赛", grades: "all" },
  { name: "铅球", type: "田赛", grades: "3-5" },
]; /* v4.26 修正：铅球仅高年级（2025真实程序册：一年级只有60m/200m/跳高/跳远） */

const enc = new TextEncoder();

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function hmacHex(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/* —— 密码管理（KV 优先，首次从 CF 变量搬入 KV） —— */
/* =====【v4.32】WebDAV 共享仓库统一工具（按月归档：根/2026/11/文件） ===== */
function davSeg(dir) { return String(dir || "").split("/").filter(Boolean).map(encodeURIComponent).join("/"); }
async function davCreds(env) {
  try { return JSON.parse((await TVKV.get("share_webdav_creds")) || "null"); } catch (e) { return null; }
}
async function davPropfind(env, dir) {
  const creds = await davCreds(env);
  if (!creds || !creds.account || !creds.password) return { err: "后台未配置 123 网盘凭据" };
  const auth = btoa(creds.account + ":" + creds.password);
  let r = null;
  try { r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(dir), { method: "PROPFIND", headers: { "Authorization": "Basic " + auth, "Depth": "1" } }); } catch (e) { return { err: "123网盘连接异常: " + (e && e.message ? e.message : e) }; }
  if (r.status !== 207) return { err: "123 网盘连接失败（" + r.status + "）" };
  const xml = await r.text();
  const entries = [];
  for (const b of xml.split("<D:response>").slice(1)) {
    const nm = (b.match(/<D:displayname>([^<]*)<\/D:displayname>/) || [])[1] || "";
    const sz = parseInt((b.match(/<D:getcontentlength>(\d+)<\/D:getcontentlength>/) || [])[1] || "0", 10);
    const isDir = b.indexOf("<D:collection") >= 0;
    /* v4.59：修改时间（文件夹排序/显示用——站长14:38） */
    const mt = Date.parse((b.match(/<D:getlastmodified>([^<]+)<\/D:getlastmodified>/) || [])[1] || "") || 0;
    if (nm) entries.push({ name: decodeURIComponent(nm), size: sz, isDir, mt, auth });
  }
  return { entries, auth };
}
/* v4.59d：123盘WebDAV不支持COPY(500)——流式逐文件复制（GET跟随重定向→PUT，不落内存）
   （16:15站长实测复制"网络异常"第二层病根；MOVE实测可用） */
async function davCopyAny(auth, from, dest) {
  const H = { "Authorization": "Basic " + auth };
  /* v4.59f修：isDir不能靠"带斜杠PROPFIND返207"判——123盘对文件+斜杠也返207（16:50站长实测
     复制文件建出空文件夹实锤）。改为不带斜杠PROPFIND+解析collection标记 */
  const isDir = await (async () => {
    const r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(from), { method: "PROPFIND", headers: { ...H, "Depth": "0" } });
    if (r.status !== 207) return false;
    const t = await r.text();
    return t.indexOf("<D:collection") >= 0 || t.indexOf("<collection") >= 0;
  })();
  if (!isDir) {
    /* 单文件：流式 GET→PUT */
    const g = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(from), { headers: H });
    if (!g.ok && g.status !== 302) return "读取源文件失败（" + g.status + "）";
    const p = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(dest), { method: "PUT", headers: H, body: g.body });
    if (p.status !== 201 && p.status !== 204 && p.status !== 200) return "写入目标失败（" + p.status + "）";
    return null;
  }
  /* 目录：MKCOL+递归 */
  const mk = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(dest) + "/", { method: "MKCOL", headers: H });
  if (mk.status !== 201 && mk.status !== 405 && mk.status !== 200) return "建目录失败（" + mk.status + "）";
  const r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(from) + "/", { method: "PROPFIND", headers: { ...H, "Depth": "1" } });
  if (r.status !== 207) return "列目录失败（" + r.status + "）";
  const xml = await r.text();
  const selfName = from.split("/").pop();
  for (const b of xml.split("<D:response>").slice(1)) {
    const nm = (b.match(/<D:displayname>([^<]*)<\/D:displayname>/) || [])[1] || "";
    if (!nm || nm === selfName) continue;
    const sub = decodeURIComponent(nm);
    const isSubDir = b.indexOf("<D:collection") >= 0;
    const err = await davCopyAny(auth, from + "/" + sub, dest + "/" + sub);
    if (err) return err;
  }
  return null;
}
async function davListReal(env) {
  /* v4.32 层级聚合：根 → 年份(20XX) → 月份(01-12)；files[].path=""(根)或"2026/11" */
  const root = await davPropfind(env, "");
  if (root.err) return { err: root.err, files: [], auth: null };
  const files = [];
  for (const e of root.entries) {
    if (!e.isDir) files.push({ name: e.name, size: e.size, path: "", mt: e.mt });
    else if (/^20\d{2}$/.test(e.name)) {
      const yr = await davPropfind(env, e.name);
      if (yr.err) continue;
      for (const m of yr.entries) {
        if (!m.isDir) files.push({ name: m.name, size: m.size, path: e.name, mt: m.mt });
        else if (/^\d{2}$/.test(m.name) && parseInt(m.name, 10) >= 1 && parseInt(m.name, 10) <= 12) {
          const mf = await davPropfind(env, e.name + "/" + m.name);
          if (mf.err) continue;
          for (const f of mf.entries) if (!f.isDir) files.push({ name: f.name, size: f.size, path: e.name + "/" + m.name, mt: f.mt });
          /* v4.56：月目录下的批次子目录（多文件上传自动归档）递归一层——
             站长13:33"自动建目录放一起才方便后台寻找" */
          else if (f.isDir && f.name.indexOf(".") !== 0) {
            const bf = await davPropfind(env, e.name + "/" + m.name + "/" + f.name);
            if (bf.err) continue;
            for (const b of bf.entries) if (!b.isDir) files.push({ name: b.name, size: b.size, path: e.name + "/" + m.name + "/" + f.name, mt: b.mt });
          }
        }
      }
    }
  }
  files.sort((a, b) => (b.mt || 0) - (a.mt || 0)); /* v4.59：默认最新在前（站长14:38） */
  return { err: null, files, auth: root.auth };
}
/* v4.58 QPS 减负（12-02 客服确认 WebDAV 有 QPS 限制）：davList 单次=根+年+12月
   共14个PROPFIND，高频调用是限流元凶——缓存60s（KV），写操作后 davInvalidate 失效 */
async function davList(env, opts) {
  if (!TVKV) return davListReal(env); /* KV未就绪时降级直查（保命罩） */
  const CK = "share_davlist_cache";
  if (!(opts && opts.force)) {
    try {
      const c = JSON.parse((await TVKV.get(CK)) || "null");
      if (c && c.v && Date.now() - c.t < 60000) return c.v;
    } catch (e) { }
  }
  const L = await davListReal(env);
  if (!L.err) { try { await TVKV.put(CK, JSON.stringify({ t: Date.now(), v: L }), { expirationTtl: 300 }); } catch (e) { } }
  return L;
}
async function davInvalidate(env) { try { if (TVKV) await TVKV.delete("share_davlist_cache"); } catch (e) { } }
async function davEnsureMonth(env) {
  /* v4.32 当月目录（北京时间；Worker跑UTC+8h再取），无则 MKCOL（405=已存在） */
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const creds = await davCreds(env);
  if (!creds) return { err: "后台未配置" };
  const auth = btoa(creds.account + ":" + creds.password);
  for (const d of [year, year + "/" + month]) {
    const r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(d), { method: "MKCOL", headers: { "Authorization": "Basic " + auth } });
    if (r.status !== 201 && r.status !== 405 && r.status !== 200 && r.status !== 301) return { err: "建月目录失败（" + r.status + "）" };
  }
  return { err: null, dir: year + "/" + month, auth };
}

async function getPwHash(env) {
  let h = await TVKV.get("pw_hash");
  if (!h) {
    h = await sha256Hex(env.SPORTS_PASSWORD || "huanle-yundonghui-2026");
    await TVKV.put("pw_hash", h);
  }
  return h;
}
async function tokenOf(env) {
  return hmacHex(await getPwHash(env), "sports-auth-v1");
}
function randomToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return [...b].map(x => x.toString(16).padStart(2, "0")).join("");
}

/* ——【v4.12】忘记密码页（输邮箱） —— */
function forgotPage(msg) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>WorkBuddy 应用平台 · 找回密码</title><style>
:root{--deep:#14213D;--gold:#D9A521;--goldL:#E8BC4F;}
*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:"Microsoft YaHei",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#f0f2f5;}
.box{background:#fff;border:1px solid #d7dfea;border-radius:16px;
padding:38px 34px;width:min(92vw,380px);text-align:center;box-shadow:0 12px 32px rgba(9,30,66,.12);}
h1{color:#fff;font-size:21px;margin-bottom:6px;}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--goldL);margin-right:8px;animation:br 2s infinite;}
@keyframes br{50%{opacity:.25;}}
p{color:#5F7188;font-size:13px;margin-bottom:20px;line-height:1.7;}
input{width:100%;padding:13px 16px;border-radius:10px;border:1px solid rgba(255,255,255,.2);
background:rgba(255,255,255,.08);color:#fff;font-size:15px;margin-bottom:14px;outline:none;text-align:center;}
button{width:100%;padding:13px;border:none;border-radius:10px;font-size:15px;font-weight:bold;cursor:pointer;
background:linear-gradient(135deg,var(--gold),var(--goldL));color:#14213D;}
.msg{font-size:13.5px;margin-bottom:14px;border-radius:8px;padding:10px;}
.msg.ok{color:#7FE0A8;background:rgba(46,125,79,.15);}
.msg.err{color:#E88;background:rgba(176,58,46,.15);}
a{color:var(--goldL);font-size:12.5px;text-decoration:none;display:inline-block;margin-top:16px;opacity:.8;}
</style></head><body><nav style="position:fixed;top:0;left:0;right:0;z-index:50;background:#f0f2f5;backdrop-filter:blur(8px)"><div style="max-width:900px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box"><a href="/" style="display:flex;align-items:center;gap:9px;color:#1B4A7A;font-weight:700;font-size:14.5px;letter-spacing:1.5px;text-decoration:none"><span style="width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);flex:none"></span>欢乐工具站</a><span style="display:flex;gap:8px"><a href="/share/admin.html" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">⚙️ 后台管理</a><a href="/" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">← 返回工具站</a></span></div></nav><div class="box">
<h1><span class="dot"></span>找回密码</h1>
<p>输入您注册的邮箱<br>我们会发一封改密码的邮件给您</p>
${msg ? `<div class="msg ${msg.ok ? "ok" : "err"}">${msg.text}</div>` : ""}
<form method="POST" action="/soft/__auth/forgot">
<input type="email" name="email" placeholder="您的邮箱" required autofocus>
<button type="submit">发送找回邮件</button></form>
<a href="/apps/sports/index.html">← 返回登录</a>
</div></body></html>`;
}

/* ——【v4.12】重置密码页 —— */
function resetPage(token, msg) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>WorkBuddy 应用平台 · 设置新密码</title><style>
:root{--deep:#14213D;--gold:#D9A521;--goldL:#E8BC4F;}
*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:"Microsoft YaHei",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#f0f2f5;}
.box{background:#fff;border:1px solid #d7dfea;border-radius:16px;
padding:38px 34px;width:min(92vw,380px);text-align:center;box-shadow:0 12px 32px rgba(9,30,66,.12);}
h1{color:#fff;font-size:21px;margin-bottom:6px;}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--goldL);margin-right:8px;animation:br 2s infinite;}
@keyframes br{50%{opacity:.25;}}
p{color:#5F7188;font-size:13px;margin-bottom:20px;}
input{width:100%;padding:13px 16px;border-radius:10px;border:1px solid rgba(255,255,255,.2);
background:rgba(255,255,255,.08);color:#fff;font-size:15px;margin-bottom:14px;outline:none;text-align:center;}
button{width:100%;padding:13px;border:none;border-radius:10px;font-size:15px;font-weight:bold;cursor:pointer;
background:linear-gradient(135deg,var(--gold),var(--goldL));color:#14213D;}
.msg{font-size:13.5px;margin-bottom:14px;border-radius:8px;padding:10px;}
.msg.ok{color:#7FE0A8;background:rgba(46,125,79,.15);}
.msg.err{color:#E88;background:rgba(176,58,46,.15);}
a{color:var(--goldL);font-size:12.5px;text-decoration:none;display:inline-block;margin-top:16px;opacity:.8;}
</style></head><body><nav style="position:fixed;top:0;left:0;right:0;z-index:50;background:#f0f2f5;backdrop-filter:blur(8px)"><div style="max-width:900px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box"><a href="/" style="display:flex;align-items:center;gap:9px;color:#1B4A7A;font-weight:700;font-size:14.5px;letter-spacing:1.5px;text-decoration:none"><span style="width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);flex:none"></span>欢乐工具站</a><span style="display:flex;gap:8px"><a href="/share/admin.html" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">⚙️ 后台管理</a><a href="/" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">← 返回工具站</a></span></div></nav><div class="box">
<h1><span class="dot"></span>设置新密码</h1>
<p>来自邮件的重置链接 · 15分钟内有效</p>
${msg ? `<div class="msg ${msg.ok ? "ok" : "err"}">${msg.text}</div>` : ""}
<form method="POST" action="/soft/__auth/reset">
<input type="hidden" name="token" value="${token.replace(/"/g, "&quot;")}">
<input type="password" name="newpw" minlength="6" placeholder="新密码（至少6位）" autocomplete="new-password" required>
<button type="submit">保存新密码</button></form>
<a href="/apps/sports/index.html">← 返回登录</a>
</div></body></html>`;
}

/* —— 登录页（深蓝金，配门户同款皮肤） —— */
function loginPage(next, wrong, wrongMsg) {
  /* v4.27：标签页标题随入口走（站长截图指正：标签页标题随入口走） */
  const isStation = (next || "").indexOf("station-admin") >= 0;
  const isPlatform = (next || "").indexOf("platform") >= 0;
  const icon = isStation ? "%F0%9F%9B%A0" : isPlatform ? "%F0%9F%A7%B1" : "%F0%9F%8F%83";
  const _favEmoji = (e) => "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Ctext x='32' y='42' font-size='32' text-anchor='middle'%3E" + e + "%3C/text%3E%3C/svg%3E";
  const _favPlat = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Crect width='24' height='24' rx='5' fill='%2314213D'/%3E%3Cg fill='none' stroke='%23E8BC4F' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 8l8-4 8 4-8 4-8-4z'/%3E%3Cpath d='M4 8v8l8 4 8-4V8'/%3E%3Cpath d='M12 12v8'/%3E%3C/g%3E%3C/svg%3E";
  const _favCross = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cg stroke-linecap='round' fill='none'%3E%3Cpath d='M19 17L45 43' stroke='%23E8BC4F' stroke-width='6'/%3E%3Cpath d='M45 43l7 7' stroke='%23E8BC4F' stroke-width='10'/%3E%3Cpath d='M45 17L19 43' stroke='%239FB2D6' stroke-width='6'/%3E%3Ccircle cx='45' cy='17' r='7' stroke='%239FB2D6' stroke-width='5'/%3E%3Cpath d='M19 43l-6 6' stroke='%239FB2D6' stroke-width='10'/%3E%3C/g%3E%3C/svg%3E";
  const favURI = isPlatform ? _favPlat : isStation ? _favCross : _favEmoji("%F0%9F%8F%83");
  const title = isStation ? "WorkBuddy 应用平台后台登录" : isPlatform ? "程序制作平台登录" : "运动会管理系统登录";
  const pwName = isStation ? "pw_station" : isPlatform ? "pw_factory" : "pw_sports";
  const nextVal = (next || "/apps/sports/home.html").replace(/"/g, "&quot;");
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>${title}</title><link rel="icon" href="${favURI}"><style>
:root{--deep:#1B4A7A;--gold:#C9A227;--goldL:#E8BC4F;}
*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:"Microsoft YaHei",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#f0f2f5;}
.box{background:#fff;border:1px solid #d7dfea;border-radius:16px;
padding:38px 34px;width:min(92vw,380px);text-align:center;box-shadow:0 12px 32px rgba(9,30,66,.12);}
h1{color:#1B4A7A;font-size:22px;margin-bottom:6px;}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--goldL);margin-right:8px;
animation:br 2s infinite;}
@keyframes br{50%{opacity:.25;}}
p{color:#5F7188;font-size:13.5px;margin-bottom:24px;}
input{width:100%;padding:13px 16px;border-radius:10px;border:1.5px solid #d7dfea;
background:#fff;color:#1B4A7A;font-size:15px;margin-bottom:14px;outline:none;text-align:center;letter-spacing:1px;}
input:focus{border-color:#1B4A7A;}
button{width:100%;padding:13px;border:none;border-radius:10px;cursor:pointer;font-size:15px;font-weight:bold;
background:#1B4A7A;color:#fff;}
button:hover{background:#153a61;}
.err{color:#c0392b;margin-bottom:12px;font-size:13.5px;}
a{color:#1B4A7A;font-size:12.5px;text-decoration:none;display:inline-block;margin-top:18px;}
.tabs{display:flex;gap:6px;margin-bottom:16px;}
.tab{flex:1;padding:10px 4px;border-radius:10px;border:1px solid #d7dfea;background:#fff;color:#5F7188;font-size:13px;cursor:pointer;font-family:inherit;font-weight:600;}
.tab.on{background:linear-gradient(135deg,var(--gold),var(--goldL));color:#14213D;border-color:var(--gold);}
form.pane{display:none;}form.pane.on{display:block;}
.hint{color:#8A97A8;font-size:12px;margin-top:6px;line-height:1.6;}
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2314213D'/%3E%3Ctext x='32' y='44' font-size='34' text-anchor='middle' fill='%23E8BC4F'%3E${icon}%3C/text%3E%3C/svg%3E">
</style></head><body><nav style="position:fixed;top:0;left:0;right:0;z-index:50;background:#f0f2f5;backdrop-filter:blur(8px)"><div style="max-width:900px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box"><a href="/" style="display:flex;align-items:center;gap:9px;color:#1B4A7A;font-weight:700;font-size:14.5px;letter-spacing:1.5px;text-decoration:none"><span style="width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);flex:none"></span>欢乐工具站</a><a href="/" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">← 返回工具站</a></div></nav>${isStation ? '<a href="/apps/station-admin/index.html" style="position:fixed;top:12px;right:14px;font-size:14px;color:#5F7188;text-decoration:none;border:1px solid #d7dfea;padding:7px 14px;border-radius:99px;background:#fff;box-shadow:0 2px 8px rgba(9,30,66,.08)">🛠 后台管理</a>' : ''}<div class="box">
<h1><span class="dot"></span>${title}</h1>
<p>${isStation || isPlatform ? "请输入进入密码" : "请选择身份登录"}</p>
${wrong ? '<div class="err">' + (wrongMsg || "密码不对，请重试") + '</div>' : ""}
${(isStation || isPlatform) ? `
<form method="POST" action="/soft/__auth" id="huanleForm" onsubmit="try{var c=document.getElementById('rpChk'),i=document.getElementById('huanlePw'),K='rp-huanle';if(c&&c.checked){localStorage.setItem(K,i.value)}else{localStorage.removeItem(K)}}catch(e){}return true;">
<div style="position:relative">
<input type="password" name="${pwName}" placeholder="进入密码" autocomplete="current-password" data-form-id="${isStation ? "station-admin" : "platform"}" id="huanlePw" required style="padding-right:56px;text-align:left">
<button type="button" id="eyeBtn" tabindex="-1" onclick="var e=document.getElementById('huanlePw');e.type=e.type==='password'?'text':'password';this.textContent=e.type==='password'?'👁':'🙈';e.focus()" style="position:absolute;right:10px;top:50%;transform:translateY(-50%);background:none;border:none;cursor:pointer;font-size:18px;padding:4px 2px;color:#8A97A8;line-height:1">👁</button>
</div>
<label style="display:flex;align-items:flex-start;justify-content:flex-start;gap:8px;color:#5F7188;font-size:12.5px;margin-bottom:10px;cursor:pointer;text-align:left"><input type="checkbox" id="rpChk" style="width:15px;height:15px;margin:1px 0 0;flex-shrink:0;cursor:pointer"> 记住密码（本机·下次自动填好）</label>
<input type="hidden" name="next" value="${nextVal}">
<button type="submit">进 入</button></form>
<div style="margin-top:8px"><a href="/soft/__auth/forgot" style="font-size:12.5px">忘记密码？用邮箱重置</a></div>
<a href="/">← 返回应用平台</a>
</div>
<script>
/* v4.27f 站长方案：自己管记住密码（不勾=清干净），不靠浏览器 */
(function(){
  var K='rp-huanle';
  var i=document.getElementById('huanlePw'),c=document.getElementById('rpChk');
  var saved=null;try{saved=localStorage.getItem(K)}catch(e){}
  if(saved){i.value=saved;c.checked=true;}else{i.value='';}
  /* 2026-12-16 根治"点击登录没反应"：
     去掉 readonly 锁+200ms 清空——那套防自动填充会跟浏览器自动填密码打架，
     造成"看着有密码实际是空的"→点进入被浏览器静默拦截。浏览器自动填+本站记住密码，双轨并行 */
  document.getElementById('huanleForm').addEventListener('submit',function(){
    try{ if(c.checked) localStorage.setItem(K,i.value); else localStorage.removeItem(K); }catch(e){}
  });
})();
</script>
</body></html>` : `
<div class="tabs">
<button type="button" class="tab on" data-t="class" onclick="sw('class')">🧑‍🏫 班主任</button>
<button type="button" class="tab" data-t="scorer" onclick="sw('scorer')">📋 成绩录入员</button>
<button type="button" class="tab" data-t="admin" onclick="sw('admin')">🛠 管理员</button>
</div>
<form method="POST" action="/soft/__auth" class="pane on" id="p-class">
<input type="text" name="username" placeholder="用户名（如 yinianji1ban）" autocomplete="off" style="margin-bottom:8px" id="clsUser">
<input type="password" name="pw_user" placeholder="账号密码" autocomplete="new-password" id="clsPw">
<label style="display:flex;align-items:center;justify-content:center;gap:6px;color:#5F7188;font-size:12px;margin:6px 0 10px;cursor:pointer"><input type="checkbox" id="rpCls" style="width:14px;height:14px;margin:0;flex-shrink:0;cursor:pointer"> 记住账号密码（本机）</label>
<input type="hidden" name="rt" value="class">
<input type="hidden" name="next" value="${nextVal}">
<button type="submit">进 入</button>
<div class="hint">本班报名表填写 · 查看成绩与各种表格</div>
</form>
<form method="POST" action="/soft/__auth" class="pane" id="p-scorer">
<input type="text" name="username" placeholder="用户名（如 luquyuan1）" autocomplete="off" style="margin-bottom:8px" id="scrUser">
<input type="password" name="pw_user" placeholder="账号密码" autocomplete="new-password" id="scrPw">
<label style="display:flex;align-items:center;justify-content:center;gap:6px;color:#5F7188;font-size:12px;margin:6px 0 10px;cursor:pointer"><input type="checkbox" id="rpScr" style="width:14px;height:14px;margin:0;flex-shrink:0;cursor:pointer"> 记住账号密码（本机）</label>
<input type="hidden" name="rt" value="scorer">
<input type="hidden" name="next" value="${nextVal}">
<button type="submit" style="background:linear-gradient(135deg,#4A6DA7,#5B7EC4);color:#fff">进 入</button>
<div class="hint">比赛当天录入各场次成绩与名次</div>
</form>
<form method="POST" action="/soft/__auth" class="pane" id="p-admin">
<input type="text" name="username" placeholder="管理账号（总管理员留空）" autocomplete="off" style="margin-bottom:8px">
<input type="password" name="${pwName}" placeholder="密码 / 进入密码" autocomplete="new-password" id="admPw">
<label style="display:flex;align-items:center;justify-content:center;gap:6px;color:#5F7188;font-size:12px;margin:6px 0 10px;cursor:pointer"><input type="checkbox" id="rpAdm" style="width:14px;height:14px;margin:0;flex-shrink:0;cursor:pointer"> 记住密码（本机·与程序制作平台共用）</label>
<input type="hidden" name="rt" value="admin">
<input type="hidden" name="next" value="${nextVal}">
<button type="submit">进 入</button>
<div class="hint">总管理员：只填进入密码（忘记可用邮箱重置）<br>程序管理员：填账号+密码（忘记密码请联系总管理员重置）</div>
<div style="margin-top:8px"><a href="/soft/__auth/forgot" style="font-size:12px;margin-top:0">总管理员忘记密码？用邮箱重置</a></div>
</form>
<a href="/">← 返回应用平台</a>
</div>
<script>
function sw(t){
  var tabs=document.querySelectorAll('.tab');
  for(var i=0;i<tabs.length;i++){tabs[i].className='tab'+(tabs[i].getAttribute('data-t')===t?' on':'');}
  var panes=document.querySelectorAll('form.pane');
  for(var j=0;j<panes.length;j++){panes[j].className='pane'+(('p-'+t)===panes[j].id?' on':'');}
}
/* v4.27f 站长方案：记住密码自己做主（勾=本机记住自动填，不勾=清干净） */
(function(){
  function gid(x){return document.getElementById(x)}
  function rd(k){try{return localStorage.getItem(k)}catch(e){return null}}
  function wr(k,v){try{if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v)}catch(e){}}
  var s1=rd('rp-sports-class'),s2=rd('rp-sports-scorer'),s3=rd('rp-huanle');
  ['clsUser','scrUser','admPw','clsPw','scrPw'].forEach(function(id){var e=gid(id);if(e)e.value='';});/* 进场先清浏览器自动填的 */
  addEventListener('load',function(){setTimeout(function(){
    if(!gid('rpCls').checked){gid('clsUser').value='';gid('clsPw').value='';}
    if(!gid('rpScr').checked){gid('scrUser').value='';gid('scrPw').value='';}
    if(!gid('rpAdm').checked){gid('admPw').value='';}
  },200);});
  if(s1){try{var o=JSON.parse(s1);gid('clsUser').value=o.u||'';gid('clsPw').value=o.p||'';gid('rpCls').checked=true;}catch(e){}}
  if(s2){try{var o2=JSON.parse(s2);gid('scrUser').value=o2.u||'';gid('scrPw').value=o2.p||'';gid('rpScr').checked=true;}catch(e){}}
  if(s3){gid('admPw').value=s3;gid('rpAdm').checked=true;}
  gid('p-class').addEventListener('submit',function(){
    wr('rp-sports-class',gid('rpCls').checked?JSON.stringify({u:gid('clsUser').value,p:gid('clsPw').value}):null);
  });
  gid('p-scorer').addEventListener('submit',function(){
    wr('rp-sports-scorer',gid('rpScr').checked?JSON.stringify({u:gid('scrUser').value,p:gid('scrPw').value}):null);
  });
  gid('p-admin').addEventListener('submit',function(){
    wr('rp-huanle',gid('rpAdm').checked?gid('admPw').value:null);
  });
})();
</script>
</body></html>`}
`;
}


/* =====【v4.43】KV绑定自愈层（11-07 1101事故）：API直传丢绑定的保命罩 =====
   部署时若TV_CONFIG绑定丢失→TVKV=undefined→.get()炸1101
   此处包一层：未绑定时用内存假KV（get=null走默认密码轨），
   站长在CF后台补绑后自动切回真KV——零改动自愈 */
function kvSafe(env) {
  /* 【2026-11-27 双名兼容修复】11-07 保命罩只认 TV_CONFIG，而线上绑定真名是
     TL_CONFIG——名字错位导致自愈罩永远走内存假KV：shelf_cards/nav_json/share_codes
     全 null，首页12卡塌成2卡、分享站输码失效。改成两个名字都认。 */
  const real = env && (env.TL_CONFIG || env.TV_CONFIG);
  if (real && typeof real.get === "function") return real;
  /* 内存假KV：本实例内读写，跨请求不持久（保命用） */
  const mem = new Map();
  return {
    async get(k) { return mem.has(k) ? mem.get(k) : null; },
    async put(k, v) { mem.set(k, String(v)); },
    async delete(k) { mem.delete(k); }
  };
}

let TVKV = null;
async function ensureKV(env) { if (!TVKV) TVKV = kvSafe(env); return TVKV; }

/* v4.75：内函数主体——外层 export default 统一包装，复活窗 Set-Cookie 在出口附加 */
/* ═══ v483：fy 翻译机件复原（11-29 体检发现搬家丢失——三端点+TTS+crypto 全链移植）═══ */
const M32 = 0xFFFFFFFFn;
const SHA256_INITIAL = [0x6A09E667n,0xBB67AE85n,0x3C6EF372n,0xA54FF53An,0x510E527Fn,0x9B05688Cn,0x1F83D9ABn,0x5BE0CD19n];
const SHA256_STATE = [0xFD9FBEA2n,0x91243CE7n,0xBE499094n,0xCD2E1E0An,0x6C006F49n,0x04BD35ABn,0xFEB0A7E4n,0x03EFFBD2n];
const SHA256_SCHEDULE = [0xEB24BF9En,0x1558691Fn,0xA0C09EE2n,0x0CFA32BAn,0xA622EE8Cn,0xD1DD9491n,0xC0DD25A0n,0xF9E70AB6n,0xF0C31573n,0x7058CE4En,0x7188E606n,0x00E5AB33n,0xD258B060n,0x72766564n];
const SHA256_ROUND_CONSTANTS = [0x428A2F98n,0x71374491n,0xB5C0FBCFn,0xE9B5DBA5n,0x3956C25Bn,0x59F111F1n,0x923F82A4n,0xAB1C5ED5n,0xD807AA98n,0x12835B01n,0x243185BEn,0x550C7DC3n,0x72BE5D74n,0x80DEB1FEn,0x9BDC06A7n,0xC19BF174n,0xE49B69C1n,0xEFBE4786n,0xFC19DC6n,0x240CA1CCn,0x2DE92C6Fn,0x4A7484AAn,0x5CB0A9DCn,0x76F988DAn,0x983E5152n,0xA831C66Dn,0xB00327C8n,0xBF597FC7n,0xC6E00BF3n,0xD5A79147n,0x6CA6351n,0x14292967n,0x27B70A85n,0x2E1B2138n,0x4D2C6DFCn,0x53380D13n,0x650A7354n,0x766A0ABBn,0x81C2C92En,0x92722C85n,0xA2BFE8A1n,0xA81A664Bn,0xC24B8B70n,0xC76C51A3n,0xD192E819n,0xD6990624n,0xF40E3585n,0x106AA070n,0x19A4C116n,0x1E376C08n,0x2748774Cn,0x34B0BCB5n,0x391C0CB3n,0x4ED8AA4An,0x5B9CCA4Fn,0x682E6FF3n,0x748F82EEn,0x78A5636Fn,0x84C87814n,0x8CC70208n,0x90BEFFFAn,0xA4506CEBn,0xBEF9A3F7n,0xC67178F2n];
const SHA256_ADJUSTMENT = 0xC9DC06A7n;
const SHA256_BLOCK_CONSTANTS = SHA256_ROUND_CONSTANTS.slice(0,14).concat([SHA256_ADJUSTMENT],SHA256_ROUND_CONSTANTS.slice(15));
const SHA256_SIGMA0_ADJUSTMENT = 0x059C0B80n;
const SHA256_SIGMA1_ADJUSTMENT = 0x000B92C0n;
const CS64_COEFFICIENTS = [[0xE82E91B1n,0xB32700D0n],[0x44DE24C6n,0x88DFF51Dn],[0x3BEB65BCn,0x29514038n],[0xC89C5933n,0xB328CBDFn],[0x8D1EC211n,0xD405B4D5n],[0x314EF5D5n,0x26E55F3Cn],[0xE92491B1n,0x607801C6n],[0xF0A5B9D5n,0x82B2C1FBn],[0x06064CF3n,0xFA51A3DAn],[0xDA79FA60n,0x207CC464n],[0xBED20560n,0x3C3C74F3n],[0x89F9C9F8n,0xD2D14B61n],[0x35FA38C6n,0xBB04A2C1n],[0xCB49E3C6n,0xC5626167n]];
const CS64_FACTOR = 0x82893933n;
const CS64_ADJUSTMENT0 = 0xF2F90B1An;
const CS64_ADJUSTMENT1 = 0x0B1A0000n;
const rol16 = v => { v &= M32; return ((v << 16n) | (v >> 16n)) & M32; };
const sigma0 = v => ((v >> 7n) ^ (v << 25n) ^ (v >> 18n) ^ (v << 14n) ^ (v >> 3n)) & M32;
const sigma1 = v => ((v >> 17n) ^ (v << 15n) ^ (v >> 19n) ^ (v << 13n) ^ (v >> 10n)) & M32;
function wordsLe4Even(bytes){
  const pad = (4 - (bytes.length % 4)) % 4;
  const n = (bytes.length + pad) / 4;
  const out = [];
  for (let i = 0; i < n; i++) {
    let w = 0n;
    for (let b = 3; b >= 0; b--) w = (w << 8n) | BigInt(bytes[i*4+b] || 0);
    out.push(w);
  }
  if (out.length % 2) out.push(0n);
  return out;
}
function expandSha256Schedule(words, firstWord = 16){
  for (let index = firstWord; index < 64; index++) {
    const x = words[index-2], y = words[index-15];
    const s1 = (x >> 17n) ^ (x << 15n) ^ (x >> 19n) ^ (x << 13n) ^ (x >> 10n);
    const s0 = (y >> 7n) ^ (y << 25n) ^ (y >> 18n) ^ (y << 14n) ^ (y >> 3n);
    words.push((s1 + words[index-7] + s0 + words[index-16]) & M32);
  }
}
function sha256Rounds(state, words, firstRound = 0){
  let [a,b,c,d,e,f,g,h] = state;
  const constants = firstRound === 14 ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS;
  const aligned = Math.min(64, Math.floor((firstRound + 7) / 8) * 8);
  for (let index = firstRound; index < aligned; index++) {
    const rot_e = e * 0x100000001n, rot_a = a * 0x100000001n;
    const t1 = h + ((rot_e>>6n)^(rot_e>>11n)^(rot_e>>25n)) + (g^(e&(f^g))) + constants[index] + words[index];
    const t2 = ((rot_a>>2n)^(rot_a>>13n)^(rot_a>>22n)) + ((a&b)|(c&(a|b)));
    const na = (t1+t2) & M32;
    const ne = (d+t1) & M32;
    [a,b,c,d,e,f,g,h] = [na, a, b, c, ne, e, f, g];
  }
  for (let index = aligned; index < 64; index += 8) {
    let rot_e, rot_a, t1, t2;
    rot_e = e*0x100000001n; rot_a = a*0x100000001n;
    t1 = h + ((rot_e>>6n)^(rot_e>>11n)^(rot_e>>25n)) + (g^(e&(f^g))) + constants[index] + words[index];
    t2 = ((rot_a>>2n)^(rot_a>>13n)^(rot_a>>22n)) + ((a&b)|(c&(a|b)));
    d = (d+t1)&M32; h = (t1+t2)&M32;
    rot_e = d*0x100000001n; rot_a = h*0x100000001n;
    t1 = g + ((rot_e>>6n)^(rot_e>>11n)^(rot_e>>25n)) + (f^(d&(e^f))) + constants[index+1] + words[index+1];
    t2 = ((rot_a>>2n)^(rot_a>>13n)^(rot_a>>22n)) + ((h&a)|(b&(h|a)));
    c = (c+t1)&M32; g = (t1+t2)&M32;
    rot_e = c*0x100000001n; rot_a = g*0x100000001n;
    t1 = f + ((rot_e>>6n)^(rot_e>>11n)^(rot_e>>25n)) + (e^(c&(d^e))) + constants[index+2] + words[index+2];
    t2 = ((rot_a>>2n)^(rot_a>>13n)^(rot_a>>22n)) + ((g&h)|(a&(g|h)));
    b = (b+t1)&M32; f = (t1+t2)&M32;
    rot_e = b*0x100000001n; rot_a = f*0x100000001n;
    t1 = e + ((rot_e>>6n)^(rot_e>>11n)^(rot_e>>25n)) + (d^(b&(c^d))) + constants[index+3] + words[index+3];
    t2 = ((rot_a>>2n)^(rot_a>>13n)^(rot_a>>22n)) + ((f&g)|(h&(f|g)));
    a = (a+t1)&M32; e = (t1+t2)&M32;
    rot_e = a*0x100000001n; rot_a = e*0x100000001n;
    t1 = d + ((rot_e>>6n)^(rot_e>>11n)^(rot_e>>25n)) + (c^(a&(b^c))) + constants[index+4] + words[index+4];
    t2 = ((rot_a>>2n)^(rot_a>>13n)^(rot_a>>22n)) + ((e&f)|(g&(e|f)));
    h = (h+t1)&M32; d = (t1+t2)&M32;
    rot_e = h*0x100000001n; rot_a = d*0x100000001n;
    t1 = c + ((rot_e>>6n)^(rot_e>>11n)^(rot_e>>25n)) + (b^(h&(a^b))) + constants[index+5] + words[index+5];
    t2 = ((rot_a>>2n)^(rot_a>>13n)^(rot_a>>22n)) + ((d&e)|(f&(d|e)));
    g = (g+t1)&M32; c = (t1+t2)&M32;
    rot_e = g*0x100000001n; rot_a = c*0x100000001n;
    t1 = b + ((rot_e>>6n)^(rot_e>>11n)^(rot_e>>25n)) + (a^(g&(h^a))) + constants[index+6] + words[index+6];
    t2 = ((rot_a>>2n)^(rot_a>>13n)^(rot_a>>22n)) + ((c&d)|(e&(c|d)));
    f = (f+t1)&M32; b = (t1+t2)&M32;
    rot_e = f*0x100000001n; rot_a = b*0x100000001n;
    t1 = a + ((rot_e>>6n)^(rot_e>>11n)^(rot_e>>25n)) + (h^(f&(g^h))) + constants[index+7] + words[index+7];
    t2 = ((rot_a>>2n)^(rot_a>>13n)^(rot_a>>22n)) + ((b&c)|(d&(b|c)));
    e = (e+t1)&M32; a = (t1+t2)&M32;
  }
  return [a,b,c,d,e,f,g,h];
}
function sha256Init(data){
  const words = new Array(14).fill(0n);
  words.push((BigInt(data[0])<<16n)|(BigInt(data[1])<<8n)|BigInt(data[2]));
  words.push((BigInt(data[3])<<24n)|(BigInt(data[4])<<16n)|(BigInt(data[5])<<8n)|BigInt(data[6]));
  for (let index = 16; index < 30; index++) {
    let value = SHA256_SCHEDULE[index-16];
    if (index - 2 >= 14) value += (index === 16 ? (sigma1(words[index-2]) ^ SHA256_SIGMA1_ADJUSTMENT) : sigma1(words[index-2]));
    if (index - 7 >= 14) value += words[index-7];
    if (index - 15 >= 14) value += (index === 29 ? (sigma0(words[index-15]) ^ SHA256_SIGMA0_ADJUSTMENT) : sigma0(words[index-15]));
    words.push(value & M32);
  }
  words.push((sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] + SHA256_ADJUSTMENT - SHA256_ROUND_CONSTANTS[14]) & M32);
  expandSha256Schedule(words, 31);
  const working = sha256Rounds(SHA256_STATE, words, 14);
  return SHA256_INITIAL.map((x,i)=>(x + working[i]) & M32);
}
function sha256Digest(data){
  if (data.length < 7) throw new Error("Token salt must contain at least seven bytes");
  const length = 57 + data.length;
  let padded = Array.from(data.slice(7));
  padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0);
  const bits = BigInt(length * 8);
  for (let i = 7; i >= 0; i--) padded.push(Number((bits >> BigInt(i*8)) & 0xFFn));
  let state = sha256Init(data.slice(0,7));
  for (let off = 0; off < padded.length; off += 64) {
    const words = [];
    for (let w = 0; w < 16; w++) {
      let v = 0n;
      for (let b = 0; b < 4; b++) v = (v << 8n) | BigInt(padded[off + w*4 + b]);
      words.push(v);
    }
    expandSha256Schedule(words);
    const working = sha256Rounds(state, words);
    state = state.map((x,i)=>(x + working[i]) & M32);
  }
  const out = new Uint8Array(32);
  state.forEach((w,i)=>{ for (let b = 0; b < 4; b++) out[i*4+b] = Number((w >> BigInt((3-b)*8)) & 0xFFn); });
  return out;
}
function cs64Digest(data, digest){
  let keyA = (BigInt(digest[0]) | (BigInt(digest[1])<<8n) | (BigInt(digest[2])<<16n) | (BigInt(digest[3])<<24n)) | 1n;
  let keyB = (BigInt(digest[4]) | (BigInt(digest[5])<<8n) | (BigInt(digest[6])<<16n) | (BigInt(digest[7])<<24n)) | 1n;
  const factors = [(keyA * CS64_FACTOR) & M32, (keyB * CS64_FACTOR) & M32];
  const terms = [], offsets = [];
  CS64_COEFFICIENTS.forEach(([coefficient, offset], index) => {
    terms.push((coefficient * factors[index % 2]) & M32);
    offsets.push(offset);
  });
  const withPrefix = new Uint8Array(1 + data.length);
  withPrefix.set(data, 1);
  wordsLe4Even(withPrefix).forEach((word, index) => {
    let term = word * (index % 2 === 0 ? keyA : keyB);
    let offset = rol16(word) * (index % 2 === 0 ? 0xEF0569FBn : 0xC31713DBn);
    if (index === 0) { term += CS64_ADJUSTMENT0 * factors[0]; offset += CS64_ADJUSTMENT1; }
    terms.push(term & M32);
    offsets.push(offset & M32);
  });
  let swapAcc = 0n, swapLast = 0n, state = 0n, acc = 0n;
  for (let index = 0; index < terms.length; index += 2) {
    const x = terms[index], y = terms[index+1];
    let t = rol16((offsets[index] + x) & M32);
    let q = (t * 0x76F50F34n) & M32;
    swapAcc += (rol16(q) * 0xC3EFEA97n + q) & M32;
    t = rol16((offsets[index+1] + y) & M32);
    q = (t * 0x1881CE3Cn) & M32;
    swapLast = (rol16(q) * 0x35BD1EC9n + q) & M32;
    swapAcc = (swapAcc + swapLast) & M32;
    state = (state * keyA + x) & M32;
    state = (rol16(state) * 0xCF98B111n) & M32;
    state = (rol16(state) * 0x87085B9Fn) & M32;
    state = (rol16(state) * 0x12CEB96Dn) & M32;
    state = (rol16(state) * 0x257E1D83n) & M32;
    acc += state;
    t = (state * keyB + y) & M32;
    t = (rol16(t) * 0xA27416F5n) & M32;
    t = (rol16(t) * 0xD38396FFn) & M32;
    state = (rol16((rol16(t) * 0x7C932B89n) & M32) * 0xBFA49F69n) & M32;
    acc = (acc + state) & M32;
  }
  return [swapLast ^ state, swapAcc ^ acc];
}

async function fyEdgeTTS(text, voice) {
  const gec = generateSecMsGecV2(Date.now() / 1000);
  const rid = crypto.randomUUID().replace(/-/g, "");
  const wurl = "https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=6A5AA1D4EAFF4E9FB37E23D68491D6F4&Sec-MS-GEC=" + gec + "&Sec-MS-GEC-Version=2-143.0.3650.75&ConnectionId=" + rid;
  const resp = await fetch(wurl, { headers: { "Upgrade": "websocket", "User-Agent": FY_TTS_UA } });
  if (resp.status !== 101 || !resp.webSocket) throw new Error("tts handshake " + resp.status);
  const ws = resp.webSocket;
  ws.accept();
  const chunks = [];
  let done = false;
  let onOk, onErr;
  const finish = (fn, val) => { if (done) return; done = true; clearTimeout(timer); fn(val); };
  const p = new Promise((res, rej) => { onOk = res; onErr = rej; });
  const timer = setTimeout(() => { try { ws.close(); } catch (e) {} finish(onErr, new Error("tts timeout")); }, 15000);
  ws.addEventListener("message", ev => {
    if (typeof ev.data === "string") {
      if (ev.data.includes("Path:turn.end")) { try { ws.close(); } catch (e) {} finish(onOk, fyTTSConcat(chunks)); }
    } else {
      const u8 = new Uint8Array(ev.data);
      if (u8.length > 2) { const hl = (u8[0] << 8) | u8[1]; if (u8.length > 2 + hl) chunks.push(u8.slice(2 + hl)); }
    }
  });
  ws.addEventListener("close", () => { if (chunks.length) finish(onOk, fyTTSConcat(chunks)); else finish(onErr, new Error("tts no audio")); });
  ws.addEventListener("error", () => finish(onErr, new Error("tts ws error")));
  const D = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"], M = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const d = new Date(); const p2 = n => String(n).padStart(2, "0");
  const ts = `${D[d.getUTCDay()]} ${M[d.getUTCMonth()]} ${p2(d.getUTCDate())} ${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} GMT+0000 (Coordinated Universal Time)`;
  ws.send(`X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` + JSON.stringify({ context: { synthesis: { audio: { metadataoptions: { sentenceBoundaryEnabled: "false", wordBoundaryEnabled: "true" }, outputFormat: "audio-24khz-48kbitrate-mono-mp3" } } } }));
  const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  ws.send(`X-RequestId:${rid}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n` + `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='${voice}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${safe}</prosody></voice></speak>`);
  return p;
}


function generateSecMsGecV2(unixTimestamp){
  let ticks = unixTimestamp + 11644473600;
  ticks -= ticks % 300;
  ticks = ticks * 10000000;
  const enc = new TextEncoder().encode(`${ticks}6A5AA1D4EAFF4E9FB37E23D68491D6F4`);
  const digest = sha256Digest(enc);
  const [w0, w1] = cs64Digest(enc, digest);
  const le = v => { let x = BigInt(v) & M32, s = ""; for (let i = 0; i < 4; i++) { s += (x & 0xFFn).toString(16).padStart(2, "0"); x >>= 8n; } return s.toUpperCase(); };
  const sha = Array.from(digest).map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `${le(w0)}${le(w1)}-${sha}`;
}


function fyTTSConcat(cs) {
  let n = 0; for (const c of cs) n += c.length;
  const out = new Uint8Array(n); let o = 0;
  for (const c of cs) { out.set(c, o); o += c.length; }
  return out;
}


var FY_TTS_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
const __fetchInner = async (request, env, ctx) => {
    TVKV = kvSafe(env);
    const url = new URL(request.url);

    // =====【v4.9】根路径直通 =====
    let { pathname } = url;
    if (pathname === "/" || pathname === "/portal" || pathname === "/portal/") {
      pathname = "/index.html";
    }
    // =====【v4.13】站点介绍页别名 =====
    if (pathname === "/about") pathname = "/about.html";
    if (pathname === "/ip" || pathname === "/ip/" || pathname === "/ip/index.html") pathname = "/apps/ip/index.html";
    /* 【2026-11-15】PDF 转换工具直达（站长 08:35 指令：tl.efcc.cc/pdf） */
    if (pathname === "/pdf" || pathname === "/pdf/") pathname = "/apps/pdf/index.html";
    /* 【2026-11-28】图片转WebP / 智能翻译 直达（首页卡片短路径 404 修复） */
    if (pathname === "/webp" || pathname === "/webp/") pathname = "/apps/webp/index.html";
    /* 【2026-12-02 视频提取器】/sp → 仓页面 apps/sp/index.html（页面住 tl 仓与其他工具并列） */
    if (pathname === "/sp" || pathname === "/sp/" || pathname === "/sp/index.html") pathname = "/apps/sp/index.html";
    if (pathname === "/fy" || pathname === "/fy/") pathname = "/apps/fy/index.html";

    // =====【v4.11/v4.19b】通行证验证（双轨：管理员证 or 角色证） =====
    /* v4.75 关门复活窗：页面关闭时主证吊销+发 10 秒复活证；
       刷新/跳页的新请求带复活证秒来——自动复活主证；
       真关了页面（10 秒内无新请求）→ 复活证过期 → 需重新登录 */
    /* ═══ v483：fy 三端点（fast 快译 / api 精译 / tts 朗读）═══ */
if (pathname === "/fy/fast" && request.method === "POST") {
      const jh = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
      try {
        const jd = await request.json();
        const text = String(jd.text || "").slice(0, 2000);
        if (!text.trim()) return new Response(JSON.stringify({ ok: false, msg: "请输入要翻译的内容" }), { status: 400, headers: jh });
        const FTNAMES2 = { zh: "Simplified Chinese", en: "English", ja: "Japanese", ko: "Korean", fr: "French", de: "German", ru: "Russian", es: "Spanish", pt: "Portuguese", it: "Italian", th: "Thai", vi: "Vietnamese", ar: "Arabic", hi: "Hindi", id: "Indonesian", ms: "Malay", tr: "Turkish", uk: "Ukrainian", nl: "Dutch", pl: "Polish" };
        const tname2 = FTNAMES2[jd.target] || "English";
        let out = "";
        let src = "glm";
        try {
          const ck = "fyc:" + (jd.target || "en") + ":" + text.slice(0, 120);
          let hit = null;
          try { hit = await TVKV.get(ck); } catch (e2) {}
          if (hit) {
            out = String(hit);
            src = "cache";
          } else if (text.length <= 40) {
            const lg = await env.AI.run("@cf/zai-org/glm-4.7-flash", {
              messages: [
                { role: "system", content: "You are a fast translation engine. Translate the user text into " + tname2 + ". Output ONLY the translation, no explanations, no quotes, no extra words." },
                { role: "user", content: text }
              ],
              thinking: { type: "disabled" }
            });
            const gmsg = lg && lg.choices && lg.choices[0] && lg.choices[0].message || {};
            out = String(gmsg.content || lg.response || "").replace(/^["'\s]+|[\s"']+$/g, "").trim();
          } else {
            const FTCODES2 = { zh: "chinese", en: "english", ja: "japanese", ko: "korean", fr: "french", de: "german", ru: "russian", es: "spanish", pt: "portuguese", it: "italian", th: "thai", vi: "vietnamese", ar: "arabic", hi: "hindi", id: "indonesian", ms: "malay", tr: "turkish", uk: "ukrainian", nl: "dutch", pl: "polish" };
            const r2 = await env.AI.run("@cf/meta/m2m100-1.2b", { text, target_lang: FTCODES2[jd.target] || "english" });
            out = String(r2.translated_text || "").trim();
            src = "m2m";
          }
          if (out && src !== "cache") { try { await TVKV.put(ck, out); } catch (e2) {} }
        } catch (e) { out = ""; }
        if (!out) return new Response(JSON.stringify({ ok: false, msg: "快译没出结果" }), { status: 502, headers: jh });
        return new Response(JSON.stringify({ ok: true, translated: out, src }), { headers: jh });
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, msg: "快译开小差了" }), { status: 500, headers: jh });
      }
    }
    /* 【2026-12-02 视频提取器 v2·公开版（站长拍板去口令）】/sp/api：抽分享链接→取分享页→挖无水印地址→标题+大小
       口令指纹校验在前；解析逻辑云端执行，页面零负担；其他平台以后在此端点扩展 */
    /* 【2026-12-02 视频提取器 v3·下载端点】照文件分享站 v6.12 配方（笔记 7.4）：Worker 中转下载——
       网址带文件名+扩展名（QQ 按网址命名）、同源流式回传（APP 内置浏览器友好）、attachment 头标准下载 */
    if (pathname.startsWith("/sp/dl/") && request.method === "GET") {
      try {
        const q = new URL(request.url);
        const u = q.searchParams.get("u") || "";
        if (!/^https?:\/\/[a-z0-9.]*kwimgs\.com\//i.test(u)) return new Response("bad source", { status: 403 });
        let name = decodeURIComponent(pathname.slice(6)).replace(/[\\/:*?"<>|#\s]+/g, " ").trim().slice(0, 60) || "视频";
        const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0" } });
        if (!r.ok) return new Response("上游没给货：" + r.status, { status: 502 });
        const h = new Headers();
        h.set("Content-Type", "video/mp4");
        h.set("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(/\.mp4$/i.test(name) ? name : name + ".mp4"));
        h.set("Cache-Control", "no-store");
        return new Response(r.body, { status: 200, headers: h });
      } catch (e) {
        return new Response("下载中转出错：" + String(e && e.message || e).slice(0, 120), { status: 500 });
      }
    }

    if (pathname === "/sp/api" && request.method === "POST") {
      const jh = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
      try {
        const jd = await request.json();
        const text = String(jd.text || "").slice(0, 3000).trim();
        if (!text) return new Response(JSON.stringify({ ok: false, msg: "先粘贴点东西呀" }), { status: 400, headers: jh });
        const mu = text.match(/https?:\/\/[a-zA-Z0-9.\-]*(?:kuaishou|chenzhongtech|kwai)\b[^\s"']+/i);
        if (!mu) return new Response(JSON.stringify({ ok: false, msg: "没认出这个链接——请粘贴完整的分享内容（其他平台的支持马上扩展）" }), { status: 400, headers: jh });
        const share = mu[0].replace(/&amp;/g, "&");
        const SPA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
        /* 【v4 2026-12-02 站长实测反馈：第一次慢+最后"没挖到"，再点秒成——单次抓取无重试之痛】
           CF 海外节点抓快手分享页（短链→302→视频页多跳）偶发慢/残页；
           修法=内部自动换姿势重试：单次 12s 掐断，最多 3 回，每回换 UA + 300ms 缓冲，
           用户点一次=背后试三回，"没挖到"只在真挖不到时才出现 */
        const UAS = [
          SPA,
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0 Mobile Safari/537.36",
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0 Safari/537.36",
        ];
        let html = "";
        let lastErr = "";
        for (let tryi = 0; tryi < 3; tryi++) {
          try {
            const ctrl = new AbortController();
            const tmr = setTimeout(() => ctrl.abort(), 12000);
            const r = await fetch(share, {
              headers: { "User-Agent": UAS[tryi % 3], "Accept-Language": "zh-CN,zh;q=0.9" },
              redirect: "follow", signal: ctrl.signal,
            });
            clearTimeout(tmr);
            html = await r.text();
            if (html && /kwimgs\.com\/[^"'\\<> ]+?\.mp4/i.test(html)) break; /* 挖到收工 */
          } catch (e) { lastErr = String(e && e.message || e).slice(0, 100); }
          if (tryi < 2) await new Promise(function (rs) { setTimeout(rs, 300); });
        }
        if (!html) return new Response(JSON.stringify({ ok: false, msg: "打开分享页失败（节点" + ((request.cf && request.cf.colo) || "?") + "，已自动重试3回）：" + lastErr, retryable: 1 }), { status: 502, headers: jh });
        const mvs = html.match(/https?:\/\/[a-z0-9.]*kwimgs\.com\/[^"'\\<> ]+?\.mp4[^"'\\<> ]*/gi) || [];
        if (!mvs.length) return new Response(JSON.stringify({ ok: false, msg: "页面里没挖到视频地址（可能私密作品或平台改版），截图发给助手" }), { status: 502, headers: jh });
        let spUrl = mvs[0], spAlt = "";
        for (const u of mvs) { if (u.indexOf("txmov") !== -1) { spUrl = u; break; } }
        for (const u of mvs) { if (u !== spUrl) { spAlt = u; break; } }
        let spTitle = "";
        const mt = html.match(/"caption"\s*:\s*"([^"]{1,120})/) || html.match(/<title>([^<]{1,120})/);
        if (mt) { try { spTitle = JSON.parse('"' + mt[1] + '"'); } catch (e) { spTitle = mt[1]; } }
        let spSize = 0;
        try { const hh = await fetch(spUrl, { method: "HEAD", headers: { "User-Agent": "Mozilla/5.0" } }); spSize = parseInt(hh.headers.get("content-length") || "0", 10); } catch (e) {}
        return new Response(JSON.stringify({ ok: true, title: spTitle || "（无标题）", url: spUrl, alt: spAlt, size: spSize ? (spSize / 1048576).toFixed(2) + " MB" : "未知" }), { headers: jh });
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, msg: "服务开小差：" + String(e && e.message || e).slice(0, 100) }), { status: 500, headers: jh });
      }
    }

    if (pathname === "/fy/api" && request.method === "POST") {
      const jh = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
      try {
        const jd = await request.json();
        const text = String(jd.text || "").slice(0, 2000);
        if (!text.trim()) return new Response(JSON.stringify({ ok: false, msg: "请输入要翻译的内容" }), { status: 400, headers: jh });
        const FTNAMES = { zh: "Simplified Chinese", en: "English", ja: "Japanese", ko: "Korean", fr: "French", de: "German", ru: "Russian", es: "Spanish", pt: "Portuguese", it: "Italian", th: "Thai", vi: "Vietnamese", ar: "Arabic", hi: "Hindi", id: "Indonesian", ms: "Malay", tr: "Turkish", uk: "Ukrainian", nl: "Dutch", pl: "Polish" };
        const FTCODES = { zh: "chinese", en: "english", ja: "japanese", ko: "korean", fr: "french", de: "german", ru: "russian", es: "spanish", pt: "portuguese", it: "italian", th: "thai", vi: "vietnamese", ar: "arabic", hi: "hindi", id: "indonesian", ms: "malay", tr: "turkish", uk: "ukrainian", nl: "dutch", pl: "polish" };
        const tname = FTNAMES[jd.target] || "English";
        let out = "";
        let eng = "glm";
        let lerr = "";
        try {
          const lr = await env.AI.run("@cf/zai-org/glm-4.7-flash", {
            messages: [
              { role: "system", content: "You are a professional translator. Output ONLY the translation of the given text, with no explanations, no quotes, no extra words." },
              { role: "user", content: "Translate the following into " + tname + ":\n" + text }
            ],
            thinking: { type: "disabled" }
          });
          const gmsg = lr && lr.choices && lr.choices[0] && lr.choices[0].message || {};
          out = String(gmsg.content || lr.response || "").replace(/^["'\s]+|[\s"']+$/g, "").trim();
        } catch (e) { eng = "err"; lerr = String(e && e.message || e).slice(0, 120); }
        if (!out) {
          eng = "m2m";
          const r2 = await env.AI.run("@cf/meta/m2m100-1.2b", { text, target_lang: FTCODES[jd.target] || "english" });
          out = String(r2.translated_text || "").trim();
        }
        if (!out) return new Response(JSON.stringify({ ok: false, msg: "没翻译出来，换个说法试试" }), { status: 502, headers: jh });
        if (text.length <= 120) { try { await TVKV.put("fyc:" + (jd.target || "en") + ":" + text, out); } catch (e3) {} }
        return new Response(JSON.stringify({ ok: true, translated: out, src: eng, lerr }), { headers: jh });
      } catch (e) {
        return new Response(JSON.stringify({ ok: false, msg: "翻译服务开小差了，请稍后再试" }), { status: 500, headers: jh });
      }
    }
    if (pathname === "/fy/tts" && request.method === "GET") {
      try {
        const q = url.searchParams;
        const text = String(q.get("t") || "").slice(0, 500).trim();
        const lang = String(q.get("l") || "en-US").slice(0, 10);
        if (!text) return new Response("", { status: 400 });
        const FY_VOICES = { "zh-CN":"zh-CN-XiaoxiaoNeural", "en-US":"en-US-AriaNeural", "ja-JP":"ja-JP-NanamiNeural", "ko-KR":"ko-KR-SunHiNeural", "fr-FR":"fr-FR-DeniseNeural", "de-DE":"de-DE-KatjaNeural", "ru-RU":"ru-RU-SvetlanaNeural", "es-ES":"es-ES-ElviraNeural", "pt-BR":"pt-BR-FranciscaNeural", "it-IT":"it-IT-ElsaNeural", "th-TH":"th-TH-PremwadeeNeural", "vi-VN":"vi-VN-HoaiMyNeural", "ar-SA":"ar-SA-ZariyahNeural", "hi-IN":"hi-IN-SwaraNeural", "id-ID":"id-ID-GadisNeural", "ms-MY":"ms-MY-YasminNeural", "tr-TR":"tr-TR-EmelNeural", "uk-UA":"uk-UA-PolinaNeural", "nl-NL":"nl-NL-ColetteNeural", "pl-PL":"pl-PL-ZofiaNeural" };
        const voice = FY_VOICES[lang] || (lang.startsWith("zh") ? "zh-CN-XiaoxiaoNeural" : "en-US-AriaNeural");
        const mp3 = await fyEdgeTTS(text, voice);
        return new Response(mp3, { status: 200, headers: { "Content-Type": "audio/mpeg", "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" } });
      } catch (e) {
        return new Response("", { status: 502 });
      }
    }

const cookies = request.headers.get("Cookie") || "";
    let myToken = cookies.match(/sports_auth2=([0-9a-f]{64})/);
    if (!myToken) {
      const rv = cookies.match(/sports_revive2=([0-9a-f]{64})/);
      if (rv) {
        myToken = [null, rv[1]];
        if (ctx) ctx.__revive = "sports_auth2=" + rv[1] + "; Path=/; Secure; SameSite=Lax; Max-Age=90";
      }
    }
    const hasPass = myToken && myToken[1] === (await tokenOf(env)); // 管理员证（站长）

    /* v4.19b 角色证解析：格式=HMAC(密钥,"user:用户名:角色")
       验签 + 回查账号表（改密/删号/改角色即失效）
       返回 {username, role} 或 null */
    async function whoAmI() {
      if (!myToken) return null;
      const masterTok = await tokenOf(env);
      if (myToken[1] === masterTok) return { username: "站长", role: "master" };
      let accs = {};
      try { accs = JSON.parse((await TVKV.get("accounts_json")) || "{}"); } catch (e) { accs = {}; }
      for (const [u, a] of Object.entries(accs)) {
        const expect = await hmacHex(await getPwHash(env), "user:" + u + ":" + a.role);
        if (myToken[1] === expect) return { username: u, role: a.role, note: a.note || "" };
      }
      return null;
    }
    const session = await whoAmI(); // {username, role} —— role: master/admin/class/scorer
    /* 权限分级（需求第5条）：
       master（站长）＝全权限；admin＝程序管理员（参数/项目/日程/账号）
       class＝班主任（看全部，改本班报名——报名模块M3实现）
       scorer＝录入员（录成绩——M7实现） */
    const isAdmin = session && (session.role === "master" || session.role === "admin");

    if (pathname === "/soft/__admin/get-config" && request.method === "GET") {
    if (!isAdmin) return new Response(loginPage(pathname, false), { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
      const nav = JSON.parse((await TVKV.get("nav_json")) || "null");
      const about = await TVKV.get("about_text");
      return new Response(JSON.stringify({ nav: nav || null, about: about || "" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    // =====【v4.13】站点介绍：保存（通行证即身份） =====
    if (pathname === "/soft/__admin/set-about" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const text = (fd.get("about") || "").trim();
      if (!text) return new Response(JSON.stringify({ ok: false, msg: "介绍内容不能为空" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      if (text.length > 3000) return new Response(JSON.stringify({ ok: false, msg: "内容太长（上限3000字）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      await TVKV.put("about_text", text);
      return new Response(JSON.stringify({ ok: true, msg: "站点介绍已更新，/about 页面立即生效" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    // =====【v4.18】作品发布：写 KV 货架清单，首页动态长卡片（站长 22:50 需求：
    //       车间里点一下，作品自动上架到工具站首页——"发布"功能） =====
    if (pathname === "/soft/__admin/publish" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      let card;
      try { card = JSON.parse(fd.get("card") || "null"); } catch (e) { card = null; }
      if (!card || !card.title || !card.href) return new Response(JSON.stringify({ ok: false, msg: "卡片数据不全" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      // 读现有货架（数组），同名替换（改版重新发布），不同名追加
      let shelf = [];
      try { shelf = JSON.parse((await TVKV.get("shelf_cards")) || "[]"); } catch (e) { shelf = []; }
      shelf = shelf.filter(c => c.title !== card.title);
      shelf.push(card);
      await TVKV.put("shelf_cards", JSON.stringify(shelf));
      return new Response(JSON.stringify({ ok: true, msg: "已发布到工具站首页" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    // =====【v4.19】M2 账号权限：账号管理 API（站长 23:19 授权夜间施工） =====
    // 账号存 KV accounts_json：{用户名:{role,note,pw(sha256),createdAt}}
    // 角色体系（需求第5条）：class=班级 / scorer=成绩录入员 / admin=程序管理员
    // （总管理员 = 现有站密码体系，不进账号表——站长本人走 /soft/ 门）
    if (pathname === "/soft/__admin/accounts" && request.method === "GET") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let accs = {};
      try { accs = JSON.parse((await TVKV.get("accounts_json")) || "{}"); } catch (e) { accs = {}; }
      const safe = {};
      for (const [u, a] of Object.entries(accs)) safe[u] = { role: a.role, note: a.note || "", createdAt: a.createdAt || "" };
      return new Response(JSON.stringify({ ok: true, accounts: safe }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/__admin/account-save" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const username = (fd.get("username") || "").trim();
      const role = fd.get("role") || "";
      const note = (fd.get("note") || "").trim();
      const password = (fd.get("password") || "").trim();
      if (!/^[a-zA-Z0-9_-]{3,30}$/.test(username)) return new Response(JSON.stringify({ ok: false, msg: "用户名须为 3-30 位字母/数字/横线" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      if (!["class", "scorer", "admin"].includes(role)) return new Response(JSON.stringify({ ok: false, msg: "角色须为 class / scorer / admin" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      if (note.length > 50) return new Response(JSON.stringify({ ok: false, msg: "备注太长（上限50字）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      let accs = {};
      try { accs = JSON.parse((await TVKV.get("accounts_json")) || "{}"); } catch (e) { accs = {}; }
      const isNew = !accs[username];
      if (isNew && password.length < 6) return new Response(JSON.stringify({ ok: false, msg: "新建账号必须设至少6位密码" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      if (password && password.length < 6) return new Response(JSON.stringify({ ok: false, msg: "密码至少 6 位" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      if (!accs[username]) accs[username] = {};
      accs[username].role = role;
      accs[username].note = note;
      if (password) accs[username].pw = await sha256Hex(password);
      if (!accs[username].createdAt) accs[username].createdAt = new Date().toISOString();
      await TVKV.put("accounts_json", JSON.stringify(accs));
      return new Response(JSON.stringify({ ok: true, msg: (isNew ? "账号已创建：" : "账号已更新：") + username }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/__admin/account-del" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const username = (fd.get("username") || "").trim();
      let accs = {};
      try { accs = JSON.parse((await TVKV.get("accounts_json")) || "{}"); } catch (e) { accs = {}; }
      if (!accs[username]) return new Response(JSON.stringify({ ok: false, msg: "账号不存在：" + username }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      delete accs[username];
      await TVKV.put("accounts_json", JSON.stringify(accs));
      return new Response(JSON.stringify({ ok: true, msg: "账号已删除：" + username }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.20】M3 报名 API（entries_json: {班级用户名:{className,students,updatedAt}}） =====
    if (pathname === "/soft/api/events" && request.method === "GET") {
      if (!session) return new Response(JSON.stringify({ ok: false, msg: "未登录" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let evs;
      try { evs = JSON.parse((await TVKV.get("events_json")) || "null"); } catch (e) { evs = null; }
      return new Response(JSON.stringify({ ok: true, events: evs || DEFAULT_EVENTS }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/api/entry-data" && request.method === "GET") {
      if (!session) return new Response(JSON.stringify({ ok: false, msg: "未登录" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let entries = {};
      try { entries = JSON.parse((await TVKV.get("entries_json")) || "{}"); } catch (e) { entries = {}; }
      const locked = (await TVKV.get("entry_locked")) === "1";
      let accs = {};
      try { accs = JSON.parse((await TVKV.get("accounts_json")) || "{}"); } catch (e) { accs = {}; }
      const classList = Object.entries(accs).filter(([u, a]) => a.role === "class").map(([u, a]) => ({ username: u, className: a.note || u }));
      if (isAdmin) return new Response(JSON.stringify({ ok: true, entries, locked, classList }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      const mine = {};
      if (entries[session.username]) mine[session.username] = entries[session.username];
      return new Response(JSON.stringify({ ok: true, entries: mine, locked, me: session.username, myClass: (accs[session.username] || {}).note || session.username, classList: [] }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/api/entry-save" && request.method === "POST") {
      if (!session) return new Response(JSON.stringify({ ok: false, msg: "未登录" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const locked = (await TVKV.get("entry_locked")) === "1";
      let target = session.username, className = (session.note || session.username);
      if (isAdmin) { /* 管理员可代任何班保存 */
        target = (fd.get("class") || "").trim();
        className = (fd.get("className") || target).trim();
        if (!target) return new Response(JSON.stringify({ ok: false, msg: "缺少班级参数" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      } else if (session.role !== "class") {
        return new Response(JSON.stringify({ ok: false, msg: "只有班级账号可以报名" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
      if (locked && !isAdmin) return new Response(JSON.stringify({ ok: false, msg: "报名已锁定，如有问题请联系管理员" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let students;
      try { students = JSON.parse(fd.get("students") || "[]"); } catch (e) { students = null; }
      if (!Array.isArray(students)) return new Response(JSON.stringify({ ok: false, msg: "名单数据格式错误" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      /* 校验：最多8人（4男4女）；每人1-2项；名字1-20字 */
      let boys = 0, girls = 0;
      for (const s of students) {
        if (!s || typeof s.name !== "string" || !s.name.trim() || s.name.trim().length > 20) return new Response(JSON.stringify({ ok: false, msg: "学生姓名须为1-20个字" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        if (s.gender === "男") boys++; else if (s.gender === "女") girls++; else return new Response(JSON.stringify({ ok: false, msg: "性别须为男或女" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        if (!Array.isArray(s.events) || s.events.length < 1 || s.events.length > 2) return new Response(JSON.stringify({ ok: false, msg: s.name + "：每人须报 1-2 个项目" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        for (const ev of s.events) if (typeof ev !== "string" || ev.length > 20) return new Response(JSON.stringify({ ok: false, msg: "项目名不合法" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
      if (boys > 4 || girls > 4) return new Response(JSON.stringify({ ok: false, msg: "每班最多 4 男 + 4 女（当前男" + boys + "女" + girls + "）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      let entries = {};
      try { entries = JSON.parse((await TVKV.get("entries_json")) || "{}"); } catch (e) { entries = {}; }
      entries[target] = { className, students: students.map(s => ({ name: s.name.trim(), gender: s.gender, events: s.events })), updatedAt: new Date().toISOString() };
      await TVKV.put("entries_json", JSON.stringify(entries));
      return new Response(JSON.stringify({ ok: true, msg: "报名已保存：" + className + "（" + students.length + " 人）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/api/entry-lock" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const lock = fd.get("lock") === "1";
      await TVKV.put("entry_locked", lock ? "1" : "0");
      return new Response(JSON.stringify({ ok: true, msg: lock ? "报名已锁定，各班不能再修改" : "报名已解锁" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.21】M4 号码生成（读报名→连排号码→存 KV numbers_json） =====
    /* 规则（需求第4条）：从一年级一班（001-008）起，按年级班序连排，
       每班 8 人（4男4女），直至最后一个班；三位数补零 */
    if (pathname === "/soft/api/numbers-gen" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let entries = {};
      try { entries = JSON.parse((await TVKV.get("entries_json")) || "{}"); } catch (e) { entries = {}; }
      /* 班级排序：按"年级+班"自然序——从账号 note（班级名）提取排序键 */
      let accs = {};
      try { accs = JSON.parse((await TVKV.get("accounts_json")) || "{}"); } catch (e) { accs = {}; }
      const classAccs = Object.entries(accs).filter(([u, a]) => a.role === "class")
        .map(([u, a]) => ({ username: u, className: a.note || u }));
      if (!classAccs.length) return new Response(JSON.stringify({ ok: false, msg: "还没有班级账号——先在 M2 建号并完成报名" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      /* 中文年级→数字排序键（一年级→1…；班名里的数字班次） */
      const gradeMap = { "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6 };
      const sortKey = (cn) => {
        let g = 0, c = 0;
        for (const ch of cn) { if (gradeMap[ch]) g = gradeMap[ch]; }
        const m = cn.match(/(\d+)班/) || cn.match(/([一二三四五六])班/);
        if (m) c = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : (gradeMap[m[1]] || 0);
        return g * 100 + c;
      };
      classAccs.sort((a, b) => sortKey(a.className) - sortKey(b.className));
      /* 连排号码：001 起，只给"已报名且有学生"的班发号；
         v4.26：班级号带教练员（账号 note 存班主任姓名——程序册号码表用） */
      const numbers = {};
      let n = 0, used = 0;
      for (const c of classAccs) {
        const rec = entries[c.username];
        if (rec && Array.isArray(rec.students) && rec.students.length) {
          const arr = rec.students.map(s => {
            n++;
            return { no: String(n).padStart(3, "0"), name: s.name, gender: s.gender, events: s.events || [] };
          });
          numbers[c.username] = { className: rec.className || c.className, coach: (c.note && c.note !== "班主任" && c.note !== "成绩录入员" && c.note !== "管理员") ? c.note : "", students: arr };
          used++;
        }
      }
      if (!n) return new Response(JSON.stringify({ ok: false, msg: "还没有任何报名数据——先让班主任完成报名" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      await TVKV.put("numbers_json", JSON.stringify(numbers));
      await TVKV.put("numbers_meta", JSON.stringify({ total: n, classes: used, generatedAt: new Date().toISOString() }));
      return new Response(JSON.stringify({ ok: true, msg: "号码已生成：共 " + n + " 名运动员，覆盖 " + used + " 个班（001-" + String(n).padStart(3, "0") + "）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/api/numbers" && request.method === "GET") {
      if (!session) return new Response(JSON.stringify({ ok: false, msg: "未登录" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let numbers = {}, meta = null;
      try { numbers = JSON.parse((await TVKV.get("numbers_json")) || "{}"); } catch (e) { numbers = {}; }
      try { meta = JSON.parse((await TVKV.get("numbers_meta")) || "null"); } catch (e) { meta = null; }
      /* 班主任只看本班；管理员与成绩录入员看全部（v4.24b：录入员要给所有班录成绩） */
      if (isAdmin || session.role === "scorer") return new Response(JSON.stringify({ ok: true, numbers, meta }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      const mine = {};
      if (numbers[session.username]) mine[session.username] = numbers[session.username];
      return new Response(JSON.stringify({ ok: true, numbers: mine, meta, me: session.username }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.22】M5 程序册（数据聚合 + 封面信息存取 + Word/A4 输出前端生成） =====
    if (pathname === "/soft/api/program-data" && request.method === "GET") {
      if (!session) return new Response(JSON.stringify({ ok: false, msg: "未登录" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let events = null;
      try { events = JSON.parse((await TVKV.get("events_json")) || "null"); } catch (e) { events = null; }
      let numbers = {}, meta = null, pmeta = null;
      try { numbers = JSON.parse((await TVKV.get("numbers_json")) || "{}"); } catch (e) { numbers = {}; }
      try { meta = JSON.parse((await TVKV.get("numbers_meta")) || "null"); } catch (e) { meta = null; }
      try { pmeta = JSON.parse((await TVKV.get("program_meta")) || "null"); } catch (e) { pmeta = null; }
      let schedule = null;
      try { schedule = JSON.parse((await TVKV.get("schedule_json")) || "null"); } catch (e) { schedule = null; }
      /* 程序册是发布物：号码全量对登录者可见（需求第4条：分发到班级与裁判） */
      return new Response(JSON.stringify({ ok: true, events: events || DEFAULT_EVENTS, numbers, meta, program: pmeta || {}, schedule }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/api/program-meta" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const pick = (k, len) => (fd.get(k) || "").trim().slice(0, len || 60);
      const pmeta = { school: pick("school"), meetName: pick("meetName"), date1: pick("date1", 30), date2: pick("date2", 30), place: pick("place"), notice: pick("notice", 2000) };
      await TVKV.put("program_meta", JSON.stringify(pmeta));
      return new Response(JSON.stringify({ ok: true, msg: "程序册信息已保存" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.27】/soft/api/me：我是谁（角色主页用） =====
    if (pathname === "/soft/api/me" && request.method === "GET") {
      if (!session) return new Response(JSON.stringify({ ok: false, msg: "未登录" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let className = "";
      if (session.role === "class") {
        try {
          const accs = JSON.parse((await TVKV.get("accounts_json")) || "{}");
          className = ((accs[session.username] || {}).className) || "";
        } catch (e) { className = ""; }
      }
      return new Response(JSON.stringify({ ok: true, username: session.username, role: session.role, className }), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    }

    // =====【v4.23】M6 赛程管理（schedule_json：按日的场次数组） =====
    if (pathname === "/soft/api/schedule" && request.method === "GET") {
      if (!session) return new Response(JSON.stringify({ ok: false, msg: "未登录" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let sched = null;
      try { sched = JSON.parse((await TVKV.get("schedule_json")) || "null"); } catch (e) { sched = null; }
      return new Response(JSON.stringify({ ok: true, schedule: sched }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/api/schedule-save" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      let sched;
      try { sched = JSON.parse(fd.get("schedule") || "null"); } catch (e) { sched = null; }
      if (!sched || !Array.isArray(sched.days) || !sched.days.length) return new Response(JSON.stringify({ ok: false, msg: "赛程数据不合法" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      for (const day of sched.days) {
        if (!day.title || !Array.isArray(day.items)) return new Response(JSON.stringify({ ok: false, msg: "每个比赛日须有标题和场次" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        for (const it of day.items) {
          if (!it.name || String(it.name).length > 40) return new Response(JSON.stringify({ ok: false, msg: "场次名不合法" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
          if (it.remark && String(it.remark).length > 60) return new Response(JSON.stringify({ ok: false, msg: "备注太长" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        }
      }
      await TVKV.put("schedule_json", JSON.stringify(sched));
      return new Response(JSON.stringify({ ok: true, msg: "赛程已保存（" + sched.days.length + " 个比赛日）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.24】M7 成绩录入（results_json: {场次名:{entries:[{no,name,result,rank,note}],updatedAt,by}}） =====
    if (pathname === "/soft/api/results" && request.method === "GET") {
      if (!session) return new Response(JSON.stringify({ ok: false, msg: "未登录" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let results = {}, wins = null;
      try { results = JSON.parse((await TVKV.get("results_json")) || "{}"); } catch (e) { results = {}; }
      try { wins = JSON.parse((await TVKV.get("meet_windows")) || "null"); } catch (e) { wins = null; }
      return new Response(JSON.stringify({ ok: true, results, windows: wins }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/api/meet-windows" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const wins = { meetStart: (fd.get("meetStart") || "").trim().slice(0, 30), publicityEnd: (fd.get("publicityEnd") || "").trim().slice(0, 30) };
      await TVKV.put("meet_windows", JSON.stringify(wins));
      return new Response(JSON.stringify({ ok: true, msg: "录入窗口已设置" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/api/result-save" && request.method === "POST") {
      /* 录入员或管理员可存；班级账号不可 */
      if (!session || (session.role !== "scorer" && session.role !== "admin" && session.role !== "master")) {
        return new Response(JSON.stringify({ ok: false, msg: "只有成绩录入员和管理员可以录入成绩" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
      /* 时间窗：需求第5条——运动会开始~公示期结束（管理员不受限，可补录） */
      let wins = null;
      try { wins = JSON.parse((await TVKV.get("meet_windows")) || "null"); } catch (e) { wins = null; }
      if (wins && wins.meetStart && wins.publicityEnd && session.role === "scorer") {
        const now = Date.now();
        const st = Date.parse(wins.meetStart), en = Date.parse(wins.publicityEnd);
        if (!isNaN(st) && !isNaN(en)) {
          if (now < st) return new Response(JSON.stringify({ ok: false, msg: "运动会还没开始（" + wins.meetStart + " 起）" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
          if (now > en) return new Response(JSON.stringify({ ok: false, msg: "成绩公示期已结束（" + wins.publicityEnd + "），录入通道关闭" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
        }
      }
      const fd = await request.formData();
      const eventName = (fd.get("event") || "").trim().slice(0, 40);
      if (!eventName) return new Response(JSON.stringify({ ok: false, msg: "缺少场次名" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      let entries;
      try { entries = JSON.parse(fd.get("entries") || "[]"); } catch (e) { entries = null; }
      if (!Array.isArray(entries)) return new Response(JSON.stringify({ ok: false, msg: "成绩数据格式错误" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      for (const e of entries) {
        if (e.no && String(e.no).length > 10) return new Response(JSON.stringify({ ok: false, msg: "号码不合法" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        if (e.result && String(e.result).length > 30) return new Response(JSON.stringify({ ok: false, msg: "成绩文本太长" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        if (e.rank != null && e.rank !== "" && !/^[1-8]$/.test(String(e.rank))) return new Response(JSON.stringify({ ok: false, msg: "名次须为 1-8（" + (e.name || e.no || "?") + "）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        if (e.note && String(e.note).length > 60) return new Response(JSON.stringify({ ok: false, msg: "备注太长" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
      let results = {};
      try { results = JSON.parse((await TVKV.get("results_json")) || "{}"); } catch (e) { results = {}; }
      results[eventName] = { entries, updatedAt: new Date().toISOString(), by: session.username };
      await TVKV.put("results_json", JSON.stringify(results));
      return new Response(JSON.stringify({ ok: true, msg: "成绩已保存：" + eventName + "（" + entries.length + " 条）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.25】M8 计分引擎（老Excel规则代码化） =====
    /* 规则金标准（源自站长的老版计分Excel）：
       前六名 7-5-4-3-2-1；接力双倍（14-10-8-6-4-2）；
       破纪录加分（管理员每届可配，需求第2条）；
       团体项目按班级记分，个人项目按运动员所属班记分 */
    if (pathname === "/soft/api/standings" && request.method === "GET") {
      if (!session) return new Response(JSON.stringify({ ok: false, msg: "未登录" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let results = {}, numbers = {}, config = null, recCfg = null;
      try { results = JSON.parse((await TVKV.get("results_json")) || "{}"); } catch (e) { results = {}; }
      try { numbers = JSON.parse((await TVKV.get("numbers_json")) || "{}"); } catch (e) { numbers = {}; }
      try { config = JSON.parse((await TVKV.get("sports_config")) || "null"); } catch (e) { config = null; }
      /* 计分配置：从 M1 的配置读积分规则与破纪录政策（如 M1 未存过则用默认） */
      let ranks = [7, 5, 4, 3, 2, 1], recMode = "uniform", recPts = 10, recTown = 10, recDistrict = 20;
      try {
        const m1 = JSON.parse((await TVKV.get("m1_config")) || "null");
        if (m1) {
          if (Array.isArray(m1.scoringRanks) && m1.scoringRanks.length === 6) ranks = m1.scoringRanks.map(Number);
          if (m1.record && m1.record.mode) { recMode = m1.record.mode; recPts = Number(m1.record.uniform) || 10; recTown = Number(m1.record.town) || 10; recDistrict = Number(m1.record.district) || 20; }
        }
      } catch (e) { /* 用默认 */ }
      /* 号码→班级 反查表 */
      const no2class = {};
      for (const [u, c] of Object.entries(numbers)) for (const s of (c.students || [])) no2class[String(s.no)] = c.className;
      /* 逐场计分 */
      const detail = {};   /* 场次名 → [{no,name,rank,pts,recPts,className}] */
      const classTotals = {}; /* 班级 → 总分 */
      const recLog = [];     /* 破纪录明细 */
      for (const [evName, rec] of Object.entries(results)) {
        const isRelay = evName.indexOf("接力") >= 0;
        const items = [];
        for (const e of (rec.entries || [])) {
          let pts = 0, rp = 0;
          const rank = parseInt(e.rank, 10);
          if (rank >= 1 && rank <= 6) pts = (isRelay ? ranks.map(x => x * 2) : ranks)[rank - 1];
          /* 破纪录：备注里含"破纪录"或"纪录"标记（含级别：乡镇/区） */
          const note = String(e.note || "");
          if (note.indexOf("破纪录") >= 0 || note.indexOf("破记录") >= 0) {
            if (recMode === "off") rp = 0;
            else if (recMode === "tiered") rp = note.indexOf("区") >= 0 ? recDistrict : recTown;
            else rp = recPts;
            if (rp > 0) recLog.push({ event: evName, no: e.no, name: e.name, extra: rp, note: note.slice(0, 30) });
          }
          const cls = isRelay ? (e.name || "") : (no2class[String(e.no)] || "");
          items.push({ no: e.no || "", name: e.name || "", rank: e.rank || "", pts, recPts: rp, className: cls });
          if (pts + rp > 0) classTotals[cls] = (classTotals[cls] || 0) + pts + rp;
        }
        detail[evName] = items;
      }
      /* v4.26：年级分组总分（真实规则：同年级班级比较，不同年级不比——2025程序册金标准） */
      const gradeTotals = {};
      for (const [cls, pts] of Object.entries(classTotals)) {
        const gm = String(cls).match(/([一二三四五六])年级/);
        const gk = gm ? gm[1] + "年级" : "其他";
        gradeTotals[gk] = gradeTotals[gk] || [];
        gradeTotals[gk].push({ className: cls, pts });
      }
      for (const gk of Object.keys(gradeTotals)) gradeTotals[gk].sort((a, b) => b.pts - a.pts);
      return new Response(JSON.stringify({
        ok: true,
        config: { ranks, relayDouble: true, recMode, recPts, recTown, recDistrict },
        detail, classTotals, gradeTotals, recLog,
      }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.26】年级班级数一键开通（需求第7条自动化：设置班级数→批量生成班主任账号） =====
    if (pathname === "/soft/api/classes-setup" && request.method === "POST") {
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      /* counts: {"1":5,"2":6,"3":7,...} 各年级班级数 */
      let counts;
      try { counts = JSON.parse(fd.get("counts") || "{}"); } catch (e) { counts = null; }
      if (!counts) return new Response(JSON.stringify({ ok: false, msg: "班级数数据不合法" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      const PIN = ["", "一", "二", "三", "四", "五", "六"];
      const PY = ["", "yinianji", "ernianji", "sanjianji", "sinianji", "wunianji", "liunianji"];
      let accounts = null;
      try { accounts = JSON.parse((await TVKV.get("accounts_json")) || "{}"); } catch (e) { accounts = {}; }
      const created = [], existed = [];
      let total = 0;
      for (const [gs, cnt] of Object.entries(counts)) {
        const g = parseInt(gs, 10);
        if (!(g >= 1 && g <= 6)) continue;
        const n = parseInt(cnt, 10) || 0;
        if (n < 1 || n > 15) return new Response(JSON.stringify({ ok: false, msg: PIN[g] + "年级班级数须在1-15之间" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
        for (let c = 1; c <= n; c++) {
          const user = PY[g] + c + "ban";
          const clsName = PIN[g] + "年级" + ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三", "十四", "十五"][c] + "班";
          if (accounts[user]) { existed.push(user); continue; }
          /* 默认密码规则：班级拼音-班号+2027（好记，首次登录后可改） */
          const defPwd = PY[g] + "-" + c + "-2027";
          accounts[user] = { role: "class", className: clsName, pw: await sha256Hex(defPwd), note: "班主任", createdAt: new Date().toISOString() }; /* v4.26c：字段名对齐 account-save 的 pw（之前误写 pwd 致登录401） */
          created.push({ user, className: clsName, pwd: defPwd });
          total++;
        }
      }
      if (!total && !existed.length) return new Response(JSON.stringify({ ok: false, msg: "没有可创建的班级（检查班级数设置）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      await TVKV.put("accounts_json", JSON.stringify(accounts));
      return new Response(JSON.stringify({ ok: true, msg: "已新建 " + total + " 个班主任账号（" + existed.length + " 个已存在跳过）", created }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    /* =====【v4.45】文件寿命引擎（站长 11-07 19:44 需求）：60天自动清 ===== */
const SHARE_FILE_DEFAULT_DAYS = 60; /* 兜底默认（KV没设时用） */
/* v4.46：默认有效期后台可调（KV share_default_days——站长 20:32 需求） */
async function shareDefaultDays() {
  const v = parseInt((await TVKV.get("share_default_days")) || "0", 10);
  return (v >= 1 && v <= 3650) ? v : SHARE_FILE_DEFAULT_DAYS;
}
async function shareMetaAll() {
  try { return JSON.parse((await TVKV.get("share_file_meta")) || "{}") || {}; } catch (e) { return {}; }
}
async function shareMetaSet(fid, days) {
  const m = await shareMetaAll();
  m[fid] = { exp: days > 0 ? Date.now() + days * 86400000 : 0, setAt: Date.now() };
  await TVKV.put("share_file_meta", JSON.stringify(m));
}
/* 过期清扫：到期文件→WebDAV删+两码清+档案清（谁访问谁触发，懒垃圾回收） */
async function shareSweepExpired(env) {
  const m = await shareMetaAll();
  const now = Date.now();
  let swept = 0;
  let codes = null;
  const touchedDirs = new Set(); /* v6.9g：被清文件住过的目录（含父链）——空壳连带清理用 */
  for (const fid of Object.keys(m)) {
    const e = m[fid] && m[fid].exp;
    if (!e || e >= now) continue;
    try {
      const creds = await davCreds(env);
      if (creds && creds.account && creds.password) {
        const auth = btoa(creds.account + ":" + creds.password);
        await fetch("https://webdav.123pan.cn/webdav/" + davSeg(fid), { method: "DELETE", headers: { "Authorization": "Basic " + auth } });
      }
    } catch (e2) { /* 尽力而为，下轮再试 */ }
    if (codes === null) { try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e3) { codes = []; } }
    const base = fid.split("/").pop();
    const kept = codes.filter(c => c.file !== fid && c.file !== base);
    if (kept.length !== codes.length) { codes = kept; await TVKV.put("share_codes", JSON.stringify(codes)); }
    const di = fid.lastIndexOf("/");
    if (di > 0) { let cur = fid.slice(0, di); while (cur) { touchedDirs.add(cur); const j = cur.lastIndexOf("/"); cur = j > 0 ? cur.slice(0, j) : ""; } }
    delete m[fid];
    swept++;
  }
  if (swept) await TVKV.put("share_file_meta", JSON.stringify(m));
  /* v6.9g：空文件夹连带清理（站长23:26拍板方案A）——只清"本次打扫弄空"的目录及父链；
     PROPFIND逐一验明空无一物（含子夹）才删，手工建的空文件夹不在链上、绝不波及；
     目录整体码同步销毁，不留孤儿码；连不上/有残留→一律不动（下轮再试） */
  if (swept && touchedDirs.size) {
    const creds = await davCreds(env);
    if (creds && creds.account && creds.password) {
      const auth = btoa(creds.account + ":" + creds.password);
      for (const d of [...touchedDirs].sort((a2, b2) => b2.length - a2.length)) { /* 深的先删，父链自然归空 */
        try {
          const pf = await davPropfind(env, d);
          /* v6.9g-fix：123盘PROPFIND把文件夹自己也算一条记录——剔除自身再判空（实测踩坑） */
          const lastSeg = d.split("/").pop();
          const others = (pf.entries || []).filter(e => !(e.isDir && e.name === lastSeg));
          if (pf.err || !Array.isArray(pf.entries) || others.length) continue;
          await fetch("https://webdav.123pan.cn/webdav/" + davSeg(d) + "/", { method: "DELETE", headers: { "Authorization": "Basic " + auth } }); /* 尾斜杠=删目录，与__admin/rmdir现场写法一致 */
          if (codes === null) { try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e4) { codes = []; } }
          const k = codes.filter(c => c.file !== d); /* 该夹整体码同步销毁 */
          if (k.length !== codes.length) { codes = k; await TVKV.put("share_codes", JSON.stringify(codes)); }
        } catch (e5) { /* 尽力而为，下轮再试 */ }
      }
    }
  }
  return swept;
}
/* 补档：现存文件没寿命记录的，从今天起默认60天 */
async function shareMetaEnsure(files) {
  const m = await shareMetaAll();
  const now = Date.now();
  const dd = await shareDefaultDays();
  let dirty = false;
  for (const f of (files || [])) {
    const fid = f.path ? f.path + "/" + f.name : f.name;
    if (!m[fid]) { m[fid] = { exp: now + dd * 86400000, setAt: now }; dirty = true; }
  }
  if (dirty) await TVKV.put("share_file_meta", JSON.stringify(m));
  return m;
}

// =====【v4.28f】文件共享站独立后台（登录/登出/改密/管理API） =====
    /* 密码存 KV share_admin_pw（未设时=站密码兜底）；通行证 cookie share_admin */
    async function shareAdminPwHash(env) {
      const h = await TVKV.get("share_admin_pw");
      return h || (await getPwHash(env));
    }
    async function okShareAdmin(env) {
      /* v4.29c 双通道认证：Authorization 头（手机浏览器稳——token存localStorage
         主动携带，不受cookie政策影响——11:11站长手机QQ浏览器登录即失效排查）
         或 cookie share_admin（桌面浏览器自动带）——任一命中即通过 */
      let tok = "";
      const am = (request.headers.get("Authorization") || "").match(/^Bearer ([0-9a-f]{64})$/);
      if (am) tok = am[1];
      if (!tok) {
        const cm = (request.headers.get("Cookie") || "").match(/share_admin=([0-9a-f]{64})/);
        if (cm) tok = cm[1];
      }
      if (!tok) return false;
      return tok === (await hmacHex(await shareAdminPwHash(env), "share-admin-v1"));
    }
    if (pathname === "/share/__admin/login" && request.method === "POST") {
      const fd = await request.formData();
      const pw = (fd.get("pw") || "").trim();
      /* v4.29b：记住密码 → cookie 30 天（默认=会话级，关浏览器失效） */
      const remember = fd.get("remember") === "1";
      if (pw && (await sha256Hex(pw)) === (await shareAdminPwHash(env))) {
        const tok = await hmacHex(await shareAdminPwHash(env), "share-admin-v1");
        /* v4.29d：cookie 一律会话级（关浏览器即失效）——"记住密码"
           只是前端帮填密码框（站长 11:40 拍板：退出/重开后必须
           手动点"进入"，绝不自动登录） */
        return new Response(JSON.stringify({ ok: true, tok }), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": "share_admin=" + tok + "; Path=/; HttpOnly; Secure; SameSite=Lax" } });
      }
      return new Response(JSON.stringify({ ok: false, msg: "密码不对" }), { status: 401, headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/share/__admin/logout" && request.method === "POST") {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": "share_admin=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" } });
    }
    if (pathname === "/share/__admin/set-pw" && request.method === "POST") {
      /* 工具站后台（isAdmin）或共享站后台本人可改 */
      const fd = await request.formData();
      const nw = (fd.get("new") || "").trim();
      if (nw.length < 6) return new Response(JSON.stringify({ ok: false, msg: "新密码至少 6 位" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      if (!(isAdmin || (await okShareAdmin(env)))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限（工具站后台或共享站后台登录后可改）" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      await TVKV.put("share_admin_pw", await sha256Hex(nw));
      return new Response(JSON.stringify({ ok: true, msg: "共享站后台密码已改（提取码不受影响，新密码立即生效）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    /* v4.28f：共享站后台邮箱重置（双保险的第二条）
       v4.29b：GET 转 JSON 302 到 admin.html；邮箱不匹配返回 JSON（前端 fetch 用） */
    if (pathname === "/share/__admin/forgot") {
      if (request.method === "GET") return Response.redirect(new URL("/share/admin.html", request.url).toString(), 302);
      const fd = await request.formData();
      const email = (fd.get("email") || "").trim().toLowerCase();
      const saved = ((await TVKV.get("recovery_email")) || "197576@163.com").toLowerCase();
      if (email !== saved) return new Response(JSON.stringify({ ok: false, msg: "邮箱不对——请输入注册邮箱" }), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
      if (!env.RESEND_API_KEY) return new Response(JSON.stringify({ ok: false, msg: "邮件服务未配置" }), { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const tok = randomToken();
      await TVKV.put("share_reset_" + tok, "1", { expirationTtl: 900 });
      const origin = new URL(request.url).origin;
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: "HuanLe Tools <onboarding@resend.dev>",
          to: [saved],
          subject: "【文件共享站】重置后台密码",
          html: `<div style="font-family:sans-serif;max-width:420px;margin:auto;padding:24px;border:1px solid #DFE4EC;border-radius:12px">
<h2 style="color:#14213D">📁 文件共享站 · 重置后台密码</h2>
<p style="color:#5B6577;font-size:14px">您申请重置 ylzxxx.efcc.cc/share 后台的登录密码。点击下方按钮设置新密码（15 分钟内有效，用一次作废）：</p>
<p style="text-align:center;margin:18px 0"><a href="${origin}/share/__admin/reset?tok=${tok}" style="background:#D9A521;color:#14213D;padding:12px 26px;border-radius:9px;text-decoration:none;font-weight:bold;display:inline-block">点此设置新密码</a></p>
<p style="color:#8B93A6;font-size:12px">如非本人操作，忽略本邮件即可（现有密码不变）。文件提取码不受影响。</p></div>`,
        }),
      });
      if (!r.ok) return new Response(JSON.stringify({ ok: false, msg: "邮件发送失败" }), { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } });
      return new Response(JSON.stringify({ ok: true, msg: "重置邮件已发送到 " + saved }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/share/__admin/reset" && request.method === "GET") {
      const q2 = new URL(request.url).searchParams;
      const tok = q2.get("tok") || "";
      if (!tok || !(await TVKV.get("share_reset_" + tok))) return new Response("<!DOCTYPE html><meta charset=utf-8><body style='font-family:sans-serif;text-align:center;padding:60px;color:#5B6577'>链接无效或已过期</body>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      return new Response(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>重置共享站后台密码</title><style>
body{font-family:"Microsoft YaHei",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f0f2f5;}
.box{background:#fff;border:1px solid #d7dfea;border-radius:16px;padding:36px 30px;width:min(92vw,400px);text-align:center;box-shadow:0 12px 32px rgba(9,30,66,.12);}
h1{color:#fff;font-size:19px;margin-bottom:16px;}p{color:#5F7188;font-size:13px;margin-bottom:14px;}
input{width:100%;padding:12px;border-radius:10px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#fff;font-size:15px;margin-bottom:12px;outline:none;text-align:center;}
button{width:100%;padding:12px;border:none;border-radius:10px;cursor:pointer;font-size:15px;font-weight:bold;background:linear-gradient(135deg,#D9A521,#E8BC4F);color:#14213D;}
</style></head><body><nav style="position:fixed;top:0;left:0;right:0;z-index:50;background:#f0f2f5;backdrop-filter:blur(8px)"><div style="max-width:900px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box"><a href="/" style="display:flex;align-items:center;gap:9px;color:#1B4A7A;font-weight:700;font-size:14.5px;letter-spacing:1.5px;text-decoration:none"><span style="width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);flex:none"></span>欢乐工具站</a><span style="display:flex;gap:8px"><a href="/share/admin.html" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">⚙️ 后台管理</a><a href="/" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">← 返回工具站</a></span></div></nav><div class="box"><h1>🔑 重置共享站后台密码</h1>
<form method="POST" action="/share/__admin/reset?tok=${tok}">
<input type="password" name="new" placeholder="新密码（至少6位）" minlength="6" autocomplete="new-password" required>
<button type="submit">保存新密码</button></form></div></body></html>`, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (pathname === "/share/__admin/reset" && request.method === "POST") {
      const q2 = new URL(request.url).searchParams;
      const tok = q2.get("tok") || "";
      const fd = await request.formData();
      const nw = (fd.get("new") || "").trim();
      if (nw.length < 6) return new Response("新密码至少6位", { status: 400 });
      if (!(await TVKV.get("share_reset_" + tok))) return new Response("<!DOCTYPE html><meta charset=utf-8><body style='font-family:sans-serif;text-align:center;padding:60px'>链接已失效</body>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      await TVKV.delete("share_reset_" + tok);
      await TVKV.put("share_admin_pw", await sha256Hex(nw));
      return new Response("<!DOCTYPE html><meta charset=utf-8><meta http-equiv='refresh' content='2;url=/share/admin.html'><body style='font-family:sans-serif;text-align:center;padding:60px;color:#2E7D4F'>✅ 新密码已生效，正在跳转登录页…</body>", { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    // =====【v4.28b→f】共享码管理（文件共享站独立后台用：一码一文件） =====
    if (pathname === "/share/__admin/codes" && request.method === "GET") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let codes = [];
      try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
      return new Response(JSON.stringify({ ok: true, codes }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/share/__admin/code-save" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const pw = (fd.get("pw") || "").trim();
      const file = (fd.get("file") || "").trim();
      /* v4.30：kind=dl 提取码 / del 删除码（一文件两码） */
      const kind = fd.get("kind") === "del" ? "del" : "dl";
      if (kind === "del" && file === "*") return new Response(JSON.stringify({ ok: false, msg: "删除码不能设成总码——必须绑定具体文件" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      /* v4.29：有效期（小时，0=永久；v5.3：-1=跟随文件寿命） */
      let hours = parseFloat(fd.get("hours") || "0") || 0;
      let exp = hours > 0 ? Date.now() + hours * 3600 * 1000 : 0;
      if (hours === -1) {
        /* 跟随文件档案：文件哪天到期码哪天失效（文件没了码自然也没——引擎一体） */
        const m3 = await shareMetaAll();
        const fid3 = String(fd.get("file") || "");
        const rec3 = m3[fid3] || m3[fid3.split("/").pop()];
        exp = (rec3 && rec3.exp) ? rec3.exp : 0;
        hours = 0; /* expText走文件档案口径 */
      }
      if (!pw || pw.length < 1 || pw.length > 30) return new Response(JSON.stringify({ ok: false, msg: "提取码须为1-30位" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      if (!file) return new Response(JSON.stringify({ ok: false, msg: "须指定文件（* 为全部）" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let codes = [];
      try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
      codes = codes.filter(c => c.pw !== pw); /* 同码覆盖式更新 */
      /* v1.6双保险：同文件同kind的旧码一并清——防并发/重复设码堆积
         （站长 10:29 实测补码竞态真凶的修复第二层） */
      codes = codes.filter(c => !(c.file === file && c.kind === kind && c.pw !== pw));
      codes.push({ pw, file, kind, exp, expText: hours > 0 ? (hours >= 48 ? (Math.round(hours/24) + "天") : (hours + "小时")) : "永久" });
      await TVKV.put("share_codes", JSON.stringify(codes));
      return new Response(JSON.stringify({ ok: true, msg: (kind === "del" ? "删除码" : "提取码") + "已保存：" + pw + " → " + (file === "*" ? "全部文件" : file) + (hours > 0 ? "（" + (hours >= 48 ? Math.round(hours/24) + "天后" : hours + "小时后") + "失效）" : "（永久）") }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/share/__admin/code-del" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const pw = (fd.get("pw") || "").trim();
      let codes = [];
      try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
      codes = codes.filter(c => c.pw !== pw);
      await TVKV.put("share_codes", JSON.stringify(codes));
      return new Response(JSON.stringify({ ok: true, msg: "码已删除：" + pw }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.28e】共享文件列表（后台码管理卡用：读123盘文件夹） =====
    if (pathname === "/share/__admin/files" && request.method === "GET") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      /* v4.45：先清扫过期文件→拉列表→补档，寿命随单下发（后台改有效期的数据源） */
      const swept = await shareSweepExpired(env);
      const L = await davList(env);
      if (L.err) return new Response(JSON.stringify({ ok: false, msg: L.err }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let codes = [];
      try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
      const meta = await shareMetaEnsure(L.files);
      return new Response(JSON.stringify({ ok: true, files: L.files, codes, meta, swept, defaultDays: await shareDefaultDays() }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.29】文件操作三件套（后台直控 123 盘 WebDAV） =====
        // =====【v4.46】改默认有效期（后台：新上传文件的默认天数） =====
    if (pathname === "/share/__admin/set-default-expiry" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const days = parseInt(fd.get("days") || "", 10);
      if (!days || days < 1 || days > 3650) return new Response(JSON.stringify({ ok: false, msg: "天数须为 1-3650 的整数" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      await TVKV.put("share_default_days", String(days));
      return new Response(JSON.stringify({ ok: true, msg: "新文件默认有效期已设为 " + days + " 天" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v6.2】上传须知管理（后台可编辑） =====
    if (pathname === "/share/__admin/notice" && request.method === "GET") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const txt = await TVKV.get("share_notice");
      return new Response(JSON.stringify({ ok: true, notice: txt || "" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/share/__admin/notice-save" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const txt = (fd.get("notice") || "").slice(0, 2000);
      await TVKV.put("share_notice", txt);
      return new Response(JSON.stringify({ ok: true, msg: "上传须知已保存（前台 /share/up 即时生效）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.45】改有效期（后台：0=永久 / N=从今天起N天） =====
    if (pathname === "/share/__admin/set-expiry" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const fid = (fd.get("fid") || "").trim();
      const days = Math.max(0, Math.min(3650, parseInt(fd.get("days") || "", 10) || 0));
      if (!fid) return new Response(JSON.stringify({ ok: false, msg: "缺文件标识" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      await shareMetaSet(fid, days);
      return new Response(JSON.stringify({ ok: true, msg: days === 0 ? "已设为永久保存（不再自动清理）" : "已延长至 " + days + " 天后自动删除" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    if (pathname === "/share/__admin/upload" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const f = fd.get("file");
      if (!f || !f.name) return new Response(JSON.stringify({ ok: false, msg: "未选择文件" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let name = (fd.get("name") || f.name || "").trim().slice(0, 80);
      if (!name || /[\/\\]/.test(name)) return new Response(JSON.stringify({ ok: false, msg: "文件名不合法" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      /* v4.32：按月归档（根/2026/11/），新月自动建目录 */
      const M = await davEnsureMonth(env);
      if (M.err) return new Response(JSON.stringify({ ok: false, msg: M.err }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(M.dir) + "/" + encodeURIComponent(name), {
        method: "PUT",
        headers: { "Authorization": "Basic " + M.auth },
        body: f.stream(),
      });
      if (r.status !== 201 && r.status !== 204) return new Response(JSON.stringify({ ok: false, msg: "上传失败（123 返回 " + r.status + "）" }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      /* v4.32：容量记账 */
      let usedA = parseInt((await TVKV.get("share_used_bytes")) || "0", 10);
      await TVKV.put("share_used_bytes", String(usedA + f.size));
      await shareMetaSet(M.dir + "/" + name, await shareDefaultDays());
      return new Response(JSON.stringify({ ok: true, msg: "已上传：" + name + " → 归档 " + M.dir + "（" + Math.round(f.size / 1024) + " KB）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/share/__admin/rename" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const from = (fd.get("from") || "").trim();
      const to = (fd.get("to") || "").trim().slice(0, 100);
      /* v4.32：fid 支持 2026/11/ 前缀（改名=同目录换名） */
      const FID_RE = /^(?:20\d{2}\/(?:0[1-9]|1[0-2])\/)?[^\/]+$/;
      if (!from || !to || from.indexOf("..") >= 0 || to.indexOf("..") >= 0 || !FID_RE.test(from) || !FID_RE.test(to)) return new Response(JSON.stringify({ ok: false, msg: "参数不合法" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const creds = await davCreds(env);
      if (!creds) return new Response(JSON.stringify({ ok: false, msg: "后台未配置" }), { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const auth = btoa(creds.account + ":" + creds.password);
      /* WebDAV MOVE：Destination 指向新位置（支持目录路径） */
      const r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(from), {
        method: "MOVE",
        headers: { "Authorization": "Basic " + auth, "Destination": "https://webdav.123pan.cn/webdav/" + davSeg(to) },
      });
      if (r.status !== 201 && r.status !== 204) return new Response(JSON.stringify({ ok: false, msg: "改名失败（" + r.status + "）" }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      await davInvalidate(env); /* v4.58：改名成功→缓存失效 */
      /* 同步迁移码表里的旧文件名 */
      let codes = [];
      try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
      let moved = 0;
      /* v6.3：目录改名=夹内文件fid前缀整体迁移（站长13:36：文件夹改名，夹内文件两码/有效期不受影响） */
      codes.forEach(c => {
        if (c.file === from) { c.file = to; moved++; }
        else if (String(c.file || "").indexOf(from + "/") === 0) { c.file = to + c.file.slice(from.length); moved++; }
      });
      if (moved) await TVKV.put("share_codes", JSON.stringify(codes));
      /* v6.3：档案（有效期）同迁移——文件改名与目录改名都受益 */
      try {
        const m1 = await shareMetaAll();
        let mmoved = 0;
        Object.keys(m1).forEach(k => {
          if (k === from) { m1[to] = m1[k]; delete m1[k]; mmoved++; }
          else if (k.indexOf(from + "/") === 0) { m1[to + k.slice(from.length)] = m1[k]; delete m1[k]; mmoved++; }
        });
        if (mmoved) await TVKV.put("share_file_meta", JSON.stringify(m1));
      } catch (e) { }
      return new Response(JSON.stringify({ ok: true, msg: "已改名：" + from + " → " + to + (moved ? "（提取码已同步）" : "") }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/share/__admin/delete" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const name = (fd.get("name") || "").trim();
      /* v4.32：fid 支持 2026/11/ 前缀 */
      if (!name || name.indexOf("..") >= 0 || !/^(?:20\d{2}\/(?:0[1-9]|1[0-2])\/)?[^\/]+$/.test(name)) return new Response(JSON.stringify({ ok: false, msg: "参数不合法" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const creds = await davCreds(env);
      if (!creds) return new Response(JSON.stringify({ ok: false, msg: "后台未配置" }), { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const auth = btoa(creds.account + ":" + creds.password);
      const r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(name), {
        method: "DELETE",
        headers: { "Authorization": "Basic " + auth },
      });
      if (r.status !== 204 && r.status !== 200 && r.status !== 404) return new Response(JSON.stringify({ ok: false, msg: "删除失败（" + r.status + "）" }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      await davInvalidate(env); /* v4.58：删除成功→缓存失效 */
      /* 同步清掉挂在该文件上的码 */
      let codes = [];
      try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
      const before = codes.length;
      codes = codes.filter(c => c.file !== name && (c.file || "").split("/").pop() !== String(name).split("/").pop());
      if (codes.length !== before) await TVKV.put("share_codes", JSON.stringify(codes));
      /* v5.2：档案同清（站长 15:17"文件删除就自动清除两码，保持程序干净"） */
      try {
        const m1 = await shareMetaAll();
        if (m1[name]) { delete m1[name]; await TVKV.put("share_file_meta", JSON.stringify(m1)); }
      } catch (e) { }
      /* v4.32：容量扣减（尽力而为——按码表消掉的大小扣） */
      try {
        const L0 = await davList(env);
        if (!L0.err) {
          let total = 0; L0.files.forEach(x => total += x.size || 0);
          await TVKV.put("share_used_bytes", String(total));
        }
      } catch (e) {}
      return new Response(JSON.stringify({ ok: true, msg: "已删除：" + name }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    
    }
    /* ===== v4.59：删文件夹（连码带档案全清——站长14:38） ===== */
    if (pathname === "/share/__admin/rmdir" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const dir = (fd.get("dir") || "").trim();
      if (!dir || dir.indexOf("..") >= 0 || !/^(?:20\d{2}\/(?:0[1-9]|1[0-2])(?:\/[^\/]+)*|[^\/]+)$/.test(dir)) return new Response(JSON.stringify({ ok: false, msg: "参数不合法" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const creds = await davCreds(env);
      if (!creds) return new Response(JSON.stringify({ ok: false, msg: "后台未配置" }), { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const auth = btoa(creds.account + ":" + creds.password);
      const r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(dir) + "/", { method: "DELETE", headers: { "Authorization": "Basic " + auth } });
      if (r.status !== 204 && r.status !== 200 && r.status !== 404) return new Response(JSON.stringify({ ok: false, msg: "删文件夹失败（" + r.status + "）" }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      let codes = [];
      try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
      await davInvalidate(env); /* v4.58：删目录成功→缓存失效 */
      const b4 = codes.length;
      codes = codes.filter(c => !((c.file || "") + "/").startsWith(dir + "/"));
      if (codes.length !== b4) await TVKV.put("share_codes", JSON.stringify(codes));
      try {
        const m1 = await shareMetaAll();
        let dirty = false;
        for (const k2 of Object.keys(m1)) if ((k2 + "/").startsWith(dir + "/")) { delete m1[k2]; dirty = true; }
        if (dirty) await TVKV.put("share_file_meta", JSON.stringify(m1));
      } catch (e) { }
      try {
        const L0 = await davList(env);
        if (!L0.err) { let t2 = 0; L0.files.forEach(x => t2 += x.size || 0); await TVKV.put("share_used_bytes", String(t2)); }
      } catch (e) { }
      return new Response(JSON.stringify({ ok: true, msg: "文件夹及内部全部文件已删除" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    /* ===== v4.59：复制/移动预检（目标重名检测——站长14:55） ===== */
    if (pathname === "/share/__admin/copymove-check" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const from = (fd.get("from") || "").trim();
      const toDir = (fd.get("toDir") || "").trim();
      if (!from || from.indexOf("..") >= 0) return new Response(JSON.stringify({ ok: false, msg: "参数不合法" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const L = await davList(env);
      if (L.err) return new Response(JSON.stringify({ ok: false, msg: L.err }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const base = from.split("/").pop();
      const dest = (toDir ? toDir + "/" : "") + base;
      const isDir = !L.files.some(x => (x.path + "/" + x.name) === from);
      /* 目标已存在？（文件：精确匹配；文件夹：该目录下有以base为名的子路径） */
      const inDir = function(p, d) { return p === d || p.indexOf(d + "/") === 0; };
      const dup = isDir
        ? L.files.some(x => inDir(x.path || "", dest))
        : L.files.some(x => (x.path ? x.path + "/" + x.name : x.name) === dest);
      /* 建议新名：base(1)、base(2)…（与上传重名规则一致） */
      let sug = base, n2 = 0;
      if (dup) {
        while (n2 < 99) {
          n2++;
          const dot = base.lastIndexOf(".");
          const stem = dot > 0 ? base.slice(0, dot) : base;
          const ext = dot > 0 ? base.slice(dot) : "";
          const cand = stem + "(" + n2 + ")" + ext;
          const cd = (toDir ? toDir + "/" : "") + cand;
          const taken = isDir
            ? L.files.some(x => inDir(x.path || "", cd))
            : L.files.some(x => (x.path ? x.path + "/" + x.name : x.name) === cd);
          if (!taken) { sug = cand; break; }
        }
      }
      return new Response(JSON.stringify({ ok: true, dup, dest, sug }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    /* ===== v4.59：复制/移动（文件或文件夹；复制时码加-01/-02序列——站长14:38） ===== */
    if (pathname === "/share/__admin/copymove" && request.method === "POST") {
      if (!(await okShareAdmin(env))) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const from = (fd.get("from") || "").trim();
      const toDir = (fd.get("toDir") || "").trim();
      const mode = fd.get("mode") === "copy" ? "copy" : "move";
      if (!from || from.indexOf("..") >= 0 || toDir.indexOf("..") >= 0) return new Response(JSON.stringify({ ok: false, msg: "参数不合法" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const creds = await davCreds(env);
      if (!creds) return new Response(JSON.stringify({ ok: false, msg: "后台未配置" }), { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const auth = btoa(creds.account + ":" + creds.password);
      const segs = toDir ? toDir.split("/") : [];
      let acc = "";
      for (const s2 of segs) {
        acc = acc ? acc + "/" + s2 : s2;
        const mk = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(acc), { method: "MKCOL", headers: { "Authorization": "Basic " + auth } });
        if (mk.status !== 201 && mk.status !== 405 && mk.status !== 200) return new Response(JSON.stringify({ ok: false, msg: "建目标目录失败（" + mk.status + "）" }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
      const base = (fd.get("newName") || from.split("/").pop()).trim().slice(0, 100);
      if (!base || /[\\/:*?"<>|]/.test(base)) return new Response(JSON.stringify({ ok: false, msg: "新名不合法" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const dest = (toDir ? toDir + "/" : "") + base;
      if (mode === "copy") {
        /* v4.59d：COPY→流式逐文件（123盘WebDAV不支持COPY） */
        const err = await davCopyAny(auth, from, dest);
        if (err) return new Response(JSON.stringify({ ok: false, msg: "复制失败：" + err }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      } else {
        const r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(from), {
          method: "MOVE",
          headers: { "Authorization": "Basic " + auth, "Destination": "https://webdav.123pan.cn/webdav/" + davSeg(dest), "Overwrite": "F" },
        });
        if (r.status !== 201 && r.status !== 204 && r.status !== 200) return new Response(JSON.stringify({ ok: false, msg: "移动失败（" + r.status + "）——目标可能已存在" }), { status: 502, headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
      await davInvalidate(env); /* v4.58：移动成功→缓存失效 */
      let codes = [];
      try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
      if (mode === "move") {
        let hitN = 0;
        for (const c of codes) {
          if (c.file === from || ((c.file || "") + "/").startsWith(from + "/")) { c.file = dest + c.file.slice(from.length); hitN++; }
        }
        if (hitN) await TVKV.put("share_codes", JSON.stringify(codes));
        try {
          const m1 = await shareMetaAll(); let dirty = false;
          for (const k2 of Object.keys(m1)) if (k2 === from || (k2 + "/").startsWith(from + "/")) { m1[dest + k2.slice(from.length)] = m1[k2]; delete m1[k2]; dirty = true; }
          if (dirty) await TVKV.put("share_file_meta", JSON.stringify(m1));
        } catch (e) { }
        return new Response(JSON.stringify({ ok: true, msg: "已移动到 " + (toDir || "根目录") + "（码跟着走）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
      const src = codes.filter(c => c.file === from || ((c.file || "") + "/").startsWith(from + "/"));
      const adds = [];
      for (const c of src) {
        let n = 1, cand;
        while (true) {
          cand = c.pw + "-" + (n < 10 ? "0" + n : n);
          if (!codes.some(x => x.pw === cand) && !adds.some(x => x.pw === cand)) break;
          n++;
          if (n > 99) break;
        }
        adds.push({ pw: cand, file: dest + c.file.slice(from.length), kind: c.kind, exp: c.exp || 0, expText: c.expText || "永久" });
      }
      if (adds.length) {
        codes = codes.concat(adds);
        await TVKV.put("share_codes", JSON.stringify(codes));
      }
      return new Response(JSON.stringify({ ok: true, msg: "已复制到 " + (toDir || "根目录") + (adds.length ? "（新码 " + adds[0].pw + " 等 " + adds.length + " 个已生成）" : "（源文件未设码）") }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }


    if (pathname === "/soft/__admin/set-password" && request.method === "POST") {
      // v4.11b：不再要旧密码——能带着通行证走到这里，身份已经验过了
      // （进后台要密码，进了后台就是本人；忘旧密码也能改，站长 19:06 需求）
      // v4.27b 权限分级（站长 12:11 需求）：总管理员的进入密码只有站长本人能改——
      // 普通管理员（admin角色）权限再大也碰不得总管理员的账号密码
      if (!session || session.role !== "master") return new Response(JSON.stringify({ ok: false, msg: "进入密码（总管理员密码）只有总管理员本人可以修改——程序管理员请联系总管理员" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      const nw = fd.get("new") || "";
      if (nw.length < 6) return new Response(JSON.stringify({ ok: false, msg: "新密码至少 6 位" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      await TVKV.put("pw_hash", await sha256Hex(nw));
      return new Response(JSON.stringify({ ok: true, msg: "密码已改，所有设备需用新密码重新登录" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (pathname === "/soft/__admin/set-nav" && request.method === "POST") {
      // v4.11b：同上，通行证即身份，不再重复验密码
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
      const fd = await request.formData();
      let nav;
      try { nav = JSON.parse(fd.get("nav") || "[]"); } catch (e) { return new Response(JSON.stringify({ ok: false, msg: "数据格式错误" }), { headers: { "Content-Type": "application/json; charset=utf-8" } }); }
      if (!Array.isArray(nav) || nav.length < 1 || nav.length > 6) return new Response(JSON.stringify({ ok: false, msg: "导航按钮 1-6 个" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      for (const n of nav) if (!n.text || !n.href) return new Response(JSON.stringify({ ok: false, msg: "每个按钮都要有文字和地址" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      await TVKV.put("nav_json", JSON.stringify(nav));
      return new Response(JSON.stringify({ ok: true, msg: "导航已更新，首页 1 分钟内生效" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }

    // =====【v4.12】邮箱找回密码 =====
    // =====【v4.27d】GitHub 管理平台令牌邮箱找回（站长 12:31 需求：令牌不是重置而是调出发邮箱） =====
    if (pathname === "/tool/__auth/token-backup" && request.method === "POST") {
      const fd = await request.formData();
      const tok = (fd.get("token") || "").trim();
      if (!/^github_pat_[A-Za-z0-9_]{30,}$/.test(tok)) return new Response(JSON.stringify({ ok: false, msg: "令牌格式不对" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      /* 先问 GitHub 这把钥匙有效性——假/失效令牌拒绝入库（防投毒备份） */
      const probe = await fetch("https://api.github.com/repos/zhufenghua313/33/contents/", { headers: { "Authorization": "Bearer " + tok, "User-Agent": "tv-relay" } });
      if (probe.status !== 200) return new Response(JSON.stringify({ ok: false, msg: "令牌无效（GitHub 拒绝），未备份" }), { status: 400, headers: { "Content-Type": "application/json; charset=utf-8" } });
      await TVKV.put("gh_backup_token", JSON.stringify({ token: tok, note: "GitHub管理平台令牌备份（登录成功自动更新）", savedAt: new Date().toISOString() }));
      return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    // =====【v4.28】文件共享站 /share（培训会版：123网盘WebDAV当仓库，站长23:02定案） =====
    /* 架构：文件住站长123盘共享站文件夹（VIP，分享免登不限量）
       Worker 经 WebDAV 列文件+代理下载；提取码存KV share_pw_hash；
       会话 token=HMAC签名（2小时，无状态天然支持多人同时下载） */
    if (pathname === "/share" || pathname === "/share/" || pathname.startsWith("/share/dl/") || pathname.startsWith("/share/warm") || pathname === "/share/up" || pathname === "/share/code-change") {
      /* v4.45：懒垃圾回收——有人访问就顺手清过期文件（60天自动清） */
      try { await shareSweepExpired(env); } catch (e) { }
      /* —— v4.58：上传后一次性改码（凭当前删除码授权——
         知道删除码本就能删文件，改码不扩权；站长14:06） —— */
      if (pathname === "/share/code-change" && request.method === "POST") {
        const fd = await request.formData();
        const oldDel = (fd.get("oldDel") || "").trim();
        const newDl = (fd.get("newDl") || "").trim();
        const newDel = (fd.get("newDel") || "").trim();
        const jout = (ok, msg) => new Response(JSON.stringify({ ok, msg }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        if (!oldDel || !newDl || !newDel) return jout(false, "参数不完整");
        if (newDl.length > 30 || newDel.length > 30) return jout(false, "码须为1-30位");
        if (newDl === newDel) return jout(false, "提取码和删除码不能相同");
        let codes = [];
        try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
        const delHit = codes.find(c => c.pw === oldDel && c.kind === "del");
        if (!delHit) return jout(false, "当前删除码不正确");
        const fid = delHit.file;
        if (codes.some(c => c.pw === newDl && c.file !== fid)) return jout(false, "新提取码已被其他文件占用");
        if (codes.some(c => c.pw === newDel && c.file !== fid)) return jout(false, "新删除码已被其他文件占用");
        let n = 0;
        for (const c of codes) {
          if (c.file === fid && c.kind === "dl") { c.pw = newDl; n++; }
          if (c.file === fid && c.kind === "del") { c.pw = newDel; n++; }
        }
        if (n < 2) return jout(false, "该文件的码不完整——请联系管理员后台补");
        await TVKV.put("share_codes", JSON.stringify(codes));
        return jout(true, "两码已更新");
      }
      const q = new URL(request.url).searchParams;
      const t = q.get("t") || "";

      async function mkShareToken(env, fileName) {
        const exp = Date.now() + 2 * 3600 * 1000;
        /* v4.28d：token 里文件名用明文（q.get会自动解码，
           编码串进签名对不上——v4.28c 教训）；
           中文/点号在 query 值里合法，无需编码 */
        const f = fileName || "*";
        const sig = await hmacHex(await getPwHash(env), "share:" + exp + ":" + f);
        return exp + "." + f + "." + sig;
      }
      async function okShareToken(env, t) {
        /* token：exp.file.sig；首段exp，末段sig，中间全部=文件名
           （文件名自带点，不能等分三段）；q.get 拿到的已是解码明文 */
        if (!t) return null;
        const firstDot = t.indexOf(".");
        const lastDot = t.lastIndexOf(".");
        if (firstDot < 0 || lastDot <= firstDot) return null;
        const exp = parseInt(t.slice(0, firstDot), 10);
        const file = t.slice(firstDot + 1, lastDot);
        const sig = t.slice(lastDot + 1);
        if (!exp || !sig || Date.now() > exp) return null;
        if (sig !== (await hmacHex(await getPwHash(env), "share:" + exp + ":" + file))) return null;
        return { file: file === "*" ? "*" : file };
      }


      const pageCSS = `:root{--deep:#1B4A7A;--gold:#C9A227;--goldL:#E8BC4F;}
*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:"Microsoft YaHei",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f0f2f5;}
.box{background:#fff;border:1px solid #d7dfea;border-radius:16px;padding:36px 30px;width:min(94vw,460px);box-shadow:0 12px 32px rgba(9,30,66,.12);}
h1{color:#1B4A7A;font-size:30px;margin-bottom:10px;text-align:center;}
h1::before{content:'';display:block;width:44px;height:6px;background:#C9A227;border-radius:3px;margin:0 auto 14px;}
p{color:#5F7188;font-size:17px;margin-bottom:18px;text-align:center;line-height:1.9;}
input{width:100%;padding:15px 16px;border-radius:10px;border:1.5px solid #d7dfea;background:#fff;color:#1B4A7A;font-size:19px;margin-bottom:14px;outline:none;text-align:center;letter-spacing:1px;}
input:focus{border-color:#1B4A7A;}
button{width:100%;padding:15px;border:none;border-radius:10px;cursor:pointer;font-size:18px;font-weight:bold;background:#1B4A7A;color:#fff;}
button:hover{background:#153a61;}
.err{color:#c0392b;margin-bottom:12px;font-size:16.5px;text-align:center;}
.file{display:flex;align-items:center;flex-wrap:wrap;row-gap:8px;gap:12px;background:#F4F7FB;border:1px solid #d7dfea;border-radius:12px;padding:14px 16px;margin-bottom:10px;}/*v6.9e:允许换行；2026-11-27浅色化*/
.file .fi{width:34px;height:34px;flex:0 0 34px;font-size:24px;line-height:1;overflow:hidden;display:flex;align-items:center;justify-content:center;}/*v6.9c:图标加硬尺寸牢笼——MuMu的WebView字体把emoji撑爆导致挤压文件名*/
input[type=checkbox]{width:19px;height:19px;padding:0;margin:0 4px 0 0;flex-shrink:0;text-align:left;accent-color:#1B4A7A;}/*v6.9d:复选框免疫全宽input样式——真凶是它355px宽吃掉整行*/
.file .fn{flex:1 1 120px;min-width:0;overflow:hidden;}.file a,.file button{white-space:nowrap;flex-shrink:0;width:auto;}/*v6.9f:行内小按钮免疫全局button{width:100%}——同复选框病根*/
.file .fn b{color:#1B4A7A;font-size:18px;display:block;word-break:break-all;}
.file .fn span{color:#5F7188;font-size:15px;}
.file a{flex-shrink:0;display:inline-block;padding:11px 20px;border-radius:9px;background:#1B4A7A;color:#fff;font-weight:700;font-size:16.5px;text-decoration:none;}
.file a:hover{background:#153a61;}
.note{color:#5F7188;font-size:15px;margin-top:16px;text-align:center;line-height:1.8;}
/* 2026-11-29 清爽化：body 转浅灰白，白系内联逐条精确换浅色（金色元素保金改深金） */`;

      /* =====【v4.31】公开上传 /share/up（站长 12:24：人人可传文件+自设双码） ===== */
      if (pathname === "/share/up") {
        const upPage = (msg, err) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>文件分享站 · 分享文件</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cpath d='M13 21a4 4 0 0 1 4-4h10.5l4.5 5.5H47a4 4 0 0 1 4 4V43a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z' fill='%23E8BC4F'/%3E%3Cpath d='M13 27h38' stroke='%2316233b' stroke-width='1.6' opacity='.35'/%3E%3C/svg%3E"/><style>${pageCSS}</style></head><body><div class="box" style="width:min(94vw,440px)">
<h1>📤 分享文件</h1>
${err ? `<div class="err">${err}</div>` : (msg || "")}
<form method="POST" action="/share/up" enctype="multipart/form-data" id="upForm">
<input type="file" name="file" id="fileInput" style="display:none" multiple>
<div id="filePick" style="padding:18px 14px;border:2px dashed rgba(232,188,79,.6);border-radius:12px;text-align:center;font-size:17px;font-weight:700;color:#7d6320;cursor:pointer;margin-bottom:4px;background:rgba(232,188,79,.08)">📄 点击选择文件</div>
<div style="margin-top:8px;padding:10px 12px;border:1.5px solid rgba(217,90,60,.45);background:rgba(232,150,79,.12);border-radius:10px;color:#9a4a1e;font-size:14px;font-weight:700;line-height:1.75">⚠️ 建议 10MB 内，越大上传越慢，请稍等<span style="font-weight:400;font-size:13px">（硬上限 20MB）——真需要传大文件请联系站长，高速上传，免费</span><span style="font-weight:400;font-size:13px">——超过的大文件请联系站长代传</span></div>
<input type="text" name="dlPw" placeholder="提取码（留空自动生成）· 下载用" maxlength="30">
<input type="text" name="delPw" placeholder="删除码（留空自动生成）· 删除用" maxlength="30">
<div class="err" id="upErr" style="display:none"></div>
<button type="submit" id="upBtn">上 传</button>
<a href="/share" id="backBtn" style="display:block;text-align:center;padding:11px;margin-top:8px;border-radius:10px;border:1.5px solid rgba(27,74,122,.3);color:#1B4A7A;background:#fff;text-decoration:none;font-size:16px">← 返回文件分享站主页</a>
<div id="prog" style="display:none;margin-top:12px">
<div style="background:#E5EBF4;border-radius:99px;height:14px;overflow:hidden;position:relative">
<div id="progBar" style="width:0%;height:100%;background:linear-gradient(90deg,#D9A521,#E8BC4F);border-radius:99px;transition:width .4s"></div>
<span id="progTxt" style="position:absolute;inset:0;text-align:center;font-size:10.5px;line-height:14px;color:#1B4A7A;letter-spacing:.5px">0%</span>
</div>
<div id="progSub" style="text-align:center;font-size:11px;color:#5F7188;margin-top:5px"></div>
</div>
</form>
<script>
(function(){
  var f=document.getElementById("upForm");
  if(!f||!f.addEventListener)return;
  var fp=document.getElementById("filePick"),fi=document.getElementById("fileInput");
  if(fp&&fi){
    fp.addEventListener("click",function(){fi.click();});
    fi.addEventListener("change",function(){
      var n=fi.files.length,f2=fi.files[0];
      /* v4.56：多文件=码根模式——填666自动生成666-01/666-02…（站长13:33"批量添加更省劲"） */
      try{
        var dp=document.querySelector('input[name="dlPw"]'),ep=document.querySelector('input[name="delPw"]');
        dp.placeholder=n>1?"批量码根（如666→666-01、666-02…）":"提取码（1-30位）· 下载用";
        ep.placeholder=n>1?"删除码根（选填·留空=跟提取码999-d01；填888=888-01系列）":"删除码（1-30位）· 删除用";
        /* v4.56b：批量模式解除delPw必填（required校验拦提交——真机必撞） */
        ep.required=!(n>1);
      }catch(e3){}
      /* v4.58d 终版（12-02 14:37 站长拍板）：硬上限 20MB（拦截不动），提醒条建议 10MB 内——
         实测依据：17.6MB 磨 3-4 分钟"越大等待越久"；沿革 v4.58b=20MB → v4.58c=10MB → 终版=建议10+上限20 */
      var LIM=20*1048576,overs=[];
      for(var oi=0;oi<n;oi++){if(fi.files[oi].size>LIM)overs.push(String(fi.files[oi].name).replace(/</g,"&lt;"));}
      if(overs.length){
        var ue0=document.getElementById("upErr");
        ue0.innerHTML="⚠️ 通道传不了超过20MB的文件："+(overs.length>3?overs.slice(0,3).join("、")+" 等"+overs.length+"个":overs.join("、"))+"<br>请压缩或拆分后再传，大文件请联系站长";
        ue0.style.display="block";window.scrollTo(0,0);
        fp.innerHTML="📄 点击选择文件（重选）";fp.style.borderColor="rgba(217,90,60,.8)";
        return;
      }
      if(f2&&n===1){
        var mb=f2.size>=1048576?(f2.size/1048576).toFixed(1)+" MB":Math.max(1,Math.round(f2.size/1024))+" KB";
        fp.innerHTML="\ud83d\udcc4 "+String(f2.name).replace(/</g,"&lt;")+'<span style="display:block;color:#8A97A8;font-size:14px;margin-top:4px">'+mb+' · 点击可重选</span>';
        fp.style.borderColor="#E8BC4F";
      }else if(f2&&n>1){
        /* v4.55：多文件模式——第1个设双码，其余裸传（后台可补码） */
        var tot=0;for(var q=0;q<n;q++)tot+=fi.files[q].size;
        var tmb=tot>=1048576?(tot/1048576).toFixed(1)+" MB":Math.max(1,Math.round(tot/1024))+" KB";
        fp.innerHTML="\ud83d\udcc6 "+n+" 个文件 · "+tmb+'<span style="display:block;color:#8A97A8;font-size:14px;margin-top:4px">将自动归入同一批次目录 · 点击可重选</span>';
        fp.style.borderColor="#E8BC4F";
      }
    });
  }
  f.addEventListener("submit",function(e){
    e.preventDefault();
    var err=document.getElementById("upErr"),btn=document.getElementById("upBtn");
    err.style.display="none";
    var fi=document.getElementById("fileInput");
    if(fi&&!fi.files.length){err.textContent="请先选择文件";err.style.display="block";window.scrollTo(0,0);return;}
    /* v4.57 兜底：提交前再查一遍 20MB（防绕过 change） */
    var LIM2=20*1048576;
    for(var oi2=0;oi2<fi.files.length;oi2++){
      if(fi.files[oi2].size>LIM2){err.innerHTML="⚠️ 通道传不了超过20MB的文件（"+String(fi.files[oi2].name).replace(/</g,"&lt;")+"）<br>请压缩或拆分后再传，大文件请联系站长";err.style.display="block";window.scrollTo(0,0);return;}
    }
    /* v4.55：多文件队列——站长13:19"连续上传多个，不用传完再回来"
       第1个文件挂表单双码，其余batch裸传（后台可补码）；逐个串行
       （既保进度条体验，又避开并发写KV竞态——今晨两码互覆盖的教训） */
    var files=Array.prototype.slice.call(fi.files);
    var multi=files.length>1;
    var dlPwIn=f.querySelector('input[name="dlPw"]'),delPwIn=f.querySelector('input[name="delPw"]');
    var results=[],idx=0,total=files.length;
    /* 批次目录名：批-日-时分（如批-10-1332）——多文件自动归档（v6.3站长：月份与所在当月目录重复，删掉省宽度） */
    var nd=new Date(Date.now()+8*3600*1000);
    var pd=function(x){return (x<10?"0":"")+x};
    window.__subdir="\u6279-"+pd(nd.getUTCDate())+"-"+pd(nd.getUTCHours())+pd(nd.getUTCMinutes());
    var prog=document.getElementById("prog"),bar=document.getElementById("progBar"),txt=document.getElementById("progTxt"),sub=document.getElementById("progSub");
    var escX=function(x){return String(x==null?"":x).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")};
    btn.disabled=true;btn.textContent=multi?"上传中（0/"+total+"）":"上传中…";
    prog.style.display="block";
    function nextFile(){
      if(idx>=total){allDone();return;}
      var one=files[idx],cur=idx+1;
      idx++;
      btn.textContent=multi?("上传中（"+cur+"/"+total+"）"):"上传中…";
      sub.textContent="正在连接…（大文件请耐心）";
      bar.style.width="0%";txt.textContent="0%";
      var fd=new FormData();fd.append("file",one);fd.append("ajax","1");
      if(multi){
        /* 码根模式：666→提取码666-01/02…、删除码666-d01/d02… */
        var root=dlPwIn.value.trim();
        var droot=delPwIn.value.trim();
        /* v6.6：码根留空=每个文件自动生成短码（站长14:58） */
        if(!root){
          fd.append("dlPw","");fd.append("delPw","");
        }else{
        /* v4.57：删除码防猜——站长13:50"自动生成容易被猜到误删"
           默认随机后缀（d7k3式）；若手工填了删除码根则用"d根+序号"（自己选可预测） */
        var nn=cur<10?"0"+cur:""+cur;
        fd.append("dlPw",root+"-"+nn);
        /* v4.58b站长定案：删除码留空=跟提取码999-d01；填888=自成序列888-01 */
        fd.append("delPw",droot?(droot==="d"?root+"-d"+nn:droot+"-"+nn):root+"-d"+nn);
        }
        fd.append("subdir",window.__subdir);
        fd.append("dirDl","");fd.append("dirDel","");fd.append("dlRoot",root);fd.append("delRoot",droot);
      }else{
        fd.append("dlPw",dlPwIn.value.trim());fd.append("delPw",delPwIn.value.trim());
        fd.append("dirDl","");fd.append("dirDel","");
      }
      var lastL=0,lastT=0,saving=false;
      var xhr=new XMLHttpRequest();
      xhr.open("POST","/share/up");
      xhr.upload.onprogress=function(ev){
        if(!ev.lengthComputable||saving)return;
        var pct=Math.min(90,Math.round(ev.loaded/ev.total*90));
        bar.style.width=pct+"%";txt.textContent=pct+"%";
        if(Date.now()-lastT>400){
          var spd=(ev.loaded-lastL)/((Date.now()-lastT)/1000);
          var doneMB=(ev.loaded/1048576).toFixed(1),totMB=(ev.total/1048576).toFixed(1);
          sub.textContent=doneMB+" / "+totMB+" MB · "+(spd>1048576?(spd/1048576).toFixed(1)+" MB/s":(spd>10240?Math.round(spd/1024)+" KB/s":doneMB+" / "+totMB+" MB"));
          lastL=ev.loaded;lastT=Date.now();
        }
      };
      xhr.upload.onload=function(){saving=true;bar.style.width="95%";txt.textContent="95%";sub.textContent="已送达服务器，正在保存到网盘…";
        /* 心跳：保存阶段每秒报时，让"卡95%"不再像死机（123盘写盘慢是常态） */
        try{clearInterval(window.__svTick);}catch(e0){}
        var st0=Date.now();
        window.__svTick=setInterval(function(){
          var s=Math.floor((Date.now()-st0)/1000);
          sub.textContent="已等待 "+(s>=60?Math.floor(s/60)+"分"+String(s%60).padStart(2,"0")+"秒":s+"秒")+"，仍在保存到网盘，请勿关页面…";
        },1000);
      };
      xhr.onload=function(){
        try{clearInterval(window.__svTick);}catch(e0){}
        var d=null;try{d=JSON.parse(xhr.responseText);}catch(e2){}
        if(d&&d.ok){results.push(d);}else{results.push({ok:false,name:one.name,msg:(d&&d.msg)||"上传失败，请重试"});}
        nextFile();
      };
      xhr.onerror=function(){try{clearInterval(window.__svTick);}catch(e0){}results.push({ok:false,name:one.name,msg:"网络异常——文件可能较大，请重试"});nextFile();};
      xhr.send(fd);
    }
    function allDone(){
      prog.style.display="none";
      var okN=results.filter(function(r){return r.ok}).length;
      var html="";
      /* v6.9h：0成功=老实报错+放行重试按钮（昨晨卡屏病根：全败时取[0].dir噎死，结果页出不来） */
      if(okN===0){
        btn.disabled=false;btn.textContent="重新上传";
        html+="<div class='err' style='display:block;margin-bottom:12px'>❌ "+(total>1?"两个文件都没传上去":"文件没传上去")+"——多半是网盘通道刚才没接上，文件<b>未保存</b>。<br>请点“重新上传”再试一次；若反复失败，请稍后再来。</div>";
      }else{
        btn.disabled=true;btn.textContent="上传完成";
        if(multi)html+="<p style='font-size:17px;margin-bottom:10px'>\u2705 成功 "+okN+" / "+total+"</p><p style='font-size:13.5px;color:#5F7188;margin-bottom:12px'>\ud83d\udcc1 \u5df2\u5f52\u6863\u5230\uff1a"+results.filter(function(r){return r.ok})[0].dir+"/</p>";
      }
      if(multi){var ok1=results.filter(function(r){return r.ok})[0];
        if(ok1&&(ok1.dirDl||ok1.dirDel))html+="<div style='display:flex;gap:10px;margin:0 0 14px'>"+
          "<div style='flex:1;background:rgba(232,188,79,.1);border:1px solid rgba(232,188,79,.35);border-radius:10px;padding:12px 14px;text-align:center'><span style='color:#4a5a70;font-size:12px'>整体提取码（下载全部）</span><br><b style='color:#1B4A7A;font-size:19px;letter-spacing:2px'>"+(ok1.dirDl||"—")+"</b></div>"+
          "<div style='flex:1;background:rgba(255,99,99,.08);border:1px solid rgba(255,99,99,.35);border-radius:10px;padding:12px 14px;text-align:center'><span style='color:#4a5a70;font-size:12px'>整体删除码（删除整个文件夹）</span><br><b style='color:#A93226;font-size:19px;letter-spacing:2px'>"+(ok1.dirDel||"—")+"</b></div></div>";}
      results.forEach(function(r,i2){
        if(r.ok){
          var rn=r.renamed?"<div style='color:#8a6d1f;font-size:13px;margin-top:3px'>\u26a0\ufe0f 文件名重复，已自动改名</div>":"";
          var noC=r.noCodes?"<div style='font-size:13px;color:#8A97A8;margin-top:3px'>\u672a\u8bbe\u7801\uff08\u540e\u53f0\u53ef\u8865\uff09</div>":
            ("<div style='margin-top:8px;font-size:14px'>\u63d0\u53d6\u7801\uff1a<b style='font-size:19px;color:#8a6d1f'>"+escX(r.dlPw)+"</b></div>"+
             "<div style='font-size:14px;margin-top:2px'>\u5220\u9664\u7801\uff1a<b style='font-size:19px;color:#8a6d1f'>"+escX(r.delPw)+"</b></div>");
          if(!multi)noC="<p style='font-size:17px;margin-bottom:10px'>\ud83d\udccc \u8bf7\u7262\u8bb0\u63d0\u53d6\u7801\u53ca\u5220\u9664\u7801</p>"+
            ("<div style='margin-top:8px;font-size:14px'>\u63d0\u53d6\u7801\uff1a<b style='font-size:19px;color:#8a6d1f'>"+escX(r.dlPw)+"</b></div>"+
             "<div style='font-size:14px;margin-top:2px'>\u5220\u9664\u7801\uff1a<b style='font-size:19px;color:#8a6d1f'>"+escX(r.delPw)+"</b></div>");
          var iTag='c'+i2;
          html+="<div class='file' style='margin:0 0 10px;text-align:left'><div class='fi'>\ud83d\udcc4</div><div class='fn'><b>"+escX(r.name)+"</b><span>"+r.sizeKB+" KB</span>"+rn+noC+
            ((r.dlPw&&r.delPw)?"<button type='button' id='btn_"+iTag+"' onclick=\\"window.__chg('"+iTag+"',this)\\" style='margin-top:6px;background:rgba(232,188,79,.12);border:1px solid rgba(232,188,79,.45);color:#8a6d1f;border-radius:7px;padding:4px 12px;font-size:12.5px;cursor:pointer'>\u270f\ufe0f \u6539\u7801</button>"+
            "<div id='fm_"+iTag+"' style='display:none;margin-top:8px'></div>":"")+
            "</div></div>";
        }else{
          html+="<div class='file' style='margin:0 0 10px;text-align:left;border:1px solid rgba(255,99,99,.4)'><div class='fi'>\u274c</div><div class='fn'><b>"+escX(r.name)+"</b><span style='color:#ff8a8a'>"+escX(r.msg)+"</span></div></div>";
        }
      });
      html+="<a href='/share/up' style='display:block;text-align:center;padding:11px;border-radius:10px;border:1px solid rgba(27,74,122,.3);color:#1B4A7A;background:#fff;text-decoration:none;font-size:13.5px'>\u518d\u4f20\u4e00\u4e2a</a>"+
            "<a href='/share' style='display:block;text-align:center;padding:11px;margin-top:8px;border-radius:10px;border:1px solid rgba(27,74,122,.3);color:#1B4A7A;background:#fff;text-decoration:none;font-size:13.5px'>\u2190 \u8fd4\u56de\u6587\u4ef6\u5206\u4eab\u7ad9\u4e3b\u9875</a>";
      document.querySelector(".box").innerHTML="<h1>"+(okN===total?"\u2705 \u4e0a\u4f20\u6210\u529f":(okN>0?"\u2705 \u5b8c\u6210 "+okN+"/"+total:"\u274c \u4e0a\u4f20\u5931\u8d25"))+"</h1>"+html;
      window.scrollTo(0,0);
      /* v4.58：一次性改码——结果页可见码时才能改（站长14:06：
         返回后就看不到码了=改不了，天然一次性）；凭旧删除码授权 */
      window.__chg=function(id,btn){
        var r=results[parseInt(id.slice(1),10)];
        if(!r||!r.ok||!r.dlPw||!r.delPw)return;
        var fm=document.getElementById("fm_"+id);
        if(fm.style.display==="none"){
          fm.style.display="block";
          fm.innerHTML="<div style='display:flex;gap:6px;flex-wrap:wrap'>"+
            "<input id='nd_"+id+"' value='"+r.dlPw.replace(/'/g,"")+"' maxlength='30' style='flex:1;min-width:100px'>"+
            "<input id='ne_"+id+"' value='"+r.delPw.replace(/'/g,"")+"' maxlength='30' style='flex:1;min-width:100px'>"+
            "<button type='button' id='ok_"+id+"' style='background:linear-gradient(135deg,#B8860B,#E8BC4F);color:#14213D;font-weight:700;border:none;border-radius:8px;padding:8px 14px;cursor:pointer'>\u786e\u8ba4</button></div>"+
            "<div style='font-size:12px;color:#5F7188;margin-top:4px'>\u5de6=\u65b0\u63d0\u53d6\u7801 \u53f3=\u65b0\u5220\u9664\u7801\uff08\u6bcf\u6587\u4ef6\u4ec5\u6b64\u4e00\u6b21\uff09</div>"+
            "<div id='mg_"+id+"' style='font-size:13px;margin-top:5px'></div>";
          document.getElementById("ok_"+id).onclick=function(){doChg(id,r);};
        }else{fm.style.display="none";}
      };
      function doChg(id,r){
        var nd=document.getElementById("nd_"+id).value.trim(),
            ne=document.getElementById("ne_"+id).value.trim(),
            mg=document.getElementById("mg_"+id),
            okb=document.getElementById("ok_"+id);
        if(!nd||!ne||nd.length>30||ne.length>30){mg.style.color="#ff8a8a";mg.textContent="两码各须1-30位";return;}
        if(nd===ne){mg.style.color="#ff8a8a";mg.textContent="两码不能相同";return;}
        okb.disabled=true;okb.textContent="…";
        fetch("/share/code-change",{method:"POST",body:(function(){var f2=new FormData();f2.append("oldDel",r.delPw);f2.append("newDl",nd);f2.append("newDel",ne);return f2;})()})
          .then(function(x){return x.json()})
          .then(function(d){
            if(d.ok){
              r.dlPw=nd;r.delPw=ne;
              var b=document.getElementById("btn_"+id);
              b.outerHTML="<span style='font-size:12.5px;color:#8A97A8'>\u2713 \u5df2\u6539\u7801</span>";
              document.getElementById("fm_"+id).style.display="none";
              // 刷新卡片上的码显示
              var spans=document.querySelectorAll("#fm_"+id);
              var fn=document.getElementById("fm_"+id).parentNode;
              var codes=fn.querySelectorAll("b");
              if(codes.length>=2){codes[codes.length-2].textContent=nd;codes[codes.length-1].textContent=ne;}
            }else{
              okb.disabled=false;okb.textContent="\u786e\u8ba4";
              mg.style.color="#ff8a8a";mg.textContent=d.msg||"修改失败";
            }
          })
          .catch(function(){okb.disabled=false;okb.textContent="\u786e\u8ba4";mg.style.color="#ff8a8a";mg.textContent="网络异常";});
      }
    }
    nextFile();
    return;
    xhr.send(fd);
    return;
    fetch("/share/up",{method:"POST",body:fd}).then(function(r){return r.json()}).then(function(d){
      if(d.ok){
        document.querySelector(".box").innerHTML=
          "<h1>\u2705 分享成功</h1>"+
          "<div class='file' style='margin:14px 0'><div class='fi'>\ud83d\udcc4</div><div class='fn'><b>"+d.name+"</b><span>"+d.sizeKB+" KB \u00b7 归档于 "+d.dir+"</span></div></div>"+
          "<div style='background:rgba(217,165,33,.12);border:1px solid rgba(217,165,33,.4);border-radius:10px;padding:12px 14px;margin-bottom:10px;text-align:center'><span style='color:#4a5a70;font-size:12px'>提取码（发给要下载的人）</span><br><b style='color:#1B4A7A;font-size:19px;letter-spacing:2px'>"+escX(d.dlPw)+"</b></div>"+
          "<div style='background:rgba(176,58,46,.15);border:1px solid rgba(176,58,46,.5);border-radius:10px;padding:12px 14px;margin-bottom:16px;text-align:center'><span style='color:#4a5a70;font-size:12px'>删除码（删除用）</span><br><b style='color:#A93226;font-size:19px;letter-spacing:2px'>"+escX(d.delPw)+"</b></div>"+
          "<p style='font-size:12.5px;margin-bottom:10px'>共享地址：<b style='color:#8a6d1f'>tl.efcc.cc/share</b>（发这一个就够了）</p>"+
          "<p style='font-size:10.5px;line-height:1.8;color:#8A97A8;text-align:left;margin-bottom:12px;padding:9px 11px;background:#F4F7FB;border:1px solid #d7dfea;border-radius:8px'>\ud83d\udccc 文件保存有效期目前为长期；平台保留调整有效期的权利，由此造成的损失本站不负责。上传过程中的断线、中断等造成的传输损失本站不负责。</p>"+
          "<a href='/share/up' style='display:block;text-align:center;padding:11px;border-radius:10px;border:1px solid rgba(27,74,122,.3);color:#1B4A7A;background:#fff;text-decoration:none;font-size:13.5px'>\u518d\u4f20\u4e00\u4e2a</a> "+
          "<a href='/share' style='display:block;text-align:center;padding:11px;border-radius:10px;border:1px solid rgba(27,74,122,.3);color:#1B4A7A;background:#fff;text-decoration:none;font-size:13.5px;margin-top:8px'>\u2190 \u8fd4\u56de\u6587\u4ef6\u5206\u4eab\u7ad9\u4e3b\u9875</a>";
      }else{
        err.textContent=d.msg||"上传失败，请重试";
        err.style.display="block";
        btn.disabled=false;btn.textContent="上 传";
        window.scrollTo(0,0);
      }
    }).catch(function(){
      err.textContent="网络异常——文件可能较大，请耐心重试";
      err.style.display="block";
      btn.disabled=false;btn.textContent="上 传";
    });
  });
})();
</script>
<div style="margin-top:14px;padding:11px 13px;background:#F4F7FB;border:1px solid #d7dfea;border-radius:10px;text-align:left">
<b style="color:#8a6d1f;font-size:16px">📌 上传须知</b>
<p style="text-align:left;font-size:15px;line-height:1.9;margin:6px 0 0;color:#5F7188">提取码用于下载文件，删除码用于取消分享并删除文件<br>① 提取码与删除码不能相同，也不能与现有码重复（重复会提示重设）<br>② 请在保存期限内使用文件——到期后文件与两个码会自动删除，保持共享站干净；需长期保留，联系站长可免费延长<br>③ 文件用完后，建议自觉输入删除码删掉文件——干净你我他，方便大家<br>④ 单文件不限大小；上传断线、中断等传输损失本站不负责——大文件请耐心等待<br>⑤ 共享站总容量 10TB，超出后停止上传<br>⑥ 请勿上传违法违规、侵权或隐私敏感文件<br>⑦ 忘记提取码或删除码、或需延长有效期，请联系管理员：手机/微信 13605449077</p>
</div>
</div></body></html>`;
        if (request.method === "GET") {
          /* v6.2：须知KV可编辑——有存文则替换模板里的默认须知段 */
          let pageHtml = upPage(null, null);
          const savedNotice = await TVKV.get("share_notice");
          if (savedNotice) {
            const defRe = /提取码用于下载文件，删除码用于取消分享并删除文件[\s\S]*?13605449077/;
            pageHtml = pageHtml.replace(defRe, savedNotice);
          }
          return new Response(pageHtml, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        }
        /* POST = 处理上传 */
        const fd = await request.formData();
        const f = fd.get("file");
        const dlPw = (fd.get("dlPw") || "").trim();
        const delPw = (fd.get("delPw") || "").trim();
        /* v4.32c：AJAX 模式报错不换页（文件选择不丢——站长 13:28 实测痛点） */
        const isAjax = fd.get("ajax") === "1";
        const bad = (m) => isAjax
          ? new Response(JSON.stringify({ ok: false, msg: m }), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } })
          : new Response(upPage(null, m), { status: 400, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        if (!f || !f.name) return bad("请先选择文件");
        /* v4.55：batch=多文件裸传模式（第2+个文件不设码——码是文件级的，
           一个码只能挂一个文件；裸传文件后台随时可补码） */
        const batch = fd.get("batch") === "1";
        /* v6.6：留空=自动生成，填了才校验（不再强制必填） */
        if (dlPw || delPw) {
          if (dlPw && (dlPw.length < 1 || dlPw.length > 30)) return bad("提取码须为1-30位");
          if (delPw && (delPw.length < 1 || delPw.length > 30)) return bad("删除码须为1-30位");
          if (dlPw && dlPw === delPw) return bad("提取码和删除码不能相同");
        }
        /* 限流：每IP每小时15次 */
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        const rk = "up_rate_" + ip;
        const cnt = parseInt((await TVKV.get(rk)) || "0", 10) + 1;
        if (cnt > 15) return bad("上传太频繁——请一小时后再试");
        await TVKV.put(rk, String(cnt), { expirationTtl: 3600 });
        /* 码冲突检查（跟所有现存码比对） */
        let codes = [];
        try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
        /* v6.6：两码留空=自动生成（站长14:58：短+好记+不重复）
           4位小写字母数字（去掉0/o/1/l易混），撞了就重掷 */
        let dlPwV = dlPw, delPwV = delPw;
        if (!dlPwV || !delPwV) {
          const GEN_A = "23456789abcdefghjkmnpqrstuvwxyz";
          const gen1 = () => { let s = ""; for (let i = 0; i < 4; i++) s += GEN_A[Math.floor(Math.random() * GEN_A.length)]; return s; };
          for (let t2 = 0; t2 < 50 && !dlPwV; t2++) { const g = gen1(); if (!codes.some(c => c.pw === g)) dlPwV = g; }
          for (let t3 = 0; t3 < 50 && !delPwV; t3++) { const g = gen1(); if (g !== dlPwV && !codes.some(c => c.pw === g)) delPwV = g; }
        }
        if (dlPwV && codes.some(c => c.pw === dlPwV)) return bad("这个提取码已被占用——请换一个");
        if (delPwV && codes.some(c => c.pw === delPwV)) return bad("这个删除码已被占用——请换一个");
        /* v4.32 总容量闸：配额表 share_used_bytes（KV 记账），10T 上限
           （单文件不设限——断线等传输损失本站不负责，请自行重试） */
        const CAP = 10 * 1024 ** 4;
        let used = parseInt((await TVKV.get("share_used_bytes")) || "0", 10);
        if (used + f.size > CAP) return bad("共享站总容量已达上限（10TB）——暂不能上传，请联系站长");
        /* v4.32 按月归档：确保当月目录（2026/11），新月自动建 */
        const M = await davEnsureMonth(env);
        if (M.err) return bad("服务暂不可用（" + M.err + "）——请稍后再试");
        /* 文件名处理 + 当月目录内撞名自动改名 */
        let name = (f.name || "").trim().slice(0, 80);
        if (!name || /[\/\\]/.test(name)) return bad("文件名不合法");
        const L = await davList(env);
        if (L.err) return bad("共享文件夹暂不可用（" + L.err + "）——请稍后再试");
        /* v4.56：批次子目录（多文件归档）——前端传subdir（形如"批-1110-1332"） */
        const subdir = ((fd.get("subdir") || "") + "").trim().slice(0, 40);
        const hasSub = subdir && !/[\\/:*?"<>|]/.test(subdir);
        if (subdir && !hasSub) return bad("批次目录名不合法");
        if (hasSub) {
          /* v6.9h：建目录也吃123抽风——5xx自动重试2次（隔700ms），4xx不重试 */
          let mk = null;
          for (let i = 0; i < 3; i++) {
            try { mk = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(M.dir + "/" + subdir), { method: "MKCOL", headers: { "Authorization": "Basic " + M.auth } }); } catch (e) { mk = null; }
            if (mk && (mk.status === 201 || mk.status === 405 || mk.status === 200)) break;
            if (mk && mk.status < 500) break;
            if (i < 2) await new Promise(rs => setTimeout(rs, 700));
          }
          if (!mk || (mk.status !== 201 && mk.status !== 405 && mk.status !== 200)) return bad("建批次目录失败（" + (mk ? mk.status : "网络不通") + "）——已自动重试仍失败，请稍后再试");
        }
        const targetDir = hasSub ? M.dir + "/" + subdir : M.dir;
        const monthFiles = L.files.filter(x => (x.path || "") === targetDir);
        let finalName = name;
        if (monthFiles.some(x => x.name === name)) {
          const dot = name.lastIndexOf(".");
          const base = dot > 0 ? name.slice(0, dot) : name;
          const ext = dot > 0 ? name.slice(dot) : "";
          let i = 1;
          while (monthFiles.some(x => x.name === `${base}(${i})${ext}`) && i < 100) i++;
          finalName = `${base}(${i})${ext}`;
        }
        const fid = targetDir + "/" + finalName;
        /* 上传（WebDAV PUT → 当月目录或批次子目录）v6.9h：5xx抽风自动重试2次（formData的File在内存里可重发） */
        let r = null;
        for (let i = 0; i < 3; i++) {
          try { r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(targetDir) + "/" + encodeURIComponent(finalName), { method: "PUT", headers: { "Authorization": "Basic " + M.auth }, body: f }); } catch (e) { r = null; }
          if (r && (r.status === 201 || r.status === 204)) break;
          if (r && r.status < 500) break;
          if (i < 2) await new Promise(rs => setTimeout(rs, 700));
        }
        if (!r || (r.status !== 201 && r.status !== 204)) return bad("上传失败（123 返回 " + (r ? r.status : "网络不通") + "）——已自动重试仍失败，请稍后再试");
        /* 容量记账（上传成功后累加） */
        await TVKV.put("share_used_bytes", String(used + f.size));
        await davInvalidate(env); /* v4.58：写盘成功→列目录缓存失效（新文件秒可见） */
        /* 写入双码（fid 带目录，永久）——v4.55：batch空码裸传跳过 */
        codes.push({ pw: dlPwV, file: fid, kind: "dl", exp: 0, expText: "永久" });
        codes.push({ pw: delPwV, file: fid, kind: "del", exp: 0, expText: "永久" });
        await TVKV.put("share_codes", JSON.stringify(codes));
        /* v6.5：整体双码——没填就自动生成（码根565→整体码565，冲突加-all；站长14:53） */
        let dirDlF = "", dirDelF = "";
        if (hasSub) {
          const exDl = codes.filter(c => c.file === targetDir && c.kind === "dl")[0];
          const exDel = codes.filter(c => c.file === targetDir && c.kind === "del")[0];
          let fDl = ((fd.get("dirDl") || "") + "").trim() || (exDl ? exDl.pw : "");
          let fDel = ((fd.get("dirDel") || "") + "").trim() || (exDel ? exDel.pw : "");
          const r0 = String(fd.get("dlRoot") || "").trim();
          const r1 = String(fd.get("delRoot") || "").trim();
          if (!fDl && r0) fDl = codes.some(c => c.pw === r0) ? (r0 + "-all") : r0;
          if (!fDel && r1) fDel = codes.some(c => c.pw === r1) ? (r1 + "-all") : r1;
          let dirty2 = false;
          if (fDl && !exDl && !codes.some(c => c.pw === fDl)) { codes.push({ pw: fDl, file: targetDir, kind: "dl", exp: 0, expText: "永久" }); dirty2 = true; }
          else if (fDl && exDl) fDl = exDl.pw;
          if (fDel && !exDel && !codes.some(c => c.pw === fDel)) { codes.push({ pw: fDel, file: targetDir, kind: "del", exp: 0, expText: "永久" }); dirty2 = true; }
          else if (fDel && exDel) fDel = exDel.pw;
          if (dirty2) await TVKV.put("share_codes", JSON.stringify(codes));
          dirDlF = fDl; dirDelF = fDel;
        }
        /* v4.45：文件档案上户口——60天后自动清（码也一起走） */
        await shareMetaSet(fid, await shareDefaultDays());
        if (isAjax) return new Response(JSON.stringify({ ok: true, name: finalName, renamed: finalName !== name, sizeKB: Math.max(1, Math.round(f.size / 1024)), dir: targetDir, dlPw: dlPwV, delPw: delPwV, dirDl: dirDlF, dirDel: dirDelF }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        return new Response(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>文件分享站 · 分享成功</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cpath d='M13 21a4 4 0 0 1 4-4h10.5l4.5 5.5H47a4 4 0 0 1 4 4V43a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z' fill='%23E8BC4F'/%3E%3Cpath d='M13 27h38' stroke='%2316233b' stroke-width='1.6' opacity='.35'/%3E%3C/svg%3E"/><style>${pageCSS}</style></head><body><div class="box" style="width:min(94vw,440px)">
<h1>✅ 分享成功</h1>
<div class="file" style="margin:14px 0"><div class="fi">📄</div><div class="fn"><b>${finalName.replace(/</g, "&lt;")}</b><span>${Math.max(1, Math.round(f.size / 1024))} KB · 归档于 ${M.dir}</span></div></div>
<div style="background:rgba(217,165,33,.12);border:1px solid rgba(217,165,33,.4);border-radius:10px;padding:12px 14px;margin-bottom:10px;text-align:center"><span style="color:#4a5a70;font-size:12px">提取码（发给要下载的人）</span><br><b style="color:#1B4A7A;font-size:19px;letter-spacing:2px">${dlPwV.replace(/</g, "&lt;")}</b></div>
<div style="background:rgba(176,58,46,.15);border:1px solid rgba(176,58,46,.5);border-radius:10px;padding:12px 14px;margin-bottom:16px;text-align:center"><span style="color:#4a5a70;font-size:12px">删除码（删除用）</span><br><b style="color:#A93226;font-size:19px;letter-spacing:2px">${delPwV.replace(/</g, "&lt;")}</b></div>
<p style="font-size:12.5px;margin-bottom:10px">共享地址：<b style="color:#8a6d1f">tl.efcc.cc/share</b>（发这一个就够了）<br>两个码长期有效，删除码用掉后文件和两码一起销毁</p>
<p style="font-size:14.5px;line-height:1.8;color:#5F7188;text-align:left;margin-bottom:12px;padding:9px 11px;background:#F4F7FB;border:1px solid #d7dfea;border-radius:8px">📌 文件保存有效期目前为长期；平台保留调整有效期的权利，由此造成的损失本站不负责。上传过程中的断线、中断等造成的传输损失本站不负责——文件较大时请耐心等待并避免切换网络。</p>
<a href="/share" style="display:block;text-align:center;padding:11px;border-radius:10px;border:1px solid rgba(27,74,122,.3);color:#1B4A7A;background:#fff;text-decoration:none;font-size:13.5px">← 返回文件分享站主页</a>
</div></body></html>`, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      }

      /* —— 下载代理：Worker 持凭据向123取流转发（同事全程无感） —— */
      /* v6.11 预热端点：列表页浏览时静默备好直链——点下载秒 302 */
      if (pathname.startsWith("/share/warm")) {
        const norm2 = (x) => { const p = String(x || "").split("/").filter(Boolean); return p.length ? p[p.length - 1] : ""; };
        const wu = new URL(request.url);
        const wt = wu.searchParams.get("t") || "";
        const wf = wu.searchParams.get("f") || "";
        const wsess = await okShareToken(env, wt);
        if (!wsess) return new Response(JSON.stringify({ ok: false }), { status: 401, headers: { "Content-Type": "application/json" } });
        const wname = decodeURIComponent(wf);
        const wMatch = wsess.file === "*" || wsess.file === wname || norm2(wsess.file) === norm2(wname) || wname.indexOf(wsess.file + "/") === 0;
        if (!wMatch) return new Response(JSON.stringify({ ok: false }), { status: 403, headers: { "Content-Type": "application/json" } });
        const wKey = "share_dl_url:" + wname;
        if (await TVKV.get(wKey)) return new Response(JSON.stringify({ ok: true, cached: true }), { headers: { "Content-Type": "application/json" } });
        let wcreds = null;
        try { wcreds = JSON.parse((await TVKV.get("share_webdav_creds")) || "null"); } catch (e) {}
        if (!wcreds) return new Response(JSON.stringify({ ok: false }), { status: 500, headers: { "Content-Type": "application/json" } });
        const wauth = btoa(wcreds.account + ":" + wcreds.password);
        let wr = null;
        for (let wi = 0; wi < 3; wi++) {
          try { wr = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(wname), { headers: { "Authorization": "Basic " + wauth }, redirect: "follow" }); } catch (e) { wr = null; }
          if (wr && wr.ok) break;
          if (wr && (wr.status === 404 || wr.status === 403)) break;
          if (wi < 2) await new Promise(rs => setTimeout(rs, 700));
        }
        try { if (wr && wr.body) wr.body.cancel(); } catch (e) {} /* 只取直链不拉流 */
        if (wr && wr.ok && wr.url && wr.url.indexOf("webdav") < 0) {
          try { await TVKV.put(wKey, wr.url, { expirationTtl: 1800 }); } catch (e) {}
          return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ ok: false }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (pathname.startsWith("/share/dl/")) {
        const sess = await okShareToken(env, t);
        if (!sess) return new Response("<!DOCTYPE html><meta charset=utf-8><body style='font-family:sans-serif;text-align:center;padding:60px;color:#5B6577'>链接已过期（2小时有效）——请重新输码</body>", { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
        const fname = decodeURIComponent(pathname.slice("/share/dl/".length));
        /* v4.28b：单文件码只能下自己那个（总码*不受限） */
        /* v4.32：token 内 fid 与请求 fid 双向兼容（裸名 or 年/月/名） */
        const norm = (x) => { const p = String(x || "").split("/").filter(Boolean); return p.length ? p[p.length - 1] : ""; };
        const fidMatch = sess.file === "*" || sess.file === fname || norm(sess.file) === norm(fname) || fname.indexOf(sess.file + "/") === 0; /* v6.4：整体码放行夹内文件 */
        if (!fidMatch) return new Response("这个提取码无权下载此文件", { status: 403 });
        if (!fname || fname.indexOf("..") >= 0) return new Response("文件名不合法", { status: 400 });
        /* v6.20 智能分流（站长 2026-12-16 15:03 拍板方案二，治多人同时下载 502）：
           普通浏览器 → 302 直链（浏览器直连 123 CDN，几十人并发不挤 worker 通道；
           实测 CDN 响应头自带 filename*=UTF-8'' 正确文件名，Chrome/Edge/手机浏览器命名无忧）；
           QQ 系浏览器 → 保持中转（QQ 下载器按网址命名不认文件名头，直链会存成 .bin——站长 15:58 实测教训） */
        const uaFull = request.headers.get("User-Agent") || "";
        const isQQ = /MQQBrowser|QQBrowser|QQ\/|MicroMessenger|V1_AND_SQ/i.test(uaFull);
        const MIMES2 = { pdf: "application/pdf", mp4: "video/mp4", mp3: "audio/mpeg", txt: "text/plain; charset=utf-8", zip: "application/zip", rar: "application/vnd.rar", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", apk: "application/vnd.android.package-archive", json: "application/json", js: "text/javascript; charset=utf-8" };
        const dlCacheKey = "share_dl_url:" + fname;
        const dlCached = await TVKV.get(dlCacheKey);
        /* v6.20b 回滚（16:05 实测毙掉）：WebDAV 302 的 CDN 直链绑定首次请求方，
           worker 拿的链给浏览器用会被 123 拒（download err: 50002）——全量恢复中转。
           多人并发 502 治法改为：自动排队重试页（方案一） */
        if (dlCached) {
          /* —— QQ 系：缓存直链中转（原 v6.12 逻辑，跳过 webdav 慢环节）—— */
          let rc = null;
          /* v6.9j断点续传：透传浏览器Range头 */
          const __rngC = request.headers.get("Range");
          const __cH = __rngC ? { "Range": __rngC } : {};
          for (let i = 0; i < 2; i++) {
            try { rc = await fetch(dlCached, { headers: __cH }); } catch (e) { rc = null; }
            if (rc && rc.ok) break;
            if (rc) { try { rc.body && rc.body.cancel(); } catch (e2) {} rc = null; }
            if (i < 1) await new Promise(rs => setTimeout(rs, 400));
          }
          if (rc && rc.ok) {
            const h2 = new Headers();
            const dn2 = fname.split("/").pop() || fname;
            const ex2 = (dn2.split(".").pop() || "").toLowerCase();
            h2.set("Content-Type", MIMES2[ex2] || "application/octet-stream");
            h2.set("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(dn2));
            const cl2 = rc.headers.get("Content-Length");
            if (cl2) h2.set("Content-Length", cl2);
            const cr2 = rc.headers.get("Content-Range");
            if (cr2) h2.set("Content-Range", cr2);
            h2.set("Accept-Ranges", "bytes");
            return new Response(rc.body, { status: rc.status, headers: h2 });
          }
          try { await TVKV.delete(dlCacheKey); } catch (e) {}
        }
        let creds = null;
        try { creds = JSON.parse((await TVKV.get("share_webdav_creds")) || "null"); } catch (e) {}
        if (!creds) return new Response("后台未配置", { status: 500 });
        const auth = btoa(creds.account + ":" + creds.password);
        /* WebDAV GET 会 302 到 123 CDN 下载链——redirect:follow 自动跟 */
        /* v6.9h：123下载通道偶发522超时——自动重试2次（隔700ms），并把"超时"和"真没了"分开报 */
        let r = null;
        /* v6.9j断点续传：透传浏览器Range头(上游206原样回传) */
        const __rng = request.headers.get("Range");
        const __dH = { "Authorization": "Basic " + auth };
        if (__rng) __dH["Range"] = __rng;
        for (let i = 0; i < 3; i++) {
          try { r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(fname), { headers: __dH, redirect: "follow" }); } catch (e) { r = null; }
          if (r && r.ok) break;
          if (r && (r.status === 404 || r.status === 403)) break; /* 这两种重试也没用，直接判 */
          if (i < 2) await new Promise(rs => setTimeout(rs, 700));
        }
        /* v6.21 方案一（站长 2026-12-16 拍板）：通道忙时不再让用户干点重试——
           自动排队页（3 秒重载，最多 3 轮），轮到就开始下载，体验上"排队不失败" */
        const rqN = parseInt(new URL(request.url).searchParams.get("rq") || "0", 10) || 0;
        const retryPage = (why) => new Response('<!DOCTYPE html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">' + (rqN < 5
          ? '<meta http-equiv="refresh" content="3;url=' + new URL(request.url).pathname + '?t=' + encodeURIComponent(t) + '&rq=' + (rqN + 1) + '">'
            + '<body style="background:#f0f2f5;font-family:sans-serif;text-align:center;padding:40vh 0 0;color:#1B4A7A"><b>⏳ 下载排队中…</b><br><span style="font-size:14px;color:#5F7188">' + why + '，马上自动开始（第 ' + (rqN + 1) + ' 次尝试）</span>'
          : '<body style="background:#f0f2f5;font-family:sans-serif;text-align:center;padding:40vh 0 0;color:#8A5A00"><b>现在下载的人有点多</b><br><span style="font-size:14px;color:#5F7188">请稍等十几秒，回到页面再点一次"下载"就能排上</span>'), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
        if (!r) return retryPage("网盘通道稍忙");
        if (r.status === 404) return new Response("文件不存在或已被删除", { status: 404 });
        if (!r.ok) return retryPage("通道正忙（" + r.status + "）");
        /* v6.11：顺手把最终 CDN 直链存 KV（30 分钟）——下次点下载秒 302 */
        try { if (r.url && r.url.indexOf("webdav") < 0) await TVKV.put(dlCacheKey, r.url, { expirationTtl: 1800 }); } catch (e) {}
        const h = new Headers(r.headers);
        /* v6.10：存档目录只归后台管理——下载文件名不带"年/月/批次"前缀，同事拿到就是原名（站长14:34） */
        const dlName = fname.split("/").pop() || fname;
        /* v6.12：CT 按扩展名补正（123 CDN 一律 octet-stream，QQ 系按网址/CT 命名会兜底 .bin） */
        const exD = (dlName.split(".").pop() || "").toLowerCase();
        const ctD = MIMES2[exD];
        if (ctD) h.set("Content-Type", ctD);
        h.set("Content-Disposition", "attachment; filename*=UTF-8''" + encodeURIComponent(dlName));
        h.set("Accept-Ranges", "bytes");
        const crH = r.headers.get("Content-Range");
        if (crH) h.set("Content-Range", crH);
        return new Response(r.body, { status: r.status, headers: h });
      }

      /* —— POST = 验证提取码（v4.28b：一码一文件） —— */
      if (request.method === "POST") {
        const fd = await request.formData();
        const pw = (fd.get("pw") || "").trim();
        /* 码表：[{pw, file}]（file="*"为总码看全部）；总码兜底=站密码 */
        let codes = [];
        try { codes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { codes = []; }
        const hit = codes.find(c => c.pw && c.pw === pw);
        /* v4.29：过期码拒绝（exp=0 永久） */
        if (hit && hit.exp && Date.now() > hit.exp) {
          return new Response(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>文件分享站</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cpath d='M13 21a4 4 0 0 1 4-4h10.5l4.5 5.5H47a4 4 0 0 1 4 4V43a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z' fill='%23E8BC4F'/%3E%3Cpath d='M13 27h38' stroke='%2316233b' stroke-width='1.6' opacity='.35'/%3E%3C/svg%3E"/><style>${pageCSS}</style></head><body><nav style="position:fixed;top:0;left:0;right:0;z-index:50;background:#f0f2f5;backdrop-filter:blur(8px)"><div style="max-width:900px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box"><a href="/" style="display:flex;align-items:center;gap:9px;color:#1B4A7A;font-weight:700;font-size:14.5px;letter-spacing:1.5px;text-decoration:none"><span style="width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);flex:none"></span>欢乐工具站</a><span style="display:flex;gap:8px"><a href="/share/admin.html" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">⚙️ 后台管理</a><a href="/" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">← 返回工具站</a></span></div></nav><div class="box">
<h1>📁 文件分享站</h1><p>输入提取码可以下载文件，<br>输入删除码可以删除文件。</p><p style="margin-top:8px;font-size:13.5px;color:#8a6d1f;background:#fff7e0;border:1px solid #f5d98a;border-radius:8px;padding:8px 12px;line-height:1.8">⏳ 点“提 交”后服务器要跑一趟网盘取件，约几秒——请耐心等页面跳转，<b>不要重复点击</b></p><p style="margin-top:10px;font-size:14px;color:#5F7188">⏳ 文件上传后默认保存 <b style="color:#8a6d1f">${shareDefDays}</b> 天</p>
<div class="err">这个码已过期——请联系分享人获取新码</div>
<form method="POST" action="/share" onsubmit="var b=this.querySelector('button[type=submit]');if(b.disabled)return false;b.disabled=true;b.textContent='验证中…请稍候';"><input type="password" name="pw" placeholder="请在这里输入" autocomplete="new-password" autofocus required><button type="submit">提 交</button></form>
</div><script>/* 防浏览器自动填旧码：进场清空（人打字不受影响） */(function(){var i=document.querySelector('input[name=pw]');if(i){var c=function(){i.value=''};setTimeout(c,50);setTimeout(c,300);addEventListener('load',function(){setTimeout(c,150)})}})();</script></body></html>`, { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
        }
        if (hit) {
          /* v4.30：删除码 → 确认页（不直接删，人点确认才动手） */
          if (hit.kind === "del") {
            const exp = Date.now() + 15 * 60 * 1000;
            const sig = await hmacHex(await getPwHash(env), "share-del:" + exp + ":" + hit.file);
            return new Response(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>文件分享站 · 删除确认</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cpath d='M13 21a4 4 0 0 1 4-4h10.5l4.5 5.5H47a4 4 0 0 1 4 4V43a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z' fill='%23E8BC4F'/%3E%3Cpath d='M13 27h38' stroke='%2316233b' stroke-width='1.6' opacity='.35'/%3E%3C/svg%3E"/><style>${pageCSS}</style></head><body style="background:rgba(10,10,16,.82);display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;backdrop-filter:blur(3px)"><div style="width:min(92vw,430px);background:linear-gradient(180deg,#1c1418,#17111a);border:2px solid rgba(224,82,66,.55);border-radius:16px;padding:26px 22px;box-shadow:0 18px 60px rgba(0,0,0,.65),0 0 0 1px rgba(224,82,66,.12)">
<div style="text-align:center;margin-bottom:14px"><div style="width:62px;height:62px;border-radius:50%;background:rgba(224,82,66,.15);border:2px solid rgba(224,82,66,.6);display:inline-flex;align-items:center;justify-content:center;font-size:30px">⚠️</div></div>
<h1 style="text-align:center;font-size:21px;letter-spacing:1px;margin:0 0 6px;color:#fff">删 除 警 告</h1>
<p style="text-align:center;color:rgba(255,255,255,.78);font-size:13px;margin:0 0 16px">您输入的是「删除码」——请再次确认</p>
<div style="background:rgba(224,82,66,.1);border:1px solid rgba(224,82,66,.35);border-left:4px solid #E05242;border-radius:10px;padding:13px 16px;margin-bottom:14px;word-break:break-all"><b style="font-size:17px;color:#fff">${hit.file.replace(/</g, "&lt;")}</b></div>
<p style="color:rgba(255,255,255,.68);font-size:13.5px;line-height:1.9;margin:0 0 20px;padding:0 4px">删除后：<br>① 文件立即删除，此操作<b style="color:#F1948A">不可撤销</b><br>② 该文件的提取码和删除码全部立即失效</p>
<form method="POST" action="/share">
<input type="hidden" name="__del" value="1">
<input type="hidden" name="tok" value="${exp}.${hit.file.replace(/"/g, "&quot;")}.${sig}">
<button type="submit" style="background:linear-gradient(135deg,#A93226,#E05242);width:100%;padding:13px;font-size:16px;font-weight:700;letter-spacing:2px;border:none;border-radius:11px;cursor:pointer">🗑 我已确认，永久删除</button>
</form>
<a href="/share" style="display:block;text-align:center;color:#1B4A7A;font-size:14px;padding:11px;text-decoration:none;border:1px solid rgba(27,74,122,.3);border-radius:11px;margin-top:10px;background:#fff">取消，返回首页</a>
</div></body></html>`, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
          }
          return Response.redirect(new URL("/share?t=" + (await mkShareToken(env, hit.file)), request.url).toString(), 302);
        }
        if (!codes.length && pw && (await sha256Hex(pw)) === (await getPwHash(env))) {
          /* 未设任何码时站密码兜底（总码） */
          return Response.redirect(new URL("/share?t=" + (await mkShareToken(env, "*")), request.url).toString(), 302);
        }
        /* ===== v4.30：删除码确认执行（文件+两套码全清） ===== */
        if (request.method === "POST" && (fd.get("__del") === "1")) {
          const tok = (fd.get("tok") || "");
          const lastDot = tok.lastIndexOf(".");
          const firstDot = tok.indexOf(".");
          if (firstDot < 0 || lastDot <= firstDot) return new Response("令牌无效", { status: 400 });
          const exp = parseInt(tok.slice(0, firstDot), 10);
          const file = tok.slice(firstDot + 1, lastDot);
          const sig = tok.slice(lastDot + 1);
          if (!exp || Date.now() > exp || sig !== (await hmacHex(await getPwHash(env), "share-del:" + exp + ":" + file))) {
            return new Response("<!DOCTYPE html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><body style='font-family:sans-serif;text-align:center;padding:60px;color:#5F7188;background:#f0f2f5'><div style='color:#c0392b;font-size:15px'>确认链接已过期（15分钟有效）——请重新输入删除码</div><p style='margin-top:18px'><a href='/share' style='color:#b8912a'>返回首页</a></p></body>", { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
          }
          /* ①删文件（WebDAV；404=已经不在了，幂等成功）v4.32：fid 分段 */
          const creds = await davCreds(env);
          if (!creds) return new Response("后台未配置", { status: 500 });
          const auth = btoa(creds.account + ":" + creds.password);
          /* v6.4：整体删除码——file 是目录时删夹内全部再删夹（站长14:21） */
          {
            const Lx = await davList(env);
            if (!Lx.err && Lx.files.some(f => ((f.path ? f.path + "/" + f.name : f.name) + "/").indexOf(file + "/") === 0)) {
              const fidOf2 = (f) => f.path ? f.path + "/" + f.name : f.name;
              for (const f2 of Lx.files) {
                if (fidOf2(f2).indexOf(file + "/") === 0) await fetch("https://webdav.123pan.cn/webdav/" + davSeg(fidOf2(f2)), { method: "DELETE", headers: { "Authorization": "Basic " + auth } });
              }
              await fetch("https://webdav.123pan.cn/webdav/" + davSeg(file), { method: "DELETE", headers: { "Authorization": "Basic " + auth } });
              let ac = []; try { ac = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) {}
              const cl2 = ac.filter(c => c.file !== file && !String(c.file || "").startsWith(file + "/"));
              await TVKV.put("share_codes", JSON.stringify(cl2));
              await davInvalidate(env); /* v4.58：整体删除→缓存失效 */
              try { const m2 = await shareMetaAll(); let ch2 = false; Object.keys(m2).forEach(k => { if (k === file || k.startsWith(file + "/")) { delete m2[k]; ch2 = true; } }); if (ch2) await TVKV.put("share_file_meta", JSON.stringify(m2)); } catch (e) {}
              try { const L2 = await davList(env); if (!L2.err) { let t2 = 0; L2.files.forEach(x => t2 += x.size || 0); await TVKV.put("share_used_bytes", String(t2)); } } catch (e) {}
              return new Response(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>文件分享站</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cpath d='M13 21a4 4 0 0 1 4-4h10.5l4.5 5.5H47a4 4 0 0 1 4 4V43a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z' fill='%23E8BC4F'/%3E%3Cpath d='M13 27h38' stroke='%2316233b' stroke-width='1.6' opacity='.35'/%3E%3C/svg%3E"/><style>${pageCSS}</style></head><body><div class="box" style="width:min(94vw,440px)"><h1>🗑 整个文件夹已删除</h1><p style="font-size:15px;line-height:1.9;color:#5F7188">文件夹及其中所有文件已删除，<br>整体提取码/删除码一并销毁。</p><a href="/share" style="display:block;text-align:center;padding:11px;border-radius:10px;border:1px solid rgba(27,74,122,.3);color:#1B4A7A;background:#fff;text-decoration:none;font-size:15px">← 返回首页</a></div></body></html>`, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
            }
          }
          /* fid 兼容：删码令牌可能存裸名（旧码）——先试裸名再试当月目录 */
          const tryPaths = [];
          if (/^20\d{2}\//.test(file)) tryPaths.push(file);
          else { tryPaths.push(file); const MM = await davEnsureMonth(env); if (!MM.err) tryPaths.push(MM.dir + "/" + file); }
          let r = null, delStatus = 0;
          for (const tp of tryPaths) {
            r = await fetch("https://webdav.123pan.cn/webdav/" + davSeg(tp), { method: "DELETE", headers: { "Authorization": "Basic " + auth } });
            delStatus = r.status;
            if (delStatus === 204 || delStatus === 200) break;
          }
          if (delStatus !== 204 && delStatus !== 200 && delStatus !== 404) {
            return new Response("<!DOCTYPE html><meta charset=utf-8><body style='font-family:sans-serif;text-align:center;padding:60px;background:#f0f2f5;color:#c0392b'>删除失败（123 返回 " + delStatus + "）——请稍后再试或联系分享人</body>", { status: 502, headers: { "Content-Type": "text/html; charset=utf-8" } });
          }
          /* ②清码表：该文件的提取码+删除码全清（总码*保留） */
          let allCodes = [];
          try { allCodes = JSON.parse((await TVKV.get("share_codes")) || "[]"); } catch (e) { allCodes = []; }
          const cleaned = allCodes.filter(c => c.file !== file && (c.file || "").split("/").pop() !== String(file).split("/").pop());
          await TVKV.put("share_codes", JSON.stringify(cleaned));
          /* v5.2：档案同清（公开删除码路径） */
          try {
            const m2 = await shareMetaAll();
            if (m2[file]) { delete m2[file]; await TVKV.put("share_file_meta", JSON.stringify(m2)); }
          } catch (e) { }
          return new Response(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>文件分享站 · 已删除</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cpath d='M13 21a4 4 0 0 1 4-4h10.5l4.5 5.5H47a4 4 0 0 1 4 4V43a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z' fill='%23E8BC4F'/%3E%3Cpath d='M13 27h38' stroke='%2316233b' stroke-width='1.6' opacity='.35'/%3E%3C/svg%3E"/><style>${pageCSS}</style></head><body><div class="box" style="width:min(94vw,460px)">
<h1>✅ 已删除</h1>
<p style="margin:14px 0;line-height:1.9;font-size:14.5px">文件已删除，提取码与删除码已全部失效：</p>
<div style="background:rgba(46,125,79,.15);border:1px solid rgba(46,125,79,.5);border-radius:10px;padding:13px 16px;margin-bottom:14px;word-break:break-all"><b style="color:#1B4A7A">${file.replace(/</g, "&lt;")}</b></div>
<p style="color:#5F7188;font-size:14.5px;line-height:1.8;margin-bottom:16px">文件已删除。感谢使用！</p>
<a href="/share" style="display:block;text-align:center;padding:12px;border-radius:11px;background:linear-gradient(135deg,var(--gold),var(--goldL));color:#14213D;font-weight:700;font-size:15px;text-decoration:none">返回首页（可继续输码）</a>
</div></body></html>`, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        }
        return new Response(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>文件分享站</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cpath d='M13 21a4 4 0 0 1 4-4h10.5l4.5 5.5H47a4 4 0 0 1 4 4V43a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z' fill='%23E8BC4F'/%3E%3Cpath d='M13 27h38' stroke='%2316233b' stroke-width='1.6' opacity='.35'/%3E%3C/svg%3E"/><style>${pageCSS}</style></head><body><nav style="position:fixed;top:0;left:0;right:0;z-index:50;background:#f0f2f5;backdrop-filter:blur(8px)"><div style="max-width:900px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box"><a href="/" style="display:flex;align-items:center;gap:9px;color:#1B4A7A;font-weight:700;font-size:14.5px;letter-spacing:1.5px;text-decoration:none"><span style="width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);flex:none"></span>欢乐工具站</a><span style="display:flex;gap:8px"><a href="/share/admin.html" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">⚙️ 后台管理</a><a href="/" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">← 返回工具站</a></span></div></nav><div class="box">
<h1>📁 文件分享站</h1><p>输入提取码可以下载文件，<br>输入删除码可以删除文件。</p><p style="margin-top:8px;font-size:13.5px;color:#8a6d1f;background:#fff7e0;border:1px solid #f5d98a;border-radius:8px;padding:8px 12px;line-height:1.8">⏳ 点“提 交”后服务器要跑一趟网盘取件，约几秒——请耐心等页面跳转，<b>不要重复点击</b></p>
<div class="err">码不对，请核对后重试</div>
<form method="POST" action="/share" onsubmit="var b=this.querySelector('button[type=submit]');if(b.disabled)return false;b.disabled=true;b.textContent='验证中…请稍候';"><input type="password" name="pw" placeholder="请在这里输入" autocomplete="new-password" autofocus required><button type="submit">提 交</button></form>
<p style="margin-top:14px;font-size:16px">提取码/删除码请联系文件分享人获取</p>
<div style="margin-top:18px;padding-top:16px;border-top:1px solid #d7dfea">
<a href="/share/up" style="display:block;text-align:center;padding:12px;border-radius:11px;background:#fff;color:#1B4A7A;border:1.5px solid rgba(27,74,122,.3);text-decoration:none;font-weight:700;font-size:18px">📤 我要分享文件</a>
<p style="font-size:15px;margin-top:8px;margin-bottom:0">上传文件并自己设置提取码和删除码</p>
</div>
<p style="margin-top:16px"><a href="/" style="color:#5F7188;font-size:14.5px;text-decoration:none">← 返回应用平台</a></p>
</div><script>/* 防浏览器自动填旧码：进场清空（人打字不受影响） */(function(){var i=document.querySelector('input[name=pw]');if(i){var c=function(){i.value=''};setTimeout(c,50);setTimeout(c,300);addEventListener('load',function(){setTimeout(c,150)})}})();</script></body></html>`, { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
      }

      /* —— GET 带有效 token = 文件列表（v4.28b：单文件码过滤） —— */
      {
        const sess = await okShareToken(env, t);
        if (sess) {
        const L = await davList(env);
        const uaWv = /wv\)|WebView/i.test((request.headers.get("User-Agent") || "")); /* v6.9b：提到块外——块内const块外引用=1101事故病根 */
        const fmt = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
        let rows = "";
        if (L.err) rows = `<p style="padding:20px 0;color:#E88">${L.err}</p>`;
        else {
          const show = sess.file === "*" ? L.files : L.files.filter(f => { const ffx = f.path ? f.path + "/" + f.name : f.name; return f.name === sess.file || ffx === sess.file || ffx.indexOf(sess.file + "/") === 0; }); /* v6.4：整体码=看夹内全部 */
          if (!show.length) rows = `<p style="padding:30px 0">您要的文件暂不在共享文件夹（可能已被移走或改名）——请联系分享人</p>`;
          else rows = show.map(f => { const fid = f.path ? f.path + "/" + f.name : f.name; return `<div class="file"><input type="checkbox" class="dlChk" data-url="/share/dl/${encodeURIComponent(fid)}?t=${encodeURIComponent(t)}" style="flex-shrink:0;accent-color:#E8BC4F;margin:0 2px 0 0" title="勾选后可批量下载"><div class="fi">📄</div><div class="fn"><b>${f.name.replace(/</g, "&lt;")}</b><span>${fmt(f.size)}${f.path ? " · " + f.path : ""}</span></div><a href="/share/dl/${encodeURIComponent(fid)}?t=${encodeURIComponent(t)}">下载</a>${uaWv ? `<button type="button" onclick="cpL(this)" style="background:#fff;color:#8a6d1f;border:1px solid rgba(232,188,79,.55);border-radius:7px;padding:7px 11px;font-size:13px;cursor:pointer">📋复制链接</button>` : ""}</div>`; }).join("");
          /* v6.8：批量下载栏（站长15:12：整体码列表一键全部/勾选下载） */
          if (rows && show.length > 1) rows = `<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;padding:10px 12px;background:rgba(232,188,79,.07);border:1px solid rgba(232,188,79,.3);border-radius:10px;flex-wrap:wrap"><label style="display:flex;align-items:center;gap:6px;font-size:14px;color:#5F7188;cursor:pointer"><input type="checkbox" onchange="var q=document.querySelectorAll('.dlChk');for(var i=0;i<q.length;i++)q[i].checked=this.checked" style="accent-color:#E8BC4F">全选</label><button type="button" onclick="dlBatch(1)" style="background:linear-gradient(135deg,#D9A521,#E8BC4F);color:#14213D;border:none;border-radius:8px;padding:8px 16px;font-size:14px;font-weight:700;cursor:pointer">⬇ 一键全部下载</button><button type="button" onclick="dlBatch(0)" style="background:#fff;color:#8a6d1f;border:1px solid rgba(232,188,79,.55);border-radius:8px;padding:8px 16px;font-size:14px;cursor:pointer">下载所选</button><span id="dlStat" style="font-size:12.5px;color:#8A97A8"></span></div>` + rows;
        }
        return new Response(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>文件分享站</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cpath d='M13 21a4 4 0 0 1 4-4h10.5l4.5 5.5H47a4 4 0 0 1 4 4V43a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z' fill='%23E8BC4F'/%3E%3Cpath d='M13 27h38' stroke='%2316233b' stroke-width='1.6' opacity='.35'/%3E%3C/svg%3E"/><style>${pageCSS}</style></head><body><nav style="position:fixed;top:0;left:0;right:0;z-index:50;background:#f0f2f5;backdrop-filter:blur(8px)"><div style="max-width:900px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box"><a href="/" style="display:flex;align-items:center;gap:9px;color:#1B4A7A;font-weight:700;font-size:14.5px;letter-spacing:1.5px;text-decoration:none"><span style="width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);flex:none"></span>欢乐工具站</a><span style="display:flex;gap:8px"><a href="/share/admin.html" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">⚙️ 后台管理</a><a href="/" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">← 返回工具站</a></span></div></nav><div class="box" style="width:min(94vw,560px)">
<h1>📁 文件分享站</h1>
${rows}
<div style="margin-top:14px">
<a href="/share" style="display:block;text-align:center;padding:11px;border-radius:11px;border:1px solid rgba(232,188,79,.6);color:#8a6d1f;text-decoration:none;font-size:14px">← 返回文件分享站主页</a>
</div>
${uaWv ? "<div style=\"margin:0 0 12px;padding:10px 13px;background:#fff;border:1px solid rgba(232,188,79,.45);border-radius:10px;font-size:13.5px;line-height:1.8;color:#5F7188\">📱 您正在<b style=\"color:#8a6d1f\">APP内浏览</b>——下载若不弹窗：点每行 <b style=\"color:#8a6d1f\">📋复制链接</b>，然后打开手机浏览器粘贴打开即可下载</div>" : ""}
<script>/* v6.9i防连点：下载链接点击后8秒内禁重复+取件提示 */
(function(){
document.addEventListener('click',function(ev){
var a=ev.target.closest&&ev.target.closest('a[href*="/share/dl/"]');
if(!a)return;
if(a.dataset.busy){ev.preventDefault();return}
a.dataset.busy='1';
var o=a.textContent;
a.textContent='已开始取件…请勿重复点击';
a.style.opacity='.55';
setTimeout(function(){a.dataset.busy='';a.textContent=o;a.style.opacity=''},8000);
});
var fc=document.querySelector('.file');
if(fc&&fc.parentNode&&!fc.parentNode.previousElementSibling){
var tip=document.createElement('div');
tip.style.cssText='margin:0 0 14px;padding:9px 12px;font-size:13.5px;line-height:1.8;color:#8a6d1f;background:#fff7e0;border:1px solid #f5d98a;border-radius:8px';
tip.innerHTML='⏳ 点“下载”后服务器取件约需几秒到几十秒——浏览器开始下载前请耐心等待，<b>勿重复点击</b>';
fc.parentNode.parentNode.insertBefore(tip,fc.parentNode);
}
})();
function cpL(btn){var c=btn.parentNode.querySelector('.dlChk');var u=location.origin+c.getAttribute('data-url');var t2=document.createElement('textarea');t2.value=u;t2.style.position='fixed';t2.style.opacity='0';document.body.appendChild(t2);t2.select();t2.setSelectionRange(0,9999);try{document.execCommand('copy');btn.textContent='已复制✓';setTimeout(function(){btn.textContent='📋复制链接';},1800);}catch(e){prompt('请手动复制下载链接：',u);}t2.remove();}
function dlBatch(all){var q=[].slice.call(document.querySelectorAll('.dlChk'));var list=all?q:q.filter(function(c){return c.checked});var st=document.getElementById('dlStat');if(!list.length){st.textContent='请先勾选要下载的文件';return;}st.textContent='开始下载 '+list.length+' 个文件…（多个文件会逐个开始，请允许浏览器连续下载）';list.forEach(function(c,i){setTimeout(function(){var f=document.createElement('iframe');f.style.display='none';f.src=c.getAttribute('data-url');document.body.appendChild(f);},i*1500);});}
/* v6.11 预热钟：页面打开后静默逐个备好直链（每个一次，完成后下一个）——之后点下载秒开始 */
(function(){var qs=[].slice.call(document.querySelectorAll('.dlChk')).map(function(c){return c.getAttribute('data-url')}).filter(Boolean);var wi=0;function wnext(){if(wi>=qs.length)return;var u=qs[wi++];var fm=u.match(/\/share\/dl\/([^?]+)/);var tm=u.match(/[?&]t=([^&]+)/);if(!fm||!tm)return wnext();try{fetch('/share/warm?f='+fm[1]+'&t='+tm[1]).then(function(){wnext()}).catch(function(){wnext()});}catch(e){wnext()}}wnext();})();</script></body></html>`, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        }
      }

      /* —— GET 无 token = 密码页 —— */
      const shareDefDays = await shareDefaultDays();
      return new Response(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>文件分享站</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%2316233b'/%3E%3Cpath d='M13 21a4 4 0 0 1 4-4h10.5l4.5 5.5H47a4 4 0 0 1 4 4V43a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4z' fill='%23E8BC4F'/%3E%3Cpath d='M13 27h38' stroke='%2316233b' stroke-width='1.6' opacity='.35'/%3E%3C/svg%3E"/><style>${pageCSS}</style></head><body><nav style="position:fixed;top:0;left:0;right:0;z-index:50;background:#f0f2f5;backdrop-filter:blur(8px)"><div style="max-width:900px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box"><a href="/" style="display:flex;align-items:center;gap:9px;color:#1B4A7A;font-weight:700;font-size:14.5px;letter-spacing:1.5px;text-decoration:none"><span style="width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);flex:none"></span>欢乐工具站</a><span style="display:flex;gap:8px"><a href="/share/admin.html" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">⚙️ 后台管理</a><a href="/" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">← 返回工具站</a></span></div></nav><div class="box">
<h1>📁 文件分享站</h1><p>输入提取码可以下载文件，<br>输入删除码可以删除文件。</p><p style="margin-top:8px;font-size:13.5px;color:#8a6d1f;background:#fff7e0;border:1px solid #f5d98a;border-radius:8px;padding:8px 12px;line-height:1.8">⏳ 点“提 交”后服务器要跑一趟网盘取件，约几秒——请耐心等页面跳转，<b>不要重复点击</b></p>
<p style="margin-top:10px;font-size:16px">提取码/删除码请联系文件分享人获取</p>
<form method="POST" action="/share" onsubmit="var b=this.querySelector('button[type=submit]');if(b.disabled)return false;b.disabled=true;b.textContent='验证中…请稍候';"><input type="password" name="pw" placeholder="请在这里输入" autocomplete="new-password" autofocus required><button type="submit">提 交</button></form>
<div style="margin-top:18px;padding-top:16px;border-top:1px solid #d7dfea">
<a href="/share/up" style="display:block;text-align:center;padding:12px;border-radius:11px;background:#fff;color:#1B4A7A;border:1.5px solid rgba(27,74,122,.3);text-decoration:none;font-weight:700;font-size:18px">📤 点此去上传并分享文件</a>
<p style="font-size:14px;color:#5F7188;margin-top:8px;margin-bottom:0">⏳ 文件上传后默认保存 <b style="color:#8a6d1f">${shareDefDays}</b> 天</p>
</div>
<p style="margin-top:16px"><a href="/" style="color:#5F7188;font-size:14.5px;text-decoration:none">← 返回应用平台</a></p>
</div><script>/* 防浏览器自动填旧码：进场清空（人打字不受影响） */(function(){var i=document.querySelector('input[name=pw]');if(i){var c=function(){i.value=''};setTimeout(c,50);setTimeout(c,300);addEventListener('load',function(){setTimeout(c,150)})}})();</script></body></html>`, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (pathname === "/tool/__auth/token-mail") {
      const tokenMailPage = (info) => `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>找回 GitHub 令牌</title><style>
:root{--deep:#14213D;--gold:#D9A521;--goldL:#E8BC4F;}
*{box-sizing:border-box;margin:0;padding:0;}
body{font-family:"Microsoft YaHei",sans-serif;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f0f2f5;}
.box{background:#fff;border:1px solid #d7dfea;border-radius:16px;padding:36px 32px;width:min(92vw,400px);text-align:center;box-shadow:0 12px 32px rgba(9,30,66,.12);}
h1{color:#fff;font-size:19px;margin-bottom:8px;}p{color:#5F7188;font-size:13px;margin-bottom:18px;line-height:1.7;}
input{width:100%;padding:12px 15px;border-radius:10px;border:1px solid rgba(255,255,255,.2);background:rgba(255,255,255,.08);color:#fff;font-size:14px;margin-bottom:12px;outline:none;text-align:center;}
input:focus{border-color:var(--gold);}
button{width:100%;padding:15px;border:none;border-radius:10px;cursor:pointer;font-size:18px;font-weight:bold;background:linear-gradient(135deg,var(--gold),var(--goldL));color:#14213D;}
.ok{color:#7ED8A0;margin-bottom:12px;font-size:14px;}.err{color:#E88;margin-bottom:12px;font-size:13.5px;}
a{color:var(--goldL);font-size:12.5px;text-decoration:none;display:inline-block;margin-top:14px;}
</style></head><body><nav style="position:fixed;top:0;left:0;right:0;z-index:50;background:#f0f2f5;backdrop-filter:blur(8px)"><div style="max-width:900px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box"><a href="/" style="display:flex;align-items:center;gap:9px;color:#1B4A7A;font-weight:700;font-size:14.5px;letter-spacing:1.5px;text-decoration:none"><span style="width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);flex:none"></span>欢乐工具站</a><span style="display:flex;gap:8px"><a href="/share/admin.html" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">⚙️ 后台管理</a><a href="/" style="font-size:13.5px;color:#1B4A7A;text-decoration:none;border:1px solid rgba(27,74,122,.3);padding:6px 14px;border-radius:99px;background:#fff;font-weight:600;white-space:nowrap">← 返回工具站</a></span></div></nav><div class="box">
<h1>🔑 找回 GitHub 令牌</h1>
<p>输入本站的找回邮箱，云端备份的令牌将发送到邮箱</p>
${info && info.ok ? '<div class="ok">✅ ' + info.text + '</div>' : ""}
${info && !info.ok ? '<div class="err">' + info.text + '</div>' : ""}
<form method="POST" action="/tool/__auth/token-mail">
<input type="email" name="email" placeholder="找回邮箱" required>
<button type="submit">发送令牌到邮箱</button>
</form>
<a href="/tool/admin.html">← 返回登录</a>
</div></body></html>`;
      if (request.method === "GET") return new Response(tokenMailPage(null), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      const fd = await request.formData();
      const email = (fd.get("email") || "").trim().toLowerCase();
      const saved = ((await TVKV.get("recovery_email")) || "197576@163.com").toLowerCase();
      if (email !== saved) return new Response(tokenMailPage({ ok: false, text: "这个邮箱不是本站的找回邮箱" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      const bak = JSON.parse((await TVKV.get("gh_backup_token")) || "null");
      if (!bak || !bak.token) return new Response(tokenMailPage({ ok: false, text: "云端还没有令牌备份——请先用令牌登录一次平台（登录成功自动备份）" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      if (!env.RESEND_API_KEY) return new Response(tokenMailPage({ ok: false, text: "邮件服务还没配置好（等 Resend 钥匙插上即通）" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: "HuanLe Tools <onboarding@resend.dev>",
          to: [saved],
          subject: "【WorkBuddy 平台】您的登录令牌",
          html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;padding:24px;border:1px solid #DFE4EC;border-radius:12px">
<h2 style="color:#14213D">🔑 GitHub 管理平台 · 登录令牌</h2>
<p style="color:#5B6577;font-size:14px">您申请找回 tl.efcc.cc/tool/admin.html 的登录令牌，以下是云端备份：</p>
<div style="background:#F6F8FA;border:1px solid #D0D7DE;border-radius:8px;padding:12px;font-family:monospace;font-size:12px;word-break:break-all;margin:14px 0">${bak.token}</div>
<p style="color:#5B6577;font-size:14px">把上面这串完整复制，粘贴到登录框即可。</p>
<p style="background:#FFF8E6;border-left:4px solid #D9A521;padding:10px 12px;font-size:13px;color:#6B5B1E;line-height:1.8">
<b>万一令牌已失效</b>（粘贴后提示"登录失败"）：<br>
① 打开 GitHub → Settings → Developer settings → Fine-grained tokens<br>
② 生成新令牌：勾选仓库 zhufenghua313/33，权限给 Contents 的读写<br>
③ 用新令牌登录——新令牌一样能登录本平台<br>
④ 登录成功后云端备份自动更新为新令牌，下次邮件里收到的就是新的
</p>
<p style="color:#8B93A6;font-size:12px">此邮件由您本人触发。如非本人，说明有人知道您的邮箱——令牌只在他不知道的情况下安全，建议去 GitHub 撤销旧令牌（Settings → Tokens → Delete）并生成新的。看完可删除本邮件。</p>
</div>`,
        }),
      });
      if (!r.ok) return new Response(tokenMailPage({ ok: false, text: "邮件发送失败（稍后再试）" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      return new Response(tokenMailPage({ ok: true, text: "令牌已发送到 " + saved + "，请查收（含失效补救指引）" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    if (pathname === "/soft/__auth/forgot") {
      if (request.method === "GET") return new Response(forgotPage(null), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      const fd = await request.formData();
      const email = (fd.get("email") || "").trim().toLowerCase();
      const saved = ((await TVKV.get("recovery_email")) || "197576@163.com").toLowerCase();
      if (email !== saved) return new Response(forgotPage({ ok: false, text: "这个邮箱不是本站的找回邮箱" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      if (!env.RESEND_API_KEY) return new Response(forgotPage({ ok: false, text: "邮件服务还没配置好（等站长的 Resend 钥匙插上即通）" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      const tok = randomToken();
      await TVKV.put("reset_" + tok, "1", { expirationTtl: 900 });
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: "HuanLe Tools <onboarding@resend.dev>",
          to: [saved],
          subject: "【WorkBuddy 应用平台】找回密码",
          html: `<div style="font-family:sans-serif;max-width:420px;margin:auto;padding:24px;border:1px solid #DFE4EC;border-radius:12px">
<h2 style="color:#14213D">WorkBuddy 应用平台 · 找回密码</h2>
<p style="color:#5B6577;font-size:14px">您（或有人）申请找回 tl.efcc.cc 程序制作平台的进入密码。</p>
<p style="font-size:13px;color:#5B6577">点击下面的链接设置新密码（15分钟内有效，用一次即作废）：</p>
<p><a href="https://tl.efcc.cc/soft/__auth/reset?token=${tok}" style="display:inline-block;background:#D9A521;color:#14213D;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:bold">点此设置新密码</a></p>
<p style="font-size:12px;color:#909090">如果这不是您本人的操作，无视这封邮件即可，密码不会变。</p></div>`,
        }),
      });
      if (r.ok) return new Response(forgotPage({ ok: true, text: "邮件已发送到 " + saved + "，请查收（也看看垃圾邮件箱）" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      return new Response(forgotPage({ ok: false, text: "邮件发送失败，稍后再试或联系管理员" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (pathname === "/soft/__auth/reset") {
      const url = new URL(request.url);
      let token = url.searchParams.get("token") || "";
      if (request.method === "POST") {
        const fd = await request.formData();
        token = fd.get("token") || "";
        const nw = fd.get("newpw") || "";
        if (nw.length < 6) return new Response(resetPage(token, { ok: false, text: "新密码至少 6 位" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
        if (!(await TVKV.get("reset_" + token))) return new Response(resetPage("", { ok: false, text: "链接已失效，请重新申请找回邮件" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
        await TVKV.delete("reset_" + token);
        await TVKV.put("pw_hash", await sha256Hex(nw));
        return new Response(loginPage("/apps/sports/index.html", false), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": "sports_auth2=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax" } });
      }
      if (!token || !(await TVKV.get("reset_" + token))) return new Response(resetPage(token, { ok: false, text: "链接无效或已过期" }), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
      return new Response(resetPage(token, null), { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    // =====【v4.11c】退出登录：收走通行证 =====
    if (pathname === "/soft/__auth/logout" && request.method === "POST") {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Set-Cookie": "sports_auth2=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax",
        },
      });
    }
    /* v4.75 关门挂起：吊销主证+发 10 秒复活证（页面 pagehide 时 beacon 调用；
       同标签页跳页/刷新的下一个请求自动复活；真关闭 10 秒后死透） */
    if (pathname === "/soft/__auth/hangup" && request.method === "POST") {
      const c2 = request.headers.get("Cookie") || "";
      const tk = (c2.match(/sports_auth2=([0-9a-f]{64})/) || [null, ""])[1];
      if (!tk) return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Set-Cookie": "sports_auth2=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax, sports_revive2=" + tk + "; Path=/; Max-Age=10; HttpOnly; Secure; SameSite=Lax",
        },
      });
    }

    // =====【v4.10/v4.19b】/soft/ 密码门（双轨：站密码 or M2 账号） =====
    if (pathname === "/soft/__auth" && request.method === "POST") {
      const fd = await request.formData();
      /* v4.16：密码框按入口改名（pw_station/pw_factory/pw_sports）——后来发现浏览器根本不理字段名；
         v4.27e：改用 autocomplete section 分区令牌，同域名下分三格记密码：
         section-huanle（进入密码三站共用）/ section-sports（账号密码）/ section-github（令牌）——
         站长 13:49 指正"四个登录界面浏览器记住的是同一个密码"的根治方案；
         兼容读法：优先专用名，回退通用名 */
      let pw = fd.get("password") || "";
      if (!pw) { for (const [k, v] of fd.entries()) { if (k.startsWith("pw_") && v) { pw = v; break; } } }
      const username = (fd.get("username") || "").trim(); // v4.19b：M2 账号登录（用户名+密码双框）
      const rt = (fd.get("rt") || "").trim(); // v4.27：三页签登录的角色声明（class/scorer/admin）
      const ROLE_NAME = { class: "班主任", scorer: "成绩录入员", admin: "管理员", master: "总管理员" };
      const next = fd.get("next") || "/apps/sports/home.html";

      /* 双轨一：站长总密码（无用户名框）→ 管理员通行证（全权限）
         v4.27：总密码只在"管理员页签"或站/平台单密码表单有效 */
      if (!username && (rt === "admin" || !rt) && await sha256Hex(pw) === await getPwHash(env)) {
        /* v4.38 QQ手机浏览器丢HttpOnly cookie（昨日共享站同病）：
           改走中间页——JS写cookie（非HttpOnly）再跳转，桌面手机双保险 */
        const tok1 = await tokenOf(env);
        /* v4.42 登陆锁定工作台（站长 16:48 需求）：运动会模块页不回跳——
           新电脑收藏夹存着 accounts.html 时不再直进模块，一律先落工作台 */
        const nIsSportsModule = next.startsWith("/apps/sports/") && next !== "/apps/sports/home.html" || next.startsWith("/soft/sports/");
        const dest1 = nIsSportsModule ? "/apps/sports/home.html" : ((next.startsWith("/soft/") || next.startsWith("/apps/")) ? next : "/apps/sports/home.html");
        return new Response('<!DOCTYPE html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><body style="background:#f0f2f5"><p style="color:#1B4A7A;font-family:sans-serif;text-align:center;padding:40vh 0 0">正在进入…</p><script>document.cookie="sports_auth2=' + tok1 + '; Path=/; Secure; max-age=90";location.replace("' + dest1 + '");</script>', {
          status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": "sports_auth2=" + tok1 + "; Path=/; Secure; SameSite=Lax; Max-Age=90" },
        });
      }
      /* 页签选了身份却没填用户名 → 提示（防班主任页签里输总密码的误操作） */
      if (!username && rt && rt !== "admin") {
        return new Response(loginPage(next, true, "请在「" + (ROLE_NAME[rt] || "所选身份") + "」页签填写用户名和账号密码"), { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      /* 双轨二：M2 账号（带用户名）→ 按账号表验证 → 角色通行证（HMAC签名带角色） */
      if (username) {
        let accs = {};
        try { accs = JSON.parse((await TVKV.get("accounts_json")) || "{}"); } catch (e) { accs = {}; }
        const a = accs[username];
        if (a && a.pw && (await sha256Hex(pw)) === a.pw) {
          /* v4.27：角色与页签必须匹配（班主任账号在管理员页签登录 → 明确报错） */
          if (rt && rt !== a.role) {
            return new Response(loginPage(next, true, "身份不匹配：账号「" + username + "」是「" + (ROLE_NAME[a.role] || a.role) + "」，请切换到对应页签登录"), { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
          }
          // 角色通行证 = HMAC(站密钥, "user:"+用户名+":"+角色)
          // 校验时验签名 + 回查账号表（改密/删号即失效）
          const tok = await hmacHex(await getPwHash(env), "user:" + username + ":" + a.role);
          /* v4.38 同上：中间页写票 */
          const nIsSportsMod2 = next.startsWith("/apps/sports/") && next !== "/apps/sports/home.html" || next.startsWith("/soft/sports/");
          const dest2 = nIsSportsMod2 ? "/apps/sports/home.html" : ((next.startsWith("/soft/") || next.startsWith("/apps/")) ? next : "/apps/sports/home.html");
          return new Response('<!DOCTYPE html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><body style="background:#f0f2f5"><p style="color:#1B4A7A;font-family:sans-serif;text-align:center;padding:40vh 0 0">正在进入…</p><script>document.cookie="sports_auth2=' + tok + '; Path=/; Secure; max-age=90";location.replace("' + dest2 + '");</script>', {
            status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": "sports_auth2=" + tok + "; Path=/; Secure; SameSite=Lax; Max-Age=90" },
          });
        }
        return new Response(loginPage(next, true), { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      return new Response(loginPage(next, true), { status: 401, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (pathname.startsWith("/soft/__admin/") && !pathname.startsWith("/soft/__auth")) {
      /* 管理端点：仅管理员（站长证 or admin角色证）——v4.19b 起不再只认站长 */
      if (!isAdmin) return new Response(JSON.stringify({ ok: false, msg: "需要管理员权限" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    /* v4.28g：/apps/ 页面同受登录门保护（公寓新门牌也要保安）
       注意：apps/github 与 apps/share 有自己的登录机制（令牌/独立密码），不进本门 */
    if ((pathname.startsWith("/soft/") && !pathname.startsWith("/soft/__admin") && pathname !== "/soft/__auth") ||
        (pathname.startsWith("/apps/sports/") || pathname.startsWith("/apps/platform/") || pathname.startsWith("/apps/station-admin/"))) {
      /* 页面访问：管理员证 or 角色证（class/scorer 可看运动会页面——
         需求第5条"程序只有登录才能使用或查看"，M3/M7 再按角色分流功能） */
      if (!session) return new Response(loginPage(pathname, false), { status: 401, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      /* v4.19c→v4.27 升级：管理页角色门——
         已登录的非管理员 → 送回角色主页（三种身份三种界面，不再扔回登录页）；
         未登录 → 登录页 */
      if ((/^\/soft\/sports\/(index|accounts)\.html$/.test(pathname) || /^\/apps\/sports\/(index|accounts)\.html$/.test(pathname)) && !isAdmin) {
        if (session) {
          return Response.redirect(new URL("/apps/sports/home.html", url.origin).toString(), 302);
        }
        return new Response(loginPage(pathname, false), { status: 401, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      }
    }

    // =====【v4.28g】apps/ 公寓路由映射（程序大收纳：五程序并列） =====
    /* 页面文件已迁 apps/{sports,platform,station-admin,share,github}/
       旧 URL 全部 302 到新家——浏览器收藏夹/历史记录/互相跳转永不断链
       （API 路径 /soft/api/*、/soft/__admin/*、/share/__admin/* 不动——
        它们是 Worker 直出端点，与 GitHub 目录无关） */
    const APPS_MAP = [
      [/^\/soft\/sports\/(.+\.html?)$/, "/apps/sports/$1"],
      [/^\/soft\/platform\/(.+\.html?)$/, "/apps/platform/$1"],
      [/^\/soft\/station-admin\/(.+\.html?)$/, "/apps/station-admin/$1"],
      [/^\/share\/(admin\.html?)$/, "/apps/share/$1"],
      [/^\/tool\/(admin\.html?)$/, "/apps/github/$1"],
      /* 注：直播源txt保留根目录原位（影视仓等现役直连，站长09:50叫停迁移） */
    ];
    for (const [re, to] of APPS_MAP) {
      const m = pathname.match(re);
      if (m) {
        const newUrl = pathname.replace(re, to);
        const u2 = new URL(request.url);
        u2.pathname = newUrl;
        return Response.redirect(u2.toString(), 302);
      }
    }

    // =====【2026-11-15 全站favicon】金文件夹 SVG（无自定义图标的页面自动请求 /favicon.ico） =====
    if (pathname === "/favicon.ico" || pathname === "/favicon.svg") {
      const _fav = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='#16233b'/><g stroke-linecap='round' fill='none'><path d='M19 17L45 43' stroke='#E8BC4F' stroke-width='6'/><path d='M45 43l7 7' stroke='#E8BC4F' stroke-width='10'/><path d='M45 17L19 43' stroke='#9FB2D6' stroke-width='6'/><circle cx='45' cy='17' r='7' stroke='#9FB2D6' stroke-width='5'/><path d='M19 43l-6 6' stroke='#9FB2D6' stroke-width='10'/></g></svg>`;
      return new Response(_fav, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" } });
    }
    // =====【2026-11-14 IP归属地查询】公开查询端点 =====
    if (pathname === "/ip/api/geo") {
      const u2 = new URL(request.url);
      const t = (u2.searchParams.get("target") || "").trim();
      const fields = "status,message,country,countryCode,regionName,city,district,zip,lat,lon,timezone,isp,org,as,reverse,mobile,proxy,hosting,query";
      let ip = t || request.headers.get("cf-connecting-ip") || "";
      if (t && !/^\d{1,3}(\.\d{1,3}){3}$/.test(t) && !t.includes(":")) {
        try {
          const dr = await fetch("https://dns.google/resolve?name=" + encodeURIComponent(t) + "&type=A", { cf: { cacheTtl: 600, cacheEverything: true } });
          const dj = await dr.json();
          const a = (dj.Answer || []).filter(x => x.type === 1);
          if (!a.length) return new Response(JSON.stringify({ status: "fail", message: "域名解析失败（无 A 记录）" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
          ip = a[0].data;
        } catch (e) {
          return new Response(JSON.stringify({ status: "fail", message: "域名解析异常，请稍后再试" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        }
      }
      try {
        /* 【升级】双源并发：mir6（中文区县级+运营商）为主 + ip-api（经纬度/AS/反查）补充 */
        const [ra, rm] = await Promise.all([
          fetch("http://ip-api.com/json/" + encodeURIComponent(ip) + "?lang=zh-CN&fields=" + fields, { cf: { cacheTtl: 3600, cacheEverything: true } }).then(r => r.json()).catch(() => null),
          fetch("https://api.mir6.com/api/ip_json?ip=" + encodeURIComponent(ip), { cf: { cacheTtl: 3600, cacheEverything: true } }).then(r => r.json()).catch(() => null)
        ]);
        const a = (ra && ra.status === "success") ? ra : null;
        const m = (rm && rm.code === 200 && rm.data) ? rm.data : null;
        if (!a && !m) return new Response(JSON.stringify({ status: "fail", message: "查询服务异常，请稍后再试" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
        const out = {
          status: "success", query: ip,
          country: (m && m.country) || (a && a.country) || "",
          countryCode: (a && a.countryCode) || (m && m.countryCode) || "",
          regionName: (m && m.province) || (a && a.regionName) || "",
          city: (m && m.city) || (a && a.city) || "",
          district: (m && m.districts) || (a && a.district) || "",
          zip: (m && m.zipcode) || (a && a.zip) || "",
          lat: (a && a.lat) || null, lon: (a && a.lon) || null,
          timezone: (a && a.timezone) || "",
          isp: (m && m.isp) || (a && a.isp) || "",
          org: (a && a.org) || (m && m.idc) || "",
          as: (a && a.as) || "",
          reverse: (a && a.reverse) || "",
          net: (m && m.net) || "",
          mobile: m ? /移动/.test(m.isp || "") : !!(a && a.mobile),
          proxy: a ? !!a.proxy : false,
          hosting: a ? !!a.hosting : false,
          src: (m && a) ? "mir6 中文区县库 + ip-api 双源（缓存1小时）" : (m ? "mir6（缓存1小时）" : "ip-api.com（缓存1小时）")
        };
        return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=300" } });
      } catch (e) {
        return new Response(JSON.stringify({ status: "fail", message: "查询服务异常，请稍后再试" }), { headers: { "Content-Type": "application/json; charset=utf-8" } });
      }
    }
    // ===== 转发取货 =====
    let saw404 = false;
    for (const base of UPSTREAMS) {
      try {
        /* v4.17 上游防陈旧：HTML 类请求带分桶时间戳参数，破 GitHub raw 的
           5 分钟边缘缓存（专治"刚推送页面还吐旧版"）；每5分钟换一桶，
           兼顾新鲜度与回源量。非HTML（txt/apk等）不破坏原有缓存路径。 */
        let upstreamUrl = base + pathname.replace(/^\//, "");
        if (/\.html?$/i.test(pathname)) {
          upstreamUrl += (upstreamUrl.includes("?") ? "&" : "?") + "_b=" + Math.floor(Date.now() / 60000);
          /* v1.7修：分桶5分钟→1分钟——10:52事故：v4.51推于10:47，
             站长10:47-50上传用的还是GitHub缓存里的v4.50（并发丢码版）
             =5分钟桶窗口内上游不回源。缩到1分钟把窗口压到最长60秒 */
        }
        /* v4.39：HTML子请求禁缓存——_b分桶只破GitHub边缘层，
           Workers自身的fetch缓存还会命中同桶旧响应
           （accounts.html事故：raw已新/Worker仍吐旧13778）
           cf.cacheTtl=0 强制每次回源 */
        const _hdrs = base.startsWith("https://api.github.com") ? { "Authorization": "Bearer " + (env.GH_TV_TOKEN || ""), "User-Agent": "tl-worker", "Accept": "application/vnd.github.raw" } : undefined;
        const resp = await fetch(upstreamUrl, { redirect: "follow", cf: { cacheTtl: 0, cacheEverything: false }, headers: _hdrs });
        if (resp.ok) {
          const headers = new Headers(resp.headers);
          const isTool = pathname.startsWith("/apps/") || pathname.startsWith("/tool/") || pathname.startsWith("/soft/") || pathname === "/index.html";
          if (/\.html?$/i.test(pathname)) {
            headers.set("Content-Type", "text/html; charset=utf-8");
            headers.delete("Content-Security-Policy");
            headers.delete("Content-Security-Policy-Report-Only");
            headers.delete("X-Frame-Options");
          }
          headers.set("Cache-Control", "public, max-age=" + 60);
          headers.set("X-Relay-From", base.split("/")[2]);
          /* 【11:01 OCR 修复】importScripts/new Worker 强制 JS MIME——GitHub raw 的
             application/vnd.github.raw 会被浏览器 strict MIME 拒载（NetworkError）。
             按扩展名盖正规章；.gz/.wasm 同理给标准类型 */
          if (/\.m?js$/i.test(pathname)) headers.set("Content-Type", "text/javascript; charset=utf-8");
          else if (/\.wasm$/i.test(pathname)) headers.set("Content-Type", "application/wasm");
          else if (/\.gz$/i.test(pathname)) headers.set("Content-Type", "application/gzip");
          if (isTool) headers.set("Cache-Control", "no-store");
          /* 【2026-11-15】PDF 工具库文件：4MB+ 大库走长缓存（版本号在文件名，改版=换名破缓存） */
          if (/^\/apps\/pdf\/lib\//.test(pathname)) headers.set("Cache-Control", "public, max-age=604800, immutable");

          // =====【v4.15】工具页关门脚本：页面关闭/切走即清通行证（站长 21:58 需求：
          //       每次点开工具都停在登录页，浏览器是否记住密码无关紧要） =====
          // =====【v4.15→v4.27h/i 关门脚本范围二次修正】=====
          // 原版：sports/station-admin/platform 全关门——适合"单页后台"
          // v4.27h：运动会摘出（多页工作流，跳页竞态杀会话）
          // v4.27i：platform 摘出（车间页是调度台，常跳运动会各模块——
          //   实测从车间页点"基础配置"链接，车间页 pagehide 注销通行证，
          //   到运动会页面会话已死=强制重登；站长 20:41 指令三雷同查的成果）
          // 关门名单只剩 station-admin（工具站后台：干完活锁门，无外跳需求）
          // v4.28g：路径随公寓搬迁 /soft/station-admin/ → /apps/station-admin/
          /* v4.75：关门脚本全量三组（station-admin+sports+platform）——
             10 秒复活窗根治 v4.27h/i 时代的跳页竞态误杀，全部放心关门 */
          if (/^\/apps\/(station-admin|sports|platform)\/.*\.html?$/.test(pathname)) {
            let html = await resp.text();
            const guard = `
<script>
/* v4.75 关门脚本：这页一关/一切走，通行证挂起（10 秒复活窗内刷新/跳页自动续命，真关闭则死透） */
window.addEventListener("pagehide", function(){
  try { navigator.sendBeacon("/soft/__auth/hangup"); } catch(e){
    fetch("/soft/__auth/hangup", {method:"POST", keepalive:true}).catch(function(){});
  }
});
/* v4.77 续命钟：页面开着每 30 秒给通行证续 90 秒命；页面一关钟停，通行证最多 90 秒后自动作废 */
(function(){
  var m = document.cookie.match(/sports_auth2=([0-9a-f]{64})/);
  if (!m) return;
  var t = function(){
    var mm = document.cookie.match(/sports_auth2=([0-9a-f]{64})/);
    if (mm) document.cookie = "sports_auth2=" + mm[1] + "; Path=/; Secure; max-age=90";
  };
  t();
  setInterval(t, 30000);
})();
<\/script>`;
            /* v4.22b 修复：注入到最后一个 </body>（真实标签）——
               之前 replace 正则命中"第一个"，若页面 JS 字符串里含
               </body>（如 M5 的 Word 模板），guard 会被注进字符串中间，
               注入的 script 闭合标签把主脚本劈瘫（M5 排障实录 11-05） */
            const idx = html.toLowerCase().lastIndexOf("</body>");
            if (idx >= 0) html = html.slice(0, idx) + guard + "\n" + html.slice(idx);
            return new Response(html, { status: 200, headers });
          }

          // =====【v4.11】首页导航注入：KV 配置替换 <!--NAV:START-->…<!--NAV:END--> =====
          if (pathname === "/index.html") {
            headers.set("Cache-Control", "no-store");
            let html = null;
            // v4.18 货架注入：KV shelf_cards 的每张作品卡长进 <!--SHELF:CARDS--> 位置
            const shelfJson = await TVKV.get("shelf_cards");
            if (shelfJson) {
              html = await resp.text();
              try {
                const shelf = JSON.parse(shelfJson);
                const cards = shelf.map(c =>
                  `<a class="tool" href="${c.href}" target="_blank" rel="noopener"><!-- v4.18b：作品卡一律新窗口（防呆：即使配置漏了 external 也强制） -->
      <div class="t-top">
        <div class="icon-box"><span class="ico">${c.icon || "📦"}</span></div>
        <span class="tag ${c.status === "on" ? "on" : "build"}">${c.status === "on" ? "已上线" : "建设中"}</span>
      </div>
      <h3>${c.title}</h3>
      <p>${c.desc || ""}</p>
      <span class="go">${c.go || "进入程序"} <em>→</em></span>
    </a>`).join("\n    ");
                html = html.replace(/<!--SHELF:CARDS-->/, cards);
              } catch (e) { /* 货架数据坏了就保持原样 */ }
            }
            // 导航注入（与 v4.11 相同）
            const navJson = await TVKV.get("nav_json");
            if (navJson && html === null) {
              html = await resp.text();
            }
            if (navJson && html !== null) {
              try {
                const nav = JSON.parse(navJson);
                const items = nav.map(n => `<a href="${n.href}"${n.external ? ' target="_blank" rel="noopener"' : ""}>${n.text}</a>`).join("\n          ");
                html = html.replace(/<!--NAV:START-->[\s\S]*?<!--NAV:END-->/, `<!--NAV:START-->\n          ${items}\n          <!--NAV:END-->`);
              } catch (e) { /* 配置坏了就返回原样 */ }
            }
            if (html !== null) return new Response(html, { status: 200, headers });
          }
          // =====【v4.13】站点介绍注入：KV 的 about_text 替换 <!--ABOUT:START-->…<!--ABOUT:END--> =====
          if (pathname === "/about.html") {
            headers.set("Cache-Control", "no-store");
            const aboutText = await TVKV.get("about_text");
            if (aboutText) {
              let html = await resp.text();
              // 文本按空行分段，每段一个 <p>
              const paras = aboutText.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
                .map(p => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`);
              html = html.replace(/<!--ABOUT:START-->[\s\S]*?<!--ABOUT:END-->/, `<!--ABOUT:START-->\n    ${paras.join("\n    ")}\n    <!--ABOUT:END-->`);
              return new Response(html, { status: 200, headers });
            }
          }
          return new Response(resp.body, { status: 200, headers });
        }
        if (resp.status === 404) saw404 = true;
      } catch (e) { /* 换下一家 */ }
    }
    return saw404
      ? new Response("Not Found", { status: 404 })
      : new Response("all upstreams failed", { status: 502 });
};

const __VISIT_JS = "(function(){var s=document.currentScript;if(!s)return;var t=s.getAttribute(\"data-vt\")||\"home\",sum=t===\"home\"?1:0;\nfetch(\"/__visit\",{method:\"POST\",headers:{\"Content-Type\":\"application/json\"},body:JSON.stringify({t:t,sum:sum})}).then(function(r){return r.json()}).then(function(d){\nvar e=document.createElement(\"div\");e.style.cssText=\"position:fixed;left:0;right:0;bottom:5px;z-index:50;pointer-events:none;text-align:center;font-size:12.5px;opacity:.62\";\ne.textContent=sum?(\"📊 平台累计浏览 \"+d.total+\" 次 · 本页 \"+d.pv+\" 次\"):(\"📊 本工具浏览 \"+d.pv+\" 次 · 访客 \"+d.uv+\" 人\");\ndocument.body.appendChild(e);}).catch(function(){})})();";
/* ═══【2026-12-25 浏览量统计】站内工具页 PV/UV + 地区分布（ylzxxx 不计）═══ */
const VISIT_TOOLS = ["home","share","ip","pdf","platform","fy","webp","sp","gh","station","about","portal","apps"];
function __visitTool(p) {
  if (p === "/" || p === "/index.html") return "home";
  if (p === "/share" || p.startsWith("/share/")) return "share";
  if (p === "/fy" || p === "/fy/" || p.startsWith("/fy/")) return "fy";
  if (p === "/pdf" || p === "/pdf/" || p.startsWith("/pdf/")) return "pdf";
  if (p === "/webp" || p === "/webp/" || p.startsWith("/webp/")) return "webp";
  if (p === "/sp" || p === "/sp/" || p.startsWith("/sp/")) return "sp";
  if (p.startsWith("/apps/ip")) return "ip";
  if (p.startsWith("/apps/platform")) return "platform";
  if (p.startsWith("/apps/station-admin")) return "station";
  if (p.startsWith("/apps/github")) return "gh";
  if (p === "/about" || p === "/about.html") return "about";
  if (p === "/portal" || p === "/portal/") return "portal";
  if (p.startsWith("/apps/")) return "apps";
  return null;
}
async function __visitHandle(request, env) {
  const H = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
  const __u = new URL(request.url);
  const __cf = request.cf || {};
  const __rk = "r:" + (__cf.country || "未知") + "|" + (__cf.region || "?") + "|" + (__cf.city || "?");
  const __urk = "ur:" + (__cf.country || "未知") + "|" + (__cf.region || "?");
  if (request.method === "POST") {
    let t = "", sum = 0;
    try { const j = await request.json(); t = String(j.t || ""); sum = j.sum ? 1 : 0; } catch (e) {}
    if (!t || VISIT_TOOLS.indexOf(t) < 0) return new Response('{"err":"bad tool"}', { status: 400, headers: H });
    let pv = 0, uv = 0, total = 0;
    try {
      pv = (parseInt(await env.TL_CONFIG.get("v:" + t)) || 0) + 1;
      await env.TL_CONFIG.put("v:" + t, String(pv));
      const rc = (parseInt(await env.TL_CONFIG.get(__rk)) || 0) + 1;
      await env.TL_CONFIG.put(__rk, String(rc));
      const __ck = request.headers.get("Cookie") || "";
      if (__ck.indexOf("__vued=1") < 0) {
        uv = (parseInt(await env.TL_CONFIG.get("u:" + t)) || 0) + 1;
        await env.TL_CONFIG.put("u:" + t, String(uv));
        const urc = (parseInt(await env.TL_CONFIG.get(__urk)) || 0) + 1;
        await env.TL_CONFIG.put(__urk, String(urc));
      } else {
        uv = parseInt(await env.TL_CONFIG.get("u:" + t)) || 0;
      }
      if (sum) {
        for (const tt of VISIT_TOOLS) total += parseInt(await env.TL_CONFIG.get("v:" + tt)) || 0;
      }
    } catch (e) {}
    const HH = new Headers(H);
    if (uv > 0) HH.append("Set-Cookie", "__vued=1; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
    return new Response(JSON.stringify({ pv: pv, uv: uv, total: total }), { headers: HH });
  }
  /* GET ?report=1&k=口令 → 站长专属报告（工具 PV/UV + 地区分布） */
  if (__u.searchParams.get("report") === "1") {
    if (__u.searchParams.get("k") !== (env.SPORTS_PASSWORD || "")) return new Response('{"err":"bad key"}', { status: 403, headers: H });
    const out = { tools: {}, regions: {}, uvRegions: {}, total: 0 };
    for (const pre of ["v:", "u:", "r:", "ur:"]) {
      let done = false, cursor = undefined;
      while (!done) {
        const __l = await env.TL_CONFIG.list({ prefix: pre, cursor: cursor });
        for (const kk of __l.keys) {
          const val = parseInt(await env.TL_CONFIG.get(kk.name)) || 0;
          if (pre === "v:") { const tk = kk.name.slice(2); out.tools[tk] = { pv: val }; out.total += val; }
          else if (pre === "u:") { const tk = kk.name.slice(2); if (out.tools[tk]) out.tools[tk].uv = val; }
          else if (pre === "r:") out.regions[kk.name.slice(2)] = val;
          else out.uvRegions[kk.name.slice(3)] = val;
        }
        if (__l.list_complete || !__l.cursor) done = true; else cursor = __l.cursor;
      }
    }
    return new Response(JSON.stringify(out), { headers: H });
  }
  return new Response('{"err":"nothing"}', { status: 400, headers: H });
}
export default {
  async fetch(request, env, ctx) {
    const __u = new URL(request.url);
    if (__u.pathname === "/__visit") { try { return await __visitHandle(request, env); } catch (e) {} }
    if (__u.hostname === "ylzxxx.efcc.cc") {
      const p = __u.pathname;
      if (p === "/" || p === "/index") {
        return new Response(WORKBUDDY_HOME, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=600" } });
      }
      /* 【2026-12-15】课件资源搜索：/so → 仓库落地页（app/so/index.html）；
         /so/xxx → 反代 so.efcc.cc + 品牌改写（引擎共用欢乐搜索，外观是学校专用） */
      if (p === "/so" || p === "/so/" || p.startsWith("/so/")) {
        if (p === "/so" || p === "/so/") {
          const __scb = Math.floor(Date.now()/10000);
          const __sr = await fetch("https://raw.githubusercontent.com/zhufenghua313/ylzxxx/main/app/so/index.html?cb=" + __scb, { cf: { cacheTtl: 0 } });
          if (__sr.ok) return new Response(__sr.body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
          return new Response("so: not found", { status: 404 });
        }
        const __sub = p.slice(4);
        const __up = "https://so.efcc.cc/" + __sub + __u.search;
        let __ur;
        /* 同 zone Worker 互 fetch 实测 522（20s 超时实锤），workers.dev 被墙——
           改走 Service Binding：env.AFC 直连 afcc-search worker（CF 官方 worker 间通道） */
        try { __ur = await env.AFC.fetch(new Request(__up, { headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "zh-CN,zh;q=0.9" } })); }
        catch (e) { return new Response("SO-PROXY-ERR: " + e.message + " | " + __up, { status: 502, headers: { "Content-Type": "text/plain; charset=utf-8" } }); }
        const __uct = __ur.headers.get("Content-Type") || "text/html; charset=utf-8";
        if (__uct.includes("text/html")) {
          let html = await __ur.text();
          html = html.split('action="/search"').join('action="/so/search"');
          html = html.split('href="/search').join('href="/so/search');
          html = html.split("🔍 欢乐搜索").join("🔍 教学资源搜索");
          html = html.split("<title>欢乐搜索").join("<title>教学资源搜索");
          /* 【2026-12-16】结果页与落地页四项统一（站长拍板）：
             ① 顶栏（品牌灯+返回平台首页）② 按钮"搜索"→"去搜索" ③ 页脚换定稿文案 ④ favicon 指回平台图标 */
          html = html.replace(/<link rel="icon"[^>]*>/, '<link rel="icon" href="/favicon.ico">');
          html = html.split("<button>搜索</button>").join("<button>去搜索</button>");
          html = html.split("afcc.cc · 站长私人搜索 · 干净无广告 · 结果按新鲜度排序").join("本工具由羊里中心小学 <b>朱凤华</b> 与教师团队合作制作 · 页面托管于 GitHub 平台存放 · 多种人工智能工具协同构建");
          if (html.includes("<body>") && !html.includes("yltop")) {
            html = html.replace("<body>", `<body><style>.yltop{background:rgba(247,249,252,.92)}.yltop .in{max-width:760px;margin:0 auto;padding:13px 20px;display:flex;align-items:center;justify-content:space-between}.yltop .bd{display:flex;align-items:center;gap:10px;color:#14213D;font-weight:700;font-size:16px;letter-spacing:2px;text-decoration:none}.yltop .lamp{width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);animation:ylb 2.6s ease-in-out infinite}@keyframes ylb{0%,100%{opacity:1}50%{opacity:.3}}.yltop .bk{font-size:13px;color:#5B6577;border:1px solid #DFE4EC;border-radius:999px;padding:6px 16px;background:#fff;text-decoration:none}.yltop .bk:hover{color:#14213D;background:#EAF0F8}/* 结果页松绑（与落地页节奏对齐） */body>h1{margin-top:36px;margin-bottom:28px}form{margin-bottom:22px}.tabs{margin-bottom:30px}.item{margin:16px auto;padding:16px 18px}</style><div class="yltop"><div class="in"><a class="bd" href="/"><span class="lamp"></span>人工智能应用平台</a><a class="bk" href="/">← 返回平台首页</a></div></div>`);
          }
          return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        }
        return new Response(__ur.body, { status: __ur.status, headers: { "Content-Type": __uct, "Cache-Control": "public, max-age=600" } });
      }
      if (p === "/kt" || p.startsWith("/kt/")) {
        let __kfp = (p === "/kt" || p === "/kt/") ? "app/kt/index.html" : "app/kt/" + p.slice(4);
        if (!/\.[a-z0-9]+$/i.test(__kfp)) __kfp = __kfp.replace(/\/$/, "") + "/index.html";
        const __kcb = Math.floor(Date.now()/10000);
        const __kr = await fetch("https://raw.githubusercontent.com/zhufenghua313/ylzxxx/main/" + __kfp + "?cb=" + __kcb, { cf: { cacheTtl: 0 } });
        const __kext = __kfp.split(".").pop();
        const __kct = __kext === "html" ? "text/html; charset=utf-8" : __kext === "jpg" || __kext === "jpeg" ? "image/jpeg" : __kext === "png" ? "image/png" : "application/octet-stream";
        const __kcc = __kext === "html" ? "no-store" : "public, max-age=3600";
        return new Response(__kr.body, { status: __kr.status, headers: { "Content-Type": __kct, "Cache-Control": __kcc } });
      }
      if (p === "/download" || p.startsWith("/download/")) {
        const __dcb = Math.floor(Date.now()/10000);
        let __dsub = (p === "/download") ? "/" : p.slice(9);
        try { __dsub = decodeURIComponent(__dsub); } catch (e) {}
        if (/\.[a-z0-9]+$/i.test(__dsub)) {
          const __dfp = "download/" + __dsub.split("/").filter(Boolean).map(encodeURIComponent).join("/");
          const __dr = await fetch("https://raw.githubusercontent.com/zhufenghua313/ylzxxx/main/" + __dfp + "?cb=" + __dcb, { cf: { cacheTtl: 0 } });
          const __dext = __dsub.split(".").pop().toLowerCase();
          const __dmime = { html:"text/html; charset=utf-8", pdf:"application/pdf", zip:"application/zip", doc:"application/msword", docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document", ppt:"application/vnd.ms-powerpoint", pptx:"application/vnd.openxmlformats-officedocument.presentationml.presentation", xls:"application/vnd.ms-excel", xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", mp3:"audio/mpeg", mp4:"video/mp4", jpg:"image/jpeg", jpeg:"image/jpeg", png:"image/png", gif:"image/gif", webp:"image/webp", txt:"text/plain; charset=utf-8" }[__dext] || "application/octet-stream";
          const __dhd = { "Content-Type": __dmime, "Cache-Control": __dext === "html" ? "no-store" : "public, max-age=3600" };
          if (__dmime === "application/octet-stream") __dhd["Content-Disposition"] = "attachment";
          return new Response(__dr.body, { status: __dr.status, headers: __dhd });
        }
        const __dparts = __dsub.split("/").filter(Boolean);
        const __ddir = ("download" + (__dparts.length ? "/" + __dparts.map(encodeURIComponent).join("/") : "")).replace(/\/+$/, "");
        const __lr = await fetch("https://api.github.com/repos/zhufenghua313/ylzxxx/contents/" + __ddir + "?cb=" + __dcb, { headers: { "User-Agent": "ylzxxx-dl", "Accept": "application/vnd.github+json" }, cf: { cacheTtl: 0 } });
        let __items = [];
        try { const __j = await __lr.json(); if (Array.isArray(__j)) __items = __j; } catch (e) {}
        const __base = "/download/" + (__dparts.length ? __dparts.map(encodeURIComponent).join("/") + "/" : "");
        const __rows = __items.filter(it => it.name !== ".gitkeep").map(it => it.type === "dir"
          ? `<li class="d">📁 <a href="${__base}${encodeURIComponent(it.name)}/">${it.name}/</a></li>`
          : `<li class="f">📄 <a href="${__base}${encodeURIComponent(it.name)}">${it.name}</a></li>`).join("") || '<li class="empty">（这个文件夹暂时是空的）</li>';
        const __up = __dparts.length ? `<p class="up"><a href="/download/${__dparts.slice(0,-1).map(encodeURIComponent).join("/")}${__dparts.length > 1 ? "/" : ""}">⬅ 上一级</a>　<a href="/download/">📁 根目录</a></p>` : "";
        const __dhtml = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>文件下载 · 人工智能应用平台</title><style>body{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#f5f7fb;margin:0;color:#2b3a55}.wrap{max-width:720px;margin:0 auto;padding:32px 18px 48px}h1{font-size:22px;margin:0 0 4px}p.sub{color:#5f7188;font-size:13px;margin:0 0 20px}ul{list-style:none;margin:0;padding:0;background:#fff;border:1px solid #dfe6f0;border-radius:10px;overflow:hidden}li{padding:12px 16px;border-bottom:1px solid #eef2f7;font-size:15px}li:last-child{border-bottom:none}li.d{background:#f8fafd}a{color:#1a56db;text-decoration:none}a:hover{text-decoration:underline}li.empty{color:#8a97ab;font-size:14px}p.up{font-size:14px;margin:18px 0 0}footer{margin-top:24px;text-align:center;font-size:12px;color:#8a97ab}</style></head><body><div class="wrap"><h1>📁 文件下载</h1><p class="sub">${__dparts.length ? __dparts.join(" / ") : "根目录"} · 各工具的下载文件放在对应的同名文件夹里</p><ul>${__rows}</ul>${__up}<footer>人工智能应用平台 · 羊里中心小学</footer></div></body></html>`;
        return new Response(__dhtml, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      }
      if (p === "/kejian" || p === "/kejian/") {
        return __kejianPublic(env);
      }
      if (p === "/kejian-admin" || p.startsWith("/kejian-admin/")) {
        return __kjAdmin(request, env);
      }
      if (p === "/exam" || p.startsWith("/exam/")) {
        const __sub = (p === "/exam" || p === "/exam/") ? "" : p.slice(6);
        let fp;
        if (__sub === "") fp = "app/exam/index.html";
        else if (__sub === "unit1-3" || __sub === "unit1-3/") fp = "app/exam/unit1-3/index.html";
        else if (__sub.startsWith("unit1-3/")) fp = "app/exam/" + __sub;
        else fp = "app/" + __sub;
        if (!/\.[a-z0-9]+$/i.test(fp)) fp = fp.replace(/\/$/, "") + "/index.html";
        const __cb = Math.floor(Date.now()/10000);
        const __ext = fp.split(".").pop();
        let __r;
        if (__ext === "html") {
          const __ar = await fetch("https://api.github.com/repos/zhufenghua313/ylzxxx/contents/" + fp.split("/").map(encodeURIComponent).join("/") + "?ref=main&cb=" + __cb, { headers: { Authorization: `token ${(env.GH_YLZ_TOKEN || env.GH_TV_TOKEN)}`, "User-Agent": "exam-src", "Accept": "application/vnd.github+json" }, cf: { cacheTtl: 0 } }).catch(() => null);
          const __aj = __ar ? await __ar.json().catch(() => null) : null;
          if (__aj && __aj.content) {
            const __bytes = Uint8Array.from(atob(__aj.content.replace(/\s/g, "")), c => c.charCodeAt(0));
            __r = new Response(new TextDecoder("utf-8").decode(__bytes), { status: 200 });
          } else {
            __r = await fetch("https://raw.githubusercontent.com/zhufenghua313/ylzxxx/main/" + fp + "?cb=" + __cb, { cf: { cacheTtl: 0 } });
          }
        } else {
          __r = await fetch("https://raw.githubusercontent.com/zhufenghua313/ylzxxx/main/" + fp + "?cb=" + __cb, { cf: { cacheTtl: 0 } });
        }
        const __ct2 = __ext === "html" ? "text/html; charset=utf-8" : __ext === "mp3" ? "audio/mpeg" : __ext === "jpg" || __ext === "jpeg" ? "image/jpeg" : __ext === "png" ? "image/png" : "application/octet-stream";
        let __out = __r.body;
        if (__ext === "html" && __r.ok) {
          let __html = await __r.text();
          __html = __html.split("欢乐工具站").join("人工智能应用平台");
          __out = __html;
        }
        const __cc = __ext === "html" ? "no-store" : "public, max-age=3600";
        return new Response(__out, { status: __r.status, headers: { "Content-Type": __ct2, "Cache-Control": __cc } });
      }
      if (p === "/wj" || p.startsWith("/wj/")) {
        __u.hostname = "tl.efcc.cc";
        __u.pathname = "/share" + (p === "/wj" ? "" : p.slice(3));
        const __resp = await __fetchInner(new Request(__u, request), env, ctx);
        if ([301,302,303,307,308].includes(__resp.status)) {
          const __loc = __resp.headers.get("Location") || "";
          if (__loc.includes("tl.efcc.cc")) {
            const __lh = new Headers(__resp.headers);
            __lh.set("Location", __loc.split("tl.efcc.cc").join("ylzxxx.efcc.cc"));
            return new Response(null, { status: __resp.status, headers: __lh });
          }
        }
        const __ct = __resp.headers.get("Content-Type") || "";
        if (__ct.includes("text/html")) {
          let __html = await __resp.text();
          __html = __html.split("返回欢乐工具站").join("返回应用平台");
          __html = __html.split("欢乐翻译 · 欢乐工具站").join("WorkBuddy 智能翻译 · 羊里中心小学");
          __html = __html.split("欢乐翻译").join("WorkBuddy 智能翻译");
          __html = __html.split("欢乐工具站").join("人工智能应用平台");
          __html = __html.split("返回工具站").join("返回应用平台");
          __html = __html.split("返回文件分享站主页").join("返回应用平台主页");
          if (__html.includes("</body>") && !__html.includes("作者：羊里中心小学")) __html = __html.replace("</body>", "<div style=\"position:fixed;bottom:0;left:0;right:0;z-index:900;padding:10px 16px;text-align:center;font-size:13px;color:#5F7188;line-height:1.8;background:rgba(245,247,251,.95);border-top:1px solid #dfe6f0;backdrop-filter:blur(4px)\">本工具由羊里中心小学 <b>朱凤华</b> 与教师团队合作制作 · 页面托管于 GitHub 平台存放 · 多种人工智能工具协同构建</div><div style=\"height:64px\"></div>" + "</body>");
          __html = __html.split("tl.efcc.cc/fy").join("ylzxxx.efcc.cc/fy");
          __html = __html.split("tl.efcc.cc/pdf").join("ylzxxx.efcc.cc/pdf");
          __html = __html.split("tl.efcc.cc/webp").join("ylzxxx.efcc.cc/webp");
          __html = __html.split("tl.efcc.cc/sports").join("ylzxxx.efcc.cc/sports");
          __html = __html.split("tl.efcc.cc/share").join("ylzxxx.efcc.cc/wj");
          __html = __html.split("tl.efcc.cc").join("ylzxxx.efcc.cc");
          const __h = new Headers(__resp.headers);
          __h.delete("Content-Length");
          if (ctx && ctx.__revive) {
            __h.append("Set-Cookie", ctx.__revive);
            __h.append("Set-Cookie", "sports_revive2=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
          }
          return new Response(__html, { status: __resp.status, headers: __h });
        }
        if (ctx && ctx.__revive) {
          const __h2 = new Headers(__resp.headers);
          __h2.append("Set-Cookie", ctx.__revive);
          __h2.append("Set-Cookie", "sports_revive2=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
          return new Response(__resp.body, { status: __resp.status, headers: __h2 });
        }
        return __resp;
      }
      __u.hostname = "tl.efcc.cc";
      const __resp = await __fetchInner(new Request(__u, request), env, ctx);
      if ([301,302,303,307,308].includes(__resp.status)) {
        const __loc = __resp.headers.get("Location") || "";
        if (__loc.includes("tl.efcc.cc")) {
          const __lh = new Headers(__resp.headers);
          __lh.set("Location", __loc.split("tl.efcc.cc").join("ylzxxx.efcc.cc"));
          return new Response(null, { status: __resp.status, headers: __lh });
        }
      }
      const __ct = __resp.headers.get("Content-Type") || "";
      if (__ct.includes("text/html")) {
        let __html = await __resp.text();
        __html = __html.split("返回欢乐工具站").join("返回应用平台");
        __html = __html.split("欢乐翻译 · 欢乐工具站").join("WorkBuddy 智能翻译 · 羊里中心小学");
        __html = __html.split("欢乐翻译").join("WorkBuddy 智能翻译");
        __html = __html.split("欢乐工具站").join("人工智能应用平台");
        __html = __html.split("返回工具站").join("返回应用平台");
        __html = __html.split("tl.efcc.cc/fy").join("ylzxxx.efcc.cc/fy");
        if ((p.startsWith("/fy") || p.startsWith("/pdf") || p.startsWith("/webp")) && __html.includes("</body>") && !__html.includes("作者：羊里中心小学")) __html = __html.replace("</body>", "<div style=\"margin-top:44px;padding:20px 16px;text-align:center;font-size:14px;color:#5F7188;line-height:2;background:#f0f4fa;border-top:1px solid #e3e9f2\">本工具由羊里中心小学 <b>朱凤华</b> 与教师团队合作制作 · 页面托管于 GitHub 平台存放 · 多种人工智能工具协同构建</div>" + "</body>");
        __html = __html.split("tl.efcc.cc/pdf").join("ylzxxx.efcc.cc/pdf");
        __html = __html.split("tl.efcc.cc/webp").join("ylzxxx.efcc.cc/webp");
        __html = __html.split("tl.efcc.cc/sports").join("ylzxxx.efcc.cc/sports");
        __html = __html.split("tl.efcc.cc/share").join("ylzxxx.efcc.cc/wj");
        __html = __html.split("tl.efcc.cc").join("ylzxxx.efcc.cc");
        const __h = new Headers(__resp.headers);
        __h.delete("Content-Length");
        if (ctx && ctx.__revive) {
          __h.append("Set-Cookie", ctx.__revive);
          __h.append("Set-Cookie", "sports_revive2=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
        }
        return new Response(__html, { status: __resp.status, headers: __h });
      }
      if (ctx && ctx.__revive) {
        const __h2 = new Headers(__resp.headers);
        __h2.append("Set-Cookie", ctx.__revive);
        __h2.append("Set-Cookie", "sports_revive2=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
        return new Response(__resp.body, { status: __resp.status, headers: __h2 });
      }
      return __resp;
    }
    const resp = await __fetchInner(request, env, ctx);
    /* 【2026-12-25 浏览量统计】tl.efcc.cc 站内工具页注入页脚计数脚本（不含数字，缓存无碍） */
    try {
      const __vct = resp.headers.get("Content-Type") || "";
      if (request.method === "GET" && resp.status === 200 && __vct.includes("text/html")) {
        const __vk = __visitTool(__u.pathname);
        if (__vk && !__u.searchParams.get("__novt")) {
          let __vh = await resp.text();
          if (__vh.includes("</body>") && __vh.indexOf("data-vt") < 0) {
            const __sum = __vk === "home" ? 1 : 0;
            const __vjs = '<script data-vt="' + __vk + '">' + __VISIT_JS + '</script>';
            __vh = __vh.replace("</body>", __vjs + "</body>");
            const __vh2 = new Headers(resp.headers);
            __vh2.delete("Content-Length");
            return new Response(__vh, { status: resp.status, headers: __vh2 });
          }
        }
      }
    } catch (e) {}
    if (ctx && ctx.__revive) {
      const h = new Headers(resp.headers);
      h.append("Set-Cookie", ctx.__revive);
      h.append("Set-Cookie", "sports_revive2=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
    }
    return resp;
  },
};
// ═══ ylzxxx.efcc.cc 羊里中心小学 WorkBuddy 应用平台 ═══
// ═══ AI辅助课件制作 · 课题成果页（ylzxxx.efcc.cc/kejian）═══
async function __kejianPublic(env){
  let __items=null;
  try{
    const __r=await fetch("https://api.github.com/repos/zhufenghua313/ylzxxx/contents/download/ai-kejian?cb="+Math.floor(Date.now()/30000),{headers:{"User-Agent":"ylzxxx-kejian","Accept":"application/vnd.github+json"},cf:{cacheTtl:0}});
    const __j=await __r.json();
    if(Array.isArray(__j)) __items=__j;
  }catch(e){}
  const __files=(__items||[]).filter(x=>x.type==="file"&&x.name!==".gitkeep"&&x.name!=="使用说明.txt").map(x=>`<tr><td>${x.name.toLowerCase().endsWith(".pptx")?"📊":"📝"} ${__kjE(x.name)}</td><td class="sz">${Math.ceil((x.size||0)/1024)} KB</td><td class="op"><a class="dl" href="/download/ai-kejian/${encodeURIComponent(x.name)}">下载</a></td></tr>`).join("")||`<tr><td colspan="3" class="empty">课件整理中，敬请期待</td></tr>`;
  const __html=`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>AI 辅助课件制作 · 羊里中心小学人工智能应用平台</title><style>
  :root{--deep:#14213D;--deep3:#2A4370;--gold:#D9A521;--goldXL:#F2D57E;--bg:#F7F9FC;--card:#FFFFFF;--line:#DFE4EC;--ink:#1A2233;--sub:#5B6577;--tint:#EAF0F8;}
  *{margin:0;padding:0;box-sizing:border-box;}
  body{font-family:"Microsoft YaHei","PingFang SC","Segoe UI",sans-serif;background:var(--bg);color:var(--ink);}
  a{text-decoration:none;color:inherit;}
  nav{background:rgba(255,255,255,.92);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:5;}
  .nav-in{max-width:900px;margin:0 auto;padding:13px 20px;display:flex;align-items:center;justify-content:space-between;}
  .brand{display:flex;align-items:center;gap:10px;color:var(--deep);}
  .brand .lamp{width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);}
  .brand b{font-size:16px;letter-spacing:2px;}
  .back{font-size:13px;color:var(--sub);border:1px solid var(--line);border-radius:999px;padding:6px 16px;}
  .back:hover{color:var(--deep);background:var(--tint);}
  .hero{background:linear-gradient(170deg,#FBFCFE 0%,var(--tint) 70%,#E3EBF6 100%);border-bottom:1px solid var(--line);}
  .hero-in{max-width:900px;margin:0 auto;padding:44px 20px 40px;}
  .kicker{display:inline-block;font-size:12.5px;letter-spacing:4px;color:var(--gold);border:1px solid rgba(217,165,33,.4);padding:5px 16px;border-radius:999px;margin-bottom:18px;background:rgba(217,165,33,.05);}
  .hero h1{font-size:clamp(26px,4.5vw,36px);font-weight:800;letter-spacing:2px;color:var(--deep);}
  .hero p.sub{margin-top:12px;font-size:14.5px;color:var(--sub);line-height:2;max-width:760px;}
  main{max-width:900px;margin:0 auto;padding:36px 20px 30px;}
  .sec-title{display:flex;align-items:center;gap:14px;margin:30px 0 18px;}
  .sec-title::before{content:"";width:5px;height:24px;border-radius:3px;background:linear-gradient(180deg,var(--gold),var(--deep3));}
  .sec-title h2{font-size:19px;letter-spacing:1px;color:var(--deep);}
  .flow{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:14px;}
  .step{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px 18px 16px;position:relative;}
  .step::before{content:"";position:absolute;top:0;left:0;right:0;height:3px;border-radius:12px 12px 0 0;background:linear-gradient(90deg,var(--gold),var(--goldXL),transparent 75%);opacity:.5;}
  .step b{display:flex;align-items:center;gap:8px;font-size:15.5px;color:var(--deep);}
  .step .no{width:24px;height:24px;border-radius:50%;background:linear-gradient(135deg,var(--gold),#C49016);color:#fff;font-size:13px;display:inline-flex;align-items:center;justify-content:center;flex:none;}
  .step p{font-size:13px;color:var(--sub);line-height:1.85;margin-top:8px;}
  .story{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px 26px;font-size:14.5px;line-height:2.1;color:#33415e;}
  .story b{color:var(--deep3);}
  table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;font-size:14.5px;}
  .tblwrap{border-radius:12px;overflow:hidden;border:1px solid var(--line);}
  table{border:none;}
  td{padding:12px 16px;border-bottom:1px solid #eef2f7;}
  tr:last-child td{border-bottom:none;}
  td.sz{color:var(--sub);white-space:nowrap;width:80px;font-size:13px;}
  td.op{width:96px;text-align:right;}
  a.dl{color:#fff;background:linear-gradient(135deg,var(--deep3),var(--deep));padding:6px 14px;border-radius:8px;font-size:13px;letter-spacing:1px;white-space:nowrap;display:inline-block;min-width:56px;text-align:center;}
  a.dl:hover{background:var(--deep);}
  td.empty{text-align:center;color:#8a97ab;padding:26px;}
  .note{font-size:13px;color:#8a97ab;margin-top:12px;line-height:1.9;}
  footer{background:var(--tint);border-top:1px solid var(--line);color:var(--sub);margin-top:30px;text-align:center;padding:24px 20px;font-size:12.5px;letter-spacing:.5px;}
  </style></head><body>
  <nav><div class="nav-in"><a class="brand" href="/"><span class="lamp"></span><b>人工智能应用平台</b></a><a class="back" href="/">← 返回平台首页</a></div></nav>
  <section class="hero"><div class="hero-in">
    <div class="kicker">教师应用成果 · 莱芜区人工智能教育研究课题</div>
    <h1>AI 辅助课件制作</h1>
    <p class="sub">老师们分工合作、借助多种人工智能工具辅助制作课件与学案的实践成果——本页面是课题《人工智能赋能乡村小学教师办公提效的实践研究》的教学应用展示，成果持续更新。</p>
  </div></section>
  <main>
    <div class="sec-title"><h2>我们是怎样用 AI 做课件的</h2></div>
    <div class="story">这里的每一份课件、学案，都是我们老师们<b>合作完成</b>的成果：大家先一起研读教材、写好教学设计，再借助<b>智谱清言、DeepSeek、豆包</b>等人工智能工具按设计生成初稿和素材，然后老师们逐页修改、互相把关——AI 帮忙提效，方向和质量始终由老师把握。<br>以四年级《记录时间学问大》一课为例，我们尝试了<b>"双版课件"</b>：教师主导版与 AI 辅助版各有侧重，对照着取长补短，最后合成课堂实版。</div>
    <div class="flow" style="margin-top:16px">
      <div class="step"><b><span class="no">1</span>教师共研定框架</b><p>老师们集体研课，吃透教材课标，先写好教学设计。</p></div>
      <div class="step"><b><span class="no">2</span>AI 工具出初稿</b><p>智谱清言、DeepSeek、豆包等按设计生成课件、学案和素材。</p></div>
      <div class="step"><b><span class="no">3</span>教师合作细打磨</b><p>逐页核改、互提意见，确保科学准确、贴合课堂学情。</p></div>
    </div>
    <div class="sec-title"><h2>成果下载</h2></div>
    <div class="tblwrap"><table><tr><td style="border:none;color:#5B6577;font-size:13px"><b style="color:#14213D">文件</b></td><td style="border:none;color:#5B6577;font-size:13px" class="sz">大小</td><td style="border:none;color:#5B6577;font-size:13px" class="op"></td></tr>${__files}</table></div>
    <p class="note">· 点击"下载"即取，pptx 可直接在 WPS / PowerPoint 中打开<br>· 新做的课件会陆续更新在这里</p>
  </main>
  <footer>本工具由羊里中心小学 朱凤华 与教师团队合作制作 · WorkBuddy 等多种人工智能工具协同构建<br>人工智能应用平台 · 羊里中心小学 · AI 时代，乡村学校的课堂也能有星辰大海 ✦</footer>
  </body></html>`;
  return new Response(__html,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
}
// ═══ 课件后台管理（ylzxxx.efcc.cc/kejian-admin）═══
const __kjE=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
async function __kjSha(s){const d=new TextEncoder().encode(s);const h=await crypto.subtle.digest("SHA-1",d);return [...new Uint8Array(h)].map(b=>b.toString(16).padStart(2,"0")).join("");}
function __kjB64(buf){const u=new Uint8Array(buf);let s="";const CH=0x8000;for(let i=0;i<u.length;i+=CH){s+=String.fromCharCode.apply(null,u.subarray(i,i+CH));}return btoa(s);}
async function __kjList(env){const r=await fetch("https://api.github.com/repos/zhufenghua313/ylzxxx/contents/download/ai-kejian?cb="+Date.now(),{headers:{Authorization:`token ${env.GH_TV_TOKEN}`,"User-Agent":"kejian-admin"},cf:{cacheTtl:0}});try{const j=await r.json();return Array.isArray(j)?j:null;}catch(e){return null;}}
function __kjLogin(msg){return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>后台登录 · 课件管理</title><style>body{font-family:system-ui,"Microsoft YaHei",sans-serif;background:#f5f7fb;margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;color:#1a2233}.box{background:#fff;border:1px solid #dfe4ec;border-radius:14px;padding:34px 30px;width:330px;text-align:center}h1{font-size:19px;color:#14213d;margin:0 0 6px}p.s{font-size:13px;color:#5b6577;margin:0 0 22px}input{width:100%;padding:11px 12px;border:1px solid #d8e2f0;border-radius:9px;font-size:15px;margin-bottom:14px;box-sizing:border-box}button{width:100%;padding:11px;border:none;border-radius:9px;background:linear-gradient(135deg,#14213d,#2a4370);color:#e8bc4f;font-size:15px;font-weight:600;cursor:pointer}p.m{font-size:13px;color:#c0392b;margin:0 0 14px}</style></head><body><div class="box"><h1>🔐 课件后台</h1><p class="s">AI辅助课件制作 · 文件管理</p>${msg?`<p class="m">${msg}</p>`:""}<form method="post"><input type="hidden" name="act" value="login"><input type="password" name="pw" placeholder="请输入管理密码" required autofocus><button>登 录</button></form></div></body></html>`;}
function __kjPage(items,msg){const rows=(items||[]).filter(x=>x.name!==".gitkeep").map(x=>`<tr><td>${x.type==="dir"?"📁":"📄"} <a href="/download/ai-kejian/${encodeURIComponent(x.name)}" target="_blank">${__kjE(x.name)}</a></td><td class="sz">${x.type==="dir"?"—":Math.ceil((x.size||0)/1024)+" KB"}</td><td class="op"><form method="post" onsubmit="return confirm('确定删除「${__kjE(x.name)}」吗？删除后不可恢复！')"><input type="hidden" name="act" value="del"><input type="hidden" name="name" value="${__kjE(x.name)}"><input type="hidden" name="sha" value="${x.sha||""}"><button class="del">删除</button></form></td></tr>`).join("")||`<tr><td colspan="3" class="empty">（文件夹暂时是空的）</td></tr>`;return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>课件后台 · AI辅助课件制作</title><style>body{font-family:system-ui,"Microsoft YaHei",sans-serif;background:#f5f7fb;margin:0;color:#1a2233}.wrap{max-width:820px;margin:0 auto;padding:30px 18px 50px}h1{font-size:20px;color:#14213d;margin:0 0 4px}p.s{font-size:13px;color:#5b6577;margin:0 0 18px}.msg{font-size:14px;padding:10px 14px;border-radius:9px;margin-bottom:16px;background:#e9f5ee;color:#2e7d4f;border:1px solid #bfe3cc}.msg.err{background:#fdeceb;color:#c0392b;border-color:#f5c6c2}.card{background:#fff;border:1px solid #dfe4ec;border-radius:12px;padding:18px;margin-bottom:18px}table{width:100%;border-collapse:collapse;font-size:14px}td{padding:9px 8px;border-bottom:1px solid #eef2f7}td.sz{color:#5b6577;white-space:nowrap;width:70px}td.op{width:70px;text-align:right}a{color:#1a56db;text-decoration:none}a:hover{text-decoration:underline}button.up{width:100%;padding:11px;border:none;border-radius:9px;background:linear-gradient(135deg,#14213d,#2a4370);color:#e8bc4f;font-size:15px;font-weight:600;cursor:pointer}button.del{padding:4px 10px;border:1px solid #f0c4bf;border-radius:7px;background:#fff;color:#c0392b;font-size:12.5px;cursor:pointer}td.empty{text-align:center;color:#8a97ab;padding:24px}.tip{font-size:12.5px;color:#8a97ab;line-height:1.9;margin-top:14px}</style></head><body><div class="wrap"><h1>📂 课件后台</h1><p class="s">AI辅助课件制作 · download/ai-kejian/ · 前台列表实时同步</p>${msg?`<div class="msg${msg.startsWith("✗")?" err":""}">${msg}</div>`:""}<div class="card"><table>${rows}</table></div><div class="card"><b>上传新文件</b><p class="s" style="margin:8px 0 12px">课件 .pptx / 学案 .docx 等，同名文件会被覆盖更新</p><form method="post" enctype="multipart/form-data"><input type="hidden" name="act" value="up"><input type="file" name="file" required style="font-size:14px;margin-bottom:12px"><button class="up">⬆ 上传到课件文件夹</button></form></div><p class="tip">· 上传后 <a href="/download/ai-kejian/" target="_blank">前台列表页</a> 立即可见<br>· 单文件建议 90MB 以内<br>· 删除操作不可恢复，请谨慎</p></div></body></html>`;}
async function __kjAdmin(request, env){
  const __pwd=(env&&env.SPORTS_PASSWORD)||"";
  const __tok=await __kjSha(__pwd+":kejian-salt");
  const __ck=(request.headers.get("Cookie")||"").match(/kjm=([a-f0-9]{40})/);
  const __auth=!!(__ck&&__ck[1]===__tok&&__pwd);
  const __hdr={"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"};
  if(request.method==="GET"){
    if(__auth){const __it=await __kjList(env);return new Response(__kjPage(__it,""),{headers:__hdr});}
    return new Response(__kjLogin(""),{headers:__hdr});
  }
  const __fd=await request.formData();
  const __act=__fd.get("act")||"";
  const __pw=__fd.get("pw")||"";
  if(__act==="login"){
    if(__pw&&__pw===__pwd){
      const __it=await __kjList(env);
      return new Response(__kjPage(__it,"✓ 登录成功，欢迎回来"),{headers:{...__hdr,"Set-Cookie":`kjm=${__tok}; Path=/kejian-admin; HttpOnly; Max-Age=86400`}});
    }
    return new Response(__kjLogin("✗ 密码不对，再想想"),{headers:__hdr});
  }
  if(!__auth){return new Response(__kjLogin("✗ 登录已过期，请重新登录"),{headers:__hdr});}
  const __api={Authorization:`token ${env.GH_TV_TOKEN}`,"User-Agent":"kejian-admin","Content-Type":"application/json","Accept":"application/vnd.github+json"};
  if(__act==="up"){
    const __f=__fd.get("file");
    if(!__f||!__f.name){return new Response(__kjPage(await __kjList(env),"✗ 没有选文件"),{headers:__hdr});}
    const __b64=__kjB64(await __f.arrayBuffer());
    const __r=await fetch(`https://api.github.com/repos/zhufenghua313/ylzxxx/contents/download/ai-kejian/${encodeURIComponent(__f.name)}`,{method:"PUT",headers:__api,body:JSON.stringify({message:`课件后台上传：${__f.name}`,content:__b64})});
    const __ok=__r.ok;
    return new Response(__kjPage(await __kjList(env),__ok?`✓ 「${__kjE(__f.name)}」上传成功，前台已同步`:`✗ 上传失败（GitHub 返回 ${__r.status}），稍后再试`),{headers:__hdr});
  }
  if(__act==="del"){
    const __n=__fd.get("name")||"";const __sha=__fd.get("sha")||"";
    const __r=await fetch(`https://api.github.com/repos/zhufenghua313/ylzxxx/contents/download/ai-kejian/${encodeURIComponent(__n)}`,{method:"DELETE",headers:__api,body:JSON.stringify({message:`课件后台删除：${__n}`,sha:__sha})});
    return new Response(__kjPage(await __kjList(env),__r.ok?`✓ 「${__kjE(__n)}」已删除`:`✗ 删除失败（GitHub 返回 ${__r.status}）`),{headers:__hdr});
  }
  return new Response(__kjPage(await __kjList(env),""),{headers:__hdr});
}
const WORKBUDDY_HOME = "<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head>\n<meta charset=\"UTF-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n<title>羊里中心小学人工智能应用平台</title>\n<style>\n  :root{\n    --deep:#14213D; --deep2:#1B2A4A; --deep3:#2A4370;\n    --gold:#D9A521; --goldL:#E8BC4F; --goldXL:#F2D57E;\n    --bg:#F7F9FC; --card:#FFFFFF; --line:#DFE4EC;\n    --ink:#1A2233; --sub:#5B6577; --tint:#EAF0F8;\n  }\n  *{margin:0;padding:0;box-sizing:border-box;}\n  body{font-family:\"Microsoft YaHei\",\"PingFang SC\",\"Segoe UI\",sans-serif;background:var(--bg);color:var(--ink);min-height:100vh;}\n  a{text-decoration:none;color:inherit;}\n\n  /* ═══ 顶栏（清淡白底） ═══ */\n  nav{background:rgba(247,249,252,.92);position:sticky;top:0;z-index:5;}\n  .nav-in{max-width:1060px;margin:0 auto;padding:13px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px;}\n  .brand{display:flex;align-items:center;gap:10px;color:var(--deep);}\n  .brand .lamp{width:9px;height:9px;border-radius:50%;background:#E34B4B;box-shadow:0 0 10px 2px rgba(227,75,75,.7);animation:breath 2.6s ease-in-out infinite;}\n  .brand b{font-size:16px;letter-spacing:2px;font-weight:700;}\n  .brand span{font-size:12px;color:var(--gold);letter-spacing:1px;padding-top:2px;}\n  @keyframes breath{0%,100%{opacity:1;}50%{opacity:.3;}}\n  .nav-links{display:flex;gap:4px;}\n  .nav-links a{color:var(--sub);font-size:13px;padding:6px 12px;border-radius:8px;transition:.2s;}\n  .nav-links a:hover{color:var(--deep);background:var(--tint);}\n\n  /* ═══ Hero（清淡版：浅蓝纸感 + 深蓝字 + 金线点缀） ═══ */\n  .hero{position:relative;overflow:hidden;background:linear-gradient(170deg,#FBFCFE 0%,var(--tint) 70%,#E3EBF6 100%);border-bottom:1px solid var(--line);}\n  .hero::before{content:\"\";position:absolute;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle,rgba(217,165,33,.09),transparent 62%);top:-160px;right:-100px;animation:float1 9s ease-in-out infinite;}\n  .hero::after{content:\"\";position:absolute;width:340px;height:340px;border-radius:50%;background:radial-gradient(circle,rgba(42,67,112,.07),transparent 62%);bottom:-140px;left:-90px;animation:float2 11s ease-in-out infinite;}\n  @keyframes float1{0%,100%{transform:translate(0,0);}50%{transform:translate(-24px,20px);}}\n  @keyframes float2{0%,100%{transform:translate(0,0);}50%{transform:translate(22px,-18px);}}\n  .hero-in{position:relative;z-index:2;max-width:900px;margin:0 auto;padding:58px 20px 54px;text-align:center;}\n  .kicker{display:inline-block;font-size:12.5px;letter-spacing:5px;color:var(--gold);border:1px solid rgba(217,165,33,.4);padding:6px 18px;border-radius:999px;margin-bottom:24px;background:rgba(217,165,33,.05);}\n  .hero h1{font-size:clamp(30px,5.6vw,46px);font-weight:800;letter-spacing:3px;line-height:1.25;color:var(--deep);}\n  .hero h1 .gold{color:var(--gold);}\n  .hero .sub{margin-top:16px;font-size:clamp(14px,2.2vw,16px);color:var(--sub);letter-spacing:2px;line-height:1.9;}\n  .hero .intro{margin:24px auto 0;max-width:680px;font-size:14.5px;line-height:2.05;color:#4A5568;text-align:justify;background:rgba(255,255,255,.72);border:1px solid var(--line);border-radius:14px;padding:18px 24px;}\n  .hero .intro b{color:var(--deep3);font-weight:700;}\n\n  /* ═══ 主区 ═══ */\n  main{max-width:1060px;margin:0 auto;padding:40px 20px 26px;}\n  .sec-title{display:flex;align-items:center;gap:14px;margin:34px 0 22px;}\n  .sec-title::before{content:\"\";width:5px;height:24px;border-radius:3px;background:linear-gradient(180deg,var(--gold),var(--deep3));}\n  .sec-title h2{font-size:20px;letter-spacing:1px;color:var(--deep);}\n  .sec-title span{font-size:13px;color:var(--sub);letter-spacing:1px;}\n  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:18px;}\n  .tool{position:relative;display:flex;flex-direction:column;gap:12px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:22px 22px 20px;transition:transform .18s,box-shadow .18s,border-color .18s;}\n  .tool::before{content:\"\";position:absolute;top:0;left:0;right:0;height:3px;background:linear-gradient(90deg,var(--gold),var(--goldXL),transparent 72%);opacity:.4;transition:opacity .2s;}\n  .tool:hover{transform:translateY(-4px);box-shadow:0 12px 32px rgba(20,33,61,.09);border-color:rgba(217,165,33,.45);}\n  .tool:hover::before{opacity:1;}\n  .t-top{display:flex;align-items:center;justify-content:space-between;gap:10px;}\n  .icon-box{width:48px;height:48px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--tint);border:1px solid #D8E2F0;flex:none;}\n  .icon-box svg{width:24px;height:24px;stroke:var(--deep3);fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;}\n  .tool h3{font-size:18px;color:var(--deep);letter-spacing:.5px;display:flex;align-items:center;gap:10px;flex-wrap:wrap;}\n  .tool p{font-size:13.5px;color:var(--sub);line-height:1.85;}\n  .tag{font-size:12px;padding:3px 11px;border-radius:999px;letter-spacing:1px;white-space:nowrap;}\n  .tag.on{color:#2E7D4F;background:#E9F5EE;border:1px solid #BFE3CC;}\n  .tag.building{color:#8a94a6;background:#f0f2f5;border:1px solid #dfe6f0;}\n  .tool.building{cursor:default;filter:grayscale(1);opacity:.68;}\n  .tool.building h3{color:#8a97ab;}\n  .tool.building p{color:#9aa5b5;}\n  .tool.building:hover{transform:none;box-shadow:0 4px 14px rgba(20,33,61,.08);border-color:#e3e9f2;}\n  .tag.build{color:#9A6B00;background:#FBF3DD;border:1px solid #EAD198;}\n  .tag.src{color:#4A6BA8;background:#EDF2FA;border:1px solid #C9D7EC;}\n  .go{margin-top:auto;display:inline-flex;align-items:center;gap:8px;font-size:14px;font-weight:600;color:var(--deep3);letter-spacing:1px;}\n  .go em{font-style:normal;transition:transform .2s;display:inline-block;}\n  .tool:hover .go em{transform:translateX(4px);}\n  .go b{font-size:12.5px;font-weight:600;color:var(--gold);letter-spacing:.5px;}\n\n  /* ═══ 页脚（清淡版） ═══ */\n  footer{background:var(--tint);border-top:1px solid var(--line);color:var(--sub);margin-top:36px;}\n  .foot-in{max-width:1060px;margin:0 auto;padding:28px 20px 26px;text-align:center;}\n  .foot-note{font-size:12.5px;line-height:2;letter-spacing:.5px;}\n  .foot-note b{color:var(--deep);}\n\n  /* ═══ 进场动画 ═══ */\n  .rise{opacity:0;transform:translateY(14px);animation:rise .7s ease forwards;}\n  .rise.d1{animation-delay:.08s;}.rise.d2{animation-delay:.18s;}.rise.d3{animation-delay:.28s;}.rise.d4{animation-delay:.38s;}\n  @keyframes rise{to{opacity:1;transform:none;}}\n</style>\n</head>\n<body>\n<nav>\n  <div class=\"nav-in\">\n    <a class=\"brand\" href=\"/\"><span class=\"lamp\"></span><b>人工智能应用平台</b><span>ylzxxx.efcc.cc</span></a>\n    \n  </div>\n</nav>\n\n<section class=\"hero\">\n  <div class=\"hero-in\">\n    <div class=\"kicker rise\">AI 赋能乡村教育 · 多模型协同</div>\n    <h1 class=\"rise d1\">羊里中心小学 <span class=\"gold\">人工智能</span> 应用平台</h1>\n    <p class=\"sub rise d2\">学习与使用平台 · 分享教师应用成果 · 方便办公备课</p>\n    <p class=\"intro rise d3\">\n      本平台由羊里中心小学教师团队建设，应用了 WorkBuddy、智谱清言、DeepSeek、豆包等多种人工智能工具，\n      并经过老师们大量的修改完善。这里的工具来自<b>老师们的日常应用成果</b>：备课找素材、办公提效、\n      课堂资源一站直达，让人工智能真正走进乡村学校的每一间办公室与每一节课。\n    </p>\n    \n  </div>\n</section>\n\n<main>\n  <div class=\"sec-title\"><h2>办公备课工具</h2><span>本站直达 · 浏览器就地转换，文件不上传服务器</span></div>\n  <div class=\"grid\">\n    <a class=\"tool rise d1\" href=\"/pdf\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M7 3h8l4 4v14H7z\"/><path d=\"M15 3v4h4M9 13h6M9 17h4\"/></svg></div>\n        <span class=\"tag on\">已上线</span>\n      </div>\n      <h3>PDF 转换</h3>\n      <p>图片合成 PDF、PDF 拆图片、PDF 提取 Word/Excel——浏览器就地转换，文件不上传服务器，保密免费。</p>\n      <div class=\"go\">打开 <em>→</em><b>/pdf</b></div>\n    </a>\n    <a class=\"tool rise d2\" href=\"/wj\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M12 3v12m0 0l-4-4m4 4l4-4\"/><path d=\"M4 21h16\"/></svg></div>\n        <span class=\"tag on\">已上线</span>\n      </div>\n      <h3>羊里中心小学文件分享站</h3>\n      <p>教师课件、资料、大文件的校园内分享通道：上传即得提取码，同事与家长凭码自取，到期自动清理。</p>\n      <div class=\"go\">打开 <em>→</em><b>/wj</b></div>\n    </a>\n    <a class=\"tool rise d3\" href=\"/fy\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M4 5h8M8 3v2m4 0c-1 4-4 7-8 8m2-6c1 3 4 6 8 8\"/><path d=\"M14 21l4-9 4 9m-6.5-3h5\"/></svg></div>\n        <span class=\"tag on\">已上线</span>\n      </div>\n      <h3>WorkBuddy 智能翻译</h3>\n      <p>中英日韩等 20 种语言 AI 互译，自动识别语种——备课素材、外文资料随手翻。</p>\n      <div class=\"go\">打开 <em>→</em><b>/fy</b></div>\n    </a>\n    <a class=\"tool rise d1\" href=\"/webp\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><circle cx=\"9\" cy=\"9\" r=\"2\"/><path d=\"M21 15l-5-5-9 9\"/></svg></div>\n        <span class=\"tag on\">已上线</span>\n      </div>\n      <h3>图片转 WebP</h3>\n      <p>PNG/JPG 批量转 WebP，课件配图体积减半，本机转换零上传，附看图软件下载。</p>\n      <div class=\"go\">打开 <em>→</em><b>/webp</b></div>\n    </div>\n  </a>\n\n  <div class=\"sec-title\"><h2>校园教学应用</h2><span>课堂实际在用</span></div>\n  <div class=\"grid\">\n    <a class=\"tool rise d1\" href=\"/sports/\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M4 6h16M4 12h16M4 18h10\"/><path d=\"M17 15l2 2 4-4\"/></svg></div>\n        <span class=\"tag on\">已上线</span>\n      </div>\n      <h3>运动会管理系统</h3>\n      <p>报名、计分、汇总、归档全自动——羊里中心小学专属部署，2027 年春季运动会实战目标。</p>\n      <div class=\"go\">打开 <em>→</em><b>/sports/</b></div>\n    </a>\n    <a class=\"tool rise d3\" href=\"/exam\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M6 2h9l5 5v15H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z\"/><path d=\"M9 13l2 2 4-4M9 8h6\"/></svg></div>\n        <span class=\"tag on\">已上线</span>\n      </div>\n      <h3>活试卷 · 互动订正</h3>\n      <p>三年级 Unit1-3 单元卷搬上大屏：学生作答自动判分，老师讲评点选揭晓、撒彩带、抢答计时，听力录音在线放。</p>\n      <div class=\"go\">打开 <em>→</em><b>/exam</b></div>\n    </a>\n    <a class=\"tool rise d3\" href=\"/so\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"M21 21l-4.3-4.3\"/></svg></div>\n        <span class=\"tag on\">已上线</span>\n      </div>\n      <h3>教学资源搜索</h3>\n      <p>备课一站直达：课件 PPT、教案 doc、成绩表格 excel 全能搜，教习网、学科网、百度文库优质资源直达；另有网盘资源、图片搜索。</p>\n      <div class=\"go\">打开 <em>→</em><b>/so</b></div>\n    </a>\n    <div class=\"tool building d2\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M4 19V5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2z\"/><path d=\"M9 7h6M9 11h6\"/></svg></div>\n        <span class=\"tag building\">待上线</span>\n      </div>\n      <h3>在线教育资源站</h3>\n      <p>课件下载、儿童成长故事、学习编程、科技启智思维等 20 余个教育栏目，学生与家长随时访问。</p>\n      <div class=\"go\">待上线 · 敬请期待</div>\n    </div>\n    <div class=\"tool building d4\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M12 3v12m0 0l-4-4m4 4l4-4\"/><path d=\"M4 21h16\"/></svg></div>\n        <span class=\"tag on\">待上线</span>\n      </div>\n      <h3>信息科技课件与练习</h3>\n      <p>小学信息科技课件、单元练习卷等教学资源，AI 辅助制作，课堂实际使用中。</p>\n      <div class=\"go\">待上线 · 敬请期待</div>\n    </div>\n  </div>\n\n  <div class=\"sec-title\"><h2>教师应用成果</h2><span>老师们用 WorkBuddy 等多种人工智能工具亲手做出来的</span></div>\n  <div class=\"grid\">\n    <a class=\"tool rise d1\" href=\"/kejian/\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"t-top\"><div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"13\" rx=\"2\"/><path d=\"M8 21h8M12 17v4\"/></svg></div><span class=\"tag on\">已上线</span></div>\n      <h3>AI 辅助课件制作</h3>\n      <p>四年级《记录时间学问大》：教师主导 + AI 辅助的双版课件工作流。课件、学案随时下载。</p>\n      <div class=\"go\">进入工具 <em>→</em><b>/kejian</b></div>\n    </a>\n    <div class=\"tool building rise d2\">\n      <div class=\"t-top\"><div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M13 2L3 14h7l-1 8 10-12h-7z\"/></svg></div><span class=\"tag on\">待上线</span></div>\n      <h3>乡村教师 AI 办公工作流</h3>\n      <p>网站、表格、文稿三大场景：AI 让乡村教师日常提效十倍。</p>\n      <div class=\"go\">待上线 · 敬请期待</div>\n    </div>\n    <div class=\"tool building rise d3\">\n      <div class=\"t-top\"><div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M4 4h16v14H4z\"/><path d=\"M4 9h16M9 4v14\"/></svg></div><span class=\"tag on\">待上线</span></div>\n      <h3>AI 辅助教学设计</h3>\n      <p>五年级《奖品数量好计算》：课标四维素养逐条落实的 AI 备课模板。</p>\n      <div class=\"go\">待上线 · 敬请期待</div>\n    </div>\n    <div class=\"tool building rise d1\">\n      <div class=\"t-top\"><div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M6 3h12v18l-3-2-3 2-3-2-3 2z\"/><path d=\"M9 8h6M9 12h6\"/></svg></div><span class=\"tag on\">待上线</span></div>\n      <h3>AI 辅助命题</h3>\n      <p>五年级第二单元练习卷：30 分钟出卷，难度梯度可控，附答案。</p>\n      <div class=\"go\">待上线 · 敬请期待</div>\n    </div>\n    <div class=\"tool building rise d2\">\n      <div class=\"t-top\"><div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M12 3l9 5-9 5-9-5z\"/><path d=\"M3 13l9 5 9-5\"/></svg></div><span class=\"tag on\">待上线</span></div>\n      <h3>AI 辅助教研成果整理</h3>\n      <p>教研组工作报告 + 16 页汇报文稿：一次整理、两种形态输出。</p>\n      <div class=\"go\">待上线 · 敬请期待</div>\n    </div>\n  </div>\n  <div class=\"sec-title\"><h2>课题研究</h2><span>AI 赋能乡村教育</span></div>\n  <div class=\"grid\">\n    <a class=\"tool rise d1\" href=\"/kt/\" target=\"_blank\" rel=\"noopener\">\n      <div class=\"t-top\">\n        <div class=\"icon-box\"><svg viewBox=\"0 0 24 24\"><path d=\"M12 3l9 5-9 5-9-5z\"/><path d=\"M3 13l9 5 9-5\"/><path d=\"M3 18l9 5 9-5\" opacity=\".45\"/></svg></div>\n        <span class=\"tag on\">申报中</span>\n      </div>\n      <h3>区级课题研究专栏</h3>\n      <p>《人工智能赋能乡村小学教师办公提效的实践研究》：课题简介、研究动态、成果展示——本平台正是课题的实践载体与成果网站。</p>\n      <div class=\"go\">进入专栏 <em>→</em><b>/kt/</b></div>\n    </a>\n  </div>\n</main>\n\n<footer>\n  <div class=\"foot-in\">\n    <p class=\"foot-note\"><b>羊里中心小学人工智能应用平台</b><br>\n    AI 时代，乡村学校的课堂也能有星辰大海 ✦</p>\n  </div>\n</footer>\n</body>\n</html>\n";
