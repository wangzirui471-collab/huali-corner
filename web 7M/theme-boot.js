/* 首屏同步主题初始化脚本（同源外置，满足严格 CSP script-src 'self' 且防首屏闪烁） */
(function () {
  try {
    var root = document.documentElement;
    var raw = localStorage.getItem('hc-theme-mode');
    var theme = (raw === 'starry' || raw === 'dark') ? 'starry' : 'light';
    root.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'starry' ? '#080B12' : '#F8FAFC');
    var prefs = JSON.parse(localStorage.getItem('hc-ui-prefs') || '{}') || {};
    if (prefs.calmMotion) root.setAttribute('data-motion', 'calm');
    if (prefs.compactFeed) root.setAttribute('data-density', 'compact');
    if (prefs.starryCanvas === false) root.setAttribute('data-starry-canvas', 'off');
    if (prefs.confettiEnabled === false) root.setAttribute('data-confetti', 'off');
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
