# 演示素材来源与授权

本项目只在「演示商品」上使用外部素材。所有演示商品在界面上都带有「演示配图 / AI演示图」标记，商品介绍也写明非真实出售；真实用户发布的商品只展示用户自己上传的照片。

## 电子产品演示配图

图片来自 **维基共享资源（Wikimedia Commons）**，已按原始比例缩放到 900×900 白底方图，未做其它修改。

| 文件 | 原文件 | 作者 | 授权 | 来源 |
| --- | --- | --- | --- | --- |
| `web/assets/electronics0.jpg` | Rii RT-MWK01 mini wireless keyboard HS2.jpg | Hayden Schiff | CC BY 4.0 | https://commons.wikimedia.org/wiki/File:Rii_RT-MWK01_mini_wireless_keyboard_HS2.jpg |
| `web/assets/electronics1.jpg` | ActiveSound wireless earbuds by Hykker (POJM200483).jpg | Warszawska róg Szerokiej w Tomaszowie Mazowieckim | 公有领域 | https://commons.wikimedia.org/wiki/File:ActiveSound_wireless_earbuds_by_Hykker_(POJM200483).jpg |
| `web/assets/electronics2.jpg` | JBL Pulse 5 Portable Bluetooth Speaker.jpg | TaurusEmerald | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:JBL_Pulse_5_Portable_Bluetooth_Speaker.jpg |
| `web/assets/electronics3.jpg` | Amazon Basics Wireless Computer Mouse.jpg | TaurusEmerald | CC BY-SA 4.0 | https://commons.wikimedia.org/wiki/File:Amazon_Basics_Wireless_Computer_Mouse.jpg |

授权文本：

- CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/
- CC BY-SA 4.0 — https://creativecommons.org/licenses/by-sa/4.0/

> 说明：CC BY-SA 要求署名并以相同方式共享。若后续要把这些图用于正式对外宣传，请保留上表署名，或替换成自有拍摄/自制素材。图片中的商标（JBL、Amazon Basics、Rii 等）归各自权利人所有，本项目仅将其作为二手商品示例，不表示任何隶属或背书关系。

## 绘制的演示素材

以下素材由程序生成或在仓库内绘制，无第三方授权要求：

- `web/assets/book0.svg` … `book5.svg`、`web/assets/item0.svg` … `item2.svg` — 教材与宿舍物品的示意封面插画。
- `web/assets/market-demo-photos.png` — 4×4 演示示意图拼图，供书籍与宿舍/运动类演示商品裁切展示。
- `web/assets/logo.svg`、`web/assets/logo-mark.svg`、`web/assets/logo-mark-96/192/512.png` — 「华立转角」品牌标识。
- `miniprogram/assets/logo-mark-*.png` — 同一标识的位图版本，供小程序使用。

## AI 助手桌宠形象（codex龙娘）

- **当前默认形象**：`web 7M/assets/ai-pet/codex-longniang.svg`（内部皮肤 id 保留 `gpt` 以兼容旧本地设置，用户可见名称为「codex龙娘」）。
  - 来源/作者：转角项目自绘原创 2D 过渡 SVG（项目原创作品，作者：转角项目）。
  - 许可口径：项目原创素材，可商用、可修改、可随项目再分发（与项目代码 MIT 许可一致，不附加非商用/相同方式共享限制）。
  - 说明：矢量 SVG 无嵌入位图、无外部字体/链接；仅用于默认桌宠形象展示与切换。
- **旧素材移除记录**：原 `web 7M/assets/ai-pet/gpt/poses/*.webp`（62 张，来源 CrossPet GPT 角色目录，原角色设计 ZipZipPipe，姿势二创与素材维护 CrossPet/lokicorvus，许可 CC BY-NC-SA 4.0 仅限非商业使用；说明原文见原 `ATTRIBUTION.md`、清单 `poses.json`）**已从当前代码树与发布产物中整体移除**（`git rm -r`），不再分发、加载或引用；由于该许可不允许商业再授权，当前树不再包含该角色包。旧提交历史中的记录如未来公开仓需清理，另行处理。
- 其余桌宠形象（大乔、团子小兽/橙团子、小毛）为本项目既有的自有或已获授权素材，见各自图集文件注释；用户自定义形象仅保存在用户浏览器本地，不上传服务器。

### Sculta 许可边界

- Sculta 仅作为本地辅助工具（GPL-3.0）在 D 盘本机环境使用，不进入网页、小程序、发布包或服务器运行时；其生成物/代码均未纳入本仓库或发布产物。
- 使用 Sculta 不改变其 GPL-3.0 许可要求，也不改变本项目任何既有素材的许可；未来如引入其代码或生成物，须另行记录来源、版本与许可文本。

## 首页校园专题

- `web 7M/assets/home-mint/campus-official/` 展示广州增城校区实景。来源是[广州华立学院校园图集](https://www.hualixy.edu.cn/xxgk/xyfg/content_11)和[鸟瞰华立](https://www.hualixy.edu.cn/xxgk/xyfg/content_14)。
- `web 7M/assets/home-mint/campus-hd/` 收录项目使用者提供的两张参考地图和 28 张校园照片。两张地图均保留 1080 像素宽原始画幅。宿舍楼栋编号来自[学校学生处公示](https://www.hualixy.edu.cn/xsc/xsgl1/sqwh/content_83758)，网页上的坐标为示意。
- `web 7M/assets/home-mint/campus-handover.webp` 是生成的教材面交演示图。高数试读内容和广告动效随网页实现。
