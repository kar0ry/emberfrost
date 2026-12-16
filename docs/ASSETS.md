# 素材与授权

## 现状：全部图形由代码绘制

`src/render/renderer.ts` 里没有任何图片文件引用。角色、砖块、岩浆/水/酸液、宝石、拉杆、按钮、
平台、箱子、激光、传送门、星空背景、粒子、UI 全部由 Canvas2D 现画，音效由 WebAudio 合成。

这么做有三个原因：

1. **零授权风险**：不引入任何第三方美术，也不用担心署名条款。
2. **体积**：整个客户端 80KB，第一次访问在 CF 边缘节点就是一次往返。
3. **风格统一**：角色和场景用同一套调色板（火 `#ff7a2f` / 水 `#46b7ff` / 酸 `#9dff4d`）。

## 想换成 CC0 贴图包

可行，代价是要加一个贴图加载层。推荐组合（都是 CC0，可商用、无需署名，但仍建议保留出处）：

| 素材包 | 用途 | 来源 |
| --- | --- | --- |
| Kenney *Platformer Art Deluxe* | 砖块、平台、尖刺、背景 | kenney.nl/assets/platformer-art-deluxe |
| Kenney *UI Pack* | 按钮、面板、星级 | kenney.nl/assets/ui-pack |
| Kenney *Interface Sounds* | 按钮点击、切换 | kenney.nl/assets/interface-sounds |
| Kenney *Digital Audio* / OpenGameArt CC0 chip 音效 | 跳跃、拾取、死亡 | kenney.nl/assets/digital-audio 、opengameart.org（筛 CC0） |

接入步骤：

1. 把解压后的 png/ogg 放进 `public/assets/`（构建时会原样复制到 `dist/assets/`）。
2. 在 `src/render/renderer.ts` 加一个 `loadImages()`，用 `new Image()` + `decode()` 预热，首帧前 await 完成。
3. 把 `drawCharacter` / `drawTiles` / `drawGems` 里的路径绘制换成 `ctx.drawImage(atlas, sx, sy, sw, sh, dx, dy, dw, dh)`。
4. 角色动画建议按 4 帧跑步 + 2 帧跳跃切片；本项目的 `p.anim` 已经在累加，直接 `Math.floor(p.anim * 8) % 4` 取帧即可。
5. 在 `docs/ASSETS.md` 里补上素材包名称、作者、授权和下载日期。

`public/assets/SPRITES.md` 里记了同样的约定，方便你直接往那个目录丢文件。

## 不用第三方素材的部分

- 所有关卡布局（`src/sim/levels.ts`）为本项目原创。
- 所有音效由 `src/audio.ts` 用振荡器和噪声包络实时合成。
- 字体使用系统字体栈，不加载 webfont。
