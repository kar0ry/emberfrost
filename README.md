# 冰火双子 · Ember & Frost

双人协作解谜平台的**模拟核心 + 联机中继**。玩法语法与《森林冰火人》同类，但关卡布局、素材与代码全部原创。

> 当前分支只包含引擎侧内容（模拟核心、关卡数据、测试、中继服务器）。
> 可玩的网页客户端、素材与部署脚本在 `vibe/playable-client` 分支的 PR 中。

## 目录

```
src/sim/            确定性模拟核心
  constants.ts      手感数值（重力、跳跃、速度、步长）
  types.ts          关卡与实体的类型定义
  level.ts          关卡解析（ASCII 行 → 瓦片网格）
  levels.ts         8 关数据
  geometry.ts       AABB 与实体矩形
  sim.ts            物理、角色、机关、快照序列化
server/src/index.ts 零依赖联机中继（HTTP 静态 + 自写 WebSocket）
tests/              关卡校验、模拟单测、联机集成测试
docs/DESIGN.md      机制对照表、八关谜题链、联机架构
scripts/build.mjs   esbuild 构建（客户端 + 中继）
```

## 跑起来

```bash
npm ci
npm test          # 关卡校验 + 模拟单测
npm run build     # 产出 dist/ 与 dist-server/relay.mjs
npm run test:net  # 起一个真中继，跑 22 项联机集成测试
npm run check     # 上面全部
```

## 设计要点

- **固定步长 60Hz** 的 AABB 瓦片物理，模拟里没有随机数，输入相同结果必然相同（有单测锁死）。
- **机关用信号驱动**：拉杆/按钮发出信号，平台与激光消费信号，一个信号可以驱动多个装置。
- **中继不跑物理**：房主权威模拟，每秒 20 次广播压缩快照，客机本地预测 + 软修正。
- **零运行时依赖**：客户端打包约 56KB，服务器是一个 8KB 的 `.mjs`，1 核 1G 足够。

机制对照表、数值、每一关的解法、联机时序都在 [docs/DESIGN.md](docs/DESIGN.md)。

## 许可

MIT。不使用、不包含《森林冰火人》的任何素材。
