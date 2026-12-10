# nsh-photo-grid-lab

用 [NSH](https://nsh.dev) 重写的捏合缩放照片墙，移植自 [photo-grid-lab](https://github.com/one-num-three/photo-grid-lab)。

**在线试**：<https://youyou-sudo.github.io/nsh-photo-grid-lab/>（介绍页，独立演示在 `/app/`）

1 / 3 / 5 / 9 / 13 每行连续过渡，手指按住的照片始终待在指尖下；桌面端渲染在手机外框里，手机端全屏。

## 和原版的差别

同一个目标——捏合时让照片停在手指中心——两种解法：

- **原版**：`pads[level]`，捏合时整行往旁边推 N 格，推出去的格子留 `#f8f7f4` 纸色底，就是那排「白色占位图」；空位一直留到滚回顶部才清零。
- **这里**：`drops[level]`，直接把开头 N 张从这一档删掉，后面的照片整体前移，网格全程贴边、没有空白格；向上滚到顶部就把删掉的照片补回，之后锁住，直到下一次捏合。

`drops` 的算法在 `src/grid/layout.ts` 的 `dropsFor`，恢复逻辑在 `src/grid/engine.ts` 的 `syncDrops` / `restoreLeadingPhotos` / `shouldRestoreAtTop`。

## 跑起来

```sh
nsh run                  # --target ios|android|web|macos|linux|windows
nsh test                 # App.test.tsx + src/**/*.test.ts
nsh package --target web
```

网页演示本地预览（产物在 `demo/app/`，不提交）：

```powershell
powershell -File tools/build-web-demo.ps1
python -m http.server 8000     # http://localhost:8000/demo/
```

## 结构

```text
App.tsx          入口：桌面开窗，手机全屏
src/grid/        缩放与渲染：constants / state / photos / layout / frame / engine / Grid.tsx
src/ui/          外壳与浮层：Surface / Header / ZoomDock / DateHud / GestureHint / …
src/i18n.ts      中英字符串
assets/photos/   28 张素材，确定性拼成 864 条记录
icon.png         应用图标，`python tools/make-icon.py` 生成
demo/index.html  网页演示介绍页
```

- 缩放：`z` 连续 0..4 跨档插值，`LEVELS = [1, 3, 5, 9, 13]`，`COUNT = 864`。
- 状态机只有一个：`src/grid/engine.ts`，rAF + 手势 + 控件 + 演示，单指拖动带惯性，越界阻尼 0.38。
- 渲染：`layout.ts` 纯函数算栅格，`frame.ts` 出不可变帧，`Grid.tsx` 只负责画。
- 864 格不是 864 张图：28 张 JPG 取模重复，日期 HUD 以 2026-10-08 为第 0 条、每 18 条一天。

## CI

- `pages.yml`：`debian:trixie-slim` 容器里用 [setup-nsh](https://github.com/native-shell/setup-nsh) 装 nsh → `nsh package --target web` → 发布到 Pages。
- `release.yml`：master 更新或手动触发，并行构建 linux（tar.gz / deb / rpm / tui / web）、windows、macOS + iOS、Android，挂到 Release（默认滚动 `nightly`）。GitHub 的 macOS runner 经常排不到队被取消，这种情况其余平台的产物照常发布，重跑补上 macOS 即可。

首次启用：Settings → Pages 的 Source 选 GitHub Actions；Actions 的 Workflow permissions 放开到 Read and write。
