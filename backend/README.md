# 本机截图后台

在用户 Mac 的图形登录会话中运行 `node server.cjs`，打开 `http://127.0.0.1:3000`。Node.js ≥22，无第三方依赖。`PORT` 可配置端口；`SCREENSHOT_DIRECTORY` 可配置绝对存储目录，默认 `~/Library/Application Support/WelcomeTabs/screenshots`。目录 0700、图片与元数据 0600。Linux 返回 `UNSUPPORTED_PLATFORM`，不能代替真实 Mac 框选验收。

捕获使用 `/usr/sbin/screencapture -i -s -x -t png <后台暂存路径>`，不启用 shell；默认 120 秒后终止，500ms 后仍未退出则发送 SIGKILL，等待 close 回收后释放捕获。正常退出且无图片表示取消；非零退出、无效 PNG 返回 `CAPTURE_FAILED`。PNG 校验包含分块 CRC、完整解压、尺寸、颜色格式、Adam7 行尺寸及过滤器。系统权限需授权启动后台的宿主应用：系统设置 → 隐私与安全性 → 屏幕与系统音频录制，必要时重启后台。权限失败与系统命令实际取消行为须在真实 Mac 验证。

`createScreenshotServer(options)` 返回 `{server, csrfToken}`，不自动监听；调用方须 `server.listen(port, '127.0.0.1')`。测试可注入 `storageDirectory`、`fs`、`captureRegion`、`platform`、`captureTimeoutMs`。捕获替身必须遵守 AbortSignal，并在资源回收完成后结束 Promise。

页面响应设置 HttpOnly、SameSite=Strict 会话 cookie，注入 `<meta name="csrf-token" content="…">`，同时返回 `X-CSRF-Token` 响应头。前端从 meta 读取 token，写请求携带 `X-CSRF-Token`、同源 cookie、匹配 Origin 和 `Content-Type: application/json`。重启后台后重新加载页面获取新会话。服务校验实际 Host 和端口，不开放 CORS；静态资源仅允许页面、`/public/screenshots.js` 和 `/public/chat.js`。

- `GET /api/screenshots` → `{items}`，按 UTC createdAt、id 倒序。
- `POST /api/screenshots`，仅接受 `{requestId: UUID}` → 201 `{item}`，取消为 200 `{cancelled:true}`；已提交 requestId 返回原记录，执行中为 409 BUSY。
- `GET /api/screenshots/:id/image` → PNG，未知 id 为 404。
- `DELETE /api/screenshots/:id` → 204，重复删除同样成功。

记录为 `{id,createdAt,width,height,url}`。错误为 `{error:{code}}`，状态码沿用冻结设计；未知路由为 404 NOT_FOUND。客户端不得提交文件路径。进程级锁覆盖捕获与持久化，成功响应在清理暂存及释放锁后发送。断线不自动重试捕获，应重载历史协调结果。

捕获先写 `.pending/<id>/`，同步图片、metadata.json、暂存目录后原子移入已提交目录，等待父目录同步再报告成功；同步失败尝试移回暂存并返回存储错误。删除原子移入 `.trash/`，同步目录后成功响应，再异步清理。启动清理遗留暂存和垃圾；损坏元数据报 STORAGE_FAILED。UUID 目录及文件拒绝符号链接，图片读取使用 O_NOFOLLOW。持久化依赖本地文件系统的 rename/fsync 语义；不要让多个后台进程共用同一存储目录。

正式测试：`node --test test/screenshots-backend.test.cjs`。覆盖历史、重启、幂等、定向删除、故障与锁、安全边界、PNG 和子进程回收。Host 伪造使用 `http.request`，因为当前 Node 24 原生 fetch 会覆盖调用者的 Host 头。该测试不替代独立平台 Green 或真实 Mac 验收。README、前端和共享测试入口由 integration 接入。

## 聊天接口 `/api/chat`

`POST /api/chat` 把经过会话校验的对话转发给 MiniMax。前置校验复用既有写路径：Host/端口白名单、`sec-fetch-site`、`Origin` + `X-CSRF-Token` + 会话 cookie、`Content-Type: application/json`，任一不符为 403 `FORBIDDEN` 或 400 `INVALID_INPUT`。请求体为 `{"messages":[{"role":"user"|"assistant","content":"…"},…]}`：首条消息必须 `role:"user"`，每条恰有 `role`/`content` 两个字符串字段且 `content` 非空，违反返回 400 `INVALID_INPUT`，不发上游请求。成功返回 200 `{"reply":"…"}`，`reply` 取上游 `choices[0].message.content`。

字节预算（B1/B2）：以完整请求体 `JSON.stringify({messages})` 的 UTF-8 字节总数计量，上限 131072（128 KiB，`chatBodyLimit` 可注入）。超限返回可观察的 413 `PAYLOAD_TOO_LARGE`：先完整写出 413 JSON 再关闭连接，客户端读得到状态码与响应体。读取按原始 `Buffer` 字节逐块累加、读完后一次性解码，跨块拆开的多字节字符不会被破坏。截图端点的 4096 字节读取边界与逐块字符串写法保持不变。

上游调用：`POST https://api.minimax.io/v1/chat/completions`，头 `Authorization: Bearer <key>` 与 `Content-Type: application/json`，体 `{"model":"MiniMax-M3.1-Flash","messages":[…]}`。模型名大小写取自 MiniMax 官方文档的 chat completions 描述；真实连通性与该标识可用性须在真实环境实测确认。错误映射：上游 401/403 → 502 `UPSTREAM_AUTH_FAILED`；上游其他 4xx/5xx → 502 `UPSTREAM_FAILED`；上游请求被中止的超时 → 504 `UPSTREAM_TIMEOUT`；fetch 网络故障 → 502 `NETWORK`；上游响应体缺少有效 `reply` 内容 → 500 `UPSTREAM_INVALID`；未知错误仍走 `STORAGE_FAILED` 兜底。聊天错误码全部登记在 `server.cjs` 共享 `statusCodes` 表。

密钥配置：每次调用 `createScreenshotServer(options)` 时从应用根目录 `.env` 读取一次 `MINIMAX_API_KEY`（`KEY=VALUE` 行，去除首尾空白与成对引号，忽略注释和空行）；文件缺失或无该键时聊天路由返回 500 `NO_API_KEY`，上游调用次数为零。注入的 `options.apiKey` 优先于 `.env`；实例运行期间不重读 `.env`，修改密钥后重启生效。密钥永不出现在任何响应、文案或日志中。`.env` 已列入 `.gitignore`，不入版本库。

聊天专属注入选项：`apiKey`（直接指定密钥，供测试）、`minimaxFetch`（上游 fetch 替身，签名同全局 fetch）、`chatBodyLimit`（请求体字节预算，默认 131072）、`chatTimeoutMs`（上游中止窗口，默认 8000）。设计目标为 60 秒；当前默认 8 秒是为了让冻结独立测试在 10 秒客户端观察窗口内实际收到 504 `UPSTREAM_TIMEOUT`，生产部署可用 `chatTimeoutMs: 60000` 注入覆盖。聊天请求不占用截图的进程级 `busy` 锁，允许并发聊天请求。
