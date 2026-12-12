/** 将网页所用的广州增城校区几何导出成单文件 glTF 2.0，坐标是示意尺度。 */
import fs from 'node:fs';
import path from 'node:path';
import {campusBuildings, campusGreens, campusGround, campusModelByKey, campusRoads, campusTrees, courts, lakeShore} from '../web 7M/src/components/campus-model-data.js';

const colors = new Map(), objects = [];
const campusCenter = [545,265];

/** 取矩形楼体四角，并使用与网页一致的局部旋转和屋顶内缩。 */
function footprint({x,z,w,d,angle=0}, inset=0) {
  const c=Math.cos(angle), s=Math.sin(angle), cx=x+w/2, cz=z+d/2;
  return [[-w/2+inset,-d/2+inset],[w/2-inset,-d/2+inset],[w/2-inset,d/2-inset],[-w/2+inset,d/2-inset]]
    .map(([dx,dz])=>[cx+dx*c-dz*s,cz+dx*s+dz*c]);
}

/** 初始化模型对象；同材质的三角形合并到一个图元。 */
function object(name) {
  const entry={name,primitives:new Map()};
  objects.push(entry);
  return entry;
}

/** 添加三角面并计算单位法向量。 */
function triangle(entry,color,points) {
  const [a,b,c]=points;
  const u=b.map((n,i)=>n-a[i]),v=c.map((n,i)=>n-a[i]);
  const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
  const length=Math.hypot(...n);
  if(length<1e-8)return;
  if(!entry.primitives.has(color))entry.primitives.set(color,{positions:[],normals:[]});
  const primitive=entry.primitives.get(color);
  for(const [x,y,z] of points){
    primitive.positions.push((x-campusCenter[0])*.1,y*.1,(z-campusCenter[1])*.1);
    primitive.normals.push(...n.map(t=>t/length));
  }
}

/** 把简单多边形切成三角形，适用于不规则湖岸和校园地块。 */
function triangulate(ring) {
  const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  const winding=Math.sign(ring.reduce((sum,a,i)=>{const b=ring[(i+1)%ring.length];return sum+a[0]*b[1]-a[1]*b[0];},0));
  const idx=ring.map((_,i)=>i), result=[];
  while(idx.length>3){
    const ear=idx.findIndex((item,i)=>{
      const before=idx[(i+idx.length-1)%idx.length], after=idx[(i+1)%idx.length];
      const a=ring[before],b=ring[item],c=ring[after];
      if(winding*cross(a,b,c)<=1e-8)return false;
      return !idx.some(j=>j!==before&&j!==item&&j!==after&&[cross(a,b,ring[j]),cross(b,c,ring[j]),cross(c,a,ring[j])].every(v=>v*winding>=-1e-8));
    });
    if(ear<0)throw new Error('无法三角化参考轮廓');
    result.push([idx[(ear+idx.length-1)%idx.length],idx[ear],idx[(ear+1)%idx.length]]);
    idx.splice(ear,1);
  }
  result.push(idx);
  return result.map(ids=>(winding>0?[ids[0],ids[2],ids[1]]:ids).map(i=>ring[i]));
}

/** 生成朝上的平面。 */
function plane(entry,points,y,color) {
  for(const face of triangulate(points))triangle(entry,color,face.map(([x,z])=>[x,y,z]));
}

/** 根据同一轮廓的下层和上层，生成外侧可见的墙面或坡屋面。 */
function wall(entry,bottom,top,low,high,color) {
  bottom.forEach((a,i)=>{
    const j=(i+1)%bottom.length,b=bottom[j],c=top[j],d=top[i];
    const aa=[a[0],low,a[1]],bb=[b[0],low,b[1]],cc=[c[0],high,c[1]],dd=[d[0],high,d[1]];
    triangle(entry,color,[aa,cc,bb]);
    triangle(entry,color,[aa,dd,cc]);
  });
}

/** 生成人行路的窄带，保持道路交叉处相连。 */
function strip(entry,points,y,width,color) {
  const left=[],right=[];
  points.forEach(([x,z],i)=>{
    const prev=points[Math.max(0,i-1)],next=points[Math.min(points.length-1,i+1)];
    const dx=next[0]-prev[0],dz=next[1]-prev[1], l=Math.hypot(dx,dz);
    left.push([x-dz/l*width/2,z+dx/l*width/2]);
    right.push([x+dz/l*width/2,z-dx/l*width/2]);
  });
  for(let i=1;i<points.length;i++)plane(entry,[left[i-1],right[i-1],right[i],left[i]],y,color);
}

/** 从中心和半径创建细分圆形。 */
function disk(x,z,rx,rz) {
  return Array.from({length:14},(_,i)=>{const t=i*Math.PI/7;return [x+rx*Math.cos(t),z+rz*Math.sin(t)];});
}

const board=object('校园地块');
plane(board,campusGround,0,'#dce0bd');
wall(board,campusGround,campusGround,-14,0,'#78907d');
const lake=object('华立湖');
plane(lake,lakeShore,.6,'#65adba');
const grounds=object('绿化和运动场');
for(const area of campusGreens)plane(grounds,area,.15,'#a4bc8d');
for(const [x,z,w,d,kind] of courts) {
  if(kind==='track') {
    plane(grounds,disk(x+w/2,z+d/2,w/2,d/2),.5,'#be6d55');
    plane(grounds,disk(x+w/2,z+d/2,w*.32,d*.39),.6,'#79a578');
  } else plane(grounds,[[x,z],[x+w,z],[x+w,z+d],[x,z+d]],.5,'#669e97');
}
const roads=object('道路');
for(const road of campusRoads)strip(roads,road,.35,10,'#ece2c4');
campusBuildings.forEach((b,i)=>{
  const building=object(`${campusModelByKey.get(b.key).name} · ${i+1}`);
  const ring=footprint(b), cap=footprint(b,Math.min(5,b.w/8,b.d/8)), top=b.h+b.base;
  wall(building,ring,ring,b.base,top,b.colors[0]);
  wall(building,ring,cap,top,top+b.roof,b.colors[3]);
  plane(building,cap,top+b.roof,b.colors[2]);
});
const trees=object('树木');
for(const [x,z,y] of campusTrees) {
  const ring=disk(x,z,y*.37,y*.37), cap=disk(x,z,y*.17,y*.17);
  wall(trees,ring,cap,y*.45,y,'#7c9e68');
  plane(trees,cap,y,'#7c9e68');
  const trunk=disk(x,z,1.3,1.3);
  wall(trees,trunk,trunk,0,y*.5,'#70674e');
}

const doc={
  asset:{version:'2.0',generator:'华立转角 · 校园导览'},
  scene:0, scenes:[{name:'广州华立学院 · 广州增城校区',nodes:[]}],
  nodes:[], meshes:[], materials:[], buffers:[], bufferViews:[], accessors:[],
  extras:{source:'用户提供的手绘参考图；学校官网广州校区实景和航拍',scale:'相对尺寸，楼高为估算；不是官方测绘模型'},
};
const chunks=[];
let offset=0;
/** 将 sRGB 颜色转换成 glTF 材质所需的线性数值。 */
function material(color) {
  if(colors.has(color))return colors.get(color);
  const channels=color.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  const idx=doc.materials.length;
  doc.materials.push({pbrMetallicRoughness:{baseColorFactor:[...channels,1],metallicFactor:0,roughnessFactor:.85}});
  colors.set(color,idx);
  return idx;
}

/** 写入对齐的 FLOAT 顶点缓冲区与三维访问器。 */
function accessor(values,withBounds=false) {
  const blob=Buffer.alloc(values.length*4);
  values.forEach((value,i)=>blob.writeFloatLE(value,i*4));
  const bufferView=doc.bufferViews.length;
  doc.bufferViews.push({buffer:0,byteOffset:offset,byteLength:blob.length,target:34962});
  chunks.push(blob);offset+=blob.length;
  const record={bufferView,componentType:5126,count:values.length/3,type:'VEC3'};
  if(withBounds) {
    const xyz=[0,1,2].map(axis=>values.filter((_,i)=>i%3===axis).map(Math.fround));
    record.min=xyz.map(v=>Math.min(...v));record.max=xyz.map(v=>Math.max(...v));
  }
  doc.accessors.push(record);
  return doc.accessors.length-1;
}

for(const entry of objects) {
  const idx=doc.meshes.length;
  doc.meshes.push({name:entry.name,primitives:[...entry.primitives].map(([color,p])=>({
    attributes:{POSITION:accessor(p.positions,true),NORMAL:accessor(p.normals)},material:material(color),
  }))});
  doc.nodes.push({name:entry.name,mesh:idx});
  doc.scenes[0].nodes.push(idx);
}
doc.buffers.push({byteLength:offset});
const json=Buffer.from(JSON.stringify(doc));
const jsonPad=(4-json.length%4)%4;
const output=Buffer.alloc(20+json.length+jsonPad+8+offset);
output.write('glTF');output.writeUInt32LE(2,4);output.writeUInt32LE(output.length,8);
output.writeUInt32LE(json.length+jsonPad,12);output.write('JSON',16);
json.copy(output,20);output.fill(0x20,20+json.length,20+json.length+jsonPad);
const binHead=20+json.length+jsonPad;
output.writeUInt32LE(offset,binHead);output.write('BIN\x00',binHead+4);
Buffer.concat(chunks).copy(output,binHead+8);
const destination=process.argv[2];
if(!destination)throw new Error('用法：node scripts/export-campus-model.mjs 目标文件.glb');
fs.mkdirSync(path.dirname(path.resolve(destination)),{recursive:true});
fs.writeFileSync(destination,output);
console.log(JSON.stringify({objects:doc.nodes.length,buildingParts:campusBuildings.length,triangles:doc.meshes.reduce((sum,m)=>sum+m.primitives.reduce((n,p)=>n+doc.accessors[p.attributes.POSITION].count/3,0),0),bytes:output.length}));
