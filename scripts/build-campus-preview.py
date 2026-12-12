"""使用网站同一套模型、楼栋数据和实景面板生成无网络依赖的预览。"""
import base64
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / 'web 7M'
COMPONENTS = ROOT / 'src/components'
ASSETS = ROOT / 'assets/home-mint'


def data_uri(file):
    """将随预览交付的本地图片内嵌，无需启动服务或请求校方网站。"""
    mime = {'.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png'}[file.suffix.lower()]
    return 'data:' + mime + ';base64,' + base64.b64encode(file.read_bytes()).decode('ascii')


def module(name):
    """拼入已知的项目内模块，展开静态资源路径并保留导出实现。"""
    source = (COMPONENTS / name).read_text(encoding='utf-8')
    source = re.sub(r'^import [^\n]+\n', '', source, flags=re.M)
    source = re.sub(r"new URL\('\.\./\.\./assets/home-mint/([^']+)',import\.meta\.url\)\.href",
                    lambda m: repr(data_uri(ASSETS / m[1])), source)
    return re.sub(r'^export ', '', source, flags=re.M)


def build(output):
    """写入一个 HTML，楼栋名录和点击照片与网站保持一致。"""
    panel_css = (ASSETS / 'campus-experiences.css').read_text(encoding='utf-8')
    panel_css = '\n'.join(line for line in panel_css.splitlines()
                          if line.startswith(('.campus-place', '.campus-controls', '.campus-source')))
    css = """*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:#eff3e9;color:#203d34;font:16px/1.55 system-ui,sans-serif}main{max-width:1800px;margin:auto;padding:clamp(14px,3vw,45px)}header{margin:0 0 18px;padding:2px 0 14px;border-bottom:1px solid #c4d2c2}h1{margin:3px 0;font-size:clamp(34px,5.5vw,76px);line-height:1.08;letter-spacing:-.045em}p{margin:6px 0}small{color:#406656;font-size:13px;font-weight:750}.layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,360px);gap:14px}.scene{min-width:0}.stage{position:relative;isolation:isolate;overflow:hidden;border:1px solid #b2c8b6;border-radius:17px;background:radial-gradient(ellipse at 43% 33%,#f0f5e6,#dce8db 56%,#bed2ca)}canvas{display:block;width:100%;height:clamp(255px,46vw,740px);cursor:grab;touch-action:none}canvas:active{cursor:grabbing}canvas:focus-visible{outline:2px solid #82632b;outline-offset:-4px}.toolbar{display:flex;gap:7px;flex-wrap:wrap;margin:10px 0}.toolbar button{min-height:40px;border:1px solid #bdd2c3;border-radius:10px;background:white;color:#274e40;font:700 13px system-ui;padding:7px 11px;cursor:pointer}.toolbar button[aria-pressed=true]{background:#285c49;color:white}.stagemeta{pointer-events:none;position:absolute;bottom:10px;left:14px;right:14px;display:flex;justify-content:space-between;gap:7px;font-size:11px;color:#466758;font-weight:750}.stagemeta span{background:#f1f6e7d9;padding:2px 6px;border-radius:4px}.panel{align-self:start;background:#f8fbf2;border:1px solid #c4d5c5;border-radius:15px;padding:10px 13px}.panel>p{margin:0;color:#355948;font-size:13px}details{margin:12px 0 7px;padding:10px 11px;border:1px solid #c4d5c5;border-radius:12px;background:#fbfcf5}summary{cursor:pointer;font-weight:750}details img{display:block;width:100%;height:auto;margin-top:9px;border-radius:8px}footer{margin-top:12px;color:#446455;font-size:12px}a{color:#25604b}body[data-poster=true] .layout{display:block}body[data-poster=true] .panel,body[data-poster=true] .toolbar,body[data-poster=true] details{display:none}body[data-poster=true] .stage canvas{height:clamp(270px,44vw,790px)}@media(max-width:900px){.layout{display:block}.panel{margin-top:12px}canvas{height:clamp(215px,57vw,490px)}.campus-place-photo img{height:auto;max-height:270px}}"""
    script = '\n'.join(module(m) for m in ['campus-model-data.js', 'campus-model-scene.js',
                                            'campus-model-media.js', 'campus-model-panel.js'])
    logic = """
/** 把画布点选与楼栋名录、实景详情联动。 */
function selectPlace(key, focus=false) {
  model.select(key,{focus});
  panel.select(key);
}
const canvas=document.getElementById('campus');
const viewHost=document.getElementById('building-panel');
viewHost.innerHTML=campusPlacePanelMarkup();
const model=mountCampusScene(canvas,{onSelect:key=>selectPlace(key)});
const panel=bindCampusPlacePanel(viewHost,{onSelect:key=>selectPlace(key,true)});
const all=document.getElementById('labels');
if(model){
  document.querySelectorAll('[data-turn]').forEach(btn=>btn.onclick=()=>model.rotate(Number(btn.dataset.turn)));
  document.querySelectorAll('[data-zoom]').forEach(btn=>btn.onclick=()=>model.zoom(Number(btn.dataset.zoom)));
  document.getElementById('reset').onclick=()=>model.reset();
  document.getElementById('top').onclick=()=>model.top();
  all.onclick=()=>{
    const next=all.getAttribute('aria-pressed')!=='true';
    all.setAttribute('aria-pressed',String(next));
    model.setLabels(next?'all':'landmarks');
  };
  if(new URLSearchParams(location.search).has('poster')){
    document.body.dataset.poster='true';
    model.setLabels('all');
  }else selectPlace('t5');
}
"""
    html = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>华立转角 · 逐栋校园 3D 导览</title><style>""" + css + panel_css + """</style></head><body><main>
<header><small>广州华立学院 · 广州增城校区 / 华立转角</small><h1>校园 3D 导览</h1><p>点击楼体或名称查看实景。拖动转向，点「全部楼名」切换标注，也可以查找 L7、五教或图书馆。</p></header>
<div class="layout"><section class="scene"><div class="stage"><canvas id="campus" tabindex="0" aria-label="三维校园，方向键旋转，正负键缩放"></canvas><div class="stagemeta"><span>校园形状依据手绘图与航拍参考</span><span>广州增城 · 71 个可查地点</span></div></div>
<div class="toolbar" aria-label="模型操作"><button data-turn="-.25" aria-label="向左旋转">↶</button><button data-turn=".25" aria-label="向右旋转">↷</button><button data-zoom="-.22" aria-label="缩小">−</button><button data-zoom=".22" aria-label="放大">＋</button><button id="top">俯视</button><button id="reset">复位</button><button id="labels" aria-pressed="false">全部楼名</button></div></section>
<aside class="panel"><p>地点名录 · 对照照片</p><div id="building-panel"></div></aside></div>
<details><summary>展开手绘原图核对位置</summary><img alt="校园手绘地图原图" src=""" + '"' + data_uri(ASSETS / 'campus-hd/campus-map.jpg') + '"' + """></details>
<footer>用于校园导览，楼高、尺寸和部分附属设施为估算。<a href="https://www.hualixy.edu.cn/xxgk/xyfg/content_11">校方建筑图集</a> · <a href="https://www.hualixy.edu.cn/xxgk/xyfg/content_14">校方航拍</a> · <a href="https://www.hualixy.edu.cn/zwc/xyfg/gzxq/content_34">总务处校园风光</a></footer>
</main><script>""" + script + '\n' + logic + "</script></body></html>"
    output.write_text(html, encoding='utf-8')


if __name__ == '__main__':
    build(Path(sys.argv[1]))
