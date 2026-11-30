/* SignBridge shared bar: Back, Home and the page menu. Add  <script src="../shell.js"></script>  to any page. */
(function () {
  if (window !== window.top) return;                       // inside another page (Two-Way Bridge): no bar
  var s = document.currentScript, root = s.src.slice(0, s.src.lastIndexOf('/') + 1);
  function go() {
  var items = [['Live Translator', 'live/'], ['Text-to-Sign Avatar', 'fingerspell/'], ['Two-Way Bridge', 'bridge/'], ['Learn ASL', 'learn/'], ['Data Studio', 'collector/']];
  var p = location.pathname, here = items.filter(function (i) { return p.indexOf('/' + i[1]) >= 0; })[0];
  var css = document.createElement('style');
  css.textContent = '#sbBar{position:fixed;top:0;left:0;right:0;z-index:99999;height:46px;display:flex;align-items:center;gap:8px;padding:0 14px;background:rgba(9,14,26,.96);border-bottom:1px solid #23324f;font:600 13px "Segoe UI",Arial,sans-serif;backdrop-filter:blur(10px)}' +
    '#sbBar a,#sbBar button{color:#8ea3c2;text-decoration:none;padding:6px 12px;border-radius:9px;border:1px solid transparent;background:none;font:inherit;cursor:pointer;white-space:nowrap}' +
    '#sbBar a:hover,#sbBar button:hover{color:#eef4fc;border-color:#23324f}#sbBar a.on{background:#2dd4bf;color:#04211c}#sbBar .bk{border-color:#23324f;color:#eef4fc}#sbBar .sp{flex:1}#sbBar .lg{font-weight:800;color:#eef4fc;margin-right:4px}#sbBar .lg b{color:#2dd4bf}' +
    'body{padding-top:46px!important}';
  document.head.appendChild(css);
  var bar = document.createElement('div'); bar.id = 'sbBar';
  var back = document.createElement('button'); back.className = 'bk'; back.textContent = '← Back';
  back.onclick = function () { if (history.length > 1) history.back(); else location.href = root; };
  bar.appendChild(back);
  bar.insertAdjacentHTML('beforeend', '<a href="' + root + '">⌂ Home</a><span class="lg">Sign<b>Bridge</b></span>');
  items.forEach(function (i) { bar.insertAdjacentHTML('beforeend', '<a href="' + root + i[1] + '"' + (here === i ? ' class="on"' : '') + '>' + i[0] + '</a>'); });
  bar.insertAdjacentHTML('beforeend', '<span class="sp"></span>');
  document.body.insertBefore(bar, document.body.firstChild);
  }
  if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
})();
