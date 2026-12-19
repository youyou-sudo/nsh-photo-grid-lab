# 变更记录

本项目遵循[语义化版本](https://semver.org/lang/zh-CN/)。此前的版本见 git 历史与 GitHub Releases。

## 1.3.1 - 2026-12-19

行为正确性版本：按「技术决策版」方案处理三项有明确规则、不依赖真机的问题。

### 变更

- **顶部恢复语义**：不再用常数化的松手速度判断，改为「用户意图 + 顶部滞回锁存」。
  - 意图来自手势方向：拖动、滚轮、键盘、松手速度各自更新；用户反向操作会清除意图。
  - 位置锁存进入阈值 2dp、离开阈值 8dp，避免在边缘抖动。
  - 惯性回弹导致物理速度反向时，意图不受影响；只有真正到达顶部附近才恢复被隐藏的照片。
- **MotionPolicy**：动效策略集中到 `src/motion/`（`policy` / `preferences` / `transitions`），启动时读取一次系统「减少动态效果」。统一控制缩放落定动画、松手惯性、自动演示与界面过渡；减少动态效果时自动演示按钮禁用，手指直接驱动的缩放/拖动反馈保留。
- **可注入单调时钟**：`src/grid/motion/clock.ts` 成为手势与动画时间戳的唯一来源；测试用虚拟时间驱动真实速度追踪器，甩动测试不再依赖宿主计时器分辨率，释放速度可精确断言（1875 dp/s）。

### 验证

- `nsh check`：无类型错误。
- `nsh test`：59 个测试，连续 18 次运行全部通过。

## 1.3.0 - 2026-12-19

产品体验升级：让照片墙具备完整的浏览体验，不改变既有交互模型。

### 新增

- **日期导航**：点击日期药丸打开日期面板（DatePicker），可逐日前后跳转；跳转保留当前缩放档位，自动让出捏合隐藏的开头照片，并给落点照片打上选中环。
- **照片详情层**（PhotoViewer）：单击照片（等过双击窗口）打开大图，显示拍摄日期与「第 N 张，共 M 张」，可返回照片墙。
- **返回原位置**：详情层只是覆盖层，不触碰 z、scroll、drops、anchor，关闭后回到打开时的精确位置。
- 空图片集状态与图片加载失败 UI：基础档位加载失败时瓦片画占位色块，详情层显示失败提示。
- 无障碍：日期药丸、日期面板按钮、详情层返回按钮都有标签；日期跳转会通过 LiveRegion 播报；新增文案均有中英文。
- Reduced Motion：界面过渡经 `motionMs()` 统一处理，系统要求减少动态效果时过渡时长为 0（缩放动画此前已缩短）。
- 新增文案：日期导航、详情层、失败与空状态（`src/i18n.ts`）。

### 变更

- `DateHud` 从展示组件变为可交互按钮；日期面板状态 `datePanelSignal` 在 `src/ui/DatePicker.tsx`。
- 单点与双击的衔接：单击后 300ms 内再次点击取消打开详情并执行双击缩放；开始拖动或捏合会取消待打开的详情。
- `DAY_SIZE = 18` / `DAY_COUNT = 48` 移入 `src/grid/constants.ts`，`formatDate`、日期跳转与日期面板共用。
- `Grid.tsx` 导出 `srcFor` / `placeholderFor`，详情层复用同一套「就绪档位 + 常驻占位图」绑定。
- 动画清理（按审计报告）：删除从未读取的 `Animation.startPanX`；`ease()` 的归一化常数提升为模块常量；`tick()` 内不再为已保证的下一帧重复请求；交叉淡化改用自身时钟，避免同一 VSync 内被推进两次。
- `nsh.json` 版本升至 1.3.0（build 5）。

### 验证

- `nsh check`：无类型错误。
- `nsh test`：59 个测试全部通过（新增日期跳转与详情层位置保持的端到端测试）。

## 1.2.0 - 2026-12-19

核心架构与图片系统升级：拆分 `engine.ts` 的内部职责，解耦照片记录与图片来源，不改动用户已熟悉的交互。

### 新增

- `src/grid/input/`：`pinch.ts`（双指捏合与触控板捏合的缩放数学，两条路径共用）与 `wheel.ts`（滚轮行/点归一化）。
- `src/grid/motion/`：`velocity.ts`（80ms 窗口的最小二乘速度追踪）与 `fling.ts`（惯性衰减、精确积分位移、释放速度钳制）。
- `src/grid/control/`：`restore.ts`（drops 同步、规范化、到顶恢复判定）与 `zoom.ts`（panX 边界与 taper、演示时间线）。
- `PhotoRecord` 与 `PhotoSource` 类型：网格记录（id、sourceId、ratio、裁切点、dateIndex）与真实图片（四档资源、宽高）分离，`sourceOf()` 提供模型视图。
- 设备内存档位：`detectMemoryTier` / `memoryBudget` / `initMemoryBudget`。Low 24/16MB、Normal 48/32MB、High 96/64MB（高/低水位）。Web 端读取 `navigator.deviceMemory`，原生端保持 Normal。
- 图片解码失败处理：`failedMask` 记录失败档位，`hasFailedTier()` 可查询；每个 (source, tier) 最多尝试 `MAX_LOAD_ATTEMPTS = 2` 次，避免反复请求损坏资源。
- 解码队列优先级：可见瓦片（P0）先于预载页（P1）；更高档位升级与下一档预热分别由 Grid 的升级预算和 frame 的预热预算负责。

### 变更

- `engine.ts` 仍是唯一状态入口与唯一 rAF 循环；纯逻辑移入子模块，原公开导出全部保留（测试无需改动）。
- `photos` 记录字段 `source` 更名为 `sourceId`，并新增 `id` / `dateIndex`。
- 修复偶发失败的 `gesture.test.ts` 甩动用例：惯性总位移约为释放速度的一半（dp），测试原先离顶部太远，释放速度约 1000 dp/s 时无法到顶。现在从 500dp 处开始拖拽，按 800 dp/s 的下限也必然越过顶部。
- `nsh.json` 版本升至 1.2.0（build 4）。

### 验证

- `nsh check`：无类型错误。
- `nsh test`：56 个测试全部通过（含新增的内存档位、重试上限、记录/来源模型测试）。

## 1.1.0 - 2026-12-19

稳定性与发布质量版本：不加新功能，把现有系统变成可验证、可追溯的基线。

### 新增

- `src/debug/` 开发期性能采样：帧耗时、`computeFrame` 耗时、瓦片/平面/图片数、待解码数、重档位缓存字节，按 120 帧窗口统计 p50/p95/最差帧，每 250 ms 刷新一次。
- `PerformanceOverlay`：采样开启时在网格右上角显示上述数据。按 `d` 键，或在开发控制台设置 `globalThis.__photoGridDebug = true` 开启；关闭时不渲染、不采样。
- `.github/workflows/ci.yml`：Pull Request 上运行 `nsh test` 与 Web 构建。

### 变更

- 发布流程区分 Nightly / Beta / Stable：
  - `nightly`：master 更新时滚动重建（行为不变）。
  - `v*` 标签：从**标签对应的提交**构建，而不是分支头；`v1.2.3` 为正式版并标记 latest，`v1.2.3-beta.1` 为预发布。
  - 发布前校验 `nsh.json` 版本与标签一致（`v` + version）。
- Release 附件附带 `SHA256SUMS` 校验文件。
- `nsh.json` 版本升至 1.1.0（build 3）。
- README 增加平台支持与发布渠道说明。

## 1.0.1

此前的版本：四档图片加载、槽位复用、滞回 LRU、`drops` 锚定缩放、完整手势与回归测试（见 git 历史与 GitHub Releases）。
