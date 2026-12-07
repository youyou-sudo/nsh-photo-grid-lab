# nsh-photo-grid-lab

用 [NSH](https://nsh.dev) 写的照片网格 demo：一个可以捏合缩放的照片墙。桌面端渲染在手机外框里，手机端全屏。

```text
App.tsx            入口：桌面开窗，手机全屏
App.test.tsx       冒烟测试
src/grid/          网格核心：constants / state / photos / layout / frame / engine / Grid.tsx
src/ui/            外壳与浮层：Surface / Header / ZoomDock / DateHud / GestureHint / HomeIndicator / Loading / Shade
src/i18n.ts        中英字符串表
ext/                Rust nshm（可选，目前为空）
assets/photos/     28 张内置照片
nsh.json           应用清单与 nshm 依赖
```

## 运行

```sh
nsh run                        # 本机后端；--target ios|android|web|macos|linux|windows
nsh check                      # 类型检查 TSX
nsh test                       # 跑 App.test.tsx 与 src/**/*.test.ts，headless；--target 上平台
nsh package --target web       # 或 ios|android|macos|linux|windows
cargo test                     # 在 ext/<crate> 里跑 Rust 测试
```

TSX 改动热更新，Rust 改动重新构建并重启。`.nsh/` 是 NSH 的生成目录（runner 源码、默认包、生成的类型声明），不要提交。

测试：`App.test.tsx` 两个冒烟用例（渲染出「每行 3 张」，按缩小按钮后变「每行 5 张」），`src/grid/layout.test.ts` 八个布局与帧计算单测。

## 这个网格怎么工作

- **缩放模型**：`z` 是 0..4 的连续值，跨档插值；每档列数 `LEVELS = [1, 3, 5, 9, 13]`（`src/grid/constants.ts`），照片 `COUNT = 864`。
- **交互与状态**：都在 `src/grid/engine.ts`，唯一可变的状态机（rAF 循环 + 手势 + 控件 + 演示）。双指捏合、Ctrl/⌘ + 滚轮缩放；单指拖动加惯性（越界阻尼 0.38）；单击选中留白环，<300ms 双击跳档；底部 ZoomDock 有缩小/放大按钮和 5 档密度滑块；「演示」按钮循环跑 `[2,3,4,3,2,1,0,1]`，每档 760ms；中英文切换在 `src/i18n.ts`。
- **帧渲染**：`src/grid/layout.ts` 是纯函数栅格数学，`src/grid/frame.ts` 由 state 算出不可变渲染帧（`computeFrame` / `hitTest`），`src/grid/Grid.tsx` 只负责把帧画成 View，样式对象内联读 signal，动画期间不重建 View。
- **864 格的来源**：不是 864 张真图。`assets/photos/` 里 28 张 JPG，`src/grid/photos.ts` 用确定性取模把它们重复拼成 864 条记录（ratio 夹在 0.66..1.3）；日期 HUD 以 2026-10-08 为第 0 条，每 18 条前进一天。

## 加 Rust

```sh
cargo new --lib ext/<name>
nsh add --path ext/<name>
```

在 `lib.rs` 里用 `registry.register::<…>()` / `.module::<…>()` / `.class::<…>()` 分别注册组件 / 模块 / 类，首次构建会生成 `.nsh/types/<name>.d.ts`，TSX 即可 `import` 使用。新建的 crate 里写上 `nsh-core` / `nsh-base` 依赖，版本与 `nsh` CLI 对齐（当前 0.8.x）。仓库里没有 package.json / npm。

原先脚手架自带的 `ext/nsh-photo-grid-lab-native`（`Badge` / `Format` / `Counter` 示例）已移除；界面完全由 TSX 实现，删掉它不影响构建与测试。
