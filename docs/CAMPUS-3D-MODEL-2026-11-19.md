# 华立转角 · 广州增城校区三维导览

本轮依据两张手绘校园图和校方照片，将原来的楼群汇总标签改为 71 个可查地点，模型包含 97 个建筑构件。网页候选及独立预览均可点击楼体或名称查看相应地点，仍可切回手绘原图对照。

| 校对项 | 资料与模型处理 |
| --- | --- |
| 校区与全景 | 从[学校鸟瞰图集](https://www.hualixy.edu.cn/xxgk/xyfg/content_14)查看了 11 张，包括主轴正反向、图书馆屋顶、湖东楼群、体育场。 |
| 地标外观 | 查看了[学校建筑图集](https://www.hualixy.edu.cn/xxgk/xyfg/content_11)选出的 12 张及[总务处图集](https://www.hualixy.edu.cn/zwc/xyfg/gzxq/content_34)的 7 张。图书馆、综合楼、五教、文体楼和校门按照片区分体量、屋顶和立面。 |
| 宿舍 | 两张用户提供的手绘图逐一对应 A1–A4、B1–B4、B9、C1–C8、D1/D2/D5/D6、G1–G4、L1–L13 与 L15–L18；[宿舍改造公示](https://www.hualixy.edu.cn/xwzx/gggs/zhgg/content_55152)、[住宿标准](https://www.hualixy.edu.cn/xsc/xsgl1/sqgg/content_71912)辅助核对楼号。 |
| 西侧校区 | [华立科技职业学院教学巡查](https://www.gzhlxy.edu.cn/csjw/2026/0902/c584a76076/page.htm)确认西1、西2、西3号教学楼、科技楼和综合楼名称，模型位置仍以手绘原图为准。 |
| 未定位条目 | 未找到 D3、D4 的可靠平面点位；[第十一教学楼规划公示](https://ghzyj.gz.gov.cn/ywpd/slgsnew/content/post_9634666.html)仅用于核实有该项目，本轮不按推测把它放进现状模型。公众号原文未直接读取成功；用户上传的两张地图继续作为平面参考。 |

楼栋面板显示校方对应实景、明确标示的同框照片或区域航拍。五教、图书馆、综合楼等可切换角度；一教、三教等没有找到名称能核实的单栋照片，保留区域航拍和说明。楼高、道路宽度及未获实景的立面仍为视觉估算，不能用于测距或官方导航。

`web 7M/src/components/campus-model-data.js` 是几何与楼栋名录；`campus-model-media.js` 记录照片及出处；`campus-model-scene.js` 绘制可旋转的三维模型；`campus-model-panel.js` 提供逐栋检索和照片面板。使用 `node scripts/export-campus-model.mjs <目标.glb>` 导出 GLB，使用 `python scripts/build-campus-preview.py <目标.html>` 生成离线预览。

验证：Vite 构建和 17 个前端检查脚本通过。Edge 在 1440px 和 390px 检查了旋转、缩放、触屏拖动、逐栋检索、切换照片、缺图提示及平面图切换。离线预览在两倍像素密度下直接点选了综合楼并打开照片，另生成 2520 × 1565 的带标注效果图。候选尚未切换至正式站。
