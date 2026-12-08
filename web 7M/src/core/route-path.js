/** 优先读取无井号路径，同时兼容旧版 #home 与 #/home 编码。 */
export function routePath(raw) {
  if (raw !== undefined) {
    return String(raw || '').replace(/^#\/?/, '').replace(/^\//, '') || 'home';
  }
  if (typeof location !== 'undefined') {
    if (location.hash && /^#\/?[a-zA-Z0-9-]/.test(location.hash)) {
      return String(location.hash).replace(/^#\/?/, '').replace(/^\//, '') || 'home';
    }
    const pathAndSearch = String((location.pathname || '') + (location.search || '')).replace(/^\//, '');
    return pathAndSearch || 'home';
  }
  return 'home';
}
