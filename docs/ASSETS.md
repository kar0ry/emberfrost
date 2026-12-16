# 素材与授权

## 现在用的是真的贴图包

| 项目 | 值 |
| --- | --- |
| 包名 | Emberfrost Refined 16-bit Pixel Art Pack (v2 Complete Edition) |
| 原始包 | `assets/emberfrost-pixel-art-pack-v2.zip`（249KB，313 个文件） |
| 展开位置 | `public/art/`（构建后为 `/art/`，命中 CF 边缘缓存） |
| 授权 | **CC0**，原创定制生成，可自由修改与商用，无需署名 |
| 载入体积 | 118 个文件 / 98KB（整包 176KB） |

`src/render/renderer.ts` 里**仍然保留**完整的 Canvas 几何绘制作为 fallback：贴图没加载完、加载失败、
或者 DOM 桩测试环境下，全部自动走几何绘制。加 `?art=code` 可以强制走几何版做对比。

## 尺寸契约（不要改，改了 20 关全废）

| 资源 | 规格 |
| --- | --- |
| 瓦片 | 40×40 px，关卡 32×18 格 = 1280×720 |
| 角色画布 | 32×40 px，物理盒 24×34 居中贴底，绘制偏移 `(-4, -6)` |
| 液体 | 40×40，表层 8 帧 + 深层 4 帧 |
| 宝石 | 32×32，8 帧 + 拾取特效 5 帧 |
| 终点门 | 48×64（1:1 绘制，在 80×120 的门位里底部居中） |
| 传送门 | 40×60，底部对齐格子 |
| 拉杆 | 40×40；按钮 40×20；箱子 40×40 |
| 背景 | 1280×720 |

## 动画表

| 动作 | 帧数 | fps | 触发条件 |
| --- | --- | --- | --- |
| idle | 6 | 8 | 站在地面且几乎没速度 |
| run | 8 | 14 | 地面且 \|vx\| > 24 |
| jump_up | 2 | 10 | 离地且 vy < −120 |
| jump_apex | 1 | 8 | 离地且 \|vy\| ≤ 120 |
| fall | 2 | 10 | 离地且 vy > 120 |
| land | 2 | 12 | 落地瞬间 |
| push | 4 | 8 | 正在推箱子 |
| death | 6 | 12 | 死亡（不循环，停在最后一帧） |
| win | 4 | 10 | 站进自己的门 |

## 加载链路

```
public/art/**                 贴图本体（构建时复制到 dist/art/）
scripts/gen-atlas-catalog.mjs 读真实 PNG 头信息 → 生成目录
src/render/atlas-catalog.ts   107 个条目的目录（路径/帧数/尺寸/fps），自动生成不要手改
src/render/atlas.ts           preload() 预加载全部图片，任意一张失败就整体置 failed
src/render/sprite-layer.ts    贴图绘制（砖块邻居选择、液体分层、角色状态机、机关、HUD 图标）
src/render/renderer.ts        每层先试贴图，失败/未就绪就落回几何绘制
```

换素材的流程：

1. 把新图按同样的文件名和尺寸覆盖进 `public/art/`；
2. `node scripts/gen-atlas-catalog.mjs` 重新生成目录；
3. `npm run check` —— `tests/atlas.test.ts` 会逐个校验目录里的尺寸和帧数与真实文件是否一致，
   `tests/art-render.test.ts` 会用假 `Image` 把 8 个关卡全画一遍，确认贴图路径不炸。

## 音效

`src/audio.ts` 仍然是 WebAudio 实时合成（振荡器 + 噪声包络），包里没有音频文件。
需要换音效的话，加 `public/audio/` 并在 `Sfx` 里换成 `Audio` 元素或 `decodeAudioData`。

## 背景

包里有 3 张 1280×720：`bg_temple_1280x720` 默认使用，`bg_parallax_far` / `bg_parallax_mid` 目前只在
`bg.mid` 上叠了一层很淡的视差。想要逐关换背景，改 `sprite-layer.ts` 的 `backdrop()` 按 `level.id` 选图。

## 授权声明

本项目的贴图包为原创生成、CC0 授权。项目不使用、不包含《森林冰火人》（Fireboy & Watergirl,
Oslo Albet / Suadi Games）的任何素材；关卡布局为本项目原创。
