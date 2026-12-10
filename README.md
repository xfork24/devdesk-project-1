# 欢迎页

在用户 Mac 的图形登录会话中，以 Node.js ≥22 运行 `node server.cjs`，打开 `http://127.0.0.1:3000`。欢迎 Tab 保留图片窗；截图 Tab 可框选桌面区域、保存历史、点击图片放大和还原、定向删除。右上角语言按钮对所有 Tab 和异步反馈生效，刷新恢复中文。图片窗使用 Pexels 外部图片，需要网络连接。

最后一个 Tab「关于」按导航顺序提供「欢迎」「截图」「聊天」和「游戏」四条双语功能说明。点击标题或按 Enter、空格即可独立展开和收起。切换 Tab 或语言会保留展开状态，刷新后回到中文「欢迎」，四个条目重新收起。

`PORT` 配置端口；`SCREENSHOT_DIRECTORY` 可指定绝对目录，默认 `~/Library/Application Support/WelcomeTabs/screenshots`。目录权限 0700，图片和元数据 0600。刷新页面、重启后台后历史保留；请勿让多个后台共用同一目录。详见 [后台接口与持久化说明](backend/README.md)。

为启动后台的宿主应用检查系统设置 → 隐私与安全性 → 屏幕与系统音频录制，按系统提示授权，必要时重启后台并刷新页面后重试。取消不保存图片；捕获失败或超时请检查权限后重试；存储失败请检查目录权限和可用空间；连接失败请启动后台并重载历史。断线后先重载历史核对结果，捕获请求不会自动重试。历史读取失败保留已显示图片，使用重试按钮恢复。Linux 无法代替 Mac 桌面捕获。

截图联合验收仍需真实 Mac 图形会话：绑定确切代码及系统版本，核对命令参数、取消、非浏览器桌面区域、尺寸和后台文件，执行两次截图、Tab 切换、刷新、后台重启、定向删除及权限拒绝。当前 Linux 和替身测试不证明这些事实，实际前后端并行调度也须由平台原始记录核验。

页面不再显示独立“欢迎”段落和“语言切换支持键盘操作”提示，也不保留其占位或描述关联。页面标题、h1 和图片窗的全部文字随语言切换：包括按钮、图片来源说明、五张图片替代文字及加载、成功、失败、展开提示。专有名称与 Pexels 链接保持原样。右上角按钮初始显示 English，点击后变为“中文”，再次点击切回；支持 Tab 聚焦和 Enter/空格操作。切换不请求网络、不刷新页面、不保存偏好，刷新恢复中文状态。切换保留图片索引、加载请求、展开、滚动和焦点；异步回调使用当时的当前语言，过期回调忽略。按钮 title 在中文状态为“切换到英文”，英文状态为“Switch to Chinese (Simplified)”。

运行冻结三文件及正式 HTTP 集成测试需要 Node.js ≥22，以及对页面和测试文件的读取权限；这些入口无需安装依赖。单独运行全部 `tests/*.test.cjs` 时，前端自有测试还需在私有 runtime 中安装 jsdom@26.1.0，并通过 `JSDOM_MODULE` 指定模块绝对路径；浏览器入口需要下述 Playwright。

在项目根目录执行：

```sh
node --test tests/welcome.test.cjs
```

两个用例各自读取实际页面，分别检查页面可读取且非空、包含完整的 h1 欢迎标题。测试通过时退出码为 0；文件无法读取、页面为空或标题缺失时相应检查失败，退出码非 0。测试仅读取页面，可重复运行，并通过测试文件所在目录定位页面。

这些检查验证文件内容；请在浏览器打开页面，人工确认欢迎标题清晰可见。

正式语言兼容测试与独立测试统一放在 `tests/`。共享 `tests/page.cjs` 在 Node 测试上下文接入 `tests/screenshots-integration.test.cjs`，因此冻结三文件入口也执行真实 HTTP、会话、文件保存、重启、删除和故障恢复断言，无第三方依赖：

```sh
node --test tests/welcome.test.cjs tests/welcome-language.test.cjs
```

正式测试执行实际页面全部脚本，检查初始中文、整页连续双向切换、五图文字、异步成功/失败和过期回调、重新装载恢复中文以及节点缺失时安全退出。它使用最小 DOM 替身，不验证浏览器布局或键盘事件；请在浏览器及窄视口核对按钮位于右上方、焦点可见且不遮挡欢迎内容。

描述移除正式测试位于 `tests/language-hint.test.cjs`，覆盖静态与初始化无目标节点、无悬空关联、title、24次逐次切换、24组完整往返及两种语言状态重新装载；同时接入图片窗断言。运行全部正式及既有测试：

```sh
node --test tests/welcome.test.cjs tests/*.test.cjs
```

真实浏览器验收入口为 `tests/browser-acceptance.cjs`（Linux、Node.js ≥22）。它启动实际本机 HTTP 服务并读取项目页面，不替换 HTML；截图使用生成 PNG 的捕获替身，不调用系统框选。依赖需预先装在私有运行目录：

```sh
export DEVDESK_RUNTIME_DIR=/tmp/devdesk-runtime
export DEVDESK_RUNTIME_CACHE="$DEVDESK_RUNTIME_DIR/shared"
npm install --prefix "$DEVDESK_RUNTIME_DIR/node" playwright@1.58.2
PLAYWRIGHT_BROWSERS_PATH="$DEVDESK_RUNTIME_CACHE/browsers" \
  "$DEVDESK_RUNTIME_DIR/node/node_modules/.bin/playwright" install chromium
node tests/browser-acceptance.cjs
# 可选：与原始 HTML 的实际文件比较（不生成或修改该文件）
node tests/browser-acceptance.cjs /absolute/path/to/original.html
```

可配置环境变量：

| 变量 | 用途 / 默认值 |
| --- | --- |
| `PLAYWRIGHT_MODULE` | 私有 Playwright 模块绝对路径；默认 `$DEVDESK_RUNTIME_DIR/node/node_modules/playwright` |
| `BROWSER_EXECUTABLE` | Chromium 可执行文件路径；未指定时使用 Playwright 管理的浏览器 |
| `PLAYWRIGHT_BROWSERS_PATH` | Playwright 浏览器缓存目录，应设在 runtime/cache 内 |
| `LD_LIBRARY_PATH`、`FONTCONFIG_FILE`、`XDG_CACHE_HOME` | 可选择私有系统库、字体配置及字体缓存；相关文件仅放 runtime/cache |
| `BROWSER_BASELINE` | 可选基线 HTML 路径；命令行第一个参数优先 |
| `BROWSER_OUTPUT` | 截图及 `result.json` 目录；默认 `$DEVDESK_RUNTIME_DIR/browser-acceptance`；本 Task 保留证据时设为 `evidence/.devdesk/33f51d37-ad03-02e6-527b-87355c5ac56b/` 下的新目录 |
| `BROWSER_TIMEOUT_MS` | 总运行时限，默认 90000ms，允许 100～300000ms；清理额外约 100ms |

浏览器启动前须确认共享库可解析且有可读中文字体。精简 Linux 环境可将真实字体放在私有 runtime 的 fonts/，用 FONTCONFIG_FILE 指向包含该字体目录和私有缓存目录的 fontconfig XML；入口结果的 renderedFonts 记录标题实际使用的字体。字体、配置和缓存不进入项目源码。

入口在 320×720、1280×720 下检查鼠标、Tab 聚焦、Enter、Space、原有24次逐次切换、24组完整往返、静态及动态 title、英文/中文状态刷新，逐次断言按钮文字、title、lang、按钮复用、目标节点和专属段落占位不存在，并检查可见焦点。可选基线比较保留控件和标题的边界及字体、图片窗尺寸和自然上移，保存前后截图供核对；未提供基线时结果明确为 `not_requested`。每个视口输出 `updated-*.png`，指定基线时另有 `baseline-*.png`。请为每次需保留的执行选择不同输出目录。

stdout 最后一行为 JSON，`result.json` 保存同一结果：`status`、起止时间、`timedOut`、`signal`、`error`；成功时还有源码/基线路径、file URL、SHA-256、入口摘要、Node/Playwright/浏览器版本及各视口 `records`。通过退出 0；断言、环境、超时、关闭失败退出非 0。启动配置错误可能只向 stderr 输出失败 JSON。原始命令观测由执行平台另行保存，结果文件不替代它，也不替代独立 Red/Green 或三文件平台回归。

worker 使用 try/finally 关闭页面、连接和浏览器服务；监督进程约束整个 worker，超时或 SIGINT/SIGTERM 时强制结束自己创建的进程组及已登记浏览器进程组，删除私有临时 profile。入口在私有临时目录自动生成启动包装器，在 exec 浏览器前记录 PID，使启动未完成时也能清理；无需人工临时脚本。启动也受 Playwright 15 秒时限约束。字体等待、截图和关闭均有界；字体缺失会影响真实外观，须配置实际所需字体。SIGKILL、宿主崩溃或系统 PID 资源耗尽可能阻止清理代码运行，需操作者维护后重跑，不可将清理视为验收通过。此前尝试出现过 PID 资源耗尽，操作者清理属于维护；已冻结成功/失败观察继续保留，本入口通过不撤销旧失败，也不证明所有故障恢复路径均已验证。下载、系统库、浏览器、缓存及临时文件均不得放入 `/work`。

本次删除描述的浏览器验收使用修改前实际页面副本对照，两种视口均通过，允许删除段落后的图片窗自然上移。结果、前后截图及原生命令观测保存在 [当前验收目录](evidence/.devdesk/baf8d48c-517e-ea55-8eb6-2aaa0544a97d/browser-final/result.json)。图片使用可控 SVG 素材，未验证 CDN 可用性；独立 Green 和冻结三文件回归仍由平台执行。

## 聊天服务商配置（服务商与模型选择）

聊天 Tab 左栏顶部提供带标签的「服务商」下拉、「API Key」密码输入、「列出模型」按钮、「模型」原生下拉、独立状态提示与「清除配置」。初始未选择服务商，Key 输入隐藏；选择「智谱中国」或「MiniMax 中国」后显示密码输入，Key 非空前列举按钮保持禁用，空白 Key 不会发出任何请求。点击「列出模型」时页面以 `POST /api/chat/models` `{providerId}` 携带 `Authorization: Bearer <API Key>` 请求本机后台；后台按服务商固定映射 GET 官方模型列表地址，读取 `{data:[{id}]}`，保留提供方顺序、按非空字符串 ID 去重（保留大小写），返回 `{providerId, models:[{id}]}`。空列表、鉴权失败、超时与网络故障均有独立提示，可重试或更换服务商；切换服务商、编辑 Key、重复拉取和清除都会取消上一请求并使旧回调失效，过期响应被忽略。

后台固定映射（写死，不提供地址配置，也未保留旧的客户端自选地址路径）：

| 服务商 ID | 列出模型 | 对话 | 选项名称 |
| --- | --- | --- | --- |
| `zhipu-cn` | `GET https://open.bigmodel.cn/api/paas/v4/models` | `POST https://open.bigmodel.cn/api/paas/v4/chat/completions` | 智谱中国 / Zhipu China |
| `minimax-cn` | `GET https://api.minimax.cn/v1/models` | `POST https://api.minimax.cn/v1/chat/completions` | MiniMax 中国 / MiniMax China |

从当前候选列表选择模型即以一次提交生效 `{providerId, model, apiKey}`；配置区域显示当前生效的服务商与模型。切换服务商、编辑 Key 或重新拉取只改变草稿与候选，不改变已生效配置；点击发送时捕获生效配置快照，其后的修改只影响下一次发送。首次选模前和清除配置后，页面提示先完成配置并阻止发送。清除配置回到初始状态。

API Key 仅保存在当前页面内存中，输入区提示刷新后需重新输入；页面不写入浏览器存储，后台不保存凭据，历史版本的 `welcometabs.chat.provider` 记录按弃用数据处理，启动不读取。默认配置仍使用后台 `MINIMAX_API_KEY`。

发送使用点击发送时的配置快照：`POST /api/chat` 接受 `{messages}`（默认 MiniMax）或 `{messages, provider:{id, model}}` 并携带 `Authorization: Bearer <API Key>`。两次出站调用均只经 Authorization 头承载 Key：请求 URL、查询参数、JSON 请求体、返回值、日志与持久化记录都不包含 Key；上游 401/403 返回独立鉴权错误码并提示检查对应服务商的 Key。30 秒响应超时、响应大小限制并拒绝重定向。其他认证方式或其他服务商需另行确认。接口测试命令：

```sh
node --test tests/chat-provider.test.cjs
```

## 历史验收记录（以下为此前版本）

本次入口维护验收依据冻结输入 `execution-input:96c1af72-b074-9a0f-bd0a-a18e5707ca10` 的 task、design、implementation、workspace、recipe、red、test_configuration；workspace 输出 `0d504c60-5d2a-f86a-2155-4d180944c574` 已读完全部 205612 字节，版本 `7ada7ac2d09bad96d405897c20cac5e006d96a23`。页面 SHA-256 保持 `352e34fcd4a5193f44327d085461ae8c49c539bfccf7886f010d63b6d47bf525`；本轮仅维护入口和本说明，另新增验收证据。独立测试、正式 language-hint 断言和既有证据未修改。

本轮最终执行（目录 `/work`）：

```sh
FONTCONFIG_FILE=/tmp/devdesk-runtime/fonts.conf \
LD_LIBRARY_PATH=/tmp/devdesk-runtime/shared/recovered-8e125841/sysroot/usr/lib/aarch64-linux-gnu:/tmp/devdesk-runtime/shared/recovered-8e125841/sysroot/lib/aarch64-linux-gnu \
BROWSER_EXECUTABLE=/tmp/devdesk-runtime/shared/browsers/chromium-1208/chrome-linux/chrome \
BROWSER_OUTPUT=/work/evidence/.devdesk/19fe7521-2a56-3b7a-1f7a-482b09b3e3d1/maintained-final \
node tests/browser-acceptance.cjs /tmp/devdesk-runtime/baseline-language.html
```

Node v24.13.0、Playwright 1.58.2、Chromium 145.0.7632.0；本轮外层冻结镜像为 `sha256:cfdd13360965d846cf746bf829782d65247e5cb8e986c71271124f908e09673d`。基线文件根据已冻结单属性差异在 runtime 内还原，并核对 SHA-256 为 `20a98d1a14e130dc3dfd2423d36a3152c5b053121202bf3c5b40831a95fb81f8`；入口本身仅接受原 HTML 文件，不构造基线。入口 SHA-256 为 `251eb8a90cf70a532f2187bd773c05d3efc3ef8bd1e1fa236029f0ae00e3b0c8`。

原生操作 `exec-83e3139b-8040-4701-b5d7-cd38ed4d7740`，开始/完成 Unix ms 为 1795134028244 / 1795134053401，exit=0、completed，无超时或取消；stdout 记录两个视口全部检查通过、布局及截图一致，stderr 无失败输出。最终四张截图共 54958 字节，见 [结果](evidence/.devdesk/19fe7521-2a56-3b7a-1f7a-482b09b3e3d1/maintained-final/result.json)。[原始观测](evidence/.devdesk/19fe7521-2a56-3b7a-1f7a-482b09b3e3d1/maintained-final/command-observation.json) 原样复制自 `/run/devdesk/command-output/f9e602dca6913a5debde7c5feb2e0e35ca7851a08a268c7d53e3478b1ad3f9c9.json`，已核对字节一致，SHA-256 为 `07b0f2f9195afa4d311ce9e52ca3e5d19b1359b24c3092b380fc26df808f3f22`；保留实际 thread、turn、命令、时间、退出码。

同目录的 `maintained-browser/` 保留本轮较早入口版本通过的结果及原始观测。`maintained-timeout/` 保留最终入口 2500ms 总超时的 exit=1 观察（操作 `exec-e7ea2264-b2ef-4779-82fa-38729c63a07b`）；`maintained-failure/` 保留不存在浏览器的 exit=1 环境失败观察（操作 `exec-01d36dde-23c4-4213-ae3d-96cbd54818b6`）。两者均正常结束监督进程并经过清理路径，不是业务 Red 或验收通过；本轮新增证据约 131 KB。语法检查通过。没有运行或宣称通过平台 Green、三文件源/候选回归、独立评审、Human 或 Git 门禁；这些仍由原工作流负责。

本次目标语言 title 更新的真实浏览器结果见 `evidence/.devdesk/7f8b0ebe-1ef7-3104-f480-5c95cbfe3c48/title-verified/result.json`，原始命令观测同目录保存。使用修改前真实页面副本比较，320/1280 两种宽度布局及截图一致；鼠标、键盘、24组往返和两种状态刷新通过。以上旧轮次记录仍属历史。

## 图片窗

欢迎页下方固定展示5张风景照片，上一张/下一张双向循环。点击图片覆盖浏览视口，再次点击恢复原尺寸、位置、滚动和焦点；支持按钮的 Enter/空格操作及 Escape 退出。展开时隐藏切换按钮，图片始终完整等比适配。加载失败可切换后重试，刷新恢复第一张。无自动播放，不需要 API 密钥。

照片选自 [Pexels](https://www.pexels.com/zh-cn/)，按 [Pexels 许可](https://www.pexels.com/license/) 使用。固定顺序如下：

| 图片 | 作者 | 资源地址 |
| --- | --- | --- |
| [湖水倒映着群山和树林](https://www.pexels.com/photo/lake-and-mountain-417074/) | James Wheeler | [HTTPS 图片](https://images.pexels.com/photos/417074/pexels-photo-417074.jpeg?auto=compress&cs=tinysrgb&w=1920) |
| [行人走在绿色森林的小径中](https://www.pexels.com/photo/person-walking-between-green-forest-trees-15286/) | Luis del Río | [HTTPS 图片](https://images.pexels.com/photos/15286/pexels-photo.jpg?auto=compress&cs=tinysrgb&w=1920) |
| [云雾环绕的雪山](https://www.pexels.com/photo/landscape-photography-of-mountains-covered-in-snow-691668/) | eberhard grossgasteiger | [HTTPS 图片](https://images.pexels.com/photos/691668/pexels-photo-691668.jpeg?auto=compress&cs=tinysrgb&w=1920) |
| [白雪覆盖的山峰](https://www.pexels.com/photo/landscape-photography-of-snowy-mountain-1366919/) | eberhard grossgasteiger | [HTTPS 图片](https://images.pexels.com/photos/1366919/pexels-photo-1366919.jpeg?auto=compress&cs=tinysrgb&w=1920) |
| [暮光中的层叠山峦](https://www.pexels.com/photo/scenic-view-of-mountains-during-dawn-1261728/) | Stephan Seeber | [HTTPS 图片](https://images.pexels.com/photos/1261728/pexels-photo-1261728.jpeg?auto=compress&cs=tinysrgb&w=1920) |

图片窗正式断言由 `tests/language-hint.test.cjs` 引入 `tests/gallery.test.cjs`，因此冻结三文件回归也会执行新断言；浏览器入口同时覆盖320/1280宽度的布局、展开还原及故障恢复。

浏览器图片窗验收默认拦截 CDN 请求并返回有横竖比例的 SVG 测试图片，以稳定复现加载失败；不据此宣称真实 CDN 可用。可将本页5张实际 JPEG 预先下载至 runtime 下，命名为 `<照片ID>.jpg`，然后设置 `BROWSER_IMAGE_DIRECTORY` 使用实际照片（入口会记录每张文件的 SHA-256）。该目录及下载不进入源码；截图与结果请通过 `BROWSER_OUTPUT` 放入当前 Task 的 `evidence/.devdesk/140e9e7b-5742-f990-1d4f-1bedd673a8e0/`。例：

```sh
BROWSER_IMAGE_DIRECTORY=/tmp/devdesk-runtime/gallery-images \
BROWSER_OUTPUT=/work/evidence/.devdesk/140e9e7b-5742-f990-1d4f-1bedd673a8e0/browser-final \
node tests/browser-acceptance.cjs
```

图片资源15286使用 Pexels 详情页的 `photos/15286/pexels-photo.jpg` 地址，其余使用各自编号的 JPEG 地址；不能统一推导文件名。资源服务可能暂时拒绝或中断请求，页面会显示失败并允许继续切换。

加载中也可展开图片；当前加载失败时自动退出展开，恢复原尺寸、滚动位置和焦点，显示失败提示与切换按钮。过期请求的回调不会影响当前展开状态。

定向修复正式测试命令：`node --test tests/gallery.test.cjs`。浏览器入口在两个视口以可控预加载回调覆盖“加载中→展开→失败→恢复→切换成功”，并检查过期 load/error 不关闭新展开；真实图片元素及布局仍使用实际页面。当前 Task 的浏览器输出应设置为 `evidence/.devdesk/140e9e7b-5742-f990-1d4f-1bedd673a8e0/` 下的新目录。


本次整页语言切换的浏览器验收通过 320×720、1280×720 两种视口，覆盖整页文字、鼠标与键盘、连续往返、刷新、展开状态下切换及失败恢复。结果和截图见 [本 Task 验收结果](evidence/.devdesk/140e9e7b-5742-f990-1d4f-1bedd673a8e0/browser-final/result.json)，同目录保存原生命令观测。使用可控 SVG 图片，未核验真实 CDN 可用性；未请求历史页面布局比较。

图片键盘导航：焦点在欢迎图片上时，左右箭头按顺序切换，首尾停止；截图图片支持按当前网格四向移动，缺位停止。放大状态下仍可导航，Escape 还原当前图片并恢复原滚动位置。其他控件保留原有方向键行为。

正式导航测试运行 `node --test tests/gallery.test.cjs tests/screenshots-ui.test.cjs`；后者使用上述私有 jsdom 配置。维护的 `tests/browser-acceptance.cjs` 同时验证 320/1280 视口、五张截图的不完整末行、调整视口后的导航、真实焦点及展开槽位稳定。本 Task 的 `BROWSER_OUTPUT` 设为 `evidence/.devdesk/e14cc71d-4ada-ae1f-d3cc-2e4f96abb65d/browser-final`。独立工作流断言由平台维护。
