# 验证清单 · Task welcome-head-healthz（实现步骤本地检查）

本文件为流程验证材料，保留在 Task 分支，不进入最终代码 PR。
正式平台 Green 与四回归点由平台以冻结配方执行；此处仅记录实现步骤的本地原生检查。

## 输入核对
- 冻结基线：`0cc9edd56782f01366f3173d9da8e23582737837`；工作区修订 `cd38fc4b948ebeb930e571c9c0195789223cec73`。
- 平台 Red 回执：`tests.run` operation `7616ed5f-1e17-78c3-c47b-3d0703dac8e2`，candidate `cd38fc4b…`，
  配方仅含 `tests/.devdesk/f5fb7d27-24d8-5f0b-a9f4-eb2714c2e2f1/healthz-method.test.cjs`（node_test），
  结果 9 例：8 failed（均为 `ERR_ASSERTION` 业务断言，实际 404 ≠ 期望 200）、1 passed（GET 契约）、
  0 cancelled/skipped，exit_code 1，无语法/装载/依赖/环境故障。
- 独立测试文件由独立测试作者维护（回执内文件快照 sha256 `bb1c048f…`，含 parseBody、HD-6 pre-probe 快照、HD-7 GET 口径修复）；实现步骤未修改该文件。

## 本地命令（cwd=/work，node v24.13.0）
1. `node --test tests/.devdesk/f5fb7d27-24d8-5f0b-a9f4-eb2714c2e2f1/healthz-method.test.cjs`
   → 9 tests, 9 pass, 0 fail（exit 0）。独立用例全部通过，含 HD-1…HD-9。
2. `node --test tests/screenshots-backend.test.cjs`
   → 10 tests, 10 pass, 0 fail（exit 0）。健康检查测试新增 HEAD 断言，GET 原断言逐条保留。
3. 原始 header 观测脚本（node:http loopback）：
   - `HEAD /healthz` → 200；`Content-Type: application/json`、`Cache-Control: no-store`、
     `X-WelcomeTabs-Health: ready`、`X-WelcomeTabs-Health-Version: 1`；body 0 字节；
     无 Transfer-Encoding / Content-Length；无重复 X-WelcomeTabs 头。
   - `GET /healthz` → 200，body 39 字节（`Transfer-Encoding: chunked`），头与基线一致。
   - `HEAD /api/does-not-exist` → 404（唯一变为 200 的组合仍是 HEAD /healthz）。

## 变更清单核对（AC-4）
- 实现步骤仅编辑 `server.cjs` 与 `tests/screenshots-backend.test.cjs`；
  其余六个正式测试文件、配置、文档未触碰；`tests/.devdesk/<Task UUID>/` 保持独立测试作者版本。
- Git 操作、四回归点回执与合入门禁由平台/授权主体完成（AC-6）。
