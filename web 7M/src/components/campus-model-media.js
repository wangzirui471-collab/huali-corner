/** 实景只使用能够对上校方图集标题的照片，区域航拍另有明确标注。 */
const sources = {
  buildings:'https://www.hualixy.edu.cn/xxgk/xyfg/content_11',
  aerial:'https://www.hualixy.edu.cn/xxgk/xyfg/content_14',
  facilities:'https://www.hualixy.edu.cn/zwc/xyfg/gzxq/content_34',
};
export const campusPhotoCatalog = {
  library: {url:new URL('../../assets/home-mint/campus-official/library.jpg',import.meta.url).href, caption:"图书馆正面",source:sources.buildings},
  libraryDetail: {url:new URL('../../assets/home-mint/campus-model/library-detail.webp',import.meta.url).href, caption:"图书馆立面近照",source:sources.buildings},
  libraryAerial: {url:new URL('../../assets/home-mint/campus-model/library-north.webp',import.meta.url).href, caption:"图书馆楼体与两翼的航拍",source:sources.aerial},
  main: {url:new URL('../../assets/home-mint/campus-official/main-building.jpg',import.meta.url).href, caption:"本科综合楼正面",source:sources.buildings},
  mainAerial: {url:new URL('../../assets/home-mint/campus-model/gate-axis.webp',import.meta.url).href, caption:"本科综合楼与前广场航拍",source:sources.aerial},
  t2: {url:new URL('../../assets/home-mint/campus-official/second.jpg',import.meta.url).href, caption:"第二教学楼",source:sources.buildings},
  t4: {url:new URL('../../assets/home-mint/campus-official/fourth.jpg',import.meta.url).href, caption:"第四教学楼",source:sources.buildings},
  t5: {url:new URL('../../assets/home-mint/campus-official/fifth.jpg',import.meta.url).href, caption:"第五教学楼",source:sources.buildings},
  t5Side: {url:new URL('../../assets/home-mint/campus-model/fifth-side.webp',import.meta.url).href, caption:"第五教学楼另一侧",source:sources.buildings},
  t6: {url:new URL('../../assets/home-mint/campus-official/sixth.jpg',import.meta.url).href, caption:"第六教学楼",source:sources.buildings},
  t8and10: {url:new URL('../../assets/home-mint/campus-official/eighth-tenth.jpg',import.meta.url).href, caption:"第八、十号楼同框",source:sources.buildings},
  sports: {url:new URL('../../assets/home-mint/campus-official/sports-hall.jpg',import.meta.url).href, caption:"文体楼外观",source:sources.buildings},
  gate: {url:new URL('../../assets/home-mint/campus-hd/campus-gate.jpg',import.meta.url).href, caption:"本科校门正面",source:null},
  track: {url:new URL('../../assets/home-mint/campus-model/roof-field.webp',import.meta.url).href, caption:"校方田径场航拍",source:sources.aerial},
  lake: {url:new URL('../../assets/home-mint/campus-model/campus-lake.webp',import.meta.url).href, caption:"隔华立湖看校内楼群",source:sources.facilities},
  lakeAerial: {url:new URL('../../assets/home-mint/campus-model/east-lake.webp',import.meta.url).href, caption:"华立湖、球场及周边楼群",source:sources.aerial},
  northAxis: {url:new URL('../../assets/home-mint/campus-model/axis-overhead.webp',import.meta.url).href, caption:"本科中轴与东西两侧楼群",source:sources.aerial},
  east: {url:new URL('../../assets/home-mint/campus-model/east-teaching.webp',import.meta.url).href, caption:"东侧教学区与运动场",source:sources.aerial},
  campus: {url:new URL('../../assets/home-mint/campus-hd/campus-overview.png',import.meta.url).href, caption:"正对本科校门的校园鸟瞰",source:null},
};
const exactPhotos = {
  library:['library','libraryDetail','libraryAerial'],main:['main','mainAerial'],
  t2:['t2'],t4:['t4'],t5:['t5','t5Side'],t6:['t6'],t8:['t8and10'],t10:['t8and10'],
  sports:['sports'],'main-gate':['gate'],track:['track'],lake:['lake','lakeAerial'],
};
const areaPhotos = {
  t1:['northAxis','campus'],t3:['northAxis','campus'],west1:['campus'],west2:['campus'],
  west3:['campus'],'west-library':['campus'],'west-main':['campus'],
  administration:['campus'],technology:['campus'],plaza:['northAxis'],basketball:['lakeAerial','east'],
};

/** 区分对应照片、同框照片、区域航拍和缺图，避免给未确认的楼标错图。 */
export function campusPhotos(place) {
  if (exactPhotos[place.key]) return exactPhotos[place.key].map(key=>({...campusPhotoCatalog[key],kind:key==='t8and10'?'校方同框':'对应实景'}));
  const context=areaPhotos[place.key] || (place.category==='宿舍' || place.category==='生活设施' ? [place.position[0]>560?'east':'campus'] : []);
  return context.map(key=>({...campusPhotoCatalog[key],kind:'区域航拍'}));
}
