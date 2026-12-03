<?php
/* ZFH 自家计数器·接口端点 v3·20261202（站长定规则：打开一次记一次，所见即所得）
   工作模式：浏览器加载页面后 JS 异步请求本文件 → 记账并返回当前数字（JSON）
   本接口在 nginx 中配置了 fastcgi_cache_bypass（见站点 conf location = /hit.php），每次都真实记账。
   规则（2026-12-02 站长拍板）：无防刷、无去重——每次打开 PV+1、到访+1、文章+1；爬虫不执行 JS 天然不计数 */
$cfg = file_get_contents(__DIR__ . '/wp-config.php');
if (!$cfg) { http_response_code(500); exit; }
preg_match_all("/define\(\s*'([^']+)'\s*,\s*'([^']*)'/", $cfg, $m);
$c = array_combine($m[1], $m[2]);
if (empty($c['DB_NAME']) || empty($c['DB_USER'])) { http_response_code(500); exit; }
$pre = (preg_match("/table_prefix\s*=\s*'([^']+)'/", $cfg, $pm)) ? $pm[1] : 'wp_';

$pid = isset($_GET['pid']) ? (int) $_GET['pid'] : 0;

header('Content-Type: application/json; charset=utf-8');

$db = @new mysqli($c['DB_HOST'], $c['DB_USER'], $c['DB_PASSWORD'], $c['DB_NAME']);
if (!$db || $db->connect_errno) { echo '{"pv":0,"uv":0,"ppv":0}'; exit; }
$db->set_charset('utf8mb4');

function zfh_out($db, $pre, $pid) {
    $pv = $uv = $ppv = 0;
    if ($r = $db->query("SELECT option_value FROM {$pre}options WHERE option_name='zfh_site_pv'"))  { $row = $r->fetch_row(); $pv = (int) $row[0]; }
    if ($r = $db->query("SELECT option_value FROM {$pre}options WHERE option_name='zfh_site_uv'"))  { $row = $r->fetch_row(); $uv = (int) $row[0]; }
    if ($pid > 0) {
        $st = $db->prepare("SELECT meta_value FROM {$pre}postmeta WHERE post_id=? AND meta_key='zfh_pv'");
        $st->bind_param('i', $pid); $st->execute();
        if ($row = $st->get_result()->fetch_row()) $ppv = (int) $row[0];
    }
    echo json_encode(array('pv' => $pv, 'uv' => $uv, 'ppv' => $ppv));
    $db->close();
    exit;
}

/* 打开一次记一次，无任何折扣 */

/* 第二道防线：UA 自报为机器人的一律不记账（谷歌渲染爬虫会执行JS，靠这层挡）——只返回当前数字供显示 */
$ua = isset($_SERVER['HTTP_USER_AGENT']) ? $_SERVER['HTTP_USER_AGENT'] : '';
if ($ua === '' || preg_match('/bot|spider|crawl|slurp|headless|lighthouse|pingdom|uptime|monitor|semrush|ahrefs|mj12|dotbot|petalbot|bytespider|facebookexternalhit/i', $ua)) {
    zfh_out($db, $pre, $pid);
}

$db->query("INSERT INTO {$pre}options (option_name,option_value,autoload) VALUES ('zfh_site_uv',1,'no') ON DUPLICATE KEY UPDATE option_value=option_value+1");
$db->query("INSERT INTO {$pre}options (option_name,option_value,autoload) VALUES ('zfh_site_pv',1,'no') ON DUPLICATE KEY UPDATE option_value=option_value+1");

if ($pid > 0) {
    $st = $db->prepare("UPDATE {$pre}postmeta SET meta_value = meta_value + 1 WHERE post_id=? AND meta_key='zfh_pv'");
    $st->bind_param('i', $pid); $st->execute();
    if ($st->affected_rows === 0) {
        $st2 = $db->prepare("INSERT INTO {$pre}postmeta (post_id,meta_key,meta_value) VALUES (?,'zfh_pv',1)");
        $st2->bind_param('i', $pid); $st2->execute();
    }
}
zfh_out($db, $pre, $pid);
