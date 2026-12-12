import {campusBuildings, campusGreens, campusGround, campusModelByKey, campusModelPlaces, campusRoads, campusTrees, courts, lakeShore} from './campus-model-data.js';

const homeView = {yaw:-.18,pitch:.91,zoom:1,focus:null};

/** 生成平面楼体足迹，斜向宿舍组围绕自身中心旋转。 */
function footprint({x,z,w,d,angle=0}, inset=0) {
  const c=Math.cos(angle), s=Math.sin(angle), cx=x+w/2, cz=z+d/2;
  return [[-w/2+inset,-d/2+inset],[w/2-inset,-d/2+inset],[w/2-inset,d/2-inset],[-w/2+inset,d/2-inset]]
    .map(([dx,dz])=>[cx+dx*c-dz*s,cz+dx*s+dz*c]);
}

/** 将楼体顶点投影成屏幕坐标，并保留近远值用于遮挡排序。 */
function projection(view,width,height) {
  const c=Math.cos(view.yaw), s=Math.sin(view.yaw), cp=Math.cos(view.pitch), sp=Math.sin(view.pitch);
  const corners=[[42,17],[1047,17],[1047,520],[42,520]];
  const flat=corners.map(([x,z])=>[x*c-z*s,(x*s+z*c)*cp]);
  const xs=flat.map(p=>p[0]), ys=flat.map(p=>p[1]);
  const minX=Math.min(...xs), maxX=Math.max(...xs), minY=Math.min(...ys)-75*sp, maxY=Math.max(...ys);
  const scale=Math.min((width-24)/(maxX-minX),(height-34)/(maxY-minY))*view.zoom;
  const [focusX,focusY]=view.focus
    ? [view.focus[0]*c-view.focus[1]*s,(view.focus[0]*s+view.focus[1]*c)*cp-12*sp]
    : [(minX+maxX)/2,(minY+maxY)/2];
  const offsetX=width/2-focusX*scale, offsetY=height/2-focusY*scale;
  return {
    scale, isFacing:(a,b)=>((b[1]-a[1])*s-(b[0]-a[0])*c)*sp>0,
    point:([x,z],y=0)=>{const d=x*s+z*c;return [offsetX+(x*c-z*s)*scale,offsetY+(d*cp-y*sp)*scale,d*sp+y*cp];},
  };
}

/** 在 Canvas 上画投影后的面或线，需要时返回可命中的 Path2D。 */
function draw(ctx,points,{fill,stroke,width=1,closed=true}={}) {
  const p=new Path2D();
  points.forEach(([x,y],i)=>i?p.lineTo(x,y):p.moveTo(x,y));
  if(closed)p.closePath();
  if(fill){ctx.fillStyle=fill;ctx.fill(p);}
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke(p);}
  return p;
}

/** 按地面坐标绘制湖岸、绿化、步道和运动场。 */
function ground(ctx,p) {
  const poly=(coords,style,y=0)=>draw(ctx,coords.map(v=>p.point(v,y)),style);
  ctx.save();ctx.shadowColor='#122d2b44';ctx.shadowBlur=22;ctx.shadowOffsetY=12;
  poly(campusGround,{fill:'#89a38b'},-14);
  ctx.restore();
  campusGround.forEach((a,i)=>{
    const b=campusGround[(i+1)%campusGround.length];
    if(p.isFacing(a,b))draw(ctx,[p.point(a),p.point(b),p.point(b,-14),p.point(a,-14)],{fill:i%2?'#648373':'#78907d'});
  });
  const groundA=p.point([50,30]), groundB=p.point([1000,510]);
  const earth=ctx.createLinearGradient(groundA[0],groundA[1],groundB[0],groundB[1]);
  earth.addColorStop(0,'#dce5c9');earth.addColorStop(1,'#d4d6ac');
  poly(campusGround,{fill:earth,stroke:'#728e72',width:1});
  for(const area of campusGreens)poly(area,{fill:'#a4bc8d',stroke:'#96ae81',width:.6});
  for(const points of campusRoads){
    poly(points,{stroke:'#c6bd9b',closed:false,width:Math.max(2,13*p.scale)});
    poly(points,{stroke:'#ece2c4',closed:false,width:Math.max(1.5,10*p.scale)});
  }
  // 以校方航拍核对，图书馆和本科综合楼之间保留绿地广场与中轴步道。
  const plaza=[[690,319],[807,319],[808,377],[689,379]];
  poly(plaza,{fill:'#91ad7c',stroke:'#e0dfb5',width:Math.max(1,p.scale)});
  for(const line of [[[696,329],[752,350],[799,370]],[[694,369],[752,350],[802,328]],[[753,320],[752,379]]])poly(line,{stroke:'#e9ddbb',width:Math.max(1.1,3*p.scale),closed:false});
  const fountain=Array.from({length:24},(_,i)=>[752+14*Math.cos(i*Math.PI/12),350+14*Math.sin(i*Math.PI/12)]);
  poly(fountain,{fill:'#6faaa9',stroke:'#ece6c6',width:Math.max(1,2*p.scale)});
  const courtYard=[[706,440],[804,440],[807,459],[692,459]];
  poly(courtYard,{fill:'#cfc8ae',stroke:'#e2ddc4'});
  const shore=poly(lakeShore,{fill:'#518d9d',stroke:'#e5e4b7',width:Math.max(1.5,6*p.scale)});
  ctx.save();ctx.clip(shore);
  const a=p.point([250,90]), b=p.point([532,214]);
  const gradient=ctx.createLinearGradient(a[0],a[1],b[0],b[1]);
  gradient.addColorStop(0,'#a4d8cf');gradient.addColorStop(1,'#4e98ab');
  ctx.fillStyle=gradient;ctx.fill(shore);
  for(let i=0;i<10;i++){const x=258+i*17,z=73+i*13;poly([[x,z],[x+16,z+2],[x+52,z+2]],{stroke:'#d3f3da6f',closed:false,width:1});}
  ctx.restore();
  for(const [x,z,w,d,kind] of courts){
    if(kind==='track'){
      const tangent=Array.from({length:32},(_,i)=>{const t=i*Math.PI/16;return [x+w*(.5+.5*Math.cos(t)),z+d*(.5+.5*Math.sin(t))];});
      poly(tangent,{fill:'#be6d55',stroke:'#ecc9a6'});
      for(const k of [.91,.81])poly(tangent.map(([a,b])=>[x+w/2+(a-x-w/2)*k,z+d/2+(b-z-d/2)*k]),{stroke:'#dfad94',width:.65});
      poly(tangent.map(([a,b])=>[x+w/2+(a-x-w/2)*.67,z+d/2+(b-z-d/2)*.79]),{fill:'#79a578',stroke:'#f8debd'});
      continue;
    }
    poly([[x,z],[x+w,z],[x+w,z+d],[x,z+d]],{fill:'#669e97',stroke:'#e5ebca'});
    const count=Math.max(1,Math.round(w/30));
    for(let i=1;i<count;i++){const at=x+w*i/count;poly([[at,z],[at,z+d]],{stroke:'#eff4d0',closed:false});}
    poly([[x,z+d/2],[x+w,z+d/2]],{stroke:'#eff4d0',closed:false});
  }
  for(const building of campusBuildings){
    poly(footprint(building).map(([x,z])=>[x+building.h*.14,z+building.h*.11]),{fill:'#52595130'});
  }
}

/** 按每个楼面生成窗列和梁线，窄屏按像素略去过小细节。 */
function facade(ctx,p,a,b,base,top,kind,color) {
  if(p.scale<.35||top-base<13)return;
  const rows=Math.min(7,Math.max(1,Math.floor((top-base)/9.5)));
  const cols=Math.min(10,Math.max(1,Math.round(Math.hypot(a[0]-b[0],a[1]-b[1])/11)));
  const at=t=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  for(let row=0;row<rows;row++){
    const sill=base+3+(top-base-7)*row/rows, windowTop=sill+Math.min(5,(top-base-7)/rows*.68);
    for(let col=0;col<cols;col++){
      const l=at((col+.22)/cols),r=at((col+.77)/cols);
      draw(ctx,[p.point(l,sill),p.point(r,sill),p.point(r,windowTop),p.point(l,windowTop)],{
        fill:kind==='library'||kind==='admin'?'#366a65':kind==='light'?'#526d6b':'#344f58',
        stroke:['gym','tower','library'].includes(kind)?'#e4c6a985':null,width:.55,
      });
      if(p.scale>.8 && ['gym','tower','library'].includes(kind)){
        const mid=at((col+.5)/cols);
        draw(ctx,[p.point(mid,sill),p.point(mid,windowTop)],{stroke:'#e4dcc1a0',width:.6,closed:false});
      }

    }
  }
  draw(ctx,[p.point(a,top-1.5),p.point(b,top-1.5)],{stroke:color,closed:false,width:Math.max(1,p.scale)});
  if(['gym','tower'].includes(kind)){
    draw(ctx,[p.point(a,top-6),p.point(b,top-6)],{stroke:color,closed:false,width:Math.max(.7,p.scale*.6)});
    for(let i=1;i<cols;i+=2){
      const seam=at(i/cols);
      draw(ctx,[p.point(seam,base+1),p.point(seam,top-1.5)],{stroke:color,closed:false,width:Math.max(.7,p.scale*.8)});
    }
  }

}

/** 收集立面、分层屋顶和树冠，按深度绘制并给选中楼栋描边。 */
function paint(ctx,width,height,view,selected,labelMode) {
  ctx.clearRect(0,0,width,height);
  const p=projection(view,width,height);
  const hit=[];
  ground(ctx,p);
  const faces=[];
  /** 记录一个可绘制平面，相机转动时重新计算遮挡。 */
  function face(points,fill,site,details,depth=points.reduce((sum,t)=>sum+t[2],0)/points.length) {
    faces.push({points,fill,site,details,depth});
  }
  for(const b of campusBuildings){
    const base=b.base, top=base+b.h, ring=footprint(b), cap=footprint(b,Math.min(5,b.w/8,b.d/8));
    const [lit,shade,roof,trim]=b.colors;
    for(let i=0;i<ring.length;i++){
      const a=ring[i],next=ring[(i+1)%ring.length];
      if(!p.isFacing(a,next))continue;
      const pts=[p.point(a,base),p.point(next,base),p.point(next,top),p.point(a,top)];
      face(pts,i===1||i===3?shade:lit,b,()=>facade(ctx,p,a,next,base,top,b.kind,trim));
    }
    for(let i=0;i<ring.length;i++){
      const j=(i+1)%ring.length;
      face([p.point(ring[i],top),p.point(ring[j],top),p.point(cap[j],top+b.roof),p.point(cap[i],top+b.roof)],i===1||i===3?roof:trim,b);
    }
    face(cap.map(c=>p.point(c,top+b.roof)),roof,b);
  }
  for(const [x,z,y] of campusTrees){
    const base=p.point([x,z]), crown=p.point([x,z],y);
    const r=Math.max(1.4,y*.47*p.scale);
    faces.push({depth:crown[2],tree:()=>{draw(ctx,[base,crown],{stroke:'#70674e',width:Math.max(1,r*.3),closed:false});
      ctx.beginPath();ctx.arc(crown[0],crown[1],r,0,Math.PI*2);ctx.fillStyle='#416d57';ctx.fill();
      ctx.beginPath();ctx.arc(crown[0]-r*.22,crown[1]-r*.18,r*.78,0,Math.PI*2);ctx.fillStyle='#7c9e68';ctx.fill();}});
  }
  faces.sort((a,b)=>a.depth-b.depth);
  for(const f of faces){
    if(f.tree){f.tree();continue;}
    const active=f.site.key===selected || (typeof selected==='number'&&f.site.id===selected);
    const path=draw(ctx,f.points,{fill:f.fill,stroke:active?'#ffdf86':'#263f316e',width:active?1.6:.58});
    f.details?.();
    hit.push({site:f.site,path});
  }
  ctx.font=`650 ${width>1150?15:width<480?11:12}px system-ui,sans-serif`;
  ctx.textBaseline='middle';
  const occupied=[];
  const activePlace=typeof selected==='string'?campusModelByKey.get(selected):campusModelPlaces.find(p=>p.group===selected);
  const ordered=[...(activePlace?[activePlace]:[]),...campusModelPlaces.filter(item=>item!==activePlace)];
  const roofs=new Map();
  for(const b of campusBuildings){
    const h=b.base+b.h+b.roof;
    if(h>(roofs.get(b.key)||0))roofs.set(b.key,h);
  }
  for(const item of ordered){
    const [x,y]=p.point(item.position,roofs.get(item.key)||0);
    if(x<6||x>width-6||y<5||y>height-8)continue;
    const active=item===activePlace;
    const showName=active||labelMode==='all'||(labelMode==='landmarks'&&item.priority);
    const dock=showName&&item.category==='宿舍'?item.short:width<580?item.short:item.name;
    const w=ctx.measureText(dock).width+(width<500?13:18), h=width>1150?25:width<500?18:21;
    const offsets=labelMode==='all'?[[0,-26],[20,-26],[-20,-26],[0,8],[32,-11],[-32,-11],[0,-43],[43,4],[-43,4],[19,24],[-19,24]]:[[0,-27],[16,-28],[-16,-28],[17,4],[-18,5]];
    const slot=showName&&offsets.map(([dx,dy])=>({left:x+dx-w/2,top:y+dy})).find(({left,top})=>
      left>=4&&left+w<=width-4&&top>=3&&top+h<=height-4&&!occupied.some(a=>left<a.left+a.w+3&&left+w+3>a.left&&top<a.top+a.h+3&&top+h+3>a.top));
    if(!slot){
      if(labelMode==='all'){
        const icon=new Path2D();icon.arc(x,y,active?3:2.15,0,Math.PI*2);ctx.fillStyle=active?'#f3d887':'#f5f4dc';ctx.fill(icon);
      }
      continue;
    }
    const {left,top}=slot;
    occupied.push({left,top,w,h});
    draw(ctx,[[x,y],[left+w/2,top+h/2]],{stroke:active?'#ffec9d':'#f3f2d9c2',closed:false});
    const label=new Path2D();label.roundRect(left,top,w,h,6);
    ctx.fillStyle=active?'#ffe7a3':item.category==='宿舍'?'#3c5b51':'#21443d';ctx.fill(label);
    ctx.fillStyle=active?'#3f3117':'#fbfaef';ctx.fillText(dock,left+(w-ctx.measureText(dock).width)/2,top+h/2);
    hit.push({site:{key:item.key,id:item.group},path:label});
  }
  return hit;
}

/** 交互控制响应拖动、键盘和按钮；离开弹窗时释放监听与重绘。 */
export function mountCampusScene(canvas,{onSelect}){
  const ctx=canvas.getContext('2d');
  if(!ctx)return null;
  const controller=new AbortController(), listeners={signal:controller.signal};
  let view={...homeView}, size, frame=0, hit=[], selected=null, drag=null, labelMode='landmarks';
  /** 高分辨率屏幕保持线条清楚；事件合并到浏览器的下一帧。 */
  function render(){
    frame=0;
    const {width,height}=canvas.getBoundingClientRect();
    if(!width||!height)return;
    const dpr=Math.min(devicePixelRatio||1,2);
    size={width,height};
    const w=Math.round(width*dpr), h=Math.round(height*dpr);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    ctx.setTransform(dpr,0,0,dpr,0,0);
    hit=paint(ctx,width,height,view,selected,labelMode);
  }
  /** 地图状态变化时安排一帧。 */
  function redraw(){if(!frame)frame=requestAnimationFrame(render);}
  /** 保持绕场景完整水平旋转，垂直角度限制在可读范围。 */
  function rotate(yaw,pitch=0){
    view.yaw+=yaw;view.pitch=Math.max(.24,Math.min(1.29,view.pitch+pitch));redraw();
  }
  /** 只放大模型视野，不放大标注字号。 */
  function zoom(delta){view.zoom=Math.max(.82,Math.min(2.5,view.zoom+delta));redraw();}
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||drag)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,moved:false};
    canvas.setPointerCapture(e.pointerId);
  },listeners);
  canvas.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId)return;
    if(!drag.moved&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<4)return;
    drag.moved=true;rotate((e.clientX-drag.x)*.009,(e.clientY-drag.y)*.006);drag.x=e.clientX;drag.y=e.clientY;
  },listeners);
  canvas.addEventListener('pointerup',e=>{
    if(drag?.id!==e.pointerId)return;
    if(!drag.moved&&size){
      const rect=canvas.getBoundingClientRect(), ratio=canvas.width/size.width;
      const x=(e.clientX-rect.left)*ratio, y=(e.clientY-rect.top)*canvas.height/size.height;
      const target=hit.findLast(item=>ctx.isPointInPath(item.path,x,y));
      if(target?.site)onSelect(target.site.key,target.site.id);
    }
    drag=null;
  },listeners);
  canvas.addEventListener('lostpointercapture',()=>{drag=null;},listeners);
  canvas.addEventListener('keydown',e=>{
    const keys={ArrowLeft:[-.19,0],ArrowRight:[.19,0],ArrowUp:[0,-.12],ArrowDown:[0,.12]};
    if(e.key==='+'||e.key==='='){e.preventDefault();zoom(.2);}
    else if(e.key==='-'){e.preventDefault();zoom(-.2);}
    else if(Object.hasOwn(keys,e.key)){e.preventDefault();rotate(...keys[e.key]);}
  },listeners);
  const resize=new ResizeObserver(redraw);
  resize.observe(canvas);
  redraw();
  return {
    select(index,{focus=false}={}){
      selected=index;
      if(focus&&typeof index==='string'){
        const place=campusModelByKey.get(index);
        if(place)view={...view,zoom:Math.max(view.zoom,2.15),focus:place.position};
      }
      redraw();
    },
    setLabels(mode){labelMode=mode;redraw();},
    top(){view={...homeView,yaw:0,pitch:.24};redraw();},
    rotate, zoom, redraw,
    reset(){view={...homeView};redraw();},
    dispose(){controller.abort();resize.disconnect();cancelAnimationFrame(frame);},
  };
}
