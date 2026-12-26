# 发布 remote-workspaces-sidebar

日常开发使用 `dev`。GitHub 默认分支始终保持 `main`，Paseo 从该分支的 HEAD 获取更新。

> **Node 工具链（R140 R7）**：本仓库的开发、测试与发布脚本要求 **Node.js `>=22.15.0`**（`package.json` 的 `engines.node`）。`npm test` 中的 `test:ui-structure` 直接使用 Node 原生 type stripping（`--experimental-strip-types`）及 `module.registerHooks` 装载 `.ts` 用例，低于 22.15（例如本机默认 PATH 的 Node 20）会在选项解析阶段直接失败；请勿为此降级或改写仓库脚本。推荐并已实测 **Node 24**（`v24.24.0`）；如本机默认 Node 低于最低版本，执行 `npm`/`node` 前请在 `PATH` 前置 Node 22.15+/24 可执行目录。Paseo 运行时加载的是已打包插件，不受开发机 Node 20 默认 PATH 直接影响，但复现本文件门禁与发布自检必须使用受支持版本。

发布前后在干净的 `dev` 上运行以下门禁：`npm ci`、`npm test`、`npm run typecheck`、`node --test scripts/release-selftest.mjs`，以及跨端 DOM 静态检查 `git grep -nE "document\.|window\.|localStorage|navigator\.|className=|onClick=" client/ index.client.tsx`（必须 0 命中）。

1. 获取远端状态，确认 `dev` 已同步且本机 `main` 等于远端 `main`，然后运行上述门禁。
2. 运行 `node scripts/release.mjs 0.1.1`，或指定 `patch`、`minor`、`major`。脚本只创建本地提交和附注标签，不推送或更新 Paseo。相同显式版本可在对应的发布提交上重跑而不改动；相对参数每次都开启下一次升版。
3. 确认发布提交的差异只有预期改动，再运行 `npm test` 、`npm run typecheck` 和 `node --test scripts/release-selftest.mjs`。把同一个发布提交快进合并到 `main`，将 `main`、`dev` 和本次标签以一次 `git push --atomic` 推送。不强推，不重打已有标签。
4. 核对远端 `HEAD` 仍指向 `main`，且标签和两个分支都指向发布提交。按允许的时间窗口先用 `paseo plugin update remote-workspaces-sidebar --check` 预览，再用 `paseo plugin update remote-workspaces-sidebar --yes` 更新 Git 安装。用 `paseo plugin ls --json` 确认版本化描述、提交及运行状态。

脚本针对插件根目录下的 `package.json`、`paseo-plugin.json` 和可选的 `package-lock.json`。如 `package.json` 没有 `version`，相对升版从 `0.0.0` 开始。标签和包版本使用稳定版本号。缺少默认描述时先在开发提交中补齐，缺省的翻译描述则保留缺省。脚本不修改依赖版本或把插件安装切到开发目录。
