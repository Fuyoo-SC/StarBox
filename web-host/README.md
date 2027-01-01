# 星盒独立网页

本包用于 `17.0.6-Alpha1261229_1` 测试渠道，构建 73。网页与星桥分开安装。网页宿主需要 Node.js，验证使用 24.16.0，最低要求 22。压缩包已附生产依赖和许可。版本及协议见 `version.json`，地点资料来源见 [资料说明](reports/data-sources.md)。

## 在运行星桥的电脑启动

解压到可写目录，打开星桥。在 `StarBox-Web` 目录运行以下命令。

```powershell
node host.cjs verify
node host.cjs serve
```

浏览器打开 [本机入口](http://127.0.0.1:8899/)。在连接页面保留本站地址，填写设备名并申请配对。在运行星桥的电脑打开 [设备管理](http://127.0.0.1:8787/devices)，核对名称后选择仅本次或记住。只能在这台电脑直接管理授权。每台手机和浏览器分别申请。

浏览器通过同一个站点请求网页、接口和实时事件。宿主默认连接本机 8787 端口的星桥。状态目录默认为本包内的 `deploy`，保存已校验版本及切换记录。设备授权由星桥管理，个人网页设置在浏览器内，换协议、地址或端口后需重新配对。

## 同一局域网的手机访问

以下是 PowerShell 示例。用电脑实际的私有地址替换示例地址，服务窗口保持运行。浏览器输入 `SB_WEB_ORIGIN` 对应地址，不要打开 `www/index.html` 文件。

```powershell
$env:SB_WEB_STATE = 'D:\StarBoxData\Web'
$env:SB_WEB_BIND = '192.168.1.20'
$env:SB_WEB_PORT = '8899'
$env:SB_WEB_ORIGIN = 'http://192.168.1.20:8899'
$env:SB_WEB_BRIDGE = 'http://127.0.0.1:8787'
node host.cjs serve
```

普通 HTTP 仅用于可信局域网，需在线访问。设备无法连接时先检查电脑地址、端口、星桥进程与网络隔离。HTTP 明文传输，其他场景使用 HTTPS。宿主只向管理员指定的固定星桥转发，地址不能含口令、路径或查询参数。

## HTTPS 与反向代理

若由本宿主提供 TLS，在上面的环境中同时指定站点证书和私钥文件。部署者自行保管密钥。设备需要信任证书且站点名匹配。

```powershell
$env:SB_WEB_ORIGIN = 'https://panel.example.org:8899'
$env:SB_WEB_CERT = 'D:\TLS\fullchain.pem'
$env:SB_WEB_KEY = 'D:\TLS\private.key'
node host.cjs serve
```

若在同机 Nginx 终止 TLS，网页宿主绑定 127.0.0.1，`SB_WEB_ORIGIN` 设为 `https://panel.example.org`。宿主的证书和私钥变量留空。在该 HTTPS 站点使用下列配置。根路径交给网页宿主，管理页留在星桥本机。请勿启用包含凭据的请求头、请求体和查询串日志。

```nginx
location / {
    proxy_pass http://127.0.0.1:8899;
    proxy_set_header Host $http_host;
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 90s;
    access_log off;
}
```

HTTPS 和 localhost 支持按版本缓存界面。首次加载完毕且浏览器允许注册 Service Worker 时，同一版本的页面可以离线重开。实时遥测、授权及对讲需要联网。禁止在星桥的管理地址上公开代理。

## 更新和恢复

在另一个终端使用与服务相同的 `SB_WEB_STATE`。先结束对讲和按键操作，保留原版本目录。下列四条命令可依次查看当前版本、检查、安装并再次查看。

```powershell
node host.cjs status
node host.cjs check
node host.cjs update
node host.cjs status
```

在线命令通过固定 GitHub 仓库查找本渠道的签名清单和网页附件。无相应发布时会提示原因。离线更新把 `StarBox-Web.zip`、`starbox-update.json` 和 `starbox-update.json.sig` 放在站点外的同一目录，改用以下命令。

```powershell
node host.cjs check D:\Update
node host.cjs update D:\Update
```

检查只看清单。安装还会检查 ZIP 长度和摘要、内层签名、网页版本和资源，更新内容限于网页。宿主代码或运行依赖有变更时，停止旧服务，使用核实过的完整新包并沿用同一状态目录。维护人员可用 `node host.cjs activate D:\Update\www` 切换至已经签名的新版网页目录。

收到更新后打开站点根路径，等驾驶舱画面加载。旧标签页会提示另开新版。查看 `/_starbox/health` 的 `version`、`build` 和 `id`，确认 `pending` 已变为 `false`。浏览器首次打开新版后两分钟内未确认绘制成功，或关键文件缺失、损坏，入口会恢复上一完整版本。用 `node host.cjs rollback` 手动恢复后，从根路径重新打开页面。若无可恢复版本，请在新目录重新部署已核验的整包。恢复后请在星桥检查授权，已撤销的设备仍需重新申请。

构建 73 等待开场结束、主画面实际绘制后再确认。首次引导、等待电脑批准或星桥离线时也能完成这一检查。浏览器需要能访问网页宿主才能发送确认。如果暂时断网，恢复后请尽快回到当前页。升级会保留相同浏览器、相同站点的槽位和分类顺序。恢复到构建 65 后，旧页面仍可能对分类首位重新排序。
