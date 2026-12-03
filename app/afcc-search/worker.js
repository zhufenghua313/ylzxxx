--5195f0226dc7a717e50b6a67d4bfcc974f2ce142381b2abd94ee34c960cd
Content-Disposition: form-data; name="worker.js"


// ============================================================
// so.efcc.cc 私人聚合搜索引擎 v4.27（版本号以本行为准；文件名固定 worker-v3.js）
// v4.27：复制按钮统一钉在卡片右上角（绝对定位纵列对齐，标题区自动避让；站长反馈"位置统一更规范"）
// v4.26：每条网盘结果加"复制"按钮（一键复制原始链接；剪贴板 API + execCommand 双保险；事件委托实现，纯 SSR 页面零依赖）
// v4.25：换域 afcc.cc → so.efcc.cc（Worker 层 301 兜底保路径+参数；DNS 占位 192.0.2.1 橙云 + zone route so.efcc.cc/*；so.efcc.cc 与 afcc.cc 双 route 并存）
// v4.24：正常结果页去除各源统计（排障诊断保留在空结果页与/debug）· v4.23：图片一次进货+本地分页· v4.22：图片翻页修复· v4.20：网盘列表分页（每页 40 条+翻页条）+ pan 结果 Cache API 缓存 10 分钟（PanSou 单搜 10-25s，翻页零重搜）
// v4.19：站长拍板砍页签——只留强项（网盘+图片），首页默认网盘；旧链接 cat=web 等自动兜底到网盘；被砍页签的调度代码保留（将来可随时恢复）
// v4.18：网盘页签接 PanSou 主货源（站长新加坡腾讯云自建 Pansou 实例+JWT 认证+token 缓存，
//        实测"三国演义"391 条=夸克199/阿里82/磁力33/百度31/迅雷19/115 9/UC 6，比 DDG+Bing 聚合多 20 倍）
// v2.0 基础上新增：百度式类别页签（站长终版顺序：全部-网页-图片-文库-视频-百科-知道-软件-网盘-课件-资讯）
// v4.17：①同文去重加"同域"前置——v4.15 跨域互判前缀实锤误杀（影视站模板标题"三国演义电视剧全集在线观看-XX"
//        前40字高度相似，网页页签28条原始结果杀剩6条=站长截图铁证）；同文本意只管同域重复（维基尾巴版）
//        ②滑窗放宽从 TG 推广到网盘路——Bing 网盘"三国演义 网盘资源"返回 10 条标题不合四字连排全灭（站长截图：10→0）
//        ③?debug=1 被过滤名单透明化——每条被杀结果+杀因逐条渲染，诊断不再抓瞎
// 新货源：Bing 网页 · arXiv 论文 API · 维基百科 API · 百度百科开放词条卡 API
// —— 依旧零服务器、零月租，全部跑在 CF 免费额度内
//
// 【版本史】
// v4.16：网盘找回量（站长实测"三国演义"TG进21条只剩3条）——TG 路改两字滑窗任一命中
//        （"三国(1994)""94版三国"放行，无交集垃圾仍拦）；pan 页签加 Bing 网盘路
// v4.15：内容量扩充（站长 10-11 实测"网页10条太少/图片可以更多/要有下一页"）——
//        ①DDG lite 全页签翻页（每源 2 页，s=10 偏移）②同文去重（标题归一化，消灭维基重复条目）
//        ③图片页签 page 翻页（i.js s 偏移），网格底部"上一页/下一页"按钮
// v4.14：相关性过滤多词 AND 修复——"计算机 课件"原要求五字连排，正经课件标题
//        （"计算机网络基础课件"）被误杀清零；改为多词各现即可，单词仍连排
// v4.13：分类特色落地（站长 10-11 拍板"咱们的特色在分类"）——①全站结果带文件类型徽章
//        （📊PPT 📝Word 📑PDF 📈Excel）②文库/课件页签按文件类型分组渲染，先看类型再点条目
// v4.12：百科页签改 site:baike.baidu.com / site:baike.sogou.com 定向——短语查询返回的
//        百科导航页（标题不含查询词）全被字面过滤清零，site: 直接命中词条页
// v4.11：①修引号bug——v4.9.3 把整条查询包进引号（"鸭嘴兽 filetype:pdf"成了整短语），
//         7个页签全灭的真凶；现在只给关键词加引号（"鸭嘴兽" filetype:pdf）②TG豁免收紧：
//         t.me 站内搜索常回无关消息（实测"鸭嘴兽"出"哲学入门课"还登顶），TG不再免检，
//         标题必须含完整查询词 ③0结果页显示各源计数+预算余量（诊断不再抓瞎）④网盘页签加DDG兜底路
// v3.1：超时砍半+搜索框记住页签+资讯RSS接线
// v3.2：cn.bing.com 域（实测对 CF 出空壳页，弃）
// v3.3：www.bing.com 国际版+BING_HEADERS 完整浏览器头
// v3.4：①解析宽容化：结果块内先找 h2（h2 与链接之间允许夹标签，兼容国际版结构），
//         失配退化到块内第一个外链——cn 版/国际版两种结构通吃
//       ②searchBing 去掉 mkt 参数（100% 复刻体检验证姿势）
//       ③Bing 请求排队间隔 250ms（防"全部"页签 13 连发触发限流）
//       ④/debug 增加 G·searchBing 单发实测探针（生产函数直测，一锤定音）
//       ⑤图片类两路网页搜图集（BingImages 图片页对 CF 无卡片，停用留档）
// v4.2：①图片搜索换 images/async AJAX 端点（主站图片页对 CF 是 JS 壳，async 直吐 iusc 卡片，cn 本机实测 12 张）②百科类移除维基（国内死局，站长判定），加搜狗百科兜底
// v4.4：缩略图两级备胎（Bing缩略失败→换murl原图→整卡隐藏，消灭半透明残影）
// v4.5：图片两批合并（first=0/50 各50张，按murl去重，上限60）+ 网格放宽 1000px
// v4.6：行式比例布局复刻 Bing——解析 iusc style 里的 width/height（Bing 按原图比例算好），
//       卡片内联尺寸渲染 + flex-wrap 行式排列，标题改浮层（不挤压图片空间）
// v4.9.1：DDG 图片两页翻倍（s=0/s=100 各约 100 张，去重后 ~200 张）
// v4.9.2：全类主次对调——DDG lite 为主力（中文相关性实测优于 www.bing 美国节点），Bing 降为补充
// v4.9.3：DDG lite 查询加引号精确短语（滤 JMS 等站群 SEO 垃圾）+ Bing 网页第二页（数量 9→18）
// v4.9.4：相关性过滤——标题摘要不含查询词的结果丢弃（TG/图片网格豁免）；全部页签移除维基
// v4.10：请求预算保护（DDG/Bing 各 25 次/小时，超限不出网）——防止调试/滥用烧穿引擎窗口
// v3.6：①新增 DDG lite 解析器——此前 lite 端点 200 且 22KB 正常页，但计数器
//         数的是 result__a（lite 版无此类）= 计数器数错了对象，非无货！
//         lite 结构：结果链接为 <a href="//duckduckgo.com/l/?uddg=编码URL">标题</a>
//       ②网页类接入双引擎：Bing + DDG lite（Bing 挂了 lite 顶上）
//       ③/debug 增加 H·DDG lite 原始样本探针（取证真实结构）
// v3.7：①"全部"页签低请求化：Bing 13 连发必触限流 → 只保留 1 路 Bing（其余货源在分类页签）
//       ②searchBing/searchDDGLite 接入 Cache API（Bing 缓存 30 分钟、DDG 10 分钟，
//         同词重复搜索零出网——绕开限流窗口的关键）③解析抽出 parseBing/parseDDGLite
// 【封锁档案 2026-10-10】DDG=202 人机验证（同 IP 连发 2-3 次即触发）；
//   cn.bing.com=15KB 空壳页；www.bing.com 国际版=活路（b_algo:9）；
//   Bing 对 CF IP 限流窗口极窄：13 连发全灭、单发可用；Openverse 图床境外（弃用）
// ============================================================

// ---- TG 资源频道配置（网盘类，可增删）----
const TG_CHANNELS = [
  "muicbca",        // 阿里云盘资源
  "alypzy",         // 阿里云盘资源
  "shareAliyun",    // 阿里云盘分享
  "kuakeyun",       // 夸克资源
  "Quark_Share",    // 夸克分享
  "quabake",        // 夸克网盘
  "dianyingshare",  // 电影分享
  "ydypzy",         // 云盘影视资源
  "bdpan",          // 百度网盘
  "ziyuanxiaozu",   // 资源小组
];

// ---- 网盘类型识别表（域名 → 显示名）----
const DISKS = [
  ["夸克", /pan\.quark\.cn|quark\.cn\/s\//i],
  ["阿里", /alipan\.com|aliyundrive\.com|alipansou\.com/i],
  ["百度", /pan\.baidu\.com/i],
  ["123盘", /123pan\.[a-z]+|123685\.com|123865\.com|123912\.com/i],
  ["UC", /drive\.uc\.cn/i],
  ["天翼", /cloud\.189\.cn/i],
  ["迅雷", /pan\.xunlei\.com/i],
  ["移动", /caiyun\.139\.com/i],
];

// ---- 黑名单词 ----
const BLOCK_WORDS = ["广告", "推广", "彩票", "赌博", "招代理"];

// ---- 提取码正则 ----
const PWD_RE = /(?:提取码|访问码|密码|pwd)\s*[:：]?\s*([a-zA-Z0-9]{4,8})/i;

// ---- 类别页签定义（顺序按站长拍板 2026-10-10 终版：全部-网页-图片-文库-视频-百科-知道-软件-网盘-课件-资讯）----
// v4.19：站长拍板只保留强项——网盘（PanSou 主货源）+ 图片；其余页签搜到的资源太少砍掉
const CATEGORIES = [
  ["pan", "网盘"], ["img", "图片"],
];

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36";

// Bing 专用完整浏览器头（v3.1：国际版要求更严，Referer 必须同域）
const BING_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
  "Referer": "https://www.bing.com/",
  "Upgrade-Insecure-Requests": "1",
  "sec-ch-ua": '"Not_A Brand";v="8", "Chromium";v="126"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Windows"',
};

function esc(s) {
  return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function decode(s) {
  return String(s || "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
}

function stripTags(s) {
  return decode(String(s || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ").trim();
}

// ============ 源一：TG 频道网盘搜索（v2.0 原样） ============
async function searchTGChannel(ch, kw, rounds = 2) {
  // v4.16：t.me/s/{ch}?q= 的搜索参数实测不生效（返回最新消息流——鸭嘴兽出"哲学课"实锤），
  // 所谓"搜索"其实是频道最新消息的本地匹配。单页 ~20 条命中率低（"三国演义"10频道仅3条命中）。
  // 改用 before={最早消息ID} 往回挖 rounds 页历史，消息量翻倍、命中率随之翻倍；t.me 对 CF 不设防不占预算
  let before = "";
  const all = [];
  for (let r = 0; r < rounds; r++) {
    const url = `https://t.me/s/${encodeURIComponent(ch)}?q=${encodeURIComponent(kw)}${before ? `&before=${before}` : ""}`;
    let html = "";
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" },
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) break;
      html = await res.text();
    } catch (e) { break; }

    const got = parseTGMessages(html);
    all.push(...got);
    // 提取本页最早消息 ID，翻下一页；无更早消息即止
    const ids = [...html.matchAll(/data-post="[^"]+\/(\d+)"/g)].map((x) => +x[1]);
    if (!ids.length) break;
    const minId = Math.min(...ids);
    if (before && minId >= Number(before)) break;
    before = String(minId);
  }
  return all;
}

// TG 频道消息解析（v4.16 从 searchTGChannel 抽出复用）
function parseTGMessages(html) {
  const MSG_RE = /class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>[\s\S]{0,2500}?<time datetime="([^"]+)"/g;
  const out = [];
  let m;
  while ((m = MSG_RE.exec(html)) !== null) {
    const rawText = decode(m[1]);
    const ts = Date.parse(m[2].replace(/\+00:00$/, "Z")) || 0;

    const linkRe = /href="([^"]+)"/g;
    let lm;
    const items = [];
    while ((lm = linkRe.exec(m[1])) !== null) {
      const href = decode(lm[1]);
      for (const [name, re] of DISKS) {
        if (re.test(href)) { items.push({ url: href.split("?")[0], disk: name }); break; }
      }
    }
    if (!items.length) continue;

    const lines = rawText.split(/<br\s*\/?>|\n/).map(l => stripTags(l)).filter(l => l.length >= 4);
    const title = (lines[0] || stripTags(rawText)).slice(0, 80);
    const pwd = (stripTags(rawText).match(PWD_RE) || [])[1] || "";

    for (const it of items) {
      out.push({
        title: title,
        url: it.url,
        source: `TG·${ch}`,
        extra: [it.disk, pwd ? "码 " + pwd : "", ts ? new Date(ts).toISOString().slice(0, 10) : ""].filter(Boolean).join(" · "),
        ts: ts,
        weight: 9,
      });
    }
  }
  return out;
}

async function searchAllChannels(kw) {
  const jobs = TG_CHANNELS.map((ch) => searchTGChannel(ch, kw).catch(() => []));
  const settled = await Promise.all(jobs);
  return settled.flat();
}

// ============ 源二：DuckDuckGo 网页搜索（HTML 版，专为无 JS 抓取设计） ============
// 可传增强查询词（如 "kw filetype:pdf" / "kw 课件 filetype:ppt"）
async function searchDDG(query, tag, weight) {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return [];
  const html = await res.text();

  // 标题+链接列表 与 摘要列表（DDG 按序输出，按索引配对）
  const titles = [...html.matchAll(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
  const snips = [...html.matchAll(/<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g)];

  return titles.slice(0, 15).map((m, i) => {
    let href = decode(m[1]);
    // DDG 跳转链接 → 解出真实地址
    if (href.startsWith("//duckduckgo.com/l/") || href.includes("duckduckgo.com/l/")) {
      try {
        const u = new URL(href.startsWith("//") ? "https:" + href : href);
        href = decodeURIComponent(u.searchParams.get("uddg") || href);
      } catch (e) { /* 保底用原 href */ }
    }
    return {
      title: stripTags(m[2]).slice(0, 90),
      url: href,
      source: tag,
      extra: snips[i] ? stripTags(snips[i][1]).slice(0, 110) : "",
      ts: 0,
      weight: weight || 6,
    };
  }).filter(r => /^https?:\/\//.test(r.url));
}

// ============ 源三：arXiv 论文 API（免费无 key，开放获取论文） ============
async function searchArxiv(kw) {
  const res = await fetch(
    `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(kw)}&max_results=15&sortBy=submittedDate&sortOrder=descending`,
    { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(5000) }
  );
  if (!res.ok) return [];
  const xml = await res.text();

  const out = [];
  const re = /<entry>([\s\S]*?)<\/entry>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const title = stripTags((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1]).replace(/\s+/g, " ").slice(0, 100);
    const id = stripTags((m[1].match(/<id>([\s\S]*?)<\/id>/) || [])[1]);
    const pub = stripTags((m[1].match(/<published>([\s\S]*?)<\/published>/) || [])[1]);
    const authors = [...m[1].matchAll(/<name>([\s\S]*?)<\/name>/g)].map(a => stripTags(a[1]));
    if (!title || !id) continue;
    out.push({
      title,
      url: id,
      source: "arXiv",
      extra: [authors.length ? authors[0] + (authors.length > 1 ? " 等" : "") : "", pub.slice(0, 10)].filter(Boolean).join(" · "),
      ts: Date.parse(pub) || 0,
      weight: 7,
    });
  }
  return out;
}

// ============ 源四：Openverse 图库 API（免费无 key，全球开放版权图片） ============
async function searchOpenverse(kw) {
  const res = await fetch(
    `https://api.openverse.org/v1/images/?q=${encodeURIComponent(kw)}&page_size=20`,
    { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(4000) } // 图库接口慢，限 4 秒
  );
  if (!res.ok) return [];
  const data = await res.json();
  return (data.results || []).map(x => ({
    title: String(x.title || "图片").slice(0, 80),
    url: x.foreign_landing_url || x.url,
    thumb: x.url || "",
    source: "开放图库",
    extra: [x.license ? "CC·" + x.license : "", x.width && x.height ? `${x.width}×${x.height}` : ""].filter(Boolean).join(" · "),
    ts: 0,
    weight: 6,
  })).filter(r => r.url && /^https?:\/\//.test(r.url));
}

// ============ 源：Bing 网页搜索 ============
// 2026-10-10 多姿势实测定案：cn.bing.com 对 CF 机房 IP 出空壳页（15KB 无结果块）；
// **www.bing.com 国际版 + 完整浏览器头 = 真实结果**（b_algo:9 验证）。DDG 全线弹人机验证，弃用。

// 请求预算保护（v4.10）：DDG/Bing 各 25 次/小时——超了直接返回空不出网。
// 今天的教训：全天调试+使用烧穿两大引擎窗口，导致晚间全 0。限额保护避免"越试封锁越长"。
const _BUDGET_LIMIT = 25;
const _budget = { ddg: { n: 0, h: -1 }, bing: { n: 0, h: -1 } };
function budgetLeft(engine) {
  const h = Math.floor(Date.now() / 3600000);
  const b = _budget[engine];
  if (b.h !== h) { b.h = h; b.n = 0; }
  return _BUDGET_LIMIT - b.n;
}
function budgetSpend(engine) {
  const h = Math.floor(Date.now() / 3600000);
  const b = _budget[engine];
  if (b.h !== h) { b.h = h; b.n = 0; }
  b.n += 1;
}

// Bing 请求闸门：所有 Bing 请求串行排队、间隔 250ms（防并发突发触发限流）
let _bingLastAt = 0;
async function bingGate() {
  const gap = 250;
  const now = Date.now();
  const wait = Math.max(0, _bingLastAt + gap - now);
  _bingLastAt = now + wait;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

async function searchBing(query, tag, weight, first = 1) {
  // v4.0：加回 mkt=zh-CN——12:20 诊断实锤：www.bing.com 无 mkt 时（英文市场）解析 0，
  // 带 mkt 的 B 路 100KB 中文结果页 b_algo:10 稳定。以验证姿势为准，一字不差。
  // v4.9.3：加 first 参数支持第二页（count=15 时 first=16 取 16-30 条）
  const target = `https://www.bing.com/search?q=${encodeURIComponent(query)}&mkt=zh-CN&count=15&first=${first}`;
  const cacheKey = `https://bing-cache.v40/${encodeURIComponent(query)}|p${first}`;
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) return parseBing(await hit.text(), tag, weight);
  } catch (e) { /* workers.dev 域无 Cache API，忽略 */ }
  if (budgetLeft("bing") <= 0) return []; // 本小时预算耗尽，保护引擎窗口
  await bingGate();
  const res = await fetch(target, { headers: BING_HEADERS, signal: AbortSignal.timeout(9000) });
  budgetSpend("bing");
  if (!res.ok) return [];
  const html = await res.text();
  const parsed = parseBing(html, tag, weight);
  try {
    if (parsed.length > 0) {
      await caches.default.put(cacheKey, new Response(html, { headers: { "Cache-Control": "public, max-age=1800" } }));
    } else {
      await caches.default.delete(cacheKey); // 清掉可能的历史毒缓存
    }
  } catch (e) { /* 缓存失败不影响结果 */ }
  return parsed;
}

// Bing 网页解析（宽容化：h2 内夹标签也能命中；失配退化块内第一个外链）
function parseBing(html, tag, weight) {
  const out = [];
  const blocks = html.split('<li class="b_algo');
  for (let i = 1; i < blocks.length && out.length < 15; i++) {
    const b = blocks[i];
    const h2M = b.match(/<h2[^>]*>([\s\S]*?)<\/h2>/);
    let url = "", title = "";
    if (h2M) {
      const hrefM = h2M[1].match(/href="(https?:\/\/[^"]+)"/);
      if (hrefM) {
        url = hrefM[1];
        title = stripTags(decode(h2M[1])).replace(/\s+/g, " ");
      }
    }
    if (!url) {
      const anyA = b.match(/<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      if (!anyA) continue;
      url = anyA[1];
      title = stripTags(decode(anyA[2]));
    }
    if (/bing\.com\/ck\//.test(url)) continue; // 广告跳转链，弃
    if (!title) title = stripTags(decode(b)).slice(0, 60);
    const pM = b.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    let domain = "";
    try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch (e) {}
    // 块内缩略图（排除 Bing 静态资源 /rp/ 图标）
    const tM = b.match(/<img[^>]+src="(https?:\/\/[^"]+)"/);
    const thumb = tM && !/\/rp\//.test(tM[1]) ? tM[1] : "";
    out.push({
      title: title.slice(0, 90),
      url,
      source: tag,
      extra: pM ? stripTags(decode(pM[1])).replace(/\s+/g, " ").slice(0, 100) : "",
      domain,
      thumb,
      ts: 0,
      weight,
    });
  }
  return out;
}

// ---- Bing 图片搜索 v2（v4.1：www 国际版 + iusc 卡片 m JSON 三件套）----
// 卡片结构（10-12 本机抓样）：m JSON 含 murl(原图)/purl(落地页)/turl(Bing缩略图,th?id型无签名)/t(标题)/desc
// 体验：缩略图网格（turl 即时渲染）→ 点开 = murl 高清原图新窗口（百度图片式）
// v4.12 百科词条卡：百度百科官方开放摘要 API（小程序生态公开接口）。
// 背景：CF 美国节点下 Bing/DDG 对"中文词+site:中文站"全跑偏（探针实锤 10 条 Yandex 推广），
// 权威词条卡一步到位，标题天然含查询词（字面过滤必过）。
async function searchBaikeAPI(kw) {
  const enc = encodeURIComponent(kw);
  const target = `https://baike.baidu.com/api/openapi/BaikeLemmaCardApi?scope=103&format=json&appid=379020&bk_key=${enc}&bk_length=600`;
  const cacheKey = `https://baike-cache.v412/${enc}`;
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) return [await hit.json()];
  } catch (e) { /* workers.dev 域无 Cache API，忽略 */ }
  try {
    const r = await fetch(target, { headers: { "User-Agent": UA, "Accept": "application/json" }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return [];
    const d = await r.json();
    if (!d || !d.title) return [];
    const item = {
      title: `${d.title}（百度百科）`,
      url: String(d.url || `https://baike.baidu.com/item/${enc}`).replace(/^http:/, "https:"),
      extra: String(d.desc || d.abstract || "").slice(0, 120),
      src: "百度百科", weight: 9,
    };
    const resp = new Response(JSON.stringify(item), { headers: { "Content-Type": "application/json" } });
    await caches.default.put(cacheKey, resp.clone()).catch(() => {});
    return [item];
  } catch (e) { return []; }
}

async function searchBingImages(kw) {
  // v4.5：拉两批（各50张）合并去重，总量翻倍；宽网格见 CSS
  const enc = encodeURIComponent(kw);
  const cacheKey = `https://bing-img-cache.v45/${enc}`;
  const targets = [
    `https://www.bing.com/images/async?q=${enc}&first=0&count=50&mkt=zh-CN`,
    `https://www.bing.com/images/async?q=${enc}&first=50&count=50&mkt=zh-CN`,
  ];
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) return parseBingImages(await hit.text());
  } catch (e) { /* workers.dev 域无 Cache API，忽略 */ }
  const htmls = [];
  for (const t of targets) {
    await bingGate();
    try {
      const res = await fetch(t, { headers: BING_HEADERS, signal: AbortSignal.timeout(9000) });
      if (res.ok) htmls.push(await res.text());
    } catch (e) { /* 单批失败不影响另一批 */ }
  }
  const parsed = parseBingImages(htmls.join(""));
  try {
    if (parsed.length > 0) {
      await caches.default.put(cacheKey, new Response(htmls.join("\n"), { headers: { "Cache-Control": "public, max-age=1800" } }));
    } else {
      await caches.default.delete(cacheKey);
    }
  } catch (e) { /* 缓存失败不影响结果 */ }
  return parsed;
}

// iusc 卡片解析：m JSON → 网格卡片数据（thumb=turl 缩略图，url=murl 高清原图）
function parseBingImages(html) {
  const out = [];
  const seen = new Set();
  // 抓 iusc 开标签整段（style 可选），再从标签内提取 m JSON 与宽高
  const tagRe = /<a[^>]*class="iusc"[^>]*>/g;
  let t;
  while ((t = tagRe.exec(html)) && out.length < 60) {
    try {
      const tag = t[0];
      const mM = tag.match(/\sm="([^"]+)"/);
      if (!mM) continue;
      const meta = JSON.parse(decode(mM[1]));
      if (!meta.murl || !/^https?:\/\//.test(meta.murl)) continue;
      if (seen.has(meta.murl)) continue; // 两批合并去重
      seen.add(meta.murl);
      // style 里的宽高 = Bing 按原图比例算好的展示尺寸（行式布局直接照搬）；缺省 245×190
      const styleM = tag.match(/style="([^"]*)"/);
      const wM = styleM ? (styleM[1].match(/width:\s*(\d+)px/) || []) : [];
      const hM = styleM ? (styleM[1].match(/height:\s*(\d+)px/) || []) : [];
      out.push({
        title: String(meta.t || "图片").slice(0, 70),
        url: meta.murl,                    // 点开 = 高清原图
        thumb: meta.turl || "",            // 网格里的小图
        w: wM[1] ? +wM[1] : 245,           // 原始宽高比兜底
        h: hM[1] ? +hM[1] : 190,
        grid: true,                        // 图片网格专用标记
        source: "图片",
        extra: meta.purl ? String(meta.purl).replace(/^https?:\/\/([^/]+).*$/, "$1") : "",
        ts: 0,
        weight: 7,
      });
    } catch (e) { /* 单条 JSON 解析失败，跳过 */ }
  }
  return out;
}

// ---- DDG lite 端点解析（v3.6 新增）----
// html.duckduckgo 被封（202 人机验证），但 lite.duckduckgo 实测 200 + 22KB 正常页——
// 之前报"0 结果"是计数器数错了对象（result__a 在 lite 版不存在）。lite 真实结构：
// 结果链接 = <a rel="nofollow" href="//duckduckgo.com/l/?uddg=URL编码目标&rut=...">标题</a>
// v4.11 引号构建器：只给关键词加引号，附加词（filetype:/site:/百度百科）留在外面。
// v4.9.3 的教训：phrase = `"${kw}"` 把整条查询包死——"鸭嘴兽 filetype:pdf" 成了整短语，7 个页签全灭。
function buildDDGQuery(q) {
  const parts = String(q || "").trim().split(/\s+/);
  if (parts.length <= 1) return `"${parts[0] || ""}"`;
  return `"${parts[0]}" ` + parts.slice(1).join(" ");
}

async function searchDDGLite(kw, tag, weight, page = 1) {
  // v4.9.3：查询加引号精确短语——实测 DDG 中文索引被 JMS 等站群 SEO 污染，
  // 裸词"鸭嘴兽"后半段混入 Just My Socks 机场推广页；引号短语直接滤掉不含关键词的垃圾
  // v4.11：引号只包关键词本体（buildDDGQuery），修复带操作符查询全灭的 bug
  // v4.15：page 参数翻页（lite 端点 s=每页10条偏移），每源拉 2 页进货量翻倍（站长 10-11 反馈"内容太少"）
  const phrase = buildDDGQuery(kw);
  const cacheKey = `https://ddg-cache.v49/${encodeURIComponent(phrase)}|p${page}`;
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) return parseDDGLite(await hit.text(), tag, weight);
  } catch (e) { /* workers.dev 域无 Cache API，忽略 */ }
  if (budgetLeft("ddg") <= 0) return []; // 本小时预算耗尽
  const sOff = 10 * (page - 1);
  const res = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(phrase)}&s=${sOff}`, { headers: BING_HEADERS, signal: AbortSignal.timeout(9000) });
  budgetSpend("ddg");
  if (!res.ok) return [];
  const html = await res.text();
  const parsed = parseDDGLite(html, tag, weight);
  try {
    if (parsed.length > 0) {
      await caches.default.put(cacheKey, new Response(html, { headers: { "Cache-Control": "public, max-age=600" } }));
    } else {
      await caches.default.delete(cacheKey);
    }
  } catch (e) { /* 缓存失败不影响结果 */ }
  return parsed;
}

// DDG lite 解析：uddg 跳转链接解码
function parseDDGLite(html, tag, weight) {
  const out = [];
  const re = /<a[^>]*href="\/\/duckduckgo\.com\/l\/\?uddg=([^"&]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) && out.length < 15) {
    let url = "";
    try { url = decodeURIComponent(m[1]); } catch (e) { continue; }
    if (!/^https?:\/\//.test(url)) continue;
    const title = stripTags(decode(m[2])).replace(/\s+/g, " ").slice(0, 90);
    if (!title) continue;
    let domain = "";
    try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch (e) {}
    out.push({ title, url, source: tag, extra: "", domain, ts: 0, weight });
  }
  return out;
}

let IMG_META = null; // v4.23：本请求图片库存元信息 {pages,total,end,pg}（searchDDGImages 置位，renderPage 读）
// ---- DDG 图片搜索 v4.7（vqd 两步式 + i.js JSON：原图/缩略/宽高全有）----
// 2026-10-10 J 探针实测：duckduckgo.com 主域对 CF 不设防（vqd 4-19945412...）、
// i.js 返回 98 条图片 JSON。首图 alicdn（国内图床）。Bing 图片三路全灭后的正式替代。
async function searchDDGImages(kw, page = 1) {
  // v4.23：一次进货制——首搜并行拉满 DDG 库存（最多 5 批×98 张≈490 张）存词级缓存，
  // 本地按每页 200 张切片，翻页零预算；翻页条显示「第 X / Y 页 · 共 N 张」（站长 10-14 需求）
  const enc = encodeURIComponent(kw);
  const cacheKey = `https://ddg-img-lib.v51/${enc}`;
  let items = [], end = false;
  try {
    const hit = await caches.default.match(cacheKey);
    if (hit) {
      const o = await hit.json().catch(() => null);
      if (o && Array.isArray(o.items)) { items = o.items; end = !!o.end; }
    }
  } catch (e) { /* workers.dev 域无 Cache API，忽略 */ }
  if (!items.length) {
    if (budgetLeft("ddg") < 2) { IMG_META = { pages: 0, total: 0, end: false, pg: page }; return []; }
    await bingGate();
    const r1 = await fetch(`https://duckduckgo.com/?q=${enc}&iax=1&ia=images`, { headers: BING_HEADERS, signal: AbortSignal.timeout(9000) });
    budgetSpend("ddg");
    if (!r1.ok) { IMG_META = { pages: 0, total: 0, end: true, pg: page }; return []; }
    const t1 = await r1.text();
    const vqdM = t1.match(/vqd="([\d-]+)"/) || t1.match(/vqd=([\d-]+)&/);
    if (!vqdM) { IMG_META = { pages: 0, total: 0, end: true, pg: page }; return []; }
    const vqd = vqdM[1];
    // 并行拉 5 批（s=0..400），批 <80 张视为见底提前收工
    const BATCHES = [0, 100, 200, 300, 400];
    const raws = [];
    const rs = await Promise.all(BATCHES.map((s) =>
      fetch(`https://duckduckgo.com/i.js?l=zh-cn&o=json&q=${enc}&vqd=${vqd}&s=${s}&f=,,,&p=1`,
            { headers: { ...BING_HEADERS, Referer: "https://duckduckgo.com/" }, signal: AbortSignal.timeout(9000) })
        .then((r) => { budgetSpend("ddg"); return r.ok ? r.text() : ""; })
        .catch(() => "")
    ));
    let empties = 0;
    for (const s of BATCHES) {
      const t = rs[s / 100] || "";
      if (!t) { empties++; continue; }
      let arr = [];
      try { arr = JSON.parse(t).results || []; } catch (e) {}
      raws.push(...arr);
      if (arr.length < 80) { end = true; break; }
    }
    if (empties === BATCHES.length) end = true;
    items = raws;
    try {
      if (items.length > 0) {
        await caches.default.put(cacheKey, new Response(JSON.stringify({ items, end }), { headers: { "Cache-Control": "public, max-age=1800" } }));
      }
    } catch (e) { /* 缓存失败不影响结果 */ }
  }
  const PER = 200;
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / PER));
  const pg = Math.min(Math.max(1, page), pages);
  const slice = parseDDGItemsArray(items.slice((pg - 1) * PER, pg * PER));
  IMG_META = { pages, total, end, pg };
  return slice;
}

// DDG 图片 JSON 解析：image(原图)/thumbnail(缩略)/width/height/title/url(来源页)
function parseDDGImages(t2) {
  let results = [];
  try { results = (JSON.parse(t2).results || []); } catch (e) { return []; }
  return parseDDGItemsArray(results);
}
function parseDDGItemsArray(results) {
  return results.map(x => ({
    title: String(x.title || "图片").slice(0, 70),
    url: x.image,                         // 点开 = 高清原图
    thumb: x.thumbnail || x.image || "",  // 网格缩略图
    w: +x.width || 0,
    h: +x.height || 0,
    grid: true,
    source: "图片",
    extra: x.url ? String(x.url).replace(/^https?:\/\/([^/]+).*$/, "$1") : "",
    ts: 0,
    weight: 7,
  })).filter(r => r.url && /^https?:\/\//.test(r.url) && r.thumb);
}

// ---- 维基百科（中文）官方 API，免费无 key ----
async function searchWiki(kw) {
  const res = await fetch(
    `https://zh.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(kw)}&format=json&srlimit=8&utf8=1`,
    { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(5000) }
  );
  if (!res.ok) return [];
  const data = await res.json();
  return ((data.query || {}).search || []).map(x => ({
    title: String(x.title || "").slice(0, 80),
    url: `https://zh.wikipedia.org/wiki/${encodeURIComponent(x.title)}`,
    source: "维基百科",
    extra: stripTags(x.snippet || "").slice(0, 90),
    ts: 0,
    weight: 6,
  }));
}

// ============ Pansou 聚合网盘搜索（v4.18 主货源，站长新加坡腾讯云自建实例） ============
// 实例：新加坡腾讯云 Docker pansou(8888) ←nginx← sdxzz.cc/ps-api/ 反代（CF 橙云全程加速，无需新 DNS）
// 实测"三国演义"：391 条（夸克 199/阿里 82/磁力 33/百度 31/迅雷 19/115 9/UC 6/天翼 3...）——DDG+Bing 聚合的 20 倍量级
// 认证：POST /api/auth/login 拿 JWT（30 天有效），Cache API 缓存 23h 复用，过期重登
// 夸克 CPS 挂点：extra 徽章渲染层，CPS 链接待站长提供后接入
const PANSOU = {
  base: "https://sdxzz.cc/ps-api",
  user: "afcc",
  pass: "（已脱敏：实际值在 Cloudflare Worker 环境变量/密钥中配置，请勿提交到公开仓）",
};
const PAN_TYPE_NAMES = {
  quark: "夸克网盘", aliyun: "阿里云盘", baidu: "百度网盘", tianyi: "天翼云盘",
  uc: "UC网盘", mobile: "移动云盘", "115": "115网盘", xunlei: "迅雷云盘",
  pikpak: "PikPak", guangya: "光鸭云盘", magnet: "磁力链接", ed2k: "电驴", others: "网盘",
};
async function pansouToken() {
  const ckey = new Request("https://pansou-cache.v40/token");
  try {
    const hit = await caches.default.match(ckey);
    if (hit) return await hit.text();
  } catch (e) { /* workers.dev 域无 Cache API，直接登录 */ }
  try {
    const r = await fetch(PANSOU.base + "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: PANSOU.user, password: PANSOU.pass }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return "";
    const j = await r.json().catch(() => null);
    const tk = j && j.token ? j.token : "";
    if (tk) {
      try {
        await caches.default.put(ckey, new Response(tk, { headers: { "Cache-Control": "public, max-age=82800" } }));
      } catch (e) {}
    }
    return tk;
  } catch (e) { return ""; }
}
async function searchPansou(kw) {
  const tk = await pansouToken();
  if (!tk) return [];
  try {
    const r = await fetch(PANSOU.base + "/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + tk },
      body: JSON.stringify({ kw }),
      signal: AbortSignal.timeout(25000),
    });
    if (!r.ok) return [];
    const j = await r.json().catch(() => null);
    const merged = j && j.data && j.data.merged_by_type ? j.data.merged_by_type : null;
    if (!merged) return [];
    const out = [];
    for (const [type, arr] of Object.entries(merged)) {
      const name = PAN_TYPE_NAMES[type] || type;
      for (const it of arr || []) {
        if (!it.url) continue;
        const pwd = it.password ? ` 提取码:${it.password}` : "";
        out.push({
          title: String(it.note || name).slice(0, 90),
          url: it.url,
          extra: `[${name}]${pwd}`,
          source: "PanSou",
          ts: Date.parse(it.datetime || "") || 0,
          weight: 8,
          panType: type,
        });
      }
    }
    return out;
  } catch (e) { return []; }
}

// ---- Bing 资讯 RSS（公开接口，落地直链原新闻站，国内可开）----
// v3.1 正式接入 news 页签（此前只写了没接线）
function decodeCDATA(s) {
  return String(s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}
async function searchBingNews(kw) {
  const res = await fetch(
    `https://www.bing.com/news/search?q=${encodeURIComponent(kw)}&format=RSS&setmkt=zh-CN`,
    { headers: BING_HEADERS, signal: AbortSignal.timeout(9000) } // 同 searchBing：国际版响应慢，放宽到 9s
  );
  if (!res.ok) return [];
  const xml = await res.text();
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(xml)) && out.length < 15) {
    const t = decodeCDATA((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    const l = ((m[1].match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "").trim();
    const d = (m[1].match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || "";
    if (!/^https?:\/\//.test(l)) continue;
    out.push({
      title: stripTags(decode(t)).slice(0, 80),
      url: l,
      source: "资讯",
      extra: Date.parse(d) ? new Date(d).toISOString().slice(0, 10) : "",
      ts: Date.parse(d) || 0,
      weight: 7,
    });
  }
  return out;
}

// ============ 类别组合调度 ============
// 每类返回 [标签, 异步函数] 数组，并行执行（v4.15：page 参数供图片翻页）
function buildPlan(cat, kw, page = 1) {
  switch (cat) {
    case "img":
      // v4.9.3：图片类=DDG 图片网格（主）+ Bing 图集网页（兜底）——纯图，不混网页文字结果
      return [
        ["图片", () => searchDDGImages(kw, page)],
        ["图集网页", () => searchBing(kw, "图集", 6)],
      ];
    case "web":
      // v3.6 双引擎：Bing（可能被限）+ DDG lite（新解析器）互为备份
      // v4.15：DDG 加第二页（s=10），优质源进货量翻倍（站长反馈"内容太少"）
      return [
        ["DDG网页", () => searchDDGLite(kw, "DDG", 6)],
        ["DDG网页2", () => searchDDGLite(kw, "DDG", 6, 2)],
        ["Bing网页", () => searchBing(kw, "网页", 6)],
        ["Bing网页2", () => searchBing(kw, "网页", 6, 16)],
      ];
    case "wenku": // 文档库：arXiv 论文也归入此类（PDF 是文档的一种）
      return [
        ["DDG文档", () => searchDDGLite(`${kw} filetype:pdf`, "DDG", 7)],
        ["DDG文档2", () => searchDDGLite(`${kw} filetype:pdf`, "DDG", 7, 2)],
        ["PDF文档", () => searchBing(`${kw} filetype:pdf`, "PDF", 6)],
        ["Word文档", () => searchBing(`${kw} filetype:doc`, "DOC", 6)],
        ["arXiv论文", () => searchArxiv(kw)],
      ];
    case "video":
      return [
        ["DDG视频", () => searchDDGLite(`${kw} bilibili`, "DDG", 7)],
        ["DDG视频2", () => searchDDGLite(`${kw} bilibili`, "DDG", 7, 2)],
        ["B站视频", () => searchBing(`${kw} bilibili`, "B站", 6)],
        ["在线视频", () => searchBing(`${kw} 在线观看`, "视频", 6)],
      ];
    case "wiki":
      // 维基百科条目国内打不开（站长 10-10 判定死局），移除；搜狗百科兜底
      // v4.12：CF 美国节点下 Bing/DDG 对"中文词+site:中文站"全跑偏（探针实锤 10 条 Yandex 推广），
      //   改走百度百科官方开放摘要 API 权威词条卡一步到位；辅助路不带 site:
      // v4.15：DDG 百科加第二页
      return [
        ["百科词条", () => searchBaikeAPI(kw)],
        ["DDG百科", () => searchDDGLite(`${kw} 百度百科`, "DDG", 7)],
        ["DDG百科2", () => searchDDGLite(`${kw} 百度百科`, "DDG", 7, 2)],
        ["网页百科", () => searchBing(`${kw} 百科`, "百科", 6)],
      ];
    case "zhidao":
      // v4.12：site:zhidao 同为美国节点死路，Bing 改"问答"裸词
      return [
        ["DDG知道", () => searchDDGLite(`${kw} 知乎`, "DDG", 7)],
        ["DDG知道2", () => searchDDGLite(`${kw} 知乎`, "DDG", 7, 2)],
        ["问答", () => searchBing(`${kw} 问答`, "知道", 6)],
        ["知乎问答", () => searchBing(`${kw} 知乎`, "知乎", 6)],
      ];
    case "soft":
      return [
        ["DDG软件", () => searchDDGLite(`${kw} 软件下载`, "DDG", 7)],
        ["DDG软件2", () => searchDDGLite(`${kw} 软件下载`, "DDG", 7, 2)],
        ["软件官网", () => searchBing(`${kw} 官网 下载`, "软件官网", 6)],
        ["软件下载", () => searchBing(`${kw} 软件下载`, "软件下载", 6)],
      ];
    case "pan":
      // v4.11：加 DDG 网盘兜底路——此前只有 TG 单源，TG 一抽风整个页签就剩垃圾或空白
      // v4.16：加 Bing 网盘路（网盘分享站收录尚可，跑偏由过滤兜底）
      // v4.18：PanSou 升主货源（站长新加坡自建实例，391 条/词 vs 聚合 19 条）；砍 DDG网盘2（常年 0 条省预算）
      return [
        ["PanSou", () => searchPansou(kw)],
        ["TG频道", () => searchAllChannels(kw)],
        ["DDG网盘", () => searchDDGLite(`${kw} 网盘资源`, "DDG", 7)],
        ["Bing网盘", () => searchBing(`${kw} 网盘资源`, "Bing网盘", 6)],
      ];
    case "ppt":
      return [
        ["DDG课件", () => searchDDGLite(`${kw} 课件 filetype:ppt`, "DDG", 7)],
        ["DDG课件2", () => searchDDGLite(`${kw} 课件 filetype:ppt`, "DDG", 7, 2)],
        ["课件PPT", () => searchBing(`${kw} 课件 filetype:ppt`, "课件", 6)],
        ["教案", () => searchBing(`${kw} 教案 filetype:doc`, "教案", 6)],
      ];
    case "news":
      return [
        ["DDG资讯", () => searchDDGLite(`${kw} 最新消息`, "DDG", 7)],
        ["DDG资讯2", () => searchDDGLite(`${kw} 最新消息`, "DDG", 7, 2)],
        ["资讯RSS", () => searchBingNews(kw)],
        ["资讯", () => searchBing(`${kw} 最新消息`, "资讯", 6)],
      ];
    case "paper": // 论文已并入文库页签，保留隐藏入口（cat=paper 仍可用）
      return [
        ["arXiv", () => searchArxiv(kw)],
        ["PDF文档", () => searchBing(`${kw} filetype:pdf`, "PDF", 6)],
      ];
    default: // all：v3.7 低请求组合（TG 10 + Bing 1 + arXiv 1 + 维基 1 + DDG 1 = 14 子请求）
      // 实测 Bing 对 CF IP 限流窗口极窄：13 连发全灭、单发可用 → "全部"只发 1 个 Bing 请求，
      // 各类完整货源走对应页签（单类 1-2 个 Bing 请求可用）
      // 维基已移除（国内死局）
      return [
        ["TG频道", () => searchAllChannels(kw)],
        ["网页", () => searchBing(kw, "网页", 6)],
        ["arXiv论文", () => searchArxiv(kw)],
        ["DDG网页", () => searchDDGLite(kw, "DDG", 6)],
      ];
  }
}

// ============ 合并去重 + 排序 + 相关性过滤 ============
// v4.9.4：标题与摘要都不含查询词的结果丢弃（Bing 美国节点中文查询频繁跑偏，实测 Toyota/VS2022/机场推广混入）。
// 豁免：图片网格卡（图片按图匹配天然相关）。
// v4.11：TG 从豁免名单移除——t.me 站内搜索常回无关消息（实测"鸭嘴兽"出"哲学入门课"还凭日期登顶），
//        TG 结果同样要求标题/摘要含完整查询词；arXiv 保留豁免（中文词搜英文库，标题本就不含中文）。
let KILLED = []; // v4.17：?debug=1 时收集被过滤名单（杀因透明化）
function processResults(list, kw, collect = false) {
  const kill = (item, why) => { if (collect) KILLED.push({ title: item.title, url: item.url, why }); };
  const nkw = String(kw || "").replace(/\s+/g, "");
  // v4.14：多词查询按"每个词都出现"校验（AND），单词仍要求连排——
  // 修复"计算机 课件"被整串连排要求误杀（"计算机网络基础课件"这类正经课件全军覆没）
  const words = String(kw || "").split(/\s+/).filter(Boolean);
  const seen = new Set();
  const seenT = new Set(); // v4.15：同文去重——截图实锤"维基百科"同内容两条（URL 不同标题近似）
  const out = [];
  for (const item of list) {
    if (!item.url || item.url === "#") { kill(item, "无链接"); continue; }
    if (BLOCK_WORDS.some((w) => (item.title || "").includes(w))) { kill(item, "黑名单词"); continue; }
    const key = item.url.replace(/[?#].*$/, "");
    if (seen.has(key)) { kill(item, "URL重复"); continue; }
    const nt = (item.title || "").replace(/[\s\-_|·—]+/g, "").slice(0, 40);
    // v4.17 同文判定加"同域"前置——v4.15 跨域互判前缀实锤误杀：影视站模板标题
    //（"三国演义电视剧全集在线观看-XX影院"）前40字高度相似，网页页签28条原始结果杀剩6条（站长截图铁证）。
    // 同文本意只管同域重复（维基尾巴版=同域 zh.wikipedia.org），跨域相似标题是合法的多个不同来源。
    const host = ((item.url || "").match(/^https?:\/\/([^\/?#]+)/) || [])[1] || "";
    let dup = false;
    for (const prev of seenT) {
      if (prev.h === host && (prev.t.startsWith(nt) || nt.startsWith(prev.t))) { dup = true; break; }
    }
    if (dup) { kill(item, "同文重复"); continue; }
    if (nkw && !item.grid && !String(item.source || "").includes("arXiv")) {
      const hay = ((item.title || "") + (item.extra || "")).replace(/\s+/g, "");
      // v4.16：TG 网盘路放宽——TG 分享标题五花八门（"三国(1994)84集全""94版三国"），完整词连排
      // 要求误杀 18/21（站长实测"三国演义"TG进21条剩3条）。改两字滑窗任一命中即放行；
      // "哲学入门课"这类无交集垃圾依然拦得住。普通结果维持原逻辑。
      // v4.17：滑窗放宽推广到网盘路——Bing 网盘返回标题同样五花八门，四字连排实锤全灭
      //（站长截图：Bing网盘返回10条→展示0条）。v4.18：PanSou 主货源同走滑窗（note 标题含盘型前缀等多样写法）
      if ((String(item.source || "").startsWith("TG") || String(item.source || "").includes("网盘") || String(item.source || "") === "PanSou") && nkw.length >= 2) {
        const words2 = words.length > 1 ? words : [nkw];
        const hit = words2.some((w) => {
          if (w.length < 2) return hay.includes(w);
          for (let i = 0; i < w.length - 1; i++) if (hay.includes(w.slice(i, i + 2))) return true;
          return false;
        });
        if (!hit) { kill(item, "不相关(滑窗)"); continue; }
      } else {
        // v4.17：单词查询 4 字及以上也走两字滑窗——站长截图铁证："三国演义"网页页签 37 条原始
        // 只剩 7 条，其中"新三国_三国_01_电视剧""三国（中国历史时期）百科"这类半相关被四字连排
        // 冤杀。两字窗放行半相关（"新三国"含"三国"），完全跑偏（Toyota/哲学课）依然拦得住；
        // 3 字以内维持连排（"鸭嘴兽"3 字误放风险高，v4.11 案例保护）。
        const hit = words.length <= 1
          ? (nkw.length >= 4 ? (() => { for (let i = 0; i < nkw.length - 1; i++) if (hay.includes(nkw.slice(i, i + 2))) return true; return false; })() : hay.includes(nkw))
          : words.every((w) => hay.includes(w));
        if (!hit) { kill(item, "不相关"); continue; }
      }
    }
    seen.add(key);
    if (nt) seenT.add({ t: nt, h: host });
    out.push(item);
  }
  out.sort((a, b) => (b.ts || 0) - (a.ts || 0) || (b.weight || 0) - (a.weight || 0));
  return out;
}

// ============ 页面渲染 ============
// v4.13 分类特色：文件类型识别 + 文库/课件页签分组渲染（站长 10-11 拍板"特色在分类上"）
const FT_DEFS = [
  ["ppt", "PPT", "📊", "PPT 课件"],
  ["doc", "Word", "📝", "教案 / Word"],
  ["pdf", "PDF", "📑", "PDF 文档"],
  ["xls", "Excel", "📈", "Excel 表格"],
];
function fileTypeOf(r) {
  const u = (r.url || "").toLowerCase();
  if (/\.pptx?(?:$|[?#])/i.test(u)) return "ppt";
  if (/\.docx?(?:$|[?#])/i.test(u)) return "doc";
  if (/\.pdf(?:$|[?#])/i.test(u)) return "pdf";
  if (/\.xlsx?(?:$|[?#])/i.test(u)) return "xls";
  return "";
}

function renderPage(q, cat, results, stats, page = 1) {
  const count = results.length;

  // v4.19：页签首页也显示（两页签即导航，空搜索时网盘默认高亮）
  const tabs = CATEGORIES.map(([c, name]) =>
    `<a class="tab${c === cat ? " on" : ""}" href="/search?q=${encodeURIComponent(q)}&cat=${c}">${name}</a>`
  ).join("");

  let body = "";
  if (!q) {
    body = `<div class="empty">输入关键词开始搜索<br><span class="hint">支持：网盘资源 · 图片搜索</span></div>`;
  } else if (!count) {
    // v4.11：0 结果也要亮出各源计数与预算余量——是超时、无货还是预算耗尽，一眼分清
    const cool = cat === "img" ? "⏳ 图片源冷却中（免费源有限流），约 1-2 分钟后重搜本词即出图" : "";
    const bl = `预算余量 DDG:${budgetLeft("ddg")} Bing:${budgetLeft("bing")}`;
    body = `<div class="empty">「${esc(q)}」${cool || "暂无结果"}</div>
<p class="count">各源返回：${stats.map((s) => `${esc(s.name)}:${s.n}`).join(" · ") || "无"}　|　${bl}</p>`; // v4.24：空结果时诊断信息保留——此刻才真正有用
  } else {
    body = `<p class="count">共 ${count} 条结果</p>`; // v4.24：各源统计对浏览是噪音，移除（诊断保留在空结果页与 /debug）
    // v4.1：带缩略图的结果渲染成图片网格（百度图片式），其余走普通列表
    const gridItems = results.filter((r) => r.grid);
    const listItems = results.filter((r) => !r.grid);
    // v4.20：网盘列表分页（每页 40 条）——总量大（PanSou 数百条），与图片页签同款翻页条
    let shown = listItems;
    if (cat === "pan" && listItems.length > 40) {
      const pages = Math.ceil(listItems.length / 40);
      const pg = Math.min(Math.max(1, page), pages);
      shown = listItems.slice((pg - 1) * 40, pg * 40);
      const qp = `/search?q=${encodeURIComponent(q)}&cat=pan`;
      var panPager = `<div class="pager">${pg > 1 ? `<a href="${qp}&page=${pg - 1}">← 上一页</a>` : ""}<span class="pgn">第 ${pg} / ${pages} 页 · 共 ${listItems.length} 条</span>${pg < pages ? `<a href="${qp}&page=${pg + 1}">下一页 →</a>` : ""}</div>`;
    }
    if (gridItems.length) {
      body += `<div class="imggrid">` + gridItems.map((r) => {
      const hh = 190;
      const ww = (r.w && r.h) ? Math.max(90, Math.min(360, Math.round(hh * (r.w / r.h)))) : 245;
      return `
<a class="imgcard" style="width:${ww}px;height:${hh}px" href="${esc(r.url)}" target="_blank" rel="noopener">
<img src="${esc(r.thumb)}" loading="lazy" alt="${esc(r.title)}" data-fb="${esc(r.url)}" onerror="if(!this.dataset.f){this.dataset.f=1;this.src=this.dataset.fb}else{this.closest('.imgcard').style.display='none'}">
<div class="imgt">${esc(r.title)}</div>
</a>`; }).join("") + `</div>`;
      // v4.23：图片翻页条对齐网盘款——「第 X / Y 页 · 共 N 张」（库存元信息 IMG_META）
      const qp = `/search?q=${encodeURIComponent(q)}&cat=img`;
      const im = IMG_META || { pages: 1, total: gridItems.length, end: false, pg: page };
      const pgLabel = im.end ? `第 ${im.pg} / ${im.pages} 页 · 共 ${im.total} 张` : `第 ${im.pg} / ${im.pages}+ 页 · 已入库 ${im.total} 张`;
      body += `<div class="pager">${im.pg > 1 ? `<a href="${qp}&page=${im.pg - 1}">← 上一页</a>` : ""}${im.end ? `<span class="pgn">${pgLabel}</span>` : `<span class="pgn">${pgLabel}</span><a href="${qp}&page=${im.pg + 1}">下一页 →</a>`}</div>`;
    }
    // v4.13：条目渲染公共函数（文件类型徽章）
    const mk = (r) => {
      let dom = r.domain || "";
      if (!dom) { try { dom = new URL(r.url).hostname.replace(/^www\./, ""); } catch (e) {} }
      const ft = fileTypeOf(r);
      const badge = ft ? FT_DEFS.find((d) => d[0] === ft) : null;
      return `
<div class="item">
${r.thumb ? `<img class="tmb" src="${esc(r.thumb)}" loading="lazy" alt="" onerror="this.remove()">` : ""}
<div class="txt">
<div class="srcline">${dom ? `<img class="fav" src="https://icons.duckduckgo.com/ip3/${esc(dom)}.ico" onerror="this.remove()"><span>${esc(dom)}</span>` : `<span>${esc(r.source)}</span>`}</div>
<a class="ttl" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)}${badge ? ` <span class="ft">${badge[2]}${badge[1]}</span>` : ""}</a><span class="copybtn" data-u="${esc(r.url)}" title="复制链接，可粘贴到新窗口打开">复制</span>
${r.extra ? `<div class="meta">${esc(r.extra)}</div>` : ""}
<div class="meta"><span class="src">${esc(r.source)}</span></div>
</div>
</div>`;
    };
    // v4.13：文库/课件页签按文件类型分组（站长"特色在分类"：先看PPT还是教案，不用一条条翻）
    if (cat === "wenku" || cat === "ppt") {
      const buckets = Object.fromEntries(FT_DEFS.map((d) => [d[0], []]));
      const other = [];
      for (const r of listItems) {
        const ft = fileTypeOf(r);
        if (ft && buckets[ft]) buckets[ft].push(r); else other.push(r);
      }
      let anyGroup = false;
      for (const d of FT_DEFS) {
        if (buckets[d[0]].length) { body += `<div class="grp-h">${d[3]}</div>` + buckets[d[0]].map(mk).join(""); anyGroup = true; }
      }
      if (other.length) body += (anyGroup ? `<div class="grp-h">其他网页</div>` : "") + other.map(mk).join("");
    } else {
      body += shown.map(mk).join("");
    }
    if (cat === "pan" && typeof panPager !== "undefined") body += panPager;
  }

  return `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" type="image/png" sizes="any" href="data:image/png;base64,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">
<link rel="apple-touch-icon" href="data:image/png;base64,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">
<title>欢乐搜索${q ? " · " + esc(q) : ""}</title>
<style>
body{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;background:#f0f4f8;margin:0;padding:32px 16px;color:#1d3557}
h1{text-align:center;color:#1d3557;margin:0 0 24px;letter-spacing:1px}
form{text-align:center;margin-bottom:16px}
input{padding:12px 18px;font-size:16px;width:min(420px,70%);border:2px solid #e0a62e;border-radius:12px;outline:0;background:#fff;color:#1d3557}
input::placeholder{color:#9ab0c8}
button{padding:12px 28px;font-size:16px;background:linear-gradient(135deg,#f5c95b,#e0a62e);color:#0a1628;border:0;border-radius:12px;cursor:pointer;font-weight:bold}
.tabs{display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin:0 0 22px}
.tab{padding:6px 16px;border-radius:16px;background:#fff;color:#1d3557;text-decoration:none;font-size:14px;border:1px solid #e3d5ae;box-shadow:0 1px 3px rgba(0,0,0,.06)}
.tab.on{background:linear-gradient(135deg,#f5c95b,#e0a62e);color:#0a1628;border-color:#e0a62e;font-weight:bold}
.item{background:#fff;border-radius:10px;padding:14px 16px;margin:10px auto;box-shadow:0 2px 6px rgba(0,0,0,.06);max-width:680px;display:flex;gap:12px;align-items:flex-start;position:relative}
.item .txt{flex:1;min-width:0;padding-right:60px}
.srcline{display:flex;align-items:center;gap:6px;color:#888;font-size:12px;margin-bottom:5px}
.srcline .fav{width:14px;height:14px;border-radius:3px}
.tmb{width:92px;height:68px;object-fit:cover;border-radius:8px;flex-shrink:0;align-self:center;background:#eef2f7}
.src{color:#1a7f37;font-size:12px}
.ft{display:inline-block;background:#fdf3d7;color:#9a7b1e;font-size:11px;padding:1px 7px;border-radius:8px;margin-left:6px;font-weight:normal;vertical-align:1px}
.grp-h{max-width:680px;margin:20px auto 2px;font-weight:bold;color:#1d3557;font-size:15px;border-left:4px solid #e0a62e;padding-left:8px}
.pager{text-align:center;margin:20px 0;display:flex;gap:14px;justify-content:center;align-items:center}
.pager a{padding:8px 20px;background:linear-gradient(135deg,#f5c95b,#e0a62e);color:#0a1628;border-radius:10px;text-decoration:none;font-size:14px;font-weight:bold}
.pager .pgn{color:#666;font-size:14px}
.imggrid{display:flex;flex-wrap:wrap;gap:14px;max-width:1100px;margin:14px auto;align-items:flex-start}
.imgcard{position:relative;background:#fff;border-radius:10px;overflow:hidden;text-decoration:none;box-shadow:0 2px 6px rgba(0,0,0,.08);transition:transform .15s;flex-shrink:0}
.imgcard:hover{transform:translateY(-3px)}
.imgcard img{width:100%;height:calc(100% - 0px);object-fit:cover;display:block;background:#eef2f7}
.imgt{position:absolute;left:0;right:0;bottom:0;padding:14px 8px 6px;font-size:11px;color:#fff;line-height:1.4;background:linear-gradient(transparent,rgba(0,0,0,.72));display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.item a{color:#1d3557;font-size:16px;font-weight:bold;text-decoration:none;word-break:break-all}
.item a:hover{color:#c8901e}
.meta{color:#999;font-size:13px;margin-top:4px;word-break:break-all}
.count{text-align:center;color:#666;font-size:14px}
.empty{text-align:center;color:#999;padding:40px 0}
.hint{color:#bbb;font-size:13px}
.tip{text-align:center;color:#aaa;font-size:13px;margin-top:32px}
.copybtn{position:absolute;top:10px;right:10px;font-size:12px;color:#9a7b1e;background:#fdf3d7;border:1px solid #e3d5ae;border-radius:6px;padding:3px 12px;cursor:pointer;user-select:none;font-weight:normal;white-space:nowrap;min-width:52px;text-align:center;box-sizing:border-box}
.copybtn:hover{background:#e0a62e;color:#fff;border-color:#e0a62e}
.copybtn.ok{background:#1a7f37;color:#fff;border-color:#1a7f37}
.foot{margin-top:18px;text-align:center}
</style>
</head>
<body>
<h1>🔍 欢乐搜索</h1>
<form action="/search" method="get">
<input type="hidden" name="cat" value="${esc(cat)}">
<input name="q" value="${esc(q)}" placeholder="搜网盘资源、搜图片…" autofocus>
<button>搜索</button>
</form>
<div class="tabs">${tabs}</div>
${body}
<p class="tip">so.efcc.cc · 站长私人搜索 · 干净无广告 · 结果按新鲜度排序</p>
<div class="foot"><a href="https://tl.efcc.cc/" style="color:#b8860b;text-decoration:none;font-size:18px;font-weight:bold">← 返回欢乐工具站</a></div>
<script>
document.addEventListener('click', function(e){
  var b = e.target && e.target.closest ? e.target.closest('.copybtn') : null;
  if(!b) return;
  e.preventDefault();
  var u = b.getAttribute('data-u') || '';
  var done = function(){ b.textContent = '已复制 ✓'; b.classList.add('ok'); setTimeout(function(){ b.textContent = '复制'; b.classList.remove('ok'); }, 1600); };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(u).then(done, function(){ fbCopy(u); done(); });
  } else { fbCopy(u); done(); }
});
function fbCopy(t){
  var ta = document.createElement('textarea');
  ta.value = t; ta.setAttribute('readonly','');
  ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch(err) {}
  document.body.removeChild(ta);
}
</script>
</body>
</html>`;
}

// ============ 入口 ============
export default {
  async fetch(request) {
    const url = new URL(request.url);
    // v4.25 换域兜底：旧域名 afcc.cc 系一律 301 到 so.efcc.cc（保路径+参数，收藏夹外链不断链）
    if (url.hostname === "afcc.cc" || url.hostname === "www.afcc.cc" || url.hostname.endsWith(".afcc.cc")) {
      return Response.redirect("https://so.efcc.cc" + url.pathname + url.search, 301);
    }
    const kw = (url.searchParams.get("q") || "").trim();
    const catRaw = (url.searchParams.get("cat") || "pan").toLowerCase();
    const cat = CATEGORIES.some(([c]) => c === catRaw) ? catRaw : "pan";

    // 体检页 v3.1：/debug?q=词 —— 对准新配置逐路探测，输出状态码+结果块计数
    if (url.pathname === "/favicon.ico" || url.pathname === "/favicon.png") {
    const pngBinary = atob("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");
    const bytes = new Uint8Array(pngBinary.length);
    for (let i = 0; i < pngBinary.length; i++) bytes[i] = pngBinary.charCodeAt(i);
    return new Response(bytes, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
  }
  if (url.pathname === "/debug") {
      const dq = kw || "test";
      const enc = encodeURIComponent(dq);
      const H1 = { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9" };
      const probe = async (label, u, headers) => {
        try {
          const r = await fetch(u, { headers, signal: AbortSignal.timeout(7000) });
          const t = await r.text();
          const algo = (t.match(/class="b_algo"/g) || []).length;
          const iusc = (t.match(/class="iusc"/g) || []).length;
          const ra = (t.match(/result__a/g) || []).length;
          const items = (t.match(/<item>/g) || []).length;
          const bare = t.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
          return `${label}: HTTP ${r.status} · ${t.length}字 · b_algo:${algo} · iusc:${iusc} · result__a:${ra} · rss_item:${items} · 开头: ${bare.slice(0, 80)}`;
        } catch (e) {
          return `${label}: 异常 ${e.message}`;
        }
      };
      const lines = await Promise.all([
        probe("A·www网页·简头", `https://www.bing.com/search?q=${enc}&mkt=zh-CN&count=15`, H1),
        probe("B·www网页·完整头(生产)", `https://www.bing.com/search?q=${enc}&mkt=zh-CN&count=15`, BING_HEADERS),
        probe("C·www图片·完整头", `https://www.bing.com/images/search?q=${enc}&mkt=zh-CN&first=1`, BING_HEADERS),
        probe("D·www资讯·RSS", `https://www.bing.com/news/search?q=${enc}&format=RSS&setmkt=zh-CN`, BING_HEADERS),
        probe("E·cn网页·完整头(对照)", `https://cn.bing.com/search?q=${enc}&mkt=zh-CN&count=15`, BING_HEADERS),
        probe("F·DDG lite(对照)", `https://lite.duckduckgo.com/lite/?q=${enc}`, BING_HEADERS),
      ]);
      // G·生产函数单发实测：直接调 searchBing，看真实解析能出几条（一锤定音：解析问题 or 限流问题）
      // v4.12：补输出前3条标题——CF 美国节点与本地视角结果可能不同，须看 CF 实际拿到什么
      const gRes = await searchBing(dq, "诊断", 6).catch((e) => [{ title: "异常:" + e.message, url: "#" }]);
      lines.push(`G·searchBing生产函数单发实测: 解析出 ${gRes.length} 条${gRes.length ? " · 前3条标题: " + gRes.slice(0, 3).map((x) => (x.title || "").slice(0, 34)).join(" ｜ ") : ""}`);
      // G2·DDG lite 生产函数单发实测
      const g2 = await searchDDGLite(dq, "诊断", 6).catch((e) => [{ title: "异常:" + e.message, url: "#" }]);
      lines.push(`G2·searchDDGLite生产函数单发实测: 解析出 ${g2.length} 条${g2.length ? " · 首条: " + g2[0].title.slice(0, 40) + " | " + g2[0].url.slice(0, 50) : ""}`);
      // K·百度搜索可达性探针（v4.12：站长提议接入百度邮差，先探 CF 视角可达性——验证墙/结果块两看）
      try {
        const kr = await fetch(`https://www.baidu.com/s?wd=${enc}&rn=15`, { headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9" }, signal: AbortSignal.timeout(7000) });
        const kt = await kr.text();
        const kcap = (kt.match(/百度安全验证|wappass|captcha/i) || [])[0];
        const kres = (kt.match(/class="result c-container/g) || []).length;
        const ktitle = (kt.match(/<title>([^<]*)<\/title>/) || [])[1] || "";
        lines.push(`K·百度搜索: HTTP ${kr.status} · ${kt.length}字 · 结果块:${kres} · ${kcap ? "⚠️拦截:" + kcap : "无验证字样"} · 页标题:${ktitle.slice(0, 30)}`);
      } catch (e) { lines.push(`K·百度搜索: 异常 ${e.message}`); }
      // K2·百度百科开放API生产函数直测（wiki 页签主力）
      const k2 = await searchBaikeAPI(dq).catch(() => []);
      lines.push(`K2·百度百科API: ${k2.length ? "✅ 词条卡: " + k2[0].title.slice(0, 40) : "❌ 空返回"}`);
      // I·Bing images/async 原始样本（Worker 视角取证：到底有没有卡片）
      try {
        const ir = await fetch(`https://www.bing.com/images/async?q=${enc}&first=0&count=35&mkt=zh-CN`, { headers: BING_HEADERS, signal: AbortSignal.timeout(9000) });
        const it = await ir.text();
        const iusc = (it.match(/class="iusc"/g) || []).length;
        const mattr = (it.match(/\sm="\{/) || []).length;
        const bare = it.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
        lines.push(`I·Bing图片async: HTTP ${ir.status} · ${it.length}字 · iusc:${iusc} · m_attr:${mattr} · 开头: ${bare.slice(0, 100)}`);
        lines.push(`I2·async原始片段(自<b_algo或iusc起600字):\n${esc(it.slice(Math.max(it.indexOf('class="iusc"'), it.indexOf('b_algo')) , Math.max(it.indexOf('class="iusc"'), it.indexOf('b_algo')) + 600) || it.slice(0, 600))}`);
      } catch (e) {
        lines.push(`I·Bing图片async: 异常 ${e.message}`);
      }
      // J·DDG 图片链路实测（vqd 令牌 → i.js JSON）：主域与被 202 的 html 端点是不同服务
      try {
        const r1 = await fetch(`https://duckduckgo.com/?q=${enc}&iax=1&ia=images`, { headers: BING_HEADERS, signal: AbortSignal.timeout(8000) });
        const t1 = await r1.text();
        const vqdM = t1.match(/vqd="([\d-]+)"/) || t1.match(/vqd=([\d-]+)&/);
        lines.push(`J1·DDG主页: HTTP ${r1.status} · ${t1.length}字 · vqd:${vqdM ? vqdM[1].slice(0, 20) : "未找到"}`);
        if (vqdM) {
          const r2 = await fetch(`https://duckduckgo.com/i.js?l=zh-cn&o=json&q=${enc}&vqd=${vqdM[1]}&f=,,,&p=1`, { headers: { ...BING_HEADERS, "Referer": "https://duckduckgo.com/" }, signal: AbortSignal.timeout(8000) });
          const t2 = await r2.text();
          let cnt = "?", first = "";
          try { const jd = JSON.parse(t2); cnt = (jd.results || []).length; if ((jd.results || [])[0]) first = jd.results[0].image.slice(0, 60); } catch (e) { cnt = "非JSON:" + t2.slice(0, 60); }
          lines.push(`J2·DDG图片JSON: HTTP ${r2.status} · 结果:${cnt} · 首图:${first}`);
        }
      } catch (e) {
        lines.push(`J·DDG图片链路: 异常 ${e.message}`);
      }
      // H·DDG lite 原始 HTML 样本（取证真实结构，供解析器校准）
      try {
        const hr = await fetch(`https://lite.duckduckgo.com/lite/?q=${enc}`, { headers: BING_HEADERS, signal: AbortSignal.timeout(7000) });
        const ht = await hr.text();
        const sample = ht.slice(ht.indexOf("<table"), ht.indexOf("<table") + 900) || ht.slice(0, 900);
        lines.push(`H·DDG lite原始样本(HTTP ${hr.status}，自<table起900字):\n${sample}`);
      } catch (e) {
        lines.push(`H·DDG lite原始样本: 异常 ${e.message}`);
      }
      return new Response(`<pre style="white-space:pre-wrap;font-size:14px;line-height:1.8;padding:16px">${lines.map(esc).join("\n\n")}</pre>`, {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    if (!kw) {
      return new Response(renderPage("", cat, [], []), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    // 按类别并行调度（v4.15：图片页签支持 page 翻页）
    const page = Math.max(1, Math.min(9, parseInt(url.searchParams.get("page")) || 1));
    IMG_META = null; // v4.23：每请求重置（isolate 复用防残留）
    // v4.20：pan 页签结果缓存（Cache API 10 分钟）——PanSou 单次搜索 10-25s，翻页绝不能重搜
    // 缓存结构 {__stats, items}；debug=1 不缓存（要看实时杀因）
    const dbg = url.searchParams.get("debug") === "1";
    let final = null, stats = null;
    const panCacheKey = new Request(`https://afcc-cache.v40/pan:${encodeURIComponent(kw.toLowerCase())}`);
    if (cat === "pan" && !dbg) {
      const hit = await caches.default.match(panCacheKey).catch(() => null);
      if (hit) {
        const j = await hit.json().catch(() => null);
        if (j && Array.isArray(j.items)) { final = j.items; stats = j.__stats; }
      }
    }
    if (!final) {
      const plan = buildPlan(cat, kw, page);
      const settled = await Promise.all(plan.map((p) => p[1]().catch(() => [])));
      // v4.17：?debug=1 —— 被过滤名单透明化（dbg 已提升至外层，v4.20 修复 1101）
      KILLED = [];
      final = processResults(settled.flat(), kw, dbg);
      stats = plan.map((p, i) => ({ name: p[0], n: settled[i].length }));
      if (cat === "pan") {
        try { await caches.default.put(panCacheKey, new Response(JSON.stringify({ __stats: stats, items: final }), { headers: { "Cache-Control": "public, max-age=600" } })); } catch (e) {}
      }
    }

    let html = renderPage(kw, cat, final, stats, page);
    if (dbg && KILLED.length) {
      html = html.replace("</body>",
        `<details style="max-width:760px;margin:14px auto;font-size:13px;color:#555">
<summary style="cursor:pointer">🔧 调试：被过滤名单（${KILLED.length} 条，杀因透明化）</summary>
${KILLED.map((k) => `<div style="border-top:1px dashed #ddd;padding:6px 2px"><b style="color:#b00">[${esc(k.why)}]</b> ${esc(String(k.title || "")).slice(0, 60)}　<span style="color:#999">${esc(k.url).slice(0, 80)}</span></div>`).join("")}
</details></body>`);
    }
    return new Response(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  },
};

--5195f0226dc7a717e50b6a67d4bfcc974f2ce142381b2abd94ee34c960cd--
