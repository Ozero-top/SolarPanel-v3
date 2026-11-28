/**
 * 管理控制台：侧栏交互、风格切换、工作台数据可视化
 * 依赖 admin.js 暴露的全局 state 与数据加载函数，不修改原有业务逻辑。
 */
(function () {
  'use strict';

  var SKINS = ['aurora', 'neon', 'element'];
  var SKIN_KEY = 'sp_admin_skin';
  var COLLAPSE_KEY = 'sp_admin_collapsed';

  var PAGE_META = {
    dashboard: ['系统状态', '运行概览与实时状态'],
    items: ['卡片管理', '维护导航卡片'],
    groups: ['分组管理', '整理分类与排序'],
    settings: ['站点设置', '站点外观与访问控制'],
    account: ['账号管理', '个人资料与安全'],
    backup: ['系统备份', '配置导入导出'],
    clip: ['剪藏管理', '浏览器扩展与令牌'],
    audit: ['审计日志', '登录与操作记录']
  };
  var OPEN_LABEL = { 1: '当前页打开', 2: '新窗口打开', 3: '弹层内嵌' };
  var ROLE_NAME = { admin: '管理员', editor: '编辑者', viewer: '只读', guest: '访客' };

  var clipPreviewAt = 0;
  var clipLoaded = false;

  var lastDonut = { list: [], total: 0 };
  var donutAnim = null;

  function $(id) { return document.getElementById(id); }

  function cssVar(name) {
    var v = getComputedStyle(document.body).getPropertyValue(name);
    return v ? v.trim() : '';
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getState() {
    try { return state; } catch (e) { return null; }
  }

  function appVersion() {
    try { return APP_VERSION; } catch (e) { return '—'; }
  }

    /* ================= 风格皮肤 ================= */
  function applySkin(skin, persist) {
    if (SKINS.indexOf(skin) < 0) skin = 'aurora';
    document.body.dataset.adminSkin = skin;
    document.documentElement.dataset.style = 'console';
    document.documentElement.dataset.theme = skin === 'element' ? 'light' : 'dark';
    if (persist !== false) {
      try { localStorage.setItem(SKIN_KEY, skin); } catch (e) { /* 隐私模式忽略 */ }
      // 皮肤存到服务端，换机器 / 换浏览器打开也保持一致
      // 注意：api.js 用脚本作用域的 const 声明 API，不会挂到 window 上，不能判断 window.API
      try {
        if (typeof API !== 'undefined' && API.post) {
          API.post('/api/settings.php?action=save', { admin_skin: skin }).catch(function (err) {
            console.warn('[admin skin] 保存失败', err);
          });
        }
      } catch (e) { /* 无权限或离线时忽略 */ }
    }
    var opts = document.querySelectorAll('.skin-opt');
    for (var i = 0; i < opts.length; i++) {
      opts[i].classList.toggle('on', opts[i].dataset.skin === skin);
    }
    if (lastDonut.total) drawDonut(lastDonut.list, lastDonut.total);
  }

  // 后台设置加载完成后由 admin.js 调用，用服务端记录校正本机缓存
  window.__adminSkinSync = function (skin) {
    if (SKINS.indexOf(skin) < 0) return;
    applySkin(skin, false);
  };

  function initSkin() {
    var saved = null;
    try { saved = localStorage.getItem(SKIN_KEY); } catch (e) { /* 忽略 */ }
    applySkin(saved || 'aurora', false);

    var dock = $('skinDock');
    var toggle = $('skinDockBtn');
    if (!dock || !toggle) return;

    toggle.addEventListener('click', function (e) {
      e.stopPropagation();
      dock.hidden = !dock.hidden;
      toggle.setAttribute('aria-expanded', dock.hidden ? 'false' : 'true');
    });
    dock.addEventListener('click', function (e) { e.stopPropagation(); });
    document.addEventListener('click', function () {
      if (!dock.hidden) {
        dock.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
      }
    });

    var opts = dock.querySelectorAll('.skin-opt');
    for (var i = 0; i < opts.length; i++) {
      opts[i].addEventListener('click', function () {
        applySkin(this.dataset.skin, true);
      });
    }
  }

  // 后台始终使用控制台自己的外观，避免前台风格规则干扰
  function lockConsoleStyle() {
    if (document.documentElement.dataset.style !== 'console') {
      document.documentElement.dataset.style = 'console';
    }
  }

  /* ================= 侧栏 / 抽屉 ================= */
  var navTip = null;

  // 侧栏收起后图标没有文字，悬停显示功能名称气泡
  function showNavTip(tab) {
    if (!navTip) {
      navTip = document.createElement('div');
      navTip.className = 'cs-tip';
      document.body.appendChild(navTip);
    }
    var text = tab.getAttribute('data-tip') || '';
    if (!text) return;
    var r = tab.getBoundingClientRect();
    navTip.textContent = text;
    navTip.style.top = Math.round(r.top + r.height / 2) + 'px';
    navTip.style.left = Math.round(r.right + 10) + 'px';
    navTip.classList.add('on');
  }

  function hideNavTip() {
    if (navTip) navTip.classList.remove('on');
  }

  function initShell() {
    var shell = $('consoleShell');
    if (!shell) return;
    var collapseBtn = $('sidebarCollapseBtn');
    var menuBtn = $('sidebarToggleBtn');
    var backdrop = $('sidebarBackdrop');

    try {
      if (localStorage.getItem(COLLAPSE_KEY) === '1') shell.classList.add('collapsed');
    } catch (e) { /* 忽略 */ }

    // 收起后按钮仍在，提示语随状态切换，避免「点开后找不到展开入口」
    function syncCollapseBtn() {
      if (!collapseBtn) return;
      var collapsed = shell.classList.contains('collapsed');
      collapseBtn.title = collapsed ? '展开侧栏' : '收起侧栏';
      collapseBtn.setAttribute('aria-label', collapseBtn.title);
      collapseBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    }
    syncCollapseBtn();

    if (collapseBtn) {
      collapseBtn.addEventListener('click', function () {
        shell.classList.toggle('collapsed');
        try {
          localStorage.setItem(COLLAPSE_KEY, shell.classList.contains('collapsed') ? '1' : '0');
        } catch (e) { /* 忽略 */ }
        syncCollapseBtn();
        hideNavTip();
      });
    }

    function closeDrawer() {
      shell.classList.remove('drawer-open');
      if (backdrop) backdrop.hidden = true;
    }

    if (menuBtn) {
      menuBtn.addEventListener('click', function () {
        shell.classList.add('drawer-open');
        if (backdrop) backdrop.hidden = false;
      });
    }
    if (backdrop) backdrop.addEventListener('click', closeDrawer);

    var tabs = document.querySelectorAll('.cs-nav .tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', closeDrawer);
      (function (tab) {
        tab.addEventListener('mouseenter', function () {
          if (shell.classList.contains('collapsed')) showNavTip(tab);
        });
        tab.addEventListener('mouseleave', hideNavTip);
        tab.addEventListener('focus', function () {
          if (shell.classList.contains('collapsed')) showNavTip(tab);
        });
        tab.addEventListener('blur', hideNavTip);
      })(tabs[i]);
    }
  }

  /* ================= 顶栏 ================= */
  var clockTimer = 0;

  function updateClock() {
    var el = $('csClock');
    if (!el) return;
    var d = new Date();
    el.textContent =
      (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' +
      (d.getMinutes() < 10 ? '0' : '') + d.getMinutes() + ':' +
      (d.getSeconds() < 10 ? '0' : '') + d.getSeconds();
  }

  function setPageMeta(tab) {
    var meta = PAGE_META[tab];
    if (!meta) return;
    var el = $('csPageTitle');
    if (el) el.textContent = meta[0];
    document.title = meta[0] + ' - SolarPanel 管理后台';
  }

  function initChrome() {
    var original = window.activateTab;
    if (typeof original === 'function') {
      window.activateTab = function (tab) {
        original.call(this, tab);
        var name = tab && tab.dataset ? tab.dataset.tab : '';
        setPageMeta(name);
        if (name === 'dashboard') refreshDashboard();
      };
    }

    updateClock();
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(updateClock, 1000);
    window.addEventListener('pagehide', function () {
      if (clockTimer) {
        clearInterval(clockTimer);
        clockTimer = 0;
      }
    });
    setPageMeta('dashboard');

    var who = $('whoami');
    var avatar = $('csAvatar');
    if (who && avatar) {
      var sync = function () {
        var t = (who.textContent || '').trim();
        avatar.textContent = t ? t.charAt(0).toUpperCase() : '?';
      };
      sync();
      try {
        new MutationObserver(sync).observe(who, { childList: true, characterData: true, subtree: true });
      } catch (e) { /* 忽略 */ }
    }
  }

  /* ================= 剪藏动态 ================= */
  function clipTime(s) {
    var v = String(s || '').replace('T', ' ');
    return v.length >= 16 ? v.slice(5, 16) : v;
  }

  function renderClips() {
    var statsBox = $('clipStats');
    var listBox = $('clipRecentList');
    if (!statsBox || !listBox) return;
    var metersBox = $('clipMeters');
    var extraBox = $('clipExtra');
    if (typeof API === 'undefined' || typeof API.get !== 'function') return;

    var now = Date.now();
    if (clipLoaded && now - clipPreviewAt < 30000) return;
    clipPreviewAt = now;
    if (!clipLoaded) statsBox.innerHTML = '<div class="dash-empty">正在读取剪藏…</div>';

    API.get('/api/v1/clips?limit=5&sort=updated').then(function (data) {
      clipLoaded = true;
      var stats = (data && data.stats) || {};
      var items = (data && data.items) || [];
      var groups = (data && data.groups) || [];
      var tags = (data && data.tags) || [];

      var total = Number(stats.total || 0);
      var unread = Number(stats.unread || 0);
      var starred = Number(stats.starred || 0);
      var snapshot = Number(stats.snapshot || 0);
      var shot = Number(stats.screenshot || 0);
      var read = Math.max(0, total - unread);

      function tile(n, label, cls) {
        return '<div class="clip-stat' + (cls ? ' ' + cls : '') + '"><b>' + n + '</b><span>' + label + '</span></div>';
      }
      statsBox.innerHTML =
        tile(total, '全部') + tile(unread, '未读', 'unread') + tile(read, '已读') +
        tile(starred, '收藏') + tile(snapshot, '快照') + tile(shot, '截图');

      function pct(n) { return total ? Math.round((n / total) * 100) : 0; }
      if (metersBox) {
        metersBox.innerHTML =
          '<div class="clip-meter"><div class="cm-head"><span>正文快照</span><span>' +
            snapshot + '/' + total + ' · ' + pct(snapshot) + '%</span></div>' +
            '<div class="cm-track"><i style="width:' + pct(snapshot) + '%"></i></div></div>' +
          '<div class="clip-meter"><div class="cm-head"><span>整页截图</span><span>' +
            shot + '/' + total + ' · ' + pct(shot) + '%</span></div>' +
            '<div class="cm-track"><i style="width:' + pct(shot) + '%"></i></div></div>';
      }

      if (extraBox) {
        if (!total) {
          extraBox.innerHTML =
            '<div class="clip-hint-title">还没有剪藏，接入方式：</div>' +
            '<div class="clip-entry"><b>浏览器扩展</b><span>右键保存页面 / 链接 / 选中文本</span></div>' +
            '<div class="clip-entry"><b>网页入口</b><span>打开 /clip 粘贴链接</span></div>' +
            '<div class="clip-entry"><b>iOS 快捷指令</b><span>POST /api/v1/clips + 令牌</span></div>' +
            '<div class="clip-entry"><b>Android 分享</b><span>添加到主屏幕后用分享面板</span></div>';
        } else {
          var html = '';
          if (groups.length) {
            var gTop = groups.slice(0, 3);
            html += '<div class="clip-hint-title">主要分组</div><div class="clip-chips">' +
              gTop.map(function (g) {
                return '<span class="clip-chip">' + escapeHtml(g.title || '未分组') +
                  '<b>' + Number(g.count || 0) + '</b></span>';
              }).join('') + '</div>';
          }
          if (tags.length) {
            var tTop = tags.slice(0, 6);
            html += '<div class="clip-hint-title">热门标签</div><div class="clip-chips">' +
              tTop.map(function (t) {
                return '<span class="clip-chip">#' + escapeHtml(t.tag) +
                  '<b>' + Number(t.count || 0) + '</b></span>';
              }).join('') + '</div>';
          }
          extraBox.innerHTML = html;
        }
      }

      if (!items.length) {
        if (total) {
          listBox.innerHTML = '<div class="dash-empty">暂无最近更新的剪藏</div>';
        } else {
          listBox.innerHTML = '';
        }
        return;
      }
      listBox.innerHTML = items.slice(0, 3).map(function (it) {
        var isUnread = !it.read_at;
        var title = it.title || it.url || '未命名剪藏';
        return '<div class="recent-row">' +
          '<span class="recent-ico' + (isUnread ? ' unread' : '') + '">' +
            escapeHtml(String(title).trim().charAt(0).toUpperCase() || '·') + '</span>' +
          '<div class="recent-main"><b title="' + escapeHtml(title) + '">' + escapeHtml(title) + '</b>' +
            '<span title="' + escapeHtml(it.url || '') + '">' +
              escapeHtml(it.group || '未分组') + ' · ' + escapeHtml(clipTime(it.created_at)) + '</span></div>' +
          '<span class="recent-tag' + (it.starred ? ' on' : '') + '">' +
            (it.starred ? '收藏' : (isUnread ? '未读' : '已读')) + '</span>' +
          '</div>';
      }).join('');
    }).catch(function (e) {
      clipLoaded = true;
      statsBox.innerHTML = '';
      if (metersBox) metersBox.innerHTML = '';
      if (extraBox) extraBox.innerHTML = '';
      listBox.innerHTML = '<div class="dash-empty">剪藏读取失败：' +
        escapeHtml((e && e.message) || '未知错误') + '</div>';
    });
  }

  /* ================= 工作台数据 ================= */
  function animateNumber(el, to) {
    if (!el) return;
    var from = Number(el.dataset.val || '0');
    el.dataset.val = String(to);
    if (!isFinite(from) || from === to) { el.textContent = String(to); return; }
    var start = performance.now();
    var dur = 700;
    function step(now) {
      var p = Math.min(1, (now - start) / dur);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(from + (to - from) * eased));
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function setBar(el, pct) {
    if (!el) return;
    var v = Math.max(0, Math.min(100, pct));
    requestAnimationFrame(function () { el.style.width = v + '%'; });
  }

  function buildGroupData(items, groups) {
    var counts = {};
    items.forEach(function (it) {
      var key = String(it.group_id || 0);
      counts[key] = (counts[key] || 0) + 1;
    });
    function cnt(g) { return counts[String(g.id)] || 0; }
    function byCount(a, b) { return cnt(b) - cnt(a); }

    // 按分组结构排序：父组在前，二级分组紧随其后，名称显示为「父组-子组」
    var idSet = {};
    var tops = [];
    var subsByParent = {};
    groups.forEach(function (g) {
      idSet[String(g.id)] = true;
      var pid = Number(g.parent_id || 0);
      if (pid) (subsByParent[pid] = subsByParent[pid] || []).push(g);
      else tops.push(g);
    });
    tops.sort(byCount);
    Object.keys(subsByParent).forEach(function (pid) { subsByParent[pid].sort(byCount); });

    var seen = {};
    var list = [];
    tops.forEach(function (g) {
      seen[String(g.id)] = true;
      list.push({ name: g.title || '未命名分组', count: cnt(g) });
      (subsByParent[g.id] || []).forEach(function (sub) {
        seen[String(sub.id)] = true;
        list.push({
          name: (g.title || '未命名分组') + '-' + (sub.title || '未命名分组'),
          count: cnt(sub)
        });
      });
    });
    // 父组缺失的二级分组、未在列表中的分组、未分组，统一兜底展示
    groups.forEach(function (g) {
      var key = String(g.id);
      var pid = Number(g.parent_id || 0);
      if (seen[key] || (pid && idSet[String(pid)])) return;
      seen[key] = true;
      list.push({ name: g.title || '未命名分组', count: cnt(g) });
    });
    Object.keys(counts).forEach(function (key) {
      if (seen[key] || key === '0') return;
      list.push({ name: '分组 ' + key, count: counts[key] });
    });
    if (counts['0']) list.push({ name: '未分组', count: counts['0'] });
    return list;
  }

  function palette() {
    return [
      cssVar('--stat-1'), cssVar('--stat-2'), cssVar('--stat-3'),
      cssVar('--stat-4'), cssVar('--stat-5'), cssVar('--stat-6')
    ].map(function (c, i) { return c || ['#5b8cff', '#a78bfa', '#fbbf24', '#3ddc97', '#22d3ee', '#f472b6'][i]; });
  }

  function drawDonut(list, total) {
    var canvas = $('groupDonut');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var cssSize = canvas.clientWidth || 200;
    var dpr = window.devicePixelRatio || 1;
    var px = Math.round(cssSize * dpr);
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (donutAnim) cancelAnimationFrame(donutAnim);

    var cx = cssSize / 2;
    var cy = cssSize / 2;
    var outer = cssSize / 2 - 5;
    var inner = outer - 17;
    var ringColor = cssVar('--edge-weak') || 'rgba(255,255,255,.08)';
    var start = -Math.PI / 2;
    var t0 = performance.now();
    var dur = 900;

    function frame(now) {
      var p = Math.min(1, (now - t0) / dur);
      var eased = 1 - Math.pow(1 - p, 3);
      ctx.clearRect(0, 0, cssSize, cssSize);

      ctx.beginPath();
      ctx.arc(cx, cy, (outer + inner) / 2, 0, Math.PI * 2);
      ctx.lineWidth = outer - inner;
      ctx.strokeStyle = ringColor;
      ctx.stroke();

      if (!total) {
        if (p < 1) donutAnim = requestAnimationFrame(frame);
        return;
      }

      var angle = start;
      var gap = list.length > 1 ? (list.length > 10 ? 0.015 : 0.03) : 0;
      for (var i = 0; i < list.length; i++) {
        var seg = list[i];
        var sweep = (seg.count / total) * Math.PI * 2 * eased;
        if (sweep <= gap) { angle += sweep; continue; }
        var s = angle + gap / 2;
        var e = angle + sweep - gap / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, (outer + inner) / 2, s, e);
        ctx.lineWidth = outer - inner;
        ctx.strokeStyle = seg.color;
        ctx.stroke();
        angle += sweep;
      }

      if (p < 1) donutAnim = requestAnimationFrame(frame);
    }
    donutAnim = requestAnimationFrame(frame);
  }

  function renderDonut(items, groups) {
    var all = buildGroupData(items, groups);
    var colors = palette();
    var list = all.map(function (seg, i) {
      // 超过 6 个分组时按色相均匀生成颜色，避免大色块重复
      var color = colors[i] || 'hsl(' + Math.round(i * 360 / all.length) + ', 62%, 58%)';
      return { name: seg.name, count: seg.count, color: color };
    });

    var total = items.length;
    lastDonut = { list: list, total: total };
    var totalEl = $('donutTotal');
    if (totalEl) animateNumber(totalEl, total);

    var chip = $('groupChip');
    if (chip) chip.textContent = groups.length ? groups.length + ' 个分组' : '暂无分组';

    var legend = $('groupLegend');
    if (!legend) return;
    if (!list.length) {
      legend.innerHTML = '<div class="dash-empty">暂无卡片数据</div>';
      drawDonut([], 0);
      return;
    }
    var html = '';
    list.forEach(function (seg) {
      var pct = total ? Math.round((seg.count / total) * 100) : 0;
      html += '<div class="legend-row">' +
        '<span class="legend-dot" style="background:' + seg.color + '"></span>' +
        '<span class="legend-name" title="' + escapeHtml(seg.name) + '">' + escapeHtml(seg.name) + '</span>' +
        '<span class="legend-val">' + seg.count + '</span>' +
        '<span class="legend-pct">' + pct + '%</span>' +
        '</div>';
    });
    legend.innerHTML = html;
    drawDonut(list, total);
  }

  function renderOpenMethods(items) {
    var box = $('openBars');
    if (!box) return;
    var total = items.length;
    var counts = { 1: 0, 2: 0, 3: 0 };
    items.forEach(function (it) {
      var k = Number(it.open_method) || 2;
      if (!counts[k]) counts[k] = 0;
      counts[k] += 1;
    });
    var html = '';
    [1, 2, 3].forEach(function (k) {
      var n = counts[k] || 0;
      var pct = total ? Math.round((n / total) * 100) : 0;
      html += '<div class="bar-row">' +
        '<div class="bar-row-head"><span class="k">' + OPEN_LABEL[k] + '</span><span class="v">' + n + ' · ' + pct + '%</span></div>' +
        '<div class="bar-track"><span class="bar-fill" data-pct="' + pct + '"></span></div>' +
        '</div>';
    });
    box.innerHTML = html;
    var fills = box.querySelectorAll('.bar-fill');
    for (var i = 0; i < fills.length; i++) {
      setBar(fills[i], Number(fills[i].dataset.pct) || 0);
    }
  }

  function renderOverview(items, groups, hidden) {
    var box = $('overviewList');
    if (!box) return;
    var st = getState();
    var whoEl = $('whoami');
    var who = whoEl && whoEl.textContent ? whoEl.textContent.trim() : '—';
    var rows = [
      ['登录账号', who || '—'],
      ['权限组', ROLE_NAME[(st && st.role) || 'admin'] || '—'],
      ['站点地址', (st && st.siteUrl) ? st.siteUrl : '未设置'],
      ['隐藏卡片', String(hidden)],
      ['当前版本', appVersion()]
    ];
    var html = '';
    rows.forEach(function (row) {
      html += '<div class="mini-row"><span class="k">' + escapeHtml(row[0]) + '</span>' +
        '<span class="v" title="' + escapeHtml(row[1]) + '">' + escapeHtml(row[1]) + '</span></div>';
    });
    box.innerHTML = html;
  }

  function renderRecent(items, groups) {
    var box = $('recentList');
    if (!box) return;
    if (!items.length) {
      box.innerHTML = '<div class="dash-empty">还没有卡片，点击「新建卡片」开始添加</div>';
      return;
    }
    var nameById = {};
    groups.forEach(function (g) { nameById[String(g.id)] = g.title || '未命名分组'; });

    var sorted = items.slice().sort(function (a, b) {
      return Number(b.id || 0) - Number(a.id || 0);
    }).slice(0, 6);

    var html = '';
    sorted.forEach(function (it) {
      var title = it.title || it.url || '未命名卡片';
      var groupName = nameById[String(it.group_id || 0)] || '未分组';
      var hidden = Number(it.is_hidden) === 1 || it.is_hidden === true;
      html += '<div class="recent-row">' +
        '<span class="recent-ico">' + escapeHtml(String(title).trim().charAt(0).toUpperCase() || '·') + '</span>' +
        '<div class="recent-main"><b title="' + escapeHtml(title) + '">' + escapeHtml(title) + '</b>' +
        '<span title="' + escapeHtml(it.url || '') + '">' + escapeHtml(it.url || '未填写地址') + '</span></div>' +
        '<span class="recent-tag' + (hidden ? ' hidden' : '') + '">' + (hidden ? '已隐藏' : escapeHtml(groupName)) + '</span>' +
        '</div>';
    });
    box.innerHTML = html;
  }

  /* —— 审计日志预览（仅管理员，放在原「最近添加」的位置） —— */
  var auditPreviewAt = 0;
  var AUDIT_CATS = [
    ['auth', '登录'], ['2fa', '验证'], ['guest', '访客'], ['item', '卡片'],
    ['group', '分组'], ['clip', '剪藏'], ['feed', '订阅'], ['settings', '设置'],
    ['backup', '备份'], ['user', '用户'], ['nas', 'NAS'], ['audit', '日志']
  ];

  function auditCat(action) {
    var a = String(action || '');
    for (var i = 0; i < AUDIT_CATS.length; i++) {
      if (a.indexOf(AUDIT_CATS[i][0]) === 0) return AUDIT_CATS[i][1];
    }
    return '系统';
  }

  function auditTime(s) {
    var v = String(s || '').replace('T', ' ');
    return v.length >= 16 ? v.slice(5, 16) : v;
  }

  function renderAuditPreview() {
    var card = $('dashAuditCard');
    var box = $('auditPreviewList');
    if (!card || !box) return;
    var st = getState();
    if (!st || st.role !== 'admin') { card.hidden = true; return; }
    card.hidden = false;
    var now = Date.now();
    if (box.dataset.loaded === '1' && now - auditPreviewAt < 20000) return;
    if (typeof API === 'undefined' || typeof API.get !== 'function') return;
    auditPreviewAt = now;
    box.dataset.loaded = '1';
    box.innerHTML = '<div class="dash-empty">正在读取审计日志…</div>';
    API.get(API_BASE + 'audit.php?action=list&page=1&pagesize=20').then(function (data) {
      var list = (data && data.list) || [];
      if (!list.length) {
        box.innerHTML = '<div class="dash-empty">暂无审计记录</div>';
        return;
      }
      box.innerHTML = list.map(function (r) {
        var fail = r.result && r.result !== 'success';
        return '<div class="audit-row">' +
          '<span class="audit-cat">' + escapeHtml(auditCat(r.action)) + '</span>' +
          '<div class="audit-main"><b>' + escapeHtml(r.actor || '系统') + '</b>' +
          '<span>' + escapeHtml(r.action || '') +
          (r.target ? ' · ' + escapeHtml(r.target) : '') + '</span>' +
          (fail ? '<span class="audit-fail">失败</span>' : '') + '</div>' +
          '<span class="audit-time">' + escapeHtml(auditTime(r.created_at)) + '</span>' +
          '</div>';
      }).join('');
    }).catch(function (e) {
      box.innerHTML = '<div class="dash-empty">审计日志读取失败：' +
        escapeHtml((e && e.message) || '未知错误') + '</div>';
    });
  }

  function greeting(items, groups) {
    var el = $('dashGreeting');
    if (!el) return;
    var st = getState();
    var whoEl = $('whoami');
    var name = whoEl && whoEl.textContent ? whoEl.textContent.trim() : '';
    var h = new Date().getHours();
    var hello = h < 6 ? '夜深了' : h < 12 ? '上午好' : h < 18 ? '下午好' : '晚上好';
    var d = new Date();
    var week = '日一二三四五六'[d.getDay()];
    var date = d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 周' + week;
    el.textContent = (name ? hello + '，' + name + ' · ' : '') + date +
      ' · 共 ' + items.length + ' 张卡片，分布在 ' + groups.length + ' 个分组' +
      (st && st.role && st.role !== 'admin' ? '（' + (ROLE_NAME[st.role] || st.role) + '权限）' : '');
  }

  function refreshDashboard() {
    if (!$('statCards')) return;
    document.documentElement.dataset.theme =
      document.body.dataset.adminSkin === 'element' ? 'light' : 'dark';
    var st = getState();
    var items = st && Array.isArray(st.items) ? st.items : [];
    var groups = st && Array.isArray(st.groups) ? st.groups : [];

    var total = items.length;
    var hidden = 0;
    var lan = 0;
    items.forEach(function (it) {
      if (Number(it.is_hidden) === 1 || it.is_hidden === true) hidden += 1;
      if (it.lan_url && String(it.lan_url).trim() !== '') lan += 1;
    });
    var tops = groups.filter(function (g) { return Number(g.parent_id || 0) === 0; });
    var subs = groups.filter(function (g) { return Number(g.parent_id || 0) !== 0; });

    animateNumber($('statCards'), total);
    animateNumber($('statGroups'), groups.length);
    animateNumber($('statHidden'), hidden);
    animateNumber($('statLan'), lan);

    var cardsFoot = $('statCardsFoot');
    if (cardsFoot) cardsFoot.textContent = total ? ('可见 ' + (total - hidden) + ' · 已隐藏 ' + hidden) : '暂无卡片';
    var groupsFoot = $('statGroupsFoot');
    if (groupsFoot) groupsFoot.textContent = groups.length ? ('一级 ' + tops.length + ' · 二级 ' + subs.length) : '暂无分组';
    var hiddenFoot = $('statHiddenFoot');
    if (hiddenFoot) hiddenFoot.textContent = total ? ('占全部卡片 ' + Math.round((hidden / total) * 100) + '%') : '暂无卡片';
    var lanFoot = $('statLanFoot');
    if (lanFoot) lanFoot.textContent = total ? ('已配置 ' + Math.round((lan / total) * 100) + '%') : '暂无卡片';

    setBar($('statCardsBar'), total ? 100 : 0);
    setBar($('statGroupsBar'), groups.length ? 100 : 0);
    setBar($('statHiddenBar'), total ? (hidden / total) * 100 : 0);
    setBar($('statLanBar'), total ? (lan / total) * 100 : 0);

    greeting(items, groups);
    renderDonut(items, groups);
    renderOpenMethods(items);
    renderOverview(items, groups, hidden);
    renderRecent(items, groups);
    renderClips();
    renderAuditPreview();
  }

  /* ================= 数据加载钩子 ================= */
  function hookLoaders() {
    ['loadGroups', 'loadItems'].forEach(function (name) {
      var fn = window[name];
      if (typeof fn !== 'function') return;
      window[name] = function () {
        var result = fn.apply(this, arguments);
        if (result && typeof result.then === 'function') {
          result.then(function () { setTimeout(refreshDashboard, 30); }).catch(function () {});
        } else {
          setTimeout(refreshDashboard, 30);
        }
        return result;
      };
    });

    // 兜底：数据已经加载完成或加载较慢时，多试几次
    [300, 1200, 3000].forEach(function (delay) {
      setTimeout(refreshDashboard, delay);
    });
  }

  /* ================= 工作台交互 ================= */
  function goTab(name) {
    var btn = document.querySelector('.cs-nav .tab[data-tab="' + name + '"]');
    if (!btn) return false;
    if (btn.style.display === 'none') return false;
    btn.click();
    return true;
  }

  function reloadData() {
    auditPreviewAt = 0;
    clipPreviewAt = 0;
    clipLoaded = false;
    if (typeof loadGroups === 'function') loadGroups();
    if (typeof loadItems === 'function') loadItems();
    setTimeout(refreshDashboard, 80);
    try { if (typeof toast === 'function') toast('数据已刷新', 'success'); } catch (e) { /* 忽略 */ }
  }

  function initDashboardActions() {
    var refreshBtn = $('dashRefreshBtn');
    if (refreshBtn) refreshBtn.addEventListener('click', reloadData);

    var gotoItems = $('dashGotoItems');
    if (gotoItems) gotoItems.addEventListener('click', function () { goTab('items'); });

    var gotoAudit = $('dashGotoAudit');
    if (gotoAudit) gotoAudit.addEventListener('click', function () { goTab('audit'); });

    var gotoClips = $('dashGotoClips');
    if (gotoClips) gotoClips.addEventListener('click', function () {
      location.href = '/clips';
    });

    // 系统备份仅管理员可用，其他角色隐藏入口
    var quickBackup = document.querySelector('.quick-btn[data-quick="backup"]');
    var st = getState();
    if (quickBackup && (!st || st.role !== 'admin')) quickBackup.hidden = true;

    var quicks = document.querySelectorAll('.quick-btn');
    for (var i = 0; i < quicks.length; i++) {
      quicks[i].addEventListener('click', function () {
        var kind = this.dataset.quick;
        if (kind === 'item') {
          var add = $('addItemBtn');
          if (add) add.click();
        } else if (kind === 'group') {
          var addGroup = $('addGroupBtn');
          if (addGroup) addGroup.click();
        } else {
          goTab(kind);
        }
      });
    }

    // 窗口尺寸变化时重绘环形图（canvas 依赖像素尺寸）
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (lastDonut.total) drawDonut(lastDonut.list, lastDonut.total);
      }, 180);
    });
  }

  /* ================= 表格滚动容器 ================= */
  // 窄屏时只让表格自身横向滚动（配合 console.css 的 .table-scroll），工具栏/分页保持原位
  function initTables() {
    var tables = document.querySelectorAll('table.table');
    for (var i = 0; i < tables.length; i++) {
      var t = tables[i];
      if (t.parentNode && t.parentNode.classList && t.parentNode.classList.contains('table-scroll')) continue;
      var wrap = document.createElement('div');
      wrap.className = 'table-scroll';
      t.parentNode.insertBefore(wrap, t);
      wrap.appendChild(t);
    }
  }

  /* ================= 启动 ================= */
  function boot() {
    initSkin();
    initShell();
    initChrome();
    initDashboardActions();
    initTables();
    hookLoaders();

    try {
      new MutationObserver(lockConsoleStyle).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-style']
      });
    } catch (e) { /* 忽略 */ }

    refreshDashboard();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
