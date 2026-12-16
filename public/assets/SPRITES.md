# 贴图投放目录

这个目录里的文件会原样复制到 `dist/assets/`，可以直接被 `https://你的域名/assets/文件名` 访问。

当前版本没有加载任何图片（图形全部由 Canvas 现画）。想换成 CC0 贴图包时：

1. 把 png / ogg 放进来（建议按用途分子目录，如 `tiles/`、`chars/`、`sfx/`）。
2. 按 `docs/ASSETS.md` 的步骤在 `src/render/renderer.ts` 里接一个贴图加载层。
3. 把素材包名称、作者、授权、下载日期补到本文件与 `docs/ASSETS.md`。

能用且推荐的 CC0 包：Kenney *Platformer Art Deluxe*、*UI Pack*、*Interface Sounds*、*Digital Audio*。
