/**
 * 管理后台逻辑
 */
const API_BASE = '/api/';

/** 补全协议：只输入域名 / IP 时默认补 http://，已带协议或 // 开头则原样返回 */
function normalizeFetchUrl(s) {
  s = String(s || '').trim();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return 'http:' + s;
  return 'http://' + s;
}

/** 是否为可抓取的完整 http(s) 地址（自动获取信息前的轻量校验） */
function isFetchableUrl(s) {
  try {
    const u = new URL(s);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
  } catch (_) {
    return false;
  }
}

const state = {
  groups: [],
  items: [],
  currentGroup: 0, // 0 = 全部
  currentParent: 0, // 一级分组筛选，0 = 全部
  itemKeyword: '', // 卡片搜索关键字（标题 / 网址）
  itemPage: 1, // 卡片列表当前页码（每页 ITEM_PAGE_SIZE 条）
  editingItem: null,
  groupsOrderDirty: false, // 分组拖拽后有未保存的排序
  groupExpanded: new Set(), // 已展开的一级分组 id（默认为空 = 二级分组全部收起）
  siteUrl: '', // 后台设置的站点地址（退出登录跳转用）
  role: 'admin', // 当前登录用户权限组：admin / editor / viewer
  pendingTabSwitch: null, // 未保存排序弹窗挂起的切换目标（tab 标签页模块）
  auditPage: 1,     // 审计日志分页状态
  auditTotal: 0,
  wpList: [],       // 壁纸图库列表（内置 + 上传）
  wpTab: 'uploaded', // 图库当前分区：uploaded / preset
  selectedItems: new Set(), // 卡片管理里勾选的卡片 id（批量移动/批量删除）
  movingItemIDs: [],        // 「移动分组」弹窗当前要移动的卡片 id
  itemsView: 'split',       // 卡片管理视图：grid 网格 / split 双栏主从（默认双栏）
  treeExpanded: new Set(),  // 双栏左侧：已展开的一级分组 id（默认为空 = 全部收起）
};

const ITEM_PAGE_SIZE = 18; // 卡片管理每页条数

const ROLE_LABEL = { admin: '管理员', editor: '编辑者', viewer: '只读' };

/* —— 模块级常量（集中声明，避免 section 间散落） —— */
const OPEN_TEXT = { 1: '当前页', 2: '新窗口', 3: '弹层' };

/* ================= 初始化 ================= */
(async function boot() {
  try {
    const u = await API.get(API_BASE + 'auth.php?action=me');
    if (!u) {
      location.replace('login.html');
      return;
    }
    state.role = u.role || 'admin';
    // 访客密码解锁后不能直接进入后台管理面板
    if (state.role === 'guest') {
      toast('访客权限不足，请使用管理员账号登录', 'error');
      location.replace('login.html');
      return;
    }
    document.getElementById('whoami').textContent = u.name || u.username;
    document.getElementById('accName').value = u.name || '';
    const accUser = document.getElementById('accUsername');
    const accBadge = document.getElementById('accRoleBadge');
    if (accUser) accUser.textContent = u.username || '—';
    if (accBadge) {
      accBadge.textContent = ROLE_LABEL[state.role] || state.role;
      accBadge.classList.add('role-' + state.role);
    }
  } catch (e) {
    if (e.code === 401) {
      location.replace('login.html');
      return;
    }
    toast(e.message, 'error');
  }

  applyThemeFromBackend();
  bindTabs();
  bindOrderGuard();
  bindModals();
  bindUploads();
  await loadGroups();
  await loadItems();
  bindItems();
  bindGroups();
  bindDragSort();
  wrapSettingsCards();
  bindSettings();
  bindSettingsSubnav();
  bindNewsSourceDrag();
  bindAccount();
  bindBackup();
  bindClip();
  renderVersionInfo();
  bindUpdateCheck();
  applyRoleUI();

  // —— 2MD: 新增 5 个功能模块 ——
  bindAudit();          // 审计日志（仅 admin）
  bindFeeds();          // 自定义 RSS 源
  bindImportBookmarks();// 书签导入
  bindTwoFA();          // 两步验证
  bindDailyWallpaper(); // 每日壁纸源下拉
})();

/* ================= 按权限组显示 / 隐藏后台功能 ================= */
function applyRoleUI() {
  if (state.role === 'viewer' || state.role === 'guest') {
    // 只读 / 访客：可查看全部标签页与所有设置，但一切写操作禁用
    document.body.classList.add('role-viewer');
    if (state.role === 'guest') document.body.classList.add('role-guest');
    // 用户管理区块隐藏（不能增删用户 / 改权限）
    const um = document.getElementById('userManageBlock');
    if (um) um.style.display = 'none';
    // 审计日志：viewer/guest 无权查看敏感日志
    const auditTab = document.querySelector('.admin-tabs .tab[data-tab="audit"]');
    if (auditTab) auditTab.style.display = 'none';
    // 剪藏与接入：只读账号不能创建 Token，直接隐藏
    const clipTab = document.querySelector('.admin-tabs .tab[data-tab="clip"]');
    if (clipTab) clipTab.style.display = 'none';
    // 书签导入、2FA 开关（viewer 只读，访客也无权修改）
    document.querySelectorAll('#openBookmarksBtn, #twofaSetupBtn, #twofaEnableBtn, #twofaDisableBtn, #iconBatchBtn').forEach(el => {
      el.disabled = true;
      el.style.opacity = '0.5';
      el.style.pointerEvents = 'none';
    });
    // 站点设置：所有表单控件禁用（灰色不可操作），但保留二级导航可切换查看
    document.querySelectorAll('#tab-settings input, #tab-settings select, #tab-settings textarea, #tab-settings button, #tab-backup select, #tab-backup button').forEach(el => {
      if (el.closest('.settings-subnav')) return; // 分区切换按钮保留可用
      if (el.id === 'changelogHistoryBtn') return;    // 更新日志为只读信息，历史更新按钮保留可用
      el.disabled = true;
    });
    // 账号页：禁用修改密码与显示名称（只读账号无写权限）
    document.querySelectorAll('#pwdForm input, #pwdForm button, #accName, #saveNameBtn').forEach(el => { el.disabled = true; });
    // 访客隐藏账号页的修改入口
    if (state.role === 'guest') {
      document.querySelectorAll('#tab-account .btn, #tab-account input:not([readonly])').forEach(el => { el.disabled = true; });
    }
  } else if (state.role !== 'admin') {
    // 编辑者：不可见站点设置与用户管理（内容管理可用）
    const settingsTab = document.querySelector('.admin-tabs .tab[data-tab="settings"]');
    if (settingsTab) settingsTab.style.display = 'none';
    // 系统备份：仅管理员（导入 / 清空为高危写操作）
    const backupTab = document.querySelector('.admin-tabs .tab[data-tab="backup"]');
    if (backupTab) backupTab.style.display = 'none';
    // 审计日志：仅管理员可见（敏感信息）
    const auditTab = document.querySelector('.admin-tabs .tab[data-tab="audit"]');
    if (auditTab) auditTab.style.display = 'none';
    // 剪藏设置：改全站开关/默认分组仅管理员，编辑者仍可管理自己的 Token
    document.querySelectorAll('#tab-clip #s_clip_enabled, #tab-clip #s_clip_default_group, #tab-clip #s_clip_default_capture, #tab-clip #s_clip_ai_enabled, #tab-clip #s_clip_ai_provider, #tab-clip #s_clip_ai_base_url, #tab-clip #s_clip_ai_api_key, #tab-clip #s_clip_ai_model, #tab-clip #s_clip_image_domains, #tab-clip #saveClipSettingsBtn').forEach(el => { el.disabled = true; });
    // 默认页签为站点设置，编辑者不可见 → 回退到卡片管理
    const firstTab = document.querySelector('.admin-tabs .tab[data-tab="items"]');
    if (firstTab) activateTab(firstTab);
    // 用户管理区块仅管理员可见（账号页保留：修改名称 / 修改密码）
    const um = document.getElementById('userManageBlock');
    if (um) um.style.display = 'none';
  }
}

async function applyThemeFromBackend() {
  try {
    const s = await API.get(API_BASE + 'settings.php?action=list');
    applyTheme(s);
    // 后端皮肤以服务端记录为准（换机器打开也保持一致）
    try { if (window.__adminSkinSync) window.__adminSkinSync(s.admin_skin); } catch (e) { /* 忽略 */ }
    state.siteUrl = (s.site_url || '').trim();
    fillSettingsForm(s);
    applyUpdateSettings(s);
    applyBackupSettings(s);
    applyAuditSettings(s);
  } catch (e) {
    toast('设置读取失败：' + e.message, 'error');
  }
}

/* ================= 标签页 ================= */
function activateTab(tab) {
  document.querySelectorAll('.admin-tabs .tab').forEach(t => t.classList.remove('active'));
  tab.classList.add('active');
  document.querySelectorAll('.admin-panel').forEach(p => { p.hidden = true; });
  document.getElementById('tab-' + tab.dataset.tab).hidden = false;
}

function bindTabs() {
  document.querySelectorAll('.admin-tabs .tab').forEach(tab => {
    tab.addEventListener('click', () => {
      // 有未保存的分组拖拽排序时，弹主题化确认弹窗（保存 / 放弃 / 留下）
      if (state.groupsOrderDirty && !tab.classList.contains('active')) {
        state.pendingTabSwitch = tab;
        document.getElementById('orderGuardModal').classList.add('show');
        return;
      }
      activateTab(tab);
      if (tab.dataset.tab === 'backup') loadBackupList();
      if (tab.dataset.tab === 'clip') loadClipPage();
    });
  });
  // 关闭 / 刷新页面时同样拦截未保存的排序（浏览器原生确认，无法样式化）
  window.addEventListener('beforeunload', e => {
    if (state.groupsOrderDirty) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

/** 未保存排序确认弹窗：保存并切换 / 放弃并切换 / 留在此页 */
function bindOrderGuard() {
  const modal = document.getElementById('orderGuardModal');
  const close = () => { modal.classList.remove('show'); state.pendingTabSwitch = null; };
  document.getElementById('guardStayBtn').onclick = close;
  document.getElementById('guardDiscardBtn').onclick = () => {
    const tab = state.pendingTabSwitch;
    close();
    setGroupsOrderDirty(false);
    // 重新拉取数据，把内存中的脏顺序还原为已保存状态
    loadGroups();
    if (tab) activateTab(tab);
  };
  document.getElementById('guardSaveAndSwitchBtn').onclick = async () => {
    const tab = state.pendingTabSwitch;
    const btn = document.getElementById('guardSaveAndSwitchBtn');
    btn.disabled = true;
    try {
      if (state.groupsOrderDirty) await saveGroupsOrder();
      modal.classList.remove('show');
      state.pendingTabSwitch = null;
      toast('排序已保存', 'success');
      if (tab) activateTab(tab);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      btn.disabled = false;
    }
  };
}

/* ================= 弹窗通用 ================= */
function bindModals() {
  document.querySelectorAll('[data-close]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.close).classList.remove('show');
    });
  });
  // 仅轻量弹窗（confirm/帮助/更新日志）允许点击空白关闭；表单类弹窗（卡片/分组/密码等）禁用防滑动误触
  document.querySelectorAll('.modal[data-dismiss-bg]').forEach(m => {
    m.addEventListener('click', e => {
      if (e.target === m) m.classList.remove('show');
    });
  });
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    try { await API.post(API_BASE + 'auth.php?action=logout'); } catch (e) { /* 忽略 */ }
    // 优先跳转后台设置的站点地址（域名/内网地址），未设置时回登录页
    location.href = state.siteUrl !== '' ? state.siteUrl : 'login.html';
  });
}

/* ================= 分组 ================= */
async function loadGroups() {
  try {
    state.groups = await API.get(API_BASE + 'groups.php?action=list');
    setGroupsOrderDirty(false);
  } catch (e) {
    toast('分组加载失败：' + e.message, 'error');
    state.groups = [];
  }
  renderGroupFilter();
  renderGroupsTable();
  renderGroupOptions();
  renderDefaultGroupOptions();
}

/** 卡片筛选：一级分组 / 二级分组 / 关键字（国人习惯：先选大类，再看小类） */
function renderGroupFilter() {
  const parentSel = document.getElementById('itemParentFilter');
  const subSel = document.getElementById('itemSubFilter');
  if (!parentSel || !subSel) return;
  const groups = state.groups || [];
  const tops = groups.filter(g => (g.parent_id || 0) === 0);

  parentSel.innerHTML = '';
  parentSel.appendChild(new Option('全部分组', '0'));
  tops.forEach(g => {
    parentSel.appendChild(new Option(g.title + ' (' + (g.item_count || 0) + ')', String(g.id)));
  });
  if (!tops.some(g => g.id === state.currentParent)) state.currentParent = 0;
  parentSel.value = String(state.currentParent);

  const children = state.currentParent
    ? groups.filter(g => (g.parent_id || 0) === state.currentParent)
    : groups.filter(g => (g.parent_id || 0) !== 0);
  const parentName = {};
  groups.forEach(g => { parentName[g.id] = g.title; });

  subSel.innerHTML = '';
  subSel.appendChild(new Option(state.currentParent ? '全部（含子分组）' : '全部二级分组', '0'));
  children.forEach(g => {
    const prefix = state.currentParent ? '' : ((parentName[g.parent_id] || '?') + ' › ');
    subSel.appendChild(new Option(prefix + g.title + ' (' + (g.item_count || 0) + ')', String(g.id)));
  });
  if (!children.some(g => g.id === state.currentGroup)) state.currentGroup = 0;
  subSel.value = String(state.currentGroup);

  parentSel.onchange = () => {
    state.currentParent = Number(parentSel.value);
    state.currentGroup = 0;
    state.itemPage = 1;
    renderGroupFilter();
    renderItemsTable();
  };
  subSel.onchange = () => {
    state.currentGroup = Number(subSel.value);
    if (state.currentGroup) {
      const g = groups.find(x => x.id === state.currentGroup);
      if (g && (g.parent_id || 0)) state.currentParent = g.parent_id;
    }
    state.itemPage = 1;
    renderGroupFilter();
    renderItemsTable();
  };

  const search = document.getElementById('itemSearch');
  if (search) {
    search.value = state.itemKeyword || '';
    search.oninput = () => {
      state.itemKeyword = search.value.trim().toLowerCase();
      state.itemPage = 1;
      renderItemsTable();
    };
  }
  const reset = document.getElementById('itemFilterReset');
  if (reset) {
    reset.onclick = () => {
      state.currentParent = 0;
      state.currentGroup = 0;
      state.itemKeyword = '';
      state.itemPage = 1;
      if (search) search.value = '';
      renderGroupFilter();
      renderItemsTable();
    };
  }
}

/** 后台「默认显示分组」下拉：一级分组 + 其下二级分组，保留当前选中值 */
function renderDefaultGroupOptions(selected) {
  const sel = document.getElementById('s_default_group');
  if (!sel) return;
  if (selected != null) sel.dataset.value = String(selected);
  if (!sel.dataset.bound) {
    sel.dataset.bound = '1';
    sel.addEventListener('change', () => { sel.dataset.value = sel.value; });
  }
  const groups = state.groups || [];
  const parents = groups.filter(g => Number(g.parent_id || 0) === 0);
  let html = '<option value="">自动（第一个有内容的分组）</option>';
  parents.forEach(g => {
    html += '<option value="' + g.id + '">' + esc(g.title) + '</option>';
    groups.filter(c => Number(c.parent_id || 0) === g.id).forEach(c => {
      html += '<option value="' + c.id + '">　└─ ' + esc(g.title) + ' › ' + esc(c.title) + '</option>';
    });
  });
  sel.innerHTML = html;
  const v = String(sel.dataset.value || '');
  sel.value = [...sel.options].some(o => o.value === v) ? v : '';
}

/** 构建「所属分组」下拉节点：一级分组为 optgroup，二级分组紧跟在所属一级之下 */
function buildGroupOptionNodes() {
  const groups = state.groups || [];
  const tops = groups.filter(g => (g.parent_id || 0) === 0);
  const nodes = [];
  const mkOpt = (g, isChild) => {
    const o = document.createElement('option');
    o.value = String(g.id);
    o.textContent = isChild ? '　└ ' + g.title : g.title + '（一级分组）';
    return o;
  };
  tops.forEach(t => {
    const kids = groups.filter(g => (g.parent_id || 0) === t.id);
    if (!kids.length) {
      nodes.push(mkOpt(t, false));
      return;
    }
    const og = document.createElement('optgroup');
    og.label = (t.icon ? spGroupIconText(t.icon) + ' ' : '') + t.title;
    og.appendChild(mkOpt(t, false));       // 直属该一级分组的卡片
    kids.forEach(k => og.appendChild(mkOpt(k, true)));
    nodes.push(og);
  });
  // 父级缺失的孤立二级分组兜底（避免数据异常时选项丢失）
  groups.filter(g => {
    const pid = g.parent_id || 0;
    return pid !== 0 && !tops.some(t => t.id === pid);
  }).forEach(g => nodes.push(mkOpt(g, true)));
  return nodes;
}

function renderGroupOptions() {
  const sel = document.getElementById('i_group');
  if (!sel) return;
  sel.innerHTML = '';
  buildGroupOptionNodes().forEach(n => sel.appendChild(n));
}

/** 填充「移动到分组」下拉（与编辑弹窗共用同一套二级嵌套结构） */
function renderMoveGroupOptions() {
  const sel = document.getElementById('m_group');
  if (!sel) return;
  sel.innerHTML = '';
  buildGroupOptionNodes().forEach(n => sel.appendChild(n));
}

/** 根据当前 parent_id 同步分组弹窗的「级别」和「所属一级」显示 */
function syncGroupLevel(currentParentId) {
  const levelSel = document.getElementById('g_level');
  const parentWrap = document.getElementById('g_parent_wrap');
  const parentSel = document.getElementById('g_parent_id');
  if (!levelSel) return;

  const pid = Number(currentParentId) || 0;
  levelSel.value = pid === 0 ? '0' : '1';
  parentWrap.style.display = pid === 0 ? 'none' : '';

  // 填充 parent 下拉（只列一级分组）
  const tops = (state.groups || []).filter(g => (g.parent_id || 0) === 0);
  parentSel.innerHTML = tops.map(t => `<option value="${Number(t.id)}">${esc(spGroupIconText(t.icon) || '')} ${esc(t.title)}</option>`).join('');
  if (pid !== 0) parentSel.value = pid;
}

function bindGroupLevelSwitch() {
  const levelSel = document.getElementById('g_level');
  if (!levelSel) return;
  levelSel.addEventListener('change', () => {
    const parentWrap = document.getElementById('g_parent_wrap');
    parentWrap.style.display = levelSel.value === '0' ? 'none' : '';
  });
}

/* ---------- 分组预设图标库（14 类常用场景，约 250 个；n=显示短名，k=搜索关键词） ---------- */
const GROUP_ICON_CATS = [
  { c: '常用推荐', list: [
    { i: '🏠', n: '首页', k: '主页 家' }, { i: '⭐', n: '收藏', k: '星标 推荐' },
    { i: '🔥', n: '热门', k: '趋势 火爆' }, { i: '🆕', n: '最新', k: '新品 new' },
    { i: '💎', n: '精选', k: '精品 优质' }, { i: '🚀', n: '推荐', k: '上新 启动' },
    { i: '🎯', n: '目标', k: '专注 靶心' }, { i: '📌', n: '置顶', k: '图钉 标记' },
    { i: '🔖', n: '书签', k: '收藏夹 标记' }, { i: '🧭', n: '导航', k: '指南 方向' },
    { i: '👍', n: '常用', k: '好用 点赞' }, { i: '💡', n: '灵感', k: '创意 灯泡' },
    { i: '🏆', n: '榜单', k: '排行 冠军' }, { i: '⚡', n: '快捷', k: '闪电 高速' },
    { i: '🧩', n: '聚合', k: '插件 整合' }, { i: '📁', n: '文件夹', k: '目录 归档' },
    { i: '🔗', n: '链接', k: '网址 连接' }, { i: '🛠️', n: '工具', k: '维护 修理' },
    { i: '📚', n: '书库', k: '文档 资料' }, { i: '🎬', n: '影音', k: '视频 电影' },
    { i: '📦', n: '应用', k: '软件 程序' }, { i: '🌟', n: '推荐', k: '人气 星' },
    { i: '🔍', n: '搜索', k: '查找 检索' },
  ]},
  { c: '影音多媒体', list: [
    { i: '🎥', n: '视频', k: '摄像机 录像' }, { i: '📺', n: '电视', k: '直播 频道' },
    { i: '🎵', n: '音乐', k: '歌曲 音频' }, { i: '🎶', n: '歌单', k: '旋律 曲库' },
    { i: '🎧', n: '播客', k: '耳机 收听' }, { i: '🎤', n: 'K歌', k: '麦克风 唱歌' },
    { i: '🎙️', n: '录音', k: '播音 语音' }, { i: '📻', n: '电台', k: '广播 FM' },
    { i: '🍿', n: '追剧', k: '电影 休闲' }, { i: '🎭', n: '演出', k: '戏剧 舞台' },
    { i: '🎼', n: '乐库', k: '乐谱 曲库' }, { i: '🎹', n: '钢琴', k: '乐器 键盘' },
    { i: '🥁', n: '节奏', k: '鼓 音乐' }, { i: '🎸', n: '吉他', k: '乐器 音乐' },
    { i: '📀', n: '光盘', k: '蓝光影碟' }, { i: '📼', n: '录像', k: '磁带 怀旧' }, { i: '📽️', n: '放映', k: '影视 投影' },
    { i: '🔊', n: '音效', k: '音量 声音' }, { i: '🎪', n: '演出', k: '活动 舞台' },
  ]},
  { c: '下载与网盘', list: [
    { i: '⬇️', n: '下载', k: '获取 下载器' }, { i: '⬆️', n: '上传', k: '发送 传送' },
    { i: '📥', n: '接收', k: '下载 收件' }, { i: '📤', n: '分享', k: '上传 发送' },
    { i: '🧲', n: '磁力', k: 'BT 种子 下载' }, { i: '🌱', n: '种子', k: '做种 BT' },
    { i: '💽', n: '网盘', k: '磁盘 云盘' }, { i: '🗄️', n: '文件柜', k: '网盘 归档' }, { i: '🗂️', n: '文件管理', k: '分类 索引' },
    { i: '🗃️', n: '资料库', k: '档案 索引' }, { i: '📂', n: '目录', k: '打开 文件夹' },
    { i: '🔄', n: '同步', k: '刷新 更新' }, { i: '🔁', n: '循环', k: '定时 任务' },
    { i: '📡', n: '传输', k: '天线 广播' },
  ]},
  { c: '网络与云', list: [
    { i: '🌐', n: '网站', k: '互联网 外网' }, { i: '🌍', n: '全球', k: '海外 世界' },
    { i: '🕸️', n: '内网', k: '局域网 服务' }, { i: '📶', n: '无线', k: 'WiFi 信号' },
    { i: '🛣️', n: '路由', k: '线路 网关' }, { i: '🔀', n: '转发', k: '交换 分流' },
    { i: '💠', n: '节点', k: '中转 接入' }, { i: '🛰️', n: '代理', k: '卫星 中转' },
    { i: '🧅', n: '匿名', k: '代理 隐私' }, { i: '🧱', n: '防火墙', k: '墙 拦截' },
    { i: '☁️', n: '云服务', k: '云端 云主机' }, { i: '🌉', n: '穿透', k: '隧道 桥接' },
  ]},
  { c: '系统与运维', list: [
    { i: '⚙️', n: '设置', k: '配置 参数' }, { i: '🧰', n: '工具箱', k: '维护 修理' },
    { i: '📟', n: '终端', k: '命令行 shell' }, { i: '💾', n: '存储', k: '磁盘 硬盘' },
    { i: '🧹', n: '清理', k: '垃圾 优化' }, { i: '🩺', n: '诊断', k: '体检 检测' },
    { i: '📈', n: '监控', k: '趋势 增长' }, { i: '📉', n: '负载', k: '性能 下降' },
    { i: '🖲️', n: '硬件', k: '外设 设备' }, { i: '⌨️', n: '键盘', k: '输入 外设' },
    { i: '🖱️', n: '鼠标', k: '点击 外设' }, { i: '🖨️', n: '打印', k: '输出 打印机' },
    { i: '🗜️', n: '压缩', k: '解压 zip' }, { i: '📀', n: '虚拟机', k: '镜像 光盘' },
    { i: '☸️', n: '集群', k: 'K8s 编排' }, { i: '♻️', n: '重建', k: '回收 重启' },
    { i: '⏲️', n: '定时', k: '任务 计划' }, { i: '🛑', n: '停止', k: '关机 关闭' },
    { i: '▶️', n: '启动', k: '运行 开机' }, { i: '🆙', n: '升级', k: '更新 版本' },
  ]},
  { c: '开发与技术', list: [
    { i: '💻', n: '前端', k: '网页 代码' }, { i: '🖥️', n: '后端', k: '服务器 服务' },
    { i: '📱', n: '移动端', k: '手机 App' }, { i: '🧑‍💻', n: '开发', k: '程序员 编码' },
    { i: '🐙', n: 'GitHub', k: '仓库 托管' }, { i: '🐳', n: 'Docker', k: '容器 鲸鱼' },
    { i: '🐧', n: 'Linux', k: '企鹅 系统' }, { i: '🔁', n: '流水线', k: 'CI 持续集成' },
    { i: '🗄️', n: '数据库', k: 'SQL 存储' }, { i: '🔌', n: 'API', k: '接口 插件' },
    { i: '🤖', n: 'AI', k: '智能 机器人' }, { i: '🧠', n: '模型', k: '算法 大模型' },
    { i: '🧪', n: '测试', k: '实验 用例' }, { i: '🔧', n: '调试', k: '工具 维修' },
    { i: '🧱', n: '构建', k: '架构 基础' }, { i: '🌿', n: '分支', k: 'git branch' },
    { i: '🐍', n: 'Python', k: '脚本 爬虫' }, { i: '☕', n: 'Java', k: '咖啡 后端' },
    { i: '📐', n: '规范', k: '标准 设计' }, { i: '🕸️', n: '爬虫', k: '抓取 采集' },
  ]},
  { c: '图片与设计', list: [
    { i: '🖼️', n: '相册', k: '图片 图库' }, { i: '📷', n: '相机', k: '照片 拍摄' },
    { i: '📸', n: '摄影', k: '拍照 作品' }, { i: '🌄', n: '风景', k: '壁纸 山景' },
    { i: '🏞️', n: '自然', k: '壁纸 风景' }, { i: '🌅', n: '日出', k: '壁纸 晨光' },
    { i: '🌇', n: '黄昏', k: '壁纸 夕阳' }, { i: '🌌', n: '星空', k: '壁纸 银河' },
    { i: '🌃', n: '夜景', k: '壁纸 城市' }, { i: '🏔️', n: '山脉', k: '壁纸 雪山' },
    { i: '🌊', n: '海洋', k: '壁纸 海浪' }, { i: '🌸', n: '花卉', k: '壁纸 花' },
    { i: '🎨', n: '设计', k: '美术 调色板' }, { i: '🖌️', n: '绘画', k: '插画 画笔' },
    { i: '✒️', n: '字体', k: '排版 钢笔' }, { i: '🌈', n: '配色', k: '色彩 彩虹' },
    { i: '✨', n: '图标', k: '点缀 闪光' }, { i: '🎞️', n: '素材', k: '胶片 模板' },
    { i: '🧵', n: '组件', k: '元件 线程' }, { i: '🧑‍🎨', n: '创作', k: '艺术家 设计' },
  ]},
  { c: '办公与效率', list: [
    { i: '📋', n: '清单', k: '任务 列表' }, { i: '📝', n: '笔记', k: '记录 编辑' },
    { i: '🗓️', n: '日程', k: '日历 安排' }, { i: '⏰', n: '提醒', k: '闹钟 定时' },
    { i: '✅', n: '待办', k: '完成 对勾' }, { i: '🏷️', n: '标签', k: '分类 tag' },
    { i: '📎', n: '附件', k: '回形针 文件' }, { i: '🧾', n: '发票', k: '账单 报销' },
    { i: '💼', n: '工作', k: '商务 公文包' }, { i: '🏢', n: '企业', k: '公司 办公' },
    { i: '📇', n: '通讯录', k: '名片 联系人' }, { i: '✍️', n: '写作', k: '书写 手写' },
    { i: '🖊️', n: '签署', k: '编辑 笔' }, { i: '📄', n: '文档', k: '页面 文件' },
    { i: '📑', n: '多页', k: '文档 报表' }, { i: '🗒️', n: '便签', k: '记事 备忘' },
    { i: '📆', n: '计划', k: '排期 安排' }, { i: '🧮', n: '计算', k: '财务 算盘' },
    { i: '📊', n: '报表', k: '数据 图表' }, { i: '🖇️', n: '归档', k: '合并 文件' },
  ]},
  { c: '学习教育', list: [
    { i: '📖', n: '阅读', k: '看书 图书' }, { i: '🎓', n: '学习', k: '课程 毕业' },
    { i: '✏️', n: '练习', k: '铅笔 书写' }, { i: '📓', n: '摘抄', k: '笔记 本子' },
    { i: '🔬', n: '科研', k: '显微镜 研究' }, { i: '🏫', n: '学校', k: '教育 校园' },
    { i: '🧑‍🏫', n: '教学', k: '老师 课程' }, { i: '📔', n: '讲义', k: '日记 课本' },
    { i: '🖍️', n: '涂色', k: '蜡笔 练习' }, { i: '🔭', n: '探究', k: '天文 探索' },
    { i: '📕', n: '教材', k: '书籍 资料' }, { i: '📗', n: '教材', k: '书籍 资料' },
    { i: '📘', n: '教材', k: '书籍 资料' }, { i: '🔤', n: '语言', k: '字母 外语' },
    { i: '🗣️', n: '口语', k: '外语 说话' }, { i: '🧑‍🎓', n: '学生', k: '毕业 求学' },
  ]},
  { c: '生活服务', list: [
    { i: '🛒', n: '购物', k: '购物车 商城' }, { i: '💰', n: '理财', k: '钱袋 记账' },
    { i: '🏦', n: '银行', k: '金融 账户' }, { i: '💳', n: '支付', k: '银行卡 账单' },
    { i: '🏥', n: '医疗', k: '医院 挂号' }, { i: '💊', n: '药品', k: '健康 药' },
    { i: '🚗', n: '出行', k: '汽车 打车' }, { i: '🚆', n: '铁路', k: '火车 高铁' },
    { i: '🚇', n: '地铁', k: '通勤 城市' }, { i: '✈️', n: '航班', k: '飞机 机票' },
    { i: '🚚', n: '快递', k: '物流 配送' }, { i: '🗺️', n: '地图', k: '路线 导航' },
    { i: '🧳', n: '旅行', k: '行李 出游' }, { i: '🍜', n: '美食', k: '餐饮 面条' },
    { i: '☕', n: '咖啡', k: '饮品 下午茶' }, { i: '🏋️', n: '健身', k: '运动 锻炼' },
    { i: '🏨', n: '酒店', k: '住宿 预订' }, { i: '🌤️', n: '天气', k: '气象 预报' },
    { i: '🛵', n: '外卖', k: '配送 送餐' }, { i: '🐾', n: '宠物', k: '猫狗 爪印' },
    { i: '👶', n: '育儿', k: '亲子 宝宝' }, { i: '🎂', n: '纪念', k: '生日 庆祝' },
  ]},
  { c: '社交与资讯', list: [
    { i: '💬', n: '聊天', k: '对话 评论' }, { i: '📢', n: '公告', k: '喇叭 通知' },
    { i: '📣', n: '社区', k: '论坛 讨论' }, { i: '📰', n: '新闻', k: '资讯 媒体' },
    { i: '📮', n: '邮筒', k: '寄信 邮件' }, { i: '✉️', n: '邮件', k: '邮箱 信件' },
    { i: '👥', n: '团队', k: '成员 协作' }, { i: '🤝', n: '合作', k: '握手 伙伴' },
    { i: '🏛️', n: '政务', k: '政府 办事' }, { i: '⚖️', n: '法规', k: '法律 天平' },
    { i: '🔔', n: '订阅', k: '铃铛 提醒' }, { i: '🎉', n: '活动', k: '庆祝 动态' },
    { i: '💌', n: '私信', k: '消息 信' }, { i: '📨', n: '推送', k: '消息 通知' },
    { i: '📲', n: '消息', k: '手机 通知' }, { i: '🐦', n: '微博', k: '社交 博主' },
    { i: '🗨️', n: '评论', k: '讨论 留言' }, { i: '🔕', n: '免打扰', k: '静音 关闭通知' },
  ]},
  { c: '安防与隐私', list: [
    { i: '🎦', n: '监控', k: '摄像 录像' }, { i: '👁️', n: '查看', k: '监视 眼睛' },
    { i: '🚨', n: '报警', k: '警报 告警' }, { i: '🛡️', n: '安全', k: '防护 盾牌' },
    { i: '🔐', n: '加密', k: '密码 安全' }, { i: '🔒', n: '锁定', k: '私密 挂锁' },
    { i: '🔓', n: '公开', k: '解锁 共享' }, { i: '🕵️', n: '隐私', k: '侦查 匿名' },
    { i: '🚪', n: '门禁', k: '入口 网关' }, { i: '🔑', n: '密钥', k: '钥匙 SSH' },
    { i: '🆔', n: '身份', k: '账号 ID' }, { i: '📜', n: '证书', k: '凭证 授权' },
    { i: '⛔', n: '拦截', k: '禁止 阻断' }, { i: '🆘', n: '求助', k: '紧急 告急' },
    { i: '🧯', n: '应急', k: '消防 故障' }, { i: '🔏', n: '签名', k: '私钥 加密' },
  ]},
  { c: '智能家居', list: [
    { i: '🏡', n: '家居', k: '家庭 智能' }, { i: '💡', n: '灯光', k: '智能灯 照明' },
    { i: '🔋', n: '电量', k: '电池 供电' }, { i: '🌡️', n: '温度', k: '传感器 温控' },
    { i: '❄️', n: '空调', k: '制冷 冷气' }, { i: '♨️', n: '暖气', k: '加热 地暖' },
    { i: '🚿', n: '淋浴', k: '浴室 热水' }, { i: '🧺', n: '洗衣', k: '家务 衣篓' },
    { i: '🧽', n: '清洁', k: '打扫 家务' }, { i: '🛋️', n: '客厅', k: '沙发 起居' },
    { i: '🛏️', n: '卧室', k: '床 休息' }, { i: '🚽', n: '卫浴', k: '卫生间 马桶' },
    { i: '🔔', n: '门铃', k: '访客 提醒' }, { i: '🌬️', n: '通风', k: '风扇 新风' },
    { i: '💦', n: '用水', k: '湿度 水表' }, { i: '🕯️', n: '氛围', k: '烛光 场景' },
    { i: '🏘️', n: '邻里', k: '小区 社区' }, { i: '🗝️', n: '门锁', k: '钥匙 开锁' },
  ]},
  { c: '游戏与体育', list: [
    { i: '🎮', n: '游戏', k: '手柄 娱乐' }, { i: '🎲', n: '桌游', k: '骰子 随机' },
    { i: '♟️', n: '棋类', k: '象棋 国际象棋' }, { i: '🀄', n: '麻将', k: '牌局 娱乐' },
    { i: '🎰', n: '抽奖', k: '老虎机 随机' }, { i: '🧸', n: '休闲', k: '玩具 陪伴' },
    { i: '🎳', n: '保龄球', k: '运动 球' }, { i: '⚽', n: '足球', k: '体育 赛事' },
    { i: '🏀', n: '篮球', k: '体育 赛事' }, { i: '🎱', n: '台球', k: '娱乐 球' },
    { i: '⛳', n: '高尔夫', k: '运动 球场' }, { i: '🎿', n: '滑雪', k: '运动 冬季' },
    { i: '🕹️', n: '街机', k: '摇杆 游戏机' }, { i: '🏸', n: '羽毛球', k: '运动 球拍' },
  ]},
];

function renderGroupsTable() {
  const tbody = document.getElementById('groupsTbody');
  tbody.innerHTML = '';
  if (!state.groups.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">暂无分组，点击右上角「添加分组」创建</td></tr>';
    return;
  }
  // 统计每个一级分组下的二级分组数量：>0 才显示「打开 / 收起」
  const childCount = {};
  state.groups.forEach(g => {
    const pid = g.parent_id || 0;
    if (pid !== 0) childCount[pid] = (childCount[pid] || 0) + 1;
  });
  state.groups.forEach((g, i) => {
    const vis = (g.is_visible ?? 1) ? 1 : 0;
    const isChild = (g.parent_id || 0) !== 0;
    const pid = g.parent_id || 0;
    const foldable = !isChild && childCount[g.id] > 0; // 有二级分组的一级分组才显示折叠按钮
    const open = foldable && state.groupExpanded.has(g.id);
    const tr = document.createElement('tr');
    tr.dataset.idx = i;
    if (!vis) tr.classList.add('row-hidden');
    if (isChild) {
      tr.classList.add('row-child');
      tr.dataset.parent = String(pid);
      if (!state.groupExpanded.has(pid)) tr.classList.add('row-collapsed');
    } else {
      tr.dataset.gid = String(g.id);
    }
    tr.innerHTML =
      '<td class="drag-cell"><span class="drag-handle" title="拖动调整顺序">⠿</span></td>' +
      '<td><span class="g-table-name' + (isChild ? ' is-child' : '') + '">' +
        (isChild ? '<span class="g-level-tag">二级</span>' : '') +
        (g.icon ? '<span class="g-table-icon">' + spGroupIconHtml(g.icon) + '</span>' : '') +
        '<span>' + esc(g.title) + '</span>' +
        (foldable ? '<button type="button" class="g-fold' + (open ? ' open' : '') +
          '" data-fold="' + g.id + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
          (open ? '收起' : '打开') + '</button>' : '') +
      '</span></td>' +
      '<td style="color:var(--text-muted)">' + esc(g.description) + '</td>' +
      '<td>' + g.item_count + '</td>' +
      '<td class="vis-cell">' +
        '<span class="vis-badge' + (vis ? ' on' : '') + '">' + (vis ? '显示' : '隐藏') + '</span>' +
        '<button class="btn btn-sm btn-vis" data-act="vis">' + (vis ? '隐藏' : '显示') + '</button>' +
      '</td>' +
      '<td><div class="actions">' +
      '<button class="btn btn-sm" data-act="up">上移</button>' +
      '<button class="btn btn-sm" data-act="down">下移</button>' +
      '<button class="btn btn-sm" data-act="edit">编辑</button>' +
      '<button class="btn btn-sm btn-danger" data-act="del">删除</button>' +
      '</div></td>';
    tr.querySelectorAll('[data-act]').forEach(btn => {
      btn.onclick = () => groupAction(btn.dataset.act, g);
    });
    const foldBtn = tr.querySelector('[data-fold]');
    if (foldBtn) foldBtn.onclick = e => { e.stopPropagation(); setGroupFold(g.id); };
    tbody.appendChild(tr);
  });
}

/* ---------- 二级分组折叠（默认收起，点「打开 / 收起」切换） ---------- */
function setGroupFold(id) {
  setGroupFoldState(id, !state.groupExpanded.has(id));
}

/** 直接切换已有行的显隐，不整体重绘：拖拽排序过程中行元素不被替换 */
function setGroupFoldState(id, open) {
  if (open) state.groupExpanded.add(id); else state.groupExpanded.delete(id);
  const tbody = document.getElementById('groupsTbody');
  if (!tbody) return;
  tbody.querySelectorAll('tr[data-parent="' + id + '"]').forEach(tr => {
    tr.classList.toggle('row-collapsed', !open);
  });
  const btn = tbody.querySelector('[data-fold="' + id + '"]');
  if (btn) {
    btn.textContent = open ? '收起' : '打开';
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.classList.toggle('open', open);
  }
}

/** 拖动一级分组前先展开其二级分组，避免隐藏行导致落位错乱 */
function expandFoldedParent(tr) {
  if (!tr || !tr.dataset.gid) return;
  const id = Number(tr.dataset.gid);
  if (state.groupExpanded.has(id)) return;
  const tbody = document.getElementById('groupsTbody');
  if (tbody && tbody.querySelector('tr[data-parent="' + id + '"]')) setGroupFoldState(id, true);
}

async function groupAction(act, g) {
  if (act === 'vis') {
    const toHide = (g.is_visible ?? 1) ? 1 : 0;
    API.post(API_BASE + 'groups.php?action=visible', { id: g.id, visible: toHide ? 0 : 1 })
      .then(() => {
        toast(toHide ? '「' + g.title + '」已在前端隐藏（仅登录管理员可见）' : '「' + g.title + '」已恢复前端显示', 'success');
        loadGroups();
      })
      .catch(e => toast(e.message, 'error'));
    return;
  }
  if (act === 'edit') {
    document.getElementById('groupModalTitle').textContent = '编辑分组';
    document.getElementById('g_id').value = g.id;
    document.getElementById('g_title').value = g.title;
    document.getElementById('g_desc').value = g.description || '';
    setGroupIconValue(g.icon || '');
    syncGroupLevel(g.parent_id || 0);
    document.getElementById('groupModal').classList.add('show');
    return;
  }
  if (act === 'up' || act === 'down') {
    API.post(API_BASE + 'groups.php?action=sort', { id: g.id, direction: act === 'up' ? 'up' : 'down' })
      .then(loadGroups)
      .catch(e => toast(e.message, 'error'));
    return;
  }
  if (act === 'del') {
    if (!await uiConfirm('删除分组「' + g.title + '」将同时删除组内 ' + g.item_count + ' 张卡片，确定？', { danger: true })) return;
    API.post(API_BASE + 'groups.php?action=delete', { id: g.id })
      .then(() => { toast('已删除', 'success'); loadGroups().then(loadItems); })
      .catch(e => toast(e.message, 'error'));
  }
}

/** 填充"父级分组"下拉：顶级分组 + 当前编辑分组的 id 排除（不能把自己设为父） */
function bindGroups() {
  bindGroupLevelSwitch();
  document.getElementById('addGroupBtn').onclick = () => {
    document.getElementById('groupModalTitle').textContent = '添加分组';
    document.getElementById('g_id').value = '';
    document.getElementById('g_title').value = '';
    document.getElementById('g_desc').value = '';
    setGroupIconValue('');
    syncGroupLevel(0); // 默认一级分组
    document.getElementById('groupModal').classList.add('show');
  };
  document.getElementById('groupForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = document.getElementById('groupSaveBtn');
    btn.disabled = true;
    try {
      const level = document.getElementById('g_level').value;
      const parentId = level === '1' ? Number(document.getElementById('g_parent_id').value || 0) : 0;
      // 安全约束：二级必须选有效父分组
      if (level === '1' && parentId === 0) { toast('请选择所属一级分组', 'error'); return; }
      await API.post(API_BASE + 'groups.php?action=edit', {
        id: Number(document.getElementById('g_id').value) || 0,
        parent_id: parentId,
        title: document.getElementById('g_title').value.trim(),
        icon: document.getElementById('g_icon').value,
        description: document.getElementById('g_desc').value.trim(),
      });
      document.getElementById('groupModal').classList.remove('show');
      toast('已保存', 'success');
      // 保存二级分组后自动展开所属一级分组，避免刚建的分组被折叠隐藏
      if (parentId > 0) state.groupExpanded.add(parentId);
      await loadGroups();
      await loadItems();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
  bindGroupIconPicker();
}

/* ---------- 分组图标选择器 ---------- */
/** 写入当前选中图标并更新选择按钮预览 */
function setGroupIconValue(v) {
  document.getElementById('g_icon').value = v || '';
  const btn = document.getElementById('gIconPick');
  btn.innerHTML = v ? spGroupIconHtml(v) : '<span class="g-icon-placeholder">图标</span>';
  btn.title = v ? (spIsLineIcon(v) ? '线性图标' : v) : '选择分组图标';
}

function bindGroupIconPicker() {
  const pickBtn = document.getElementById('gIconPick');
  const modal = document.getElementById('groupIconModal');
  const box = modal.querySelector('.modal-box');
  const body = document.getElementById('gicBody');
  const search = document.getElementById('gicSearch');
  let currentKw = '';
  let mode = 'emoji';
  const modeBtn = document.getElementById('gicModeToggle');

  const syncModeBtn = () => {
    modeBtn.textContent = mode === 'line' ? '切换 Emoji 图标' : '切换线性图标';
  };

  /* 构建一个 emoji 图标按钮（图标 + 短名，短名永不换行） */
  const buildItem = (o, current) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gic-item' + (o.i === current ? ' active' : '');
    const emo = document.createElement('span');
    emo.className = 'gic-emoji';
    emo.textContent = o.i;
    const nm = document.createElement('span');
    nm.className = 'gic-name';
    nm.textContent = o.n;
    btn.appendChild(emo);
    btn.appendChild(nm);
    btn.title = o.n + (o.k ? ' ' + o.k : '');
    btn.onclick = () => {
      setGroupIconValue(o.i);
      modal.classList.remove('show');
    };
    return btn;
  };

  /* 构建一个线性图标按钮（SVG + 短名） */
  const buildLineItem = (o, current) => {
    const value = 'sp:' + o.i;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'gic-item' + (value === current ? ' active' : '');
    const ic = document.createElement('span');
    ic.className = 'gic-svg';
    ic.innerHTML = spLineIconSvg(o.i, 'sp-li');
    const nm = document.createElement('span');
    nm.className = 'gic-name';
    nm.textContent = o.n;
    btn.appendChild(ic);
    btn.appendChild(nm);
    btn.title = o.n + (o.k ? ' ' + o.k : '');
    btn.onclick = () => {
      setGroupIconValue(value);
      modal.classList.remove('show');
    };
    return btn;
  };

  /* 追加一个分类区块，返回该分类实际渲染数量 */
  const appendCat = (ci, label, list, builder, current) => {
    if (!list.length) return 0;
    const sec = document.createElement('section');
    sec.className = 'gic-cat';
    sec.dataset.ci = ci;
    const head = document.createElement('div');
    head.className = 'gic-cat-head';
    const bar = document.createElement('span');
    bar.className = 'gic-cat-bar';
    head.appendChild(bar);
    head.appendChild(document.createTextNode(label));
    const grid = document.createElement('div');
    grid.className = 'gic-cat-grid';
    list.forEach(o => grid.appendChild(builder(o, current)));
    sec.appendChild(head);
    sec.appendChild(grid);
    body.appendChild(sec);
    return list.length;
  };

  /* 按分类渲染（搜索时仅保留命中分类，分组结构不变） */
  const renderBody = () => {
    const current = document.getElementById('g_icon').value;
    body.innerHTML = '';
    let total = 0;
    if (mode === 'line') {
      const list = currentKw
        ? SP_LINE_ICONS.filter(o =>
            o.n.toLowerCase().includes(currentKw) ||
            o.k.toLowerCase().includes(currentKw) ||
            o.i.includes(currentKw))
        : SP_LINE_ICONS;
      SP_LINE_ICON_CATS.forEach((cat, ci) => {
        total += appendCat(ci, cat, list.filter(o => o.c === cat), buildLineItem, current);
      });
    } else {
      GROUP_ICON_CATS.forEach((cat, ci) => {
        const list = currentKw
          ? cat.list.filter(o =>
              o.n.toLowerCase().includes(currentKw) ||
              o.k.toLowerCase().includes(currentKw) ||
              o.i.includes(currentKw))
          : cat.list;
        total += appendCat(ci, cat.c, list, buildItem, current);
      });
    }
    if (!total) {
      const empty = document.createElement('div');
      empty.className = 'gic-empty';
      empty.textContent = '没有找到匹配的图标';
      body.appendChild(empty);
    }
  };

  modeBtn.onclick = () => {
    mode = mode === 'line' ? 'emoji' : 'line';
    syncModeBtn();
    renderBody();
    box.scrollTop = 0;
  };

  pickBtn.onclick = () => {
    search.value = '';
    currentKw = '';
    mode = spIsLineIcon(document.getElementById('g_icon').value) ? 'line' : 'emoji';
    syncModeBtn();
    renderBody();
    modal.classList.add('show');
    box.scrollTop = 0;
    setTimeout(() => search.focus(), 50);
  };
  search.addEventListener('input', () => {
    currentKw = search.value.trim().toLowerCase();
    renderBody();
    box.scrollTop = 0;
  });
  document.getElementById('gicClear').onclick = () => {
    setGroupIconValue('');
    modal.classList.remove('show');
  };
}

/* ================= 卡片 ================= */
async function loadItems() {
  try {
    // 一次取全量，前端按分组建树筛选，切换分组/搜索无需重复请求
    state.items = await API.get(API_BASE + 'items.php?action=list');
  } catch (e) {
    toast('卡片加载失败：' + e.message, 'error');
    state.items = [];
  }
  // 清理已被删除的勾选项，避免批量操作引用不存在的卡片
  const alive = new Set(state.items.map(it => it.id));
  state.selectedItems.forEach(id => { if (!alive.has(id)) state.selectedItems.delete(id); });
  renderItemsTable();
}

function groupName(id) {
  const g = state.groups.find(x => x.id === id);
  return g ? g.title : '#' + id;
}

/** 应用筛选条件：一级分组（含其子分组）/ 二级分组 / 关键字 */
function filteredItems() {
  const keyword = state.itemKeyword;
  const groups = state.groups || [];
  const parentOf = (gid) => {
    const g = groups.find(x => x.id === gid);
    return g ? (g.parent_id || 0) : 0;
  };
  return state.items.filter(it => {
    if (state.currentGroup && it.group_id !== state.currentGroup) return false;
    if (!state.currentGroup && state.currentParent) {
      if (it.group_id !== state.currentParent && parentOf(it.group_id) !== state.currentParent) return false;
    }
    if (keyword) {
      const hay = ((it.title || '') + ' ' + (it.url || '') + ' ' + (it.lan_url || '') + ' ' + (it.description || '')).toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    return true;
  });
}

/** 表格上方筛选摘要：当前维度 + 命中条数，避免用户迷失在筛选中 */
function updateFilterInfo(count) {
  const el = document.getElementById('itemsFilterInfo');
  if (!el) return;
  const parts = [];
  if (state.currentParent) {
    const p = state.groups.find(g => g.id === state.currentParent);
    parts.push('一级：' + (p ? p.title : '#'));
  }
  if (state.currentGroup) {
    const g = state.groups.find(x => x.id === state.currentGroup);
    parts.push('二级：' + (g ? g.title : '#'));
  }
  if (state.itemKeyword) parts.push('搜索：' + state.itemKeyword);
  el.textContent = (parts.length ? '筛选 ' + parts.join(' · ') + ' · ' : '') + '共 ' + count + ' 条';
}

/* ================= 卡片视图：网格 / 双栏主从 ================= */
const ITEMS_VIEW_KEY = 'sp_items_view_v2';
const ITEMS_VIEWS = ['grid', 'split'];

function groupLabel(gid) {
  return gid ? groupName(gid) : '未分组';
}

/** 当前页切片：越界页码自动收敛，返回总数与当页数据 */
function pageSlice(list, perPage) {
  const size = perPage || ITEM_PAGE_SIZE;
  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  if (state.itemPage > totalPages) state.itemPage = totalPages;
  if (state.itemPage < 1) state.itemPage = 1;
  const start = (state.itemPage - 1) * size;
  return { total, items: list.slice(start, start + size), perPage: size };
}

/* 网格视图按屏幕自适应每页数量：列数看宽度，行数看剩余高度，避免固定 18 条留大片空白 */
let gridCardH = 152;      // 上次渲染测得的卡片高度（首次用估算值）
let gridResizeTimer = null;

function gridPageSize() {
  const box = document.getElementById('itemsViewGrid');
  if (!box) return ITEM_PAGE_SIZE;
  const gap = 12;
  const minCard = 132;
  const wrapW = box.clientWidth || 1000;
  const cols = Math.max(2, Math.floor((wrapW + gap) / (minCard + gap)));
  const top = box.getBoundingClientRect().top;
  const usable = Math.max(gridCardH + gap, window.innerHeight - top - 160);
  const rows = Math.max(1, Math.floor((usable + gap) / (gridCardH + gap)));
  return Math.max(cols, Math.min(240, cols * rows));
}

function setItemsView(view) {
  if (ITEMS_VIEWS.indexOf(view) < 0) view = 'split';
  state.itemsView = view;
  try { localStorage.setItem(ITEMS_VIEW_KEY, view); } catch (e) { /* 隐私模式忽略 */ }
  const seg = document.getElementById('itemsViewSeg');
  if (seg) {
    seg.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  }
  renderItemsTable();
}

function initItemsView() {
  try {
    const saved = localStorage.getItem(ITEMS_VIEW_KEY);
    if (ITEMS_VIEWS.indexOf(saved) >= 0) state.itemsView = saved;
  } catch (e) { /* 忽略 */ }
  const seg = document.getElementById('itemsViewSeg');
  if (seg) {
    seg.querySelectorAll('.seg-btn').forEach(b => {
      b.classList.toggle('on', b.dataset.view === state.itemsView);
      b.onclick = () => setItemsView(b.dataset.view);
    });
  }
  // 点空白处收起 ⋯ 菜单
  document.addEventListener('click', () => {
    document.querySelectorAll('.icard-menu.open').forEach(m => m.classList.remove('open'));
  });
  // 窗口尺寸变化后，网格视图按新屏幕重算每页数量
  window.addEventListener('resize', () => {
    if (state.itemsView !== 'grid') return;
    clearTimeout(gridResizeTimer);
    gridResizeTimer = setTimeout(() => { renderItemsTable(); }, 200);
  });
  // 卡片管理页从隐藏变为显示时重渲一次：隐藏状态下量不到宽度，网格数量会算小
  const tabItems = document.getElementById('tab-items');
  if (tabItems) {
    new MutationObserver(() => {
      if (!tabItems.hidden) renderItemsTable();
    }).observe(tabItems, { attributes: true, attributeFilter: ['hidden'] });
  }
  // 应用记住的视图（此时卡片可能尚未加载，加载完成后还会再渲染一次）
  renderItemsTable();
}

/** 单张卡片的列表行 */
function itemRowHTML(item) {
  const hidden = !!(item.is_hidden & 1);
  const url = item.url || item.lan_url || '';
  const sub = [url, item.description].filter(Boolean).join(' · ');
  return '<div class="icard' + (hidden ? ' is-hidden' : '') + '" data-id="' + item.id + '">' +
    '<label class="icard-chk"><input type="checkbox" class="item-check" data-id="' + item.id + '"' +
      (state.selectedItems.has(item.id) ? ' checked' : '') + '></label>' +
    '<span class="icon-preview icard-ico" data-cell="icon"></span>' +
    '<div class="icard-main">' +
      '<div class="icard-t"><span class="icard-name" title="' + esc(item.title) + '">' + esc(item.title) + '</span>' +
        (hidden ? '<span class="vis-badge">隐藏</span>' : '') +
        '<span class="icard-open">' + (OPEN_TEXT[item.open_method] || '新窗口') + '</span></div>' +
      '<div class="icard-d" title="' + esc(sub) + '">' + esc(sub || '—') + '</div>' +
    '</div>' +
    '<div class="icard-acts">' +
      '<button type="button" class="btn btn-sm" data-act="up">上移</button>' +
      '<button type="button" class="btn btn-sm" data-act="down">下移</button>' +
      '<button type="button" class="btn btn-sm btn-vis" data-act="toggle_hidden">' + (hidden ? '显示' : '隐藏') + '</button>' +
      '<button type="button" class="btn btn-sm" data-act="move">移动</button>' +
      '<button type="button" class="btn btn-sm" data-act="edit">编辑</button>' +
      '<button type="button" class="btn btn-sm btn-danger" data-act="del">删除</button>' +
    '</div>' +
  '</div>';
}

/** 卡片「⋯」菜单（沿用原有操作，动作名与 itemAction 对应） */
function itemMenuHTML(hidden) {
  return '<div class="icard-menu">' +
    '<button type="button" data-act="move">移动分组</button>' +
    '<button type="button" data-act="toggle_hidden">' + (hidden ? '显示卡片' : '隐藏卡片') + '</button>' +
    '<hr>' +
    '<button type="button" data-act="up">上移</button>' +
    '<button type="button" data-act="down">下移</button>' +
    '<hr>' +
    '<button type="button" class="del" data-act="del">删除</button>' +
  '</div>';
}

/** 网格视图的卡片 */
function itemGridHTML(item) {
  const hidden = !!(item.is_hidden & 1);
  let host = '';
  try { host = new URL(item.url || item.lan_url || '').hostname.replace(/^www\./, ''); } catch (e) { host = ''; }
  return '<div class="igcard' + (hidden ? ' is-hidden' : '') + '" data-id="' + item.id + '">' +
    '<label class="igcard-chk"><input type="checkbox" class="item-check" data-id="' + item.id + '"' +
      (state.selectedItems.has(item.id) ? ' checked' : '') + '></label>' +
    (hidden ? '<span class="igcard-hid">隐藏</span>' : '') +
    '<span class="icon-preview igcard-ico" data-cell="icon"></span>' +
    '<div class="igcard-t" title="' + esc(item.title) + '">' + esc(item.title) + '</div>' +
    '<div class="igcard-u">' + esc(host || '—') + '</div>' +
    '<span class="igcard-g" title="' + esc(groupLabel(item.group_id)) + '">' + esc(groupLabel(item.group_id)) + '</span>' +
    '<div class="igcard-ov">' +
      '<button type="button" class="btn btn-sm" data-act="edit">编辑</button>' +
      '<button type="button" class="btn btn-sm icard-more" data-more="1" title="更多操作">⋯</button>' +
    '</div>' +
    itemMenuHTML(hidden) +
  '</div>';
}

/** 给已插入 DOM 的卡片补图标、绑定操作/勾选/⋯ 菜单 */
function bindItemCards(box) {
  const byId = new Map();
  (state.items || []).forEach(it => byId.set(String(it.id), it));
  box.querySelectorAll('.icard, .igcard').forEach(card => {
    const item = byId.get(card.dataset.id);
    if (!item) return;
    const iconCell = card.querySelector('[data-cell="icon"]');
    if (iconCell) iconCell.innerHTML = iconFor(item);
    card.querySelectorAll('[data-act]').forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        card.querySelectorAll('.icard-menu.open').forEach(m => m.classList.remove('open'));
        itemAction(btn.dataset.act, item);
      };
    });
    const more = card.querySelector('[data-more]');
    if (more) {
      more.onclick = e => {
        e.stopPropagation();
        const menu = card.querySelector('.icard-menu');
        const isOpen = menu.classList.contains('open');
        document.querySelectorAll('.icard-menu.open').forEach(m => m.classList.remove('open'));
        if (!isOpen) menu.classList.add('open');
      };
    }
    const chk = card.querySelector('.item-check');
    if (chk) {
      chk.onchange = () => {
        const id = Number(chk.dataset.id);
        if (chk.checked) state.selectedItems.add(id); else state.selectedItems.delete(id);
        syncBulkBar();
      };
    }
  });
}

/** 网格视图 */
function renderGridView(box, items) {
  box.innerHTML = '<div class="igrid">' + items.map(itemGridHTML).join('') + '</div>';
  bindItemCards(box);
}

/** 双栏：左侧分组树（含数量），右侧当前筛选下的卡片 */
function renderItemsTree() {
  const box = document.getElementById('itemsTree');
  if (!box) return;
  const groups = state.groups || [];
  const counts = new Map();
  (state.items || []).forEach(it => counts.set(it.group_id || 0, (counts.get(it.group_id || 0) || 0) + 1));
  const tops = groups.filter(g => !g.parent_id);
  const totalAll = (state.items || []).length;
  const allOn = !state.currentParent && !state.currentGroup;

  // 当前选中的二级分组：自动展开其所属一级分组
  if (state.currentGroup) {
    const cur = groups.find(x => x.id === state.currentGroup);
    if (cur && cur.parent_id) state.treeExpanded.add(cur.parent_id);
  }

  let html = '<div class="itree-node' + (allOn ? ' on' : '') + '" data-parent="0" data-group="0">' +
    '<span class="itree-car"></span>全部卡片<span class="itree-cnt">' + totalAll + '</span></div>';

  tops.forEach(g => {
    const kids = groups.filter(x => x.parent_id === g.id);
    let sum = counts.get(g.id) || 0;
    kids.forEach(k => { sum += counts.get(k.id) || 0; });
    const on = state.currentParent === g.id && !state.currentGroup;
    const open = state.treeExpanded.has(g.id);
    html += '<div class="itree-node' + (on ? ' on' : '') + '" data-parent="' + g.id + '" data-group="0">' +
      '<span class="itree-car">' + (kids.length ? (open ? '▾' : '▸') : '') + '</span>' +
      '<span class="itree-name">' + esc(g.title) + '</span>' +
      (kids.length ? '<span class="itree-toggle">' + (open ? '收起' : '展开') + '</span>' : '') +
      '<span class="itree-cnt">' + sum + '</span></div>';
    if (open) kids.forEach(k => {
      html += '<div class="itree-node child' + (state.currentGroup === k.id ? ' on' : '') +
        '" data-parent="' + g.id + '" data-group="' + k.id + '">' +
        '<span class="itree-car"></span>' +
        '<span class="itree-name">' + esc(k.title) + '</span>' +
        '<span class="itree-cnt">' + (counts.get(k.id) || 0) + '</span></div>';
    });
  });

  box.innerHTML = html;
  box.querySelectorAll('.itree-node').forEach(n => {
    n.onclick = () => {
      const pid = Number(n.dataset.parent) || 0;
      const gid = Number(n.dataset.group) || 0;
      // 一级分组：点一次展开，再点收起（同时按该分组筛选）
      if (pid && !gid && n.querySelector('.itree-toggle')) {
        if (state.treeExpanded.has(pid)) state.treeExpanded.delete(pid);
        else state.treeExpanded.add(pid);
      }
      state.currentParent = pid;
      state.currentGroup = gid;
      state.itemPage = 1;
      renderGroupFilter();
      renderItemsTable();
    };
  });
}

function splitTitle() {
  if (state.currentGroup) return groupLabel(state.currentGroup);
  if (state.currentParent) {
    const g = (state.groups || []).find(x => x.id === state.currentParent);
    return (g ? g.title : '分组') + '（含子分组）';
  }
  return '全部卡片';
}

function renderSplitView(box, items, total) {
  renderItemsTree();
  const start = (state.itemPage - 1) * ITEM_PAGE_SIZE + 1;
  const end = Math.min(state.itemPage * ITEM_PAGE_SIZE, total);
  box.innerHTML =
    '<div class="isplit-head"><b>' + esc(splitTitle()) + '</b>' +
      '<span>第 ' + start + '–' + end + ' 张 / 共 ' + total + ' 张</span></div>' +
    (items.length
      ? '<div class="ilist">' + items.map(itemRowHTML).join('') + '</div>'
      : '<div class="items-empty">该分组暂无卡片</div>');
  bindItemCards(box);
}

function renderItemsTable() {
  const list = filteredItems();
  updateFilterInfo(list.length);

  const view = state.itemsView || 'split';
  // 双栏视图用左侧分组树筛选，不需要顶部两个分组下拉
  const parentSel = document.getElementById('itemParentFilter');
  const subSel = document.getElementById('itemSubFilter');
  if (parentSel) parentSel.style.display = view === 'split' ? 'none' : '';
  if (subSel) subSel.style.display = view === 'split' ? 'none' : '';
  const gridBox = document.getElementById('itemsViewGrid');
  const splitBox = document.getElementById('itemsViewSplit');
  if (!gridBox || !splitBox) return;
  gridBox.hidden = view !== 'grid';
  splitBox.hidden = view !== 'split';
  // 清掉非当前视图的旧 DOM，避免「全选本页」把隐藏视图里的卡片也算进去
  if (view !== 'grid') gridBox.innerHTML = '';
  if (view !== 'split') {
    const splitList = document.getElementById('itemsSplitList');
    if (splitList) splitList.innerHTML = '';
  }

  if (!list.length) {
    const hasFilter = !!(state.currentGroup || state.currentParent || state.itemKeyword);
    const empty = '<div class="items-empty">' +
      (hasFilter ? '没有匹配的卡片，试试调整筛选或清空搜索' : '暂无卡片，点击右上角「添加卡片」创建') + '</div>';
    if (view === 'split') {
      renderSplitView(document.getElementById('itemsSplitList'), [], 0);
    } else {
      gridBox.innerHTML = empty;
    }
    renderItemsPager(0);
    syncBulkBar();
    return;
  }

  const perPage = view === 'grid' ? gridPageSize() : ITEM_PAGE_SIZE;
  const { total, items } = pageSlice(list, perPage);
  if (view === 'grid') {
    renderGridView(gridBox, items);
    const first = gridBox.querySelector('.igcard');
    if (first) {
      const h = Math.round(first.getBoundingClientRect().height);
      if (h > 0) gridCardH = h;
    }
  } else {
    renderSplitView(document.getElementById('itemsSplitList'), items, total);
  }

  renderItemsPager(total, perPage);
  syncBulkBar();
}

/** 同步批量操作栏：已选数量 + 全选框状态 */
function syncBulkBar() {
  const bar = document.getElementById('itemsBulkBar');
  const countEl = document.getElementById('itemsBulkCount');
  const checkAll = document.getElementById('itemsCheckAll');
  const checks = document.querySelectorAll('#tab-items .item-check');
  let pageChecked = 0;
  checks.forEach(c => { if (c.checked) pageChecked++; });
  if (checkAll) {
    checkAll.checked = checks.length > 0 && pageChecked === checks.length;
    checkAll.indeterminate = pageChecked > 0 && pageChecked < checks.length;
  }
  if (countEl) countEl.textContent = '已选 ' + state.selectedItems.size + ' 张';
  if (bar) bar.hidden = state.selectedItems.size === 0;
}

/** 渲染卡片列表分页控件（上一页/页码/下一页 + 总数） */
function renderItemsPager(total, perPage) {
  const size = perPage || ITEM_PAGE_SIZE;
  const pager = document.getElementById('itemsPager');
  if (!pager) return;
  pager.hidden = false;
  const totalPages = Math.max(1, Math.ceil(total / size));
  // 只有一页时只显示总数信息，不渲染翻页按钮
  if (totalPages <= 1) {
    pager.innerHTML = '<span class="pager-info">共 ' + total + ' 条</span>';
    return;
  }
  const cur = state.itemPage;
  const mkBtn = (label, page, opts = {}) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pager-btn' + (opts.active ? ' active' : '') + (opts.ellipsis ? ' ellipsis' : '');
    b.textContent = label;
    if (opts.ellipsis || opts.disabled) {
      b.disabled = true;
    } else {
      b.onclick = () => {
        state.itemPage = page;
        renderItemsTable();
        // 翻页后回到卡片区顶部，避免停在旧位置
        const panel = document.getElementById('tab-items');
        if (panel) panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
      };
    }
    return b;
  };
  pager.innerHTML = '';
  const info = document.createElement('span');
  info.className = 'pager-info';
  const start = (cur - 1) * size + 1;
  const end = Math.min(cur * size, total);
  info.textContent = '第 ' + start + '–' + end + ' 条 / 共 ' + total + ' 条';
  pager.appendChild(info);
  const nav = document.createElement('span');
  nav.className = 'pager-nav';
  nav.appendChild(mkBtn('‹ 上一页', cur - 1, { disabled: cur <= 1 }));
  // 页码窗口：当前页前后各 2 页，超出用 …
  const pages = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || Math.abs(p - cur) <= 2) pages.push(p);
    else if (pages[pages.length - 1] !== '…') pages.push('…');
  }
  pages.forEach(p => {
    if (p === '…') nav.appendChild(mkBtn('…', 0, { ellipsis: true }));
    else nav.appendChild(mkBtn(String(p), p, { active: p === cur }));
  });
  nav.appendChild(mkBtn('下一页 ›', cur + 1, { disabled: cur >= totalPages }));
  pager.appendChild(nav);
}

/** 后台表格里的图标 HTML（统一返回 HTML 片段，三态一致） */
function iconFor(item) {
  if (item.icon_type === 'image' && item.icon_value) {
    return '<img src="' + esc(assetUrl(item.icon_value)) + '" alt="">';
  }

  // 文字型：手动文字优先（最多 2 个字符）→ 空则回退标题（英文只取大写首字母）
  const manual = !!(item.icon_type === 'text' && item.icon_value && !isImageUrlLike(item.icon_value));
  const raw = manual ? item.icon_value : (item.title || '?');
  const txt = smartIconText(raw, manual ? 2 : 1, !manual);
  const layout = textLayout(txt);
  const chars = Array.from(txt);
  const shortEn = layout === 'en' && chars.length <= 2;

  // 后台表格图标容器约 26px（style="width:34px;height:34px" 但有 padding？实际 render 内测）
  let fontSize;
  if (layout === 'cn')
    fontSize = Math.min(14, Math.floor((26 / 2) * 0.92));
  else if (shortEn)
    fontSize = Math.min(14, Math.floor((26 / Math.max(1, chars.length)) * 0.9));
  else
    fontSize = Math.min(14, Math.floor((26 / 4) * 1.75));
  fontSize = Math.max(7, fontSize);

  const bg = item.icon_bg ? 'background:' + esc(item.icon_bg) + ';' : '';
  const cls = layout === 'cn' ? 'icon-grid-cn' : (shortEn ? 'icon-wrap-en-short' : 'icon-wrap-en');
  const inner = chars.map(c => '<span class="child-text">' + esc(c) + '</span>').join('');
  return '<span class="' + cls + '" style="' + bg + 'font-size:' + fontSize + 'px;">' + inner + '</span>';
}

async function itemAction(act, item) {
  if (act === 'edit') {
    openItemModal(item);
    return;
  }
  if (act === 'move') {
    openMoveModal([item.id]);
    return;
  }
  if (act === 'up' || act === 'down') {
    API.post(API_BASE + 'items.php?action=sort', { id: item.id, dir: act })
      .then(loadItems)
      .catch(e => toast(e.message, 'error'));
    return;
  }
  if (act === 'toggle_hidden') {
    const newHidden = (item.is_hidden & 1) ? 0 : 1;
    API.post(API_BASE + 'items.php?action=toggle_hidden', { id: item.id, is_hidden: newHidden })
      .then(() => loadItems())
      .then(() => toast(newHidden ? '已隐藏' : '已显示', 'success'))
      .catch(e => toast(e.message, 'error'));
    return;
  }
  if (act === 'del') {
    if (!await uiConfirm('确定删除卡片「' + item.title + '」？', { danger: true })) return;
    API.post(API_BASE + 'items.php?action=delete', { id: item.id })
      .then(() => { toast('已删除', 'success'); loadGroups().then(loadItems); })
      .catch(e => toast(e.message, 'error'));
  }
}

/** 打开「移动分组」弹窗：ids 传 1 张为单卡移动，多张为批量移动 */
function openMoveModal(ids) {
  const modal = document.getElementById('moveModal');
  if (!modal) return;
  state.movingItemIDs = (ids || []).slice();
  renderMoveGroupOptions();
  const sel = document.getElementById('m_group');
  const preset = state.currentGroup || state.currentParent || 0;
  if (sel && preset && [...sel.options].some(o => Number(o.value) === preset)) sel.value = String(preset);
  const hint = document.getElementById('moveHint');
  if (hint) {
    const names = state.movingItemIDs.map(id => {
      const it = (state.items || []).find(x => x.id === id);
      return it ? it.title : '#' + id;
    });
    hint.textContent = names.length > 1
      ? '将移动 ' + names.length + ' 张卡片：' + names.join('、')
      : '将移动卡片：' + (names[0] || '');
  }
  modal.classList.add('show');
}

/** 确认移动：统一走 batch_move，单卡与批量同一套接口 */
async function confirmMove() {
  const sel = document.getElementById('m_group');
  const gid = Number(sel && sel.value);
  if (!gid) { toast('请选择目标分组', 'error'); return; }
  if (!state.movingItemIDs.length) { toast('没有要移动的卡片', 'error'); return; }
  const btn = document.getElementById('moveConfirmBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await API.post(API_BASE + 'items.php?action=batch_move', { ids: state.movingItemIDs, group_id: gid });
    document.getElementById('moveModal').classList.remove('show');
    state.selectedItems.clear();
    toast('已移动 ' + ((res && res.moved) || state.movingItemIDs.length) + ' 张卡片', 'success');
    await loadGroups();
    await loadItems();
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

/** 批量操作栏：全选当前页 / 移动分组 / 批量删除 / 取消选择 */
function bindItemsBulk() {
  const checkAll = document.getElementById('itemsCheckAll');
  if (checkAll) {
    checkAll.onchange = () => {
      const ids = [...document.querySelectorAll('#tab-items .item-check')].map(c => Number(c.dataset.id));
      ids.forEach(id => { if (checkAll.checked) state.selectedItems.add(id); else state.selectedItems.delete(id); });
      renderItemsTable();
    };
  }
  const clearBtn = document.getElementById('bulkClearBtn');
  if (clearBtn) clearBtn.onclick = () => { state.selectedItems.clear(); renderItemsTable(); };
  const moveBtn = document.getElementById('bulkMoveBtn');
  if (moveBtn) moveBtn.onclick = () => {
    if (state.selectedItems.size === 0) return;
    openMoveModal([...state.selectedItems]);
  };
  const delBtn = document.getElementById('bulkDelBtn');
  if (delBtn) delBtn.onclick = async () => {
    const ids = [...state.selectedItems];
    if (!ids.length) return;
    if (!await uiConfirm('确定删除选中的 ' + ids.length + ' 张卡片？', { danger: true })) return;
    try {
      const res = await API.post(API_BASE + 'items.php?action=batch_delete', { ids });
      state.selectedItems.clear();
      toast('已删除 ' + ((res && res.deleted) || ids.length) + ' 张卡片', 'success');
      await loadGroups();
      await loadItems();
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const moveOk = document.getElementById('moveConfirmBtn');
  if (moveOk) moveOk.onclick = confirmMove;
}

function openItemModal(item) {
  document.getElementById('itemModalTitle').textContent = item ? '编辑卡片' : '添加卡片';
  document.getElementById('i_id').value = item ? item.id : '';
  document.getElementById('i_group').value = String(item ? item.group_id : (state.currentGroup || state.currentParent || (state.groups[0] && state.groups[0].id) || 0));
  document.getElementById('i_open').value = String(item ? item.open_method : 2);
  document.getElementById('i_hidden').checked = !!(item && item.is_hidden);
  document.getElementById('i_title').value = item ? item.title : '';
  document.getElementById('i_url').value = item ? item.url : '';
  document.getElementById('i_lan').value = item ? item.lan_url : '';
  document.getElementById('i_desc').value = item ? item.description : '';
  document.getElementById('i_tags').value = item && Array.isArray(item.tags) ? item.tags.join('，') : '';

  // 图标类型 + 手动文字回填 + __iconTextManual 标记
  const itype = item ? item.icon_type : 'favicon';
  document.querySelector('#i_itype input[value="' + itype + '"]').checked = true;
  document.getElementById('i_icon').value = item && item.icon_type === 'image' ? item.icon_value : '';

  if (item && item.icon_type === 'text') {
    if (item.icon_value && !isImageUrlLike(item.icon_value)) {
      // ✓ 真正的手动文字 → 回填，标记手动
      document.getElementById('i_iconText').value = item.icon_value;
      window.__iconTextManual = true;
    } else {
      // ✗ 脏数据！icon_value 里存了图片 URL → 自动纠正
      document.getElementById('i_iconText').value = smartIconText(item.title || '');
      window.__iconTextManual = false;
    }
  } else if (item) {
    // favicon / image → 预填标题智能截断结果，跟随模式
    document.getElementById('i_iconText').value = smartIconText(item.title || '');
    window.__iconTextManual = false;
  } else {
    // 新建：空
    document.getElementById('i_iconText').value = '';
    window.__iconTextManual = false;
  }

  // 颜色面板初始化（解析已有 icon_bg → color + alpha；新建默认透明度 0）
  const bgInput = item ? (item.icon_bg || '') : '';
  let cVal = '#0969da', aVal = 0;
  if (bgInput) {
    const m = bgInput.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/i);
    if (m) {
      const r = parseInt(m[1]), g = parseInt(m[2]), b = parseInt(m[3]);
      cVal = '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');
      aVal = m[4] ? Math.round(parseFloat(m[4]) * 100) : 100;
    } else if (bgInput.startsWith('#')) {
      cVal = bgInput;
      aVal = 100;
    }
  }
  document.getElementById('i_color').value = cVal;
  document.getElementById('i_alpha').value = String(aVal);
  document.getElementById('i_alphaLabel').textContent = aVal + '%';
  document.getElementById('i_bg').value = buildBgCss(cVal, aVal);

  // ★ 关键：先 display:flex（.modal.show）再同步渲染；读 clientWidth 会强制 reflow 拿到真实尺寸
  document.getElementById('itemModal').classList.add('show');
  updateIconPreview();
}

function updateIconPreview() {
  const type = document.querySelector('#i_itype input:checked').value;
  const icon = document.getElementById('i_icon').value.trim();
  const title = document.getElementById('i_title').value.trim();
  const bg = document.getElementById('i_bg').value.trim();
  const preview = document.getElementById('i_preview');
  const faviconBtn = document.getElementById('i_useFavicon');

  // 显隐：文字输入框仅 text 类型显示；颜色面板 text/image 显示，favicon 隐藏
  document.getElementById('i_textWrap').style.display = type === 'text' ? '' : 'none';
  document.getElementById('i_bgWrap').style.display = (type === 'text' || type === 'image') ? '' : 'none';
  // 站点图标按需获取：favicon / image 类型都显示按钮，点击后走候选选择流程
  // 注意：HTML 上有 hidden 属性，必须改 hidden 属性而不是 style.display，否则按钮永远不显示
  faviconBtn.hidden = type === 'text';
  // 文字图标：只保留在线图标库入口；图片 / 站点图标保留上传与获取站点图标
  document.getElementById('i_uploadIcon').style.display = type === 'text' ? 'none' : '';
  document.getElementById('i_iconLib').style.display = type === 'text' ? '' : 'none';

  if (type === 'image') {
    preview.style.background = bg || '#0969da';
    preview.innerHTML = icon ? '<img src="' + esc(assetUrl(icon)) + '" alt="">' : '';
  } else if (type === 'text') {
    // 文字型：输入了手动文字时最多 2 个字符，否则取标题（英文只取大写首字母）
    preview.style.background = bg || '#0969da';
    const typed = document.getElementById('i_iconText').value.trim();
    const raw = typed || (title || '?');
    renderTextIcon(preview, smartIconText(raw, typed ? 2 : 1, !typed), 18);
  } else {
    // favicon 类型迁移后不再使用，预览按首页兜底的文字图标显示
    preview.style.background = bg || '#0969da';
    renderTextIcon(preview, smartIconText(title || '?', 1, true), 18);
  }
}

/** 颜色面板联动 → 合成值写入 i_bg hidden 字段 */
function syncColorPanel() {
  const c = document.getElementById('i_color').value;
  const a = parseInt(document.getElementById('i_alpha').value);
  document.getElementById('i_alphaLabel').textContent = a + '%';
  document.getElementById('i_bg').value = buildBgCss(c, a);
}

/* ================= 拖拽排序（拖动 → 点「保存排序」才提交） ================= */
function setGroupsOrderDirty(d) {
  state.groupsOrderDirty = d;
  const save = document.getElementById('saveGroupsOrderBtn');
  const reset = document.getElementById('resetGroupsOrderBtn');
  if (save) save.hidden = !d;
  if (reset) reset.hidden = !d;
}

/**
 * 表格行拖拽（事件委托挂在 tbody 上，重绘不丢绑定）
 * 仅从 ⠿ 把手按下时才允许整行拖拽，避免干扰按钮点击与文本选择
 */
function bindTableDrag(tbodyId, opts) {
  const tbody = document.getElementById(tbodyId);
  if (!tbody) return;
  let dragIdx = -1;
  let dropAfter = false; // 鼠标在目标行下半部时插入到该行之后
  const clearDragState = () => {
    dragIdx = -1;
    dropAfter = false;
    tbody.querySelectorAll('tr.dragging, tr.drag-over-top, tr.drag-over-bottom')
      .forEach(x => x.classList.remove('dragging', 'drag-over-top', 'drag-over-bottom'));
    tbody.querySelectorAll('tr[draggable="true"]').forEach(x => { x.draggable = false; });
  };
  tbody.addEventListener('mousedown', e => {
    const tr = e.target.closest('tr[data-idx]');
    if (tr) tr.draggable = !!e.target.closest('.drag-handle') && opts.canDrag();
  });
  tbody.addEventListener('dragstart', e => {
    const tr = e.target.closest('tr[data-idx]');
    if (!tr || !opts.canDrag()) { e.preventDefault(); clearDragState(); return; }
    dragIdx = Number(tr.dataset.idx);
    requestAnimationFrame(() => tr.classList.add('dragging'));
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', tr.dataset.idx); } catch (_) { /* IE 兼容忽略 */ }
  });
  tbody.addEventListener('dragover', e => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const tr = e.target.closest('tr[data-idx]');
    tbody.querySelectorAll('tr.drag-over-top, tr.drag-over-bottom')
      .forEach(x => x.classList.remove('drag-over-top', 'drag-over-bottom'));
    if (!tr || Number(tr.dataset.idx) === dragIdx) return;
    const rect = tr.getBoundingClientRect();
    dropAfter = e.clientY > rect.top + rect.height / 2;
    tr.classList.add(dropAfter ? 'drag-over-bottom' : 'drag-over-top');
  });
  tbody.addEventListener('drop', e => {
    e.preventDefault();
    const tr = e.target.closest('tr[data-idx]');
    if (!tr || dragIdx < 0) { clearDragState(); return; }
    const to = Number(tr.dataset.idx);
    if (to !== dragIdx) {
      opts.reorder(dragIdx, to + (dropAfter ? 1 : 0));
    }
    clearDragState();
  });
  tbody.addEventListener('dragend', clearDragState);
  tbody.addEventListener('mouseleave', clearDragState);
}

function saveGroupsOrder() {
  return API.post(API_BASE + 'groups.php?action=sort_batch', {
    ids: state.groups.map(g => g.id),
  }).then(() => {
    toast('分组排序已保存', 'success');
    setGroupsOrderDirty(false);
    return loadGroups();
  });
}

function bindDragSort() {
  // 卡片排序已移至前端主页（管理员登录后进入排序模式拖拽保存）；后台仅保留上移/下移按钮
  // 分组：按树形顺序拖拽，只允许在同一级分组内调整
  bindTableDrag('groupsTbody', {
    canDrag: () => true,
    reorder: (from, insertAt) => {
      const next = state.groups.slice();
      const moved = next.splice(from, 1)[0];
      next.splice(insertAt > from ? insertAt - 1 : insertAt, 0, moved);
      if (!isSiblingContiguous(next)) {
        toast('只能在同一级分组内拖动排序，跨级请用「编辑」改所属一级分组', 'error');
        renderGroupsTable();
        return;
      }
      state.groups = next;
      renderGroupsTable();
      setGroupsOrderDirty(true);
    },
  });
  // 收起状态下从把手开始拖动一级分组：先展开其二级分组，避免隐藏行导致落位错乱
  document.getElementById('groupsTbody').addEventListener('mousedown', e => {
    if (e.target.closest('.drag-handle')) expandFoldedParent(e.target.closest('tr'));
  });
  document.getElementById('saveGroupsOrderBtn').onclick = () => {
    saveGroupsOrder().catch(e => toast(e.message, 'error'));
  };
  document.getElementById('resetGroupsOrderBtn').onclick = () => { setGroupsOrderDirty(false); loadGroups(); };
}

/** 校验树形顺序：每个二级分组必须紧跟所属一级分组或同父级的二级分组 */
function isSiblingContiguous(list) {
  for (let i = 0; i < list.length; i += 1) {
    const pid = list[i].parent_id || 0;
    if (pid === 0) continue;
    const prev = list[i - 1];
    if (!prev) return false;
    const prevPid = prev.parent_id || 0;
    if (prevPid !== pid && !(prevPid === 0 && prev.id === pid)) return false;
  }
  return true;
}

/* 批量补图：启动后台任务并轮询进度（并发 4，失败只计数，运行中点击按钮可取消） */
let iconBatchTimer = 0;

async function startIconBatch() {
  const btn = document.getElementById('iconBatchBtn');
  if (!btn) return;
  // 运行中再次点击 = 取消
  if (iconBatchTimer) {
    btn.disabled = true;
    try {
      await API.get(API_BASE + 'items.php?action=favicon_batch_cancel');
      toast('已请求取消补图', 'success');
    } catch (e) {
      toast(e.message || '取消失败', 'error');
    }
    btn.disabled = false;
    return;
  }
  const label = btn.textContent;
  const title = btn.title;
  btn.disabled = true;
  btn.textContent = '启动中…';
  try {
    await API.get(API_BASE + 'items.php?action=favicon_batch_start');
  } catch (e) {
    btn.disabled = false;
    btn.textContent = label;
    toast(e.message || '启动失败', 'error');
    return;
  }
  toast('已开始补图，进度显示在按钮上，再次点击可取消', 'success');
  btn.disabled = false;
  btn.title = '补图中，点击可取消';
  iconBatchTimer = setInterval(async () => {
    try {
      const st = await API.get(API_BASE + 'items.php?action=favicon_batch_status');
      if (st.running) {
        btn.textContent = `补图中 ${st.ok + st.failed}/${st.total}`;
        return;
      }
      clearInterval(iconBatchTimer);
      iconBatchTimer = 0;
      btn.textContent = label;
      btn.title = title;
      toast(`补图完成：成功 ${st.ok}，失败 ${st.failed}`, st.failed ? 'error' : 'success');
      await loadItems();
    } catch (e) {
      clearInterval(iconBatchTimer);
      iconBatchTimer = 0;
      btn.textContent = label;
      btn.title = title;
    }
  }, 1000);
}

function bindItems() {
  document.getElementById('addItemBtn').onclick = () => openItemModal(null);
  const iconBatchBtn = document.getElementById('iconBatchBtn');
  if (iconBatchBtn) iconBatchBtn.onclick = startIconBatch;
  bindItemsBulk();
  initItemsView();

  // ============ 事件绑定 ============
  // 标题 → iconText 自动同步（未手动编辑过时才跟随）
  document.getElementById('i_title').addEventListener('input', () => {
    if (!window.__iconTextManual) {
      document.getElementById('i_iconText').value = smartIconText(document.getElementById('i_title').value);
    }
    updateIconPreview();
  });
  // iconText 一旦有 input → 标记手动，以后标题改动不再自动覆盖
  document.getElementById('i_iconText').addEventListener('input', () => {
    window.__iconTextManual = true;
    updateIconPreview();
  });
  // URL 输入
  document.getElementById('i_url').addEventListener('input', updateIconPreview);
  // 图片地址输入
  document.getElementById('i_icon').addEventListener('input', updateIconPreview);
  // 颜色面板联动
  document.getElementById('i_color').addEventListener('input', () => { syncColorPanel(); updateIconPreview(); });
  document.getElementById('i_alpha').addEventListener('input', () => { syncColorPanel(); updateIconPreview(); });
  // 图标类型切换
  document.querySelectorAll('#i_itype input').forEach(r => {
    r.addEventListener('change', () => {
      syncColorPanel();
      updateIconPreview();
    });
  });

  // ============ fetchMeta（自动填充标题/描述，并在图标为空时自动抓取站点图标）============
  let metaBusy = false;
  let lastMetaUrl = ''; // 自动模式去重：同一地址只抓一次
  // 自动抓取图标：仅在「图标为空且不是文字图标」时附带请求，避免覆盖用户已选/已上传的图标
  const needAutoIcon = () => {
    if (document.getElementById('i_icon').value.trim()) return false;
    const checked = document.querySelector('#i_itype input:checked');
    return !checked || checked.value !== 'text';
  };
  const fetchMeta = async (auto, overrideUrl) => {
    if (metaBusy) return;
    const url = normalizeFetchUrl(overrideUrl || document.getElementById('i_url').value || '');
    if (!overrideUrl) {
      const el = document.getElementById('i_url');
      if (el.value.trim() && el.value.trim() !== url) el.value = url; // 补全协议后回填
    }
    if (!url || !isFetchableUrl(url)) {
      if (!auto) toast('请填写有效地址（可只输入域名，会自动补全 http://）', 'error');
      return;
    }
    if (auto && url === lastMetaUrl) return;
    const wantIcon = needAutoIcon();
    const btn = document.getElementById('i_fetchMeta');
    metaBusy = true;
    btn.disabled = true;
    btn.textContent = '获取中…';
    try {
      const res = await API.get(API_BASE + 'items.php?action=fetch_meta&url=' + encodeURIComponent(url) + '&icon=' + (wantIcon ? '1' : '0'));
      lastMetaUrl = url;
      const got = [];
      const emptyTitle = !document.getElementById('i_title').value.trim();
      const emptyDesc  = !document.getElementById('i_desc').value.trim();

      if (res.title && emptyTitle) {
        document.getElementById('i_title').value = res.title;
        got.push('标题');
      }
      if (res.description && emptyDesc) {
        document.getElementById('i_desc').value = res.description;
        got.push('描述');
      }
      // 站点图标自动落盘并回填（恢复「输入地址即自动获取图标」的体验）
      if (res.icon && wantIcon && !document.getElementById('i_icon').value.trim()) {
        document.querySelector('#i_itype input[value="image"]').checked = true;
        document.getElementById('i_icon').value = res.icon;
        got.push('图标');
      }

      updateIconPreview();
      const warnTxt = res.warn ? '（' + res.warn + '）' : '';
      if (!auto) {
        if (got.length) {
          toast('已自动获取：' + got.join('、') + (res.cached ? '（缓存）' : '') + warnTxt, res.warn ? 'info' : 'success');
        } else if (res.title || res.description) {
          toast('标题/描述已有内容，已保留原值；如需更新请先清空对应输入框' + warnTxt, 'info');
        } else {
          toast('未获取到可填充的字段' + (warnTxt || '（站点无信息）'), 'info');
        }
      }
    } catch (e) {
      if (!auto) toast(e.message, 'error');
    } finally {
      metaBusy = false;
      btn.disabled = false;
      btn.textContent = '自动获取信息';
    }
  };
  document.getElementById('i_fetchMeta').onclick = () => {
    const mainEl = document.getElementById('i_url');
    const lanEl = document.getElementById('i_lan');
    const main = normalizeFetchUrl(mainEl.value);
    const lan = normalizeFetchUrl(lanEl.value);
    if (main && mainEl.value.trim() !== main) mainEl.value = main;
    if (lan && lanEl.value.trim() !== lan) lanEl.value = lan;
    fetchMeta(false, main || lan);
  };
  // 地址失焦 / 粘贴完成后，若标题为空则自动获取（同一地址不重复请求）
  const autoFetchIfEmpty = () => {
    if (!document.getElementById('i_title').value.trim()) fetchMeta(true);
  };
  document.getElementById('i_url').addEventListener('change', autoFetchIfEmpty);
  document.getElementById('i_url').addEventListener('paste', () => setTimeout(autoFetchIfEmpty, 30));
  // 内网地址同样支持自动获取：输入完整地址后失焦 / 回车 / 点「自动获取信息」均可
  // 用内网地址抓取时不限制标题是否已有内容，便于先填内网地址的场景
  let lastLanUrl = '';
  const fetchLanMeta = () => {
    const el = document.getElementById('i_lan');
    const lan = normalizeFetchUrl(el.value);
    if (!isFetchableUrl(lan)) return;
    if (el.value.trim() !== lan) el.value = lan; // 补全 http:// 后回填
    if (lan === lastLanUrl) return;
    lastLanUrl = lan;
    fetchMeta(false, lan);
  };
  document.getElementById('i_lan').addEventListener('change', fetchLanMeta);
  document.getElementById('i_lan').addEventListener('paste', () => setTimeout(fetchLanMeta, 30));
  document.getElementById('i_lan').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    fetchLanMeta();
  });
  document.getElementById('i_url').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const el = document.getElementById('i_url');
    const url = normalizeFetchUrl(el.value);
    if (el.value.trim() !== url) el.value = url;
    if (isFetchableUrl(url)) fetchMeta(false, url);
  });

  document.getElementById('i_useFavicon').onclick = async () => {
    const url = normalizeFetchUrl(document.getElementById('i_url').value || document.getElementById('i_lan').value);
    if (!url) {
      toast('请先填写卡片地址或内网地址', 'error');
      return;
    }
    const btn = document.getElementById('i_useFavicon');
    btn.disabled = true;
    btn.textContent = '获取中…';
    try {
      const saved = await pickSiteFavicon(url);
      if (!saved) return; // 用户取消
      document.querySelector('#i_itype input[value="image"]').checked = true;
      document.getElementById('i_icon').value = saved;
      updateIconPreview();
      toast('图标已保存', 'success');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '获取站点图标';
    }
  };

  // ============ submit（双重防线 + 颜色面板合成）============
  document.getElementById('itemForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = document.getElementById('itemSaveBtn');
    btn.disabled = true;
    try {
      const itype = document.querySelector('#i_itype input:checked').value;
      let iconValue = '';
      switch (itype) {
        case 'image':   iconValue = document.getElementById('i_icon').value.trim(); break;
        case 'favicon': iconValue = ''; break;
        case 'text':
          iconValue = document.getElementById('i_iconText').value.trim();
          // ★ 脏数据防线：保存前再校验一次
          if (isImageUrlLike(iconValue)) iconValue = '';
          break;
      }
      syncColorPanel();  // 确保 i_bg 是最新合成值

      await API.post(API_BASE + 'items.php?action=edit', {
        id: Number(document.getElementById('i_id').value) || 0,
        group_id: Number(document.getElementById('i_group').value) || 0,
        open_method: Number(document.getElementById('i_open').value),
        is_hidden: document.getElementById('i_hidden').checked ? 1 : 0,
        title: document.getElementById('i_title').value.trim(),
        url: normalizeFetchUrl(document.getElementById('i_url').value),
        lan_url: normalizeFetchUrl(document.getElementById('i_lan').value),
        description: document.getElementById('i_desc').value.trim(),
        tags: document.getElementById('i_tags').value.split(/[,，;；\s]+/).map(t => t.trim()).filter(Boolean),
        icon_type: itype,
        icon_value: iconValue,
        icon_bg: document.getElementById('i_bg').value.trim(),
      });
      document.getElementById('itemModal').classList.remove('show');
      toast('已保存', 'success');
      await loadGroups();
      await loadItems();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

/* ================= 上传 ================= */
function bindUploads() {
  document.querySelectorAll('[data-upload]').forEach(btn => {
    const targetId = btn.dataset.upload;
    const fileType = targetId === 's_wallpaper' ? 'wallpaper' : (targetId === 's_site_logo' ? 'logo' : 'icon');
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    btn.appendChild(input);
    btn.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      const form = new FormData();
      form.append('file', file);
      form.append('type', fileType);
      btn.disabled = true;
      try {
        const res = await API.postForm(API_BASE + 'upload.php', form);
        document.getElementById(targetId).value = res.url;
        if (targetId.startsWith('s_')) updateSettingPreview(targetId);
        if (targetId === 's_wallpaper') loadWallpaperGallery();
        updateIconPreview();
        toast('上传成功', 'success');
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        btn.disabled = false;
        input.value = '';
      }
    });
  });
}

/* ================= 站点设置 ================= */
function isSafeAssetUrl(val) {
  if (!val || typeof val !== 'string') return false;
  // 拒绝 javascript/vbscript 等危险协议（大小写不敏感）
  if (/^\s*(javascript|vbscript|livescript|data:text\/html)\s*:/i.test(val)) return false;
  // 拒绝 HTML 标签和事件处理器注入
  if (/<[^>]+>/i.test(val)) return false;
  if (/on\w+\s*=/i.test(val)) return false;
  return true;
}

function updateSettingPreview(id) {
  const img = document.getElementById('p_' + id.replace('s_', ''));
  if (!img) return;
  const val = document.getElementById(id).value.trim();
  if (val && isSafeAssetUrl(val)) {
    img.src = assetUrl(val);
    img.classList.add('show');
    img.onerror = () => img.classList.remove('show');
  } else {
    img.classList.remove('show');
  }
}

function fillSettingsForm(s) {
  document.getElementById('s_site_title').value = s.site_title || '';
  document.getElementById('s_site_logo').value = s.site_logo || '';
  document.getElementById('s_wallpaper').value = s.wallpaper || '';
  // 遮罩透明度滑条回填（0~1，step 0.05）
  const mv = parseFloat(s.mask_opacity);
  const maskVal = isNaN(mv) ? 0.35 : Math.min(Math.max(mv, 0), 1);
  document.getElementById('s_mask_opacity').value = maskVal;
  document.getElementById('v_mask_opacity').textContent = String(Number(maskVal.toFixed(2)));
  // 壁纸模糊滑条回填（0~30px）
  const bv = parseInt(s.wallpaper_blur, 10);
  const blurVal = isNaN(bv) ? 6 : Math.min(Math.max(bv, 0), 30);
  document.getElementById('s_wallpaper_blur').value = blurVal;
  document.getElementById('v_wallpaper_blur').textContent = String(blurVal);
  document.getElementById('s_default_lan_mode').value = s.default_lan_mode === 'lan' ? 'lan' : (s.default_lan_mode === 'auto' ? 'auto' : 'public');
  document.getElementById('s_lan_hostnames').value = s.lan_hostnames || '';
  document.getElementById('s_site_url').value = s.site_url || '';
  document.getElementById('s_footer').value = s.footer || '';
  document.getElementById('s_clock_show').value = ['0', '1', 'lunar'].includes(s.clock_show) ? s.clock_show : '1';
  document.getElementById('s_weather_show').value = s.weather_show === '0' ? '0' : '1';
  document.getElementById('s_weather_city').value = s.weather_city || '';
  ensurePageFontOptions();
  document.getElementById('s_page_font').value =
    SP_PAGE_FONTS.some(f => f.id === s.page_font) ? s.page_font : '';
  updatePageFontPreview();
  ensureClockFontOptions();
  document.getElementById('s_clock_font').value =
    SP_CLOCK_FONTS.some(f => f.id === s.clock_font) ? s.clock_font : '';
  updateClockFontPreview();
  updateLunarPreview();
  document.getElementById('s_news_show').value = s.news_show === '0' ? '0' : '1';
  document.getElementById('s_news_auto_refresh').value = s.news_auto_refresh === '1' ? '1' : '0';
  loadNewsSourceRows(s.news_sources || '', s.news_order || '');
  document.getElementById('s_default_theme').value = ['light', 'dark', 'system'].includes(s.default_theme) ? s.default_theme : 'system';
  document.getElementById('s_theme_style').value = SP_STYLES.includes(s.theme_style) ? s.theme_style : 'liquid-glass';
  document.getElementById('s_default_theme_note').textContent =
    s.default_theme === 'system' ? '跟随系统：访客未手动切换主题时，随其系统深浅自动变化' : '';
  document.getElementById('s_card_style').value = ['nav', 'navapp'].includes(s.card_style) ? s.card_style : 'nav';
  renderDefaultGroupOptions(s.default_group || '');
  const cv = parseInt(s.card_opacity, 10);
  const cardOpacity = isNaN(cv) ? 100 : Math.min(Math.max(cv, 0), 100);
  document.getElementById('s_card_opacity').value = cardOpacity;
  document.getElementById('v_card_opacity').textContent = String(cardOpacity);
  const iv = parseInt(s.card_icon_size, 10);
  const cardIconSize = isNaN(iv) || iv <= 0 ? 0 : Math.min(Math.max(iv, 24), 96);
  const iconRange = document.getElementById('s_card_icon_size');
  const iconOut = document.getElementById('v_card_icon_size');
  if (iconRange) iconRange.value = String(cardIconSize);
  if (iconOut) iconOut.textContent = cardIconSize > 0 ? cardIconSize + ' px' : '主题默认';
  document.getElementById('s_search_bar_enabled').value = s.search_bar_enabled === '0' ? '0' : '1';

  // 内容区域滑条
  document.getElementById('s_content_maxwidth').value = s.content_maxwidth || '1200';
  document.getElementById('s_content_pad_lr').value = s.content_pad_lr != null && s.content_pad_lr !== '' ? s.content_pad_lr : '20';
  document.getElementById('s_content_pad_top').value = s.content_pad_top != null && s.content_pad_top !== '' ? s.content_pad_top : '0';
  document.getElementById('s_content_pad_bottom').value = s.content_pad_bottom != null && s.content_pad_bottom !== '' ? s.content_pad_bottom : '40';
  ['maxwidth', 'pad_lr', 'pad_top', 'pad_bottom'].forEach(k => {
    const out = document.getElementById('v_content_' + k);
    if (out) out.textContent = document.getElementById('s_content_' + k).value;
  });

  // 搜索栏宽度滑条
  const swVal = parseInt(s.search_width, 10);
  document.getElementById('s_search_width').value = isNaN(swVal) ? 640 : Math.min(1200, Math.max(360, swVal));
  document.getElementById('v_search_width').textContent = document.getElementById('s_search_width').value;

  let engines = [];
  try { engines = JSON.parse(s.search_engines || '[]'); } catch (e) { /* 忽略 */ }
  renderEngineRows(engines);
  if (s.search_default) document.getElementById('s_search_default').value = s.search_default;

  updateSettingPreview('s_site_logo');
  updateSettingPreview('s_wallpaper');
  syncGalleryActive(s.wallpaper || '');

  // —— 2MD: 访客密码开关 / 每日壁纸源 回填 ——
  const gaEl = document.getElementById('s_guest_access_enabled');
  if (gaEl) gaEl.value = s.guest_access_enabled === '1' ? '1' : '0';
  const wsEl = document.getElementById('s_wallpaper_source');
  if (wsEl) {
    let wpSrc = s.wallpaper_source || '';
    // 旧值 bing / bing_en / bing_jp 统一归一化为 bing_cn
    if (['bing','bing_en','bing_jp'].includes(wpSrc)) wpSrc = 'bing_cn';
    wsEl.value = wpSrc;
  }
  // 访客密码不回填（安全），每次打开清空
  const gpEl = document.getElementById('s_guest_password');
  if (gpEl) gpEl.value = '';

  // —— NAS 监控 ——
  const nasShowEl = document.getElementById('s_nas_show');
  if (nasShowEl) {
    nasShowEl.value = s.nas_show === '1' ? '1' : '0';
    const layoutEl = document.getElementById('s_nas_layout');
    layoutEl.value = ['left', 'both', 'banner'].includes(s.nas_layout) ? s.nas_layout : 'right';
    document.getElementById('s_nas_guest').value = s.nas_guest === '1' ? '1' : '0';
    const nr = parseInt(s.nas_refresh, 10);
    document.getElementById('s_nas_refresh').value = isNaN(nr) ? 3 : Math.min(60, Math.max(2, nr));
    document.getElementById('s_nas_disk_paths').value = s.nas_disk_paths || '';
    const alphaEl = document.getElementById('s_nas_modal_alpha');
    const alpha = parseInt(s.nas_modal_alpha, 10);
    alphaEl.value = isNaN(alpha) ? 100 : Math.min(100, Math.max(40, alpha));
    document.getElementById('nasAlphaVal').textContent = alphaEl.value + '%';
    // 告警通知
    const alertEnableEl = document.getElementById('s_nas_alert_enable');
    if (alertEnableEl) {
      alertEnableEl.value = s.nas_alert_enable === '1' ? '1' : '0';
      const ad = parseInt(s.nas_alert_disk, 10);
      document.getElementById('s_nas_alert_disk').value = isNaN(ad) ? 90 : Math.min(100, Math.max(50, ad));
      const at = parseInt(s.nas_alert_temp, 10);
      document.getElementById('s_nas_alert_temp').value = isNaN(at) ? 75 : Math.min(110, Math.max(40, at));
      document.getElementById('s_nas_alert_webhook').value = s.nas_alert_webhook || '';
    }
  }
}

// 弹窗不透明度滑块实时回显
(function bindNasAlpha() {
  const el = document.getElementById('s_nas_modal_alpha');
  if (!el) return;
  el.addEventListener('input', () => {
    const out = document.getElementById('nasAlphaVal');
    if (out) out.textContent = el.value + '%';
  });
})();

// 发送测试告警：POST /api/nas.php?action=test_alert（仅管理员）
(function bindNasAlertTest() {
  const btn = document.getElementById('nasAlertTest');
  if (!btn || btn.dataset.bound === '1') return;
  btn.dataset.bound = '1';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = '发送中…';
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = '发送测试告警';
    }, 3000);
    try {
      const res = await API.post(API_BASE + 'nas.php?action=test_alert');
      if (res && res.sent === false) {
        toast('告警未发送：请先开启告警并填写 Webhook 地址', 'info');
      } else {
        toast('测试告警已发送', 'success');
      }
    } catch (e) {
      toast(e.message, 'error');
    }
  });
})();

/* ---------- 热点新闻数据源勾选与排序（表格排版，参考分组管理） ---------- */
async function loadNewsSourceRows(saved, savedOrder) {
  const wrap = document.getElementById('newsSourceRows');
  if (!wrap) return;
  // 空配置 = 未启用任何源（与后端 newsEnabledSetting 语义一致），不再默认全选
  let checked = [];
  try { checked = JSON.parse(saved || '[]'); } catch (e) { checked = []; }
  if (!Array.isArray(checked)) checked = [];
  if (!checked.length && saved && !/^\[/.test(String(saved).trim())) {
    // 兼容旧版逗号分隔格式
    checked = String(saved).split(',').map(s => s.trim()).filter(Boolean);
  }
  let order = [];
  try { order = JSON.parse(savedOrder || '[]'); } catch (e) { order = []; }
  if (!Array.isArray(order)) order = [];
  try {
    // meta 返回全部内置源（不受启用列表过滤，保证被关掉的源也能重新勾选），且已按保存的显示顺序排序
    const meta = await API.get(API_BASE + 'news.php?action=meta');
    let sources = (meta && meta.sources) || [];
    // 双保险：本地再按保存顺序排一次（未包含的源按 meta 顺序追加）
    if (order.length) {
      const pos = new Map(order.map((id, i) => [id, i]));
      sources = sources
        .map(s => [pos.has(s.id) ? pos.get(s.id) : 9999, s])
        .sort((a, b) => a[0] - b[0])
        .map(x => x[1]);
    }
    wrap.innerHTML = '';
    if (!sources.length) {
      wrap.innerHTML = '<div class="form-hint">暂无可选数据源</div>';
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'ns-grid';
    sources.forEach((src, i) => {
      const item = document.createElement('div');
      item.className = 'news-source-item';
      item.dataset.id = src.id;

      const top = document.createElement('div');
      top.className = 'ns-top';

      const handle = document.createElement('span');
      handle.className = 'ns-handle';
      handle.title = '拖动调整主页显示顺序';
      handle.textContent = '⠿';
      handle.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); });

      // 排序号（当前顺序，1 起始）：拖动后自动刷新
      const idx = document.createElement('span');
      idx.className = 'ns-index';
      idx.textContent = i + 1;

      const dot = document.createElement('span');
      dot.className = 'ns-dot';
      dot.style.background = src.color || 'var(--accent)';

      const name = document.createElement('span');
      name.className = 'ns-name';
      name.textContent = src.name;

      // 前端显示（启用开关）
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = src.id;
      cb.checked = checked.includes(src.id);
      cb.title = '勾选后在主页新闻视图显示';
      cb.addEventListener('change', () => { item.classList.toggle('off', !cb.checked); });

      top.appendChild(handle);
      top.appendChild(idx);
      top.appendChild(dot);
      top.appendChild(name);
      top.appendChild(cb);

      const home = src.home || '-';
      const url = document.createElement('div');
      url.className = 'ns-url';
      url.textContent = home;
      url.title = home;

      item.appendChild(top);
      item.appendChild(url);
      if (!cb.checked) item.classList.add('off');
      grid.appendChild(item);
    });
    wrap.appendChild(grid);

    // 全选 / 反选（每次重绘后重新绑定）
    const allBtn = document.getElementById('newsSelectAll');
    const invertBtn = document.getElementById('newsSelectInvert');
    const syncOff = () => {
      wrap.querySelectorAll('.news-source-item').forEach(it => {
        const box = it.querySelector('input[type="checkbox"]');
        it.classList.toggle('off', !(box && box.checked));
      });
    };
    if (allBtn) allBtn.onclick = () => {
      wrap.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = true; });
      syncOff();
    };
    if (invertBtn) invertBtn.onclick = () => {
      wrap.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = !cb.checked; });
      syncOff();
    };
  } catch (e) {
    wrap.innerHTML = '<div class="form-hint">数据源列表加载失败：' + esc(e.message) + '</div>';
  }
}

/** 重排后刷新卡片上的顺序号 */
function refreshNewsOrderNumbers() {
  document.querySelectorAll('#newsSourceRows .news-source-item').forEach((it, i) => {
    const idx = it.querySelector('.ns-index');
    if (idx) idx.textContent = i + 1;
  });
}

/** 数据源行拖拽排序（仅从 ⠿ 手柄起拖；网格布局按 DOM 顺序落位） */
function bindNewsSourceDrag() {
  const wrap = document.getElementById('newsSourceRows');
  if (!wrap) return;
  let dragEl = null;
  const clearMarks = () => {
    wrap.querySelectorAll('.drag-over-before, .drag-over-after, .dragging')
      .forEach(el => el.classList.remove('drag-over-before', 'drag-over-after', 'dragging'));
    wrap.querySelectorAll('.news-source-item').forEach(el => { el.draggable = false; });
  };
  wrap.addEventListener('mousedown', e => {
    const item = e.target.closest('.news-source-item');
    if (item) item.draggable = !!e.target.closest('.ns-handle');
  });
  wrap.addEventListener('dragstart', e => {
    // 注意：dragstart 的 e.target 是被拖元素本身（label），不是手柄；
    // 能否拖拽已由 mousedown 中「仅按下 ⠿ 手柄才设 draggable=true」把关，这里不能再判定 closest('.ns-handle')
    const item = e.target.closest('.news-source-item');
    if (!item || item.draggable === false) { e.preventDefault(); return; }
    dragEl = item;
    requestAnimationFrame(() => item.classList.add('dragging'));
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', item.dataset.id || ''); } catch (_) { /* 兼容忽略 */ }
  });
  wrap.addEventListener('dragover', e => {
    if (!dragEl) return;
    const item = e.target.closest('.news-source-item');
    wrap.querySelectorAll('.drag-over-before, .drag-over-after')
      .forEach(el => el.classList.remove('drag-over-before', 'drag-over-after'));
    if (!item || item === dragEl) { e.preventDefault(); return; }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rect = item.getBoundingClientRect();
    const after = (e.clientX - rect.left) > rect.width / 2 || (e.clientY - rect.top) > rect.height / 2;
    item.classList.add(after ? 'drag-over-after' : 'drag-over-before');
  });
  wrap.addEventListener('drop', e => {
    e.preventDefault();
    const item = e.target.closest('.news-source-item');
    if (!dragEl || !item || item === dragEl) { clearMarks(); dragEl = null; return; }
    const rect = item.getBoundingClientRect();
    const after = (e.clientX - rect.left) > rect.width / 2 || (e.clientY - rect.top) > rect.height / 2;
    if (after) item.after(dragEl);
    else item.before(dragEl);
    clearMarks();
    dragEl = null;
    refreshNewsOrderNumbers();
  });
  wrap.addEventListener('dragend', () => { clearMarks(); dragEl = null; });
}

/* ---------- 壁纸图库 ---------- */
async function loadWallpaperGallery() {
  const wrap = document.getElementById('wpGallery');
  const empty = document.getElementById('wpGalleryEmpty');
  if (!wrap || !empty) return;
  wrap.querySelectorAll('.wp-item').forEach(el => el.remove());
  empty.hidden = false;
  empty.textContent = '图库加载中…';
  try {
    const list = await API.get(API_BASE + 'gallery.php?action=list');
    state.wpList = Array.isArray(list) ? list : [];
    renderWallpaperGallery();
  } catch (e) {
    empty.hidden = false;
    empty.textContent = '图库加载失败：' + e.message;
  }
}

/** 按「我的上传 / 内置壁纸」分区渲染图库 */
function renderWallpaperGallery() {
  const wrap = document.getElementById('wpGallery');
  const empty = document.getElementById('wpGalleryEmpty');
  if (!wrap || !empty) return;
  wrap.querySelectorAll('.wp-item').forEach(el => el.remove());

  const uploaded = state.wpList.filter(w => !w.preset);
  const presets = state.wpList.filter(w => w.preset);
  const cntUploaded = document.getElementById('wpCountUploaded');
  const cntPreset = document.getElementById('wpCountPreset');
  if (cntUploaded) cntUploaded.textContent = uploaded.length;
  if (cntPreset) cntPreset.textContent = presets.length;
  document.querySelectorAll('#wpGalleryTabs .wp-tab').forEach(t => {
    const on = t.dataset.wpTab === state.wpTab;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });

  const list = state.wpTab === 'preset' ? presets : uploaded;
  empty.hidden = list.length > 0;
  empty.textContent = state.wpTab === 'preset'
    ? '暂无内置壁纸'
    : '还没有上传壁纸，点击上方「上传壁纸」添加';
  list.forEach(w => wrap.appendChild(buildWpItem(w)));
  syncGalleryActive(document.getElementById('s_wallpaper').value.trim());
}

function buildWpItem(w) {
  const div = document.createElement('div');
  div.className = 'wp-item';
  div.dataset.url = w.url;
  div.title = w.preset ? w.name + '（内置壁纸，点击选用）' : w.name + '（点击选用）';
  const img = document.createElement('img');
  img.src = assetUrl(w.url);
  img.alt = '';
  img.loading = 'lazy';
  div.appendChild(img);
  if (w.preset) {
    // 内置壁纸：带角标，不可删除
    const tag = document.createElement('span');
    tag.className = 'wp-tag';
    tag.textContent = '内置';
    div.appendChild(tag);
  } else {
    const del = document.createElement('button');
    del.className = 'wp-del';
    del.type = 'button';
    del.textContent = '×';
    del.title = '从图库删除';
    del.onclick = async e => {
      e.stopPropagation();
      if (!await uiConfirm('从图库删除壁纸「' + w.name + '」？文件将被移除，已引用它的设置需另行调整。', { danger: true })) return;
      try {
        await API.post(API_BASE + 'gallery.php?action=delete', { url: w.url });
        if (document.getElementById('s_wallpaper').value.trim() === w.url) {
          document.getElementById('s_wallpaper').value = '';
          updateSettingPreview('s_wallpaper');
          syncGalleryActive('');
        }
        toast('壁纸已删除', 'success');
        loadWallpaperGallery();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    div.appendChild(del);
  }
  const name = document.createElement('span');
  name.className = 'wp-name';
  name.textContent = w.name;
  div.appendChild(name);
  div.onclick = () => {
    document.getElementById('s_wallpaper').value = w.url;
    updateSettingPreview('s_wallpaper');
    syncGalleryActive(w.url);
    // 选用后关闭图库弹窗
    document.getElementById('wpGalleryModal').classList.remove('show');
    toast('壁纸已选用，点击分区「保存」生效', 'success');
  };
  return div;
}

/** 图库选中态与壁纸地址联动 */
function syncGalleryActive(url) {
  document.querySelectorAll('#wpGallery .wp-item').forEach(el => {
    el.classList.toggle('active', el.dataset.url === url);
  });
}

/* ================= 版本号 & 更新日志 ================= */
/** 更新日志日期统一显示为「年-月-日 时:分:秒」；仅填了日期（YYYY-MM-DD）的旧记录补 00:00:00 */
function formatLogDate(d) {
  const s = String(d || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + ' 00:00:00';
  return s;
}

function renderVersionInfo() {
  const verEl = document.getElementById('appVer');
  if (verEl) verEl.textContent = APP_VERSION;
  const verEl2 = document.getElementById('appVer2');
  if (verEl2) verEl2.textContent = APP_VERSION;
  const detail = document.getElementById('changelogDetail');
  const historyList = document.getElementById('changelogHistoryList');
  const historyBtn = document.getElementById('changelogHistoryBtn');
  const historyModal = document.getElementById('changelogHistoryModal');

  // 渲染单个版本条目
  const buildLogItem = (rel) => {
    const item = document.createElement('div');
    item.className = 'log-item';
    const head = document.createElement('div');
    head.className = 'log-head';
    const ver = document.createElement('span');
    ver.className = 'log-ver';
    ver.textContent = rel.ver + (rel.ver === APP_VERSION ? '（当前版本）' : '');
    const date = document.createElement('span');
    date.className = 'log-date';
    date.textContent = formatLogDate(rel.date);
    head.appendChild(ver);
    head.appendChild(date);
    item.appendChild(head);
    const ul = document.createElement('ul');
    if (!rel.items.length) {
      const li = document.createElement('li');
      li.textContent = '暂无记录，功能更新后将在此显示';
      li.style.color = 'var(--text-muted)';
      ul.appendChild(li);
    }
    rel.items.forEach(t => {
      const li = document.createElement('li');
      li.textContent = t;
      ul.appendChild(li);
    });
    item.appendChild(ul);
    return item;
  };

  // 主页区域：仅显示最新版本
  if (detail) {
    detail.innerHTML = '';
    const latest = APP_CHANGELOG[0];
    if (latest) detail.appendChild(buildLogItem(latest));
  }
  // 历史弹窗：渲染全部版本
  if (historyList) {
    historyList.innerHTML = '';
    APP_CHANGELOG.forEach(rel => historyList.appendChild(buildLogItem(rel)));
  }
  // 按钮打开弹窗
  if (historyBtn && historyModal) {
    historyBtn.addEventListener('click', () => historyModal.classList.add('show'));
  }
}

/* ================= 版本检查（GitHub 最新版本） ================= */
const UPDATE_SESSION_KEY = 'sp_update_info';
const UPGRADE_CMD = 'docker pull ovitor/solarpanel-v3:latest && docker restart solarpanel-v3';

/** 回填「自动检查更新」开关与间隔（值来自 settings.php?action=list） */
function applyUpdateSettings(s) {
  const toggle = document.getElementById('updateCheckToggle');
  const sel = document.getElementById('updateIntervalSel');
  if (toggle) toggle.checked = (s.update_check ?? '1') !== '0';
  if (sel) sel.value = s.update_check_interval || '6';
}

/** 请求版本信息；force=false 时同一会话内复用结果，避免重复请求 */
async function fetchUpdateInfo(force) {
  if (!force) {
    try {
      const raw = sessionStorage.getItem(UPDATE_SESSION_KEY);
      if (raw) {
        const c = JSON.parse(raw);
        if (c && Date.now() - (c.ts || 0) < 6 * 3600 * 1000) return c.data;
      }
    } catch (e) { /* 隐私模式忽略 */ }
  }
  const d = await API.get(API_BASE + 'version.php' + (force ? '?refresh=1' : ''));
  try {
    sessionStorage.setItem(UPDATE_SESSION_KEY, JSON.stringify({ ts: Date.now(), data: d }));
  } catch (e) { /* 忽略 */ }
  return d;
}

/** 渲染版本状态与升级提示 */
function renderUpdateInfo(info) {
  const stateEl = document.getElementById('updateState');
  const notice = document.getElementById('updateNotice');
  if (!stateEl || !notice) return;
  notice.hidden = true;
  notice.innerHTML = '';
  stateEl.style.fontWeight = '';
  stateEl.style.color = 'var(--text-muted)';
  if (!info || !info.enabled) {
    stateEl.textContent = '（自动检查已关闭）';
    return;
  }
  if (!info.latest) {
    stateEl.textContent = '（暂时无法连接更新源，可稍后手动检查）';
    return;
  }
  if (!info.has_update) {
    stateEl.textContent = '（已是最新 ' + info.latest + '）';
    return;
  }
  stateEl.textContent = '（发现新版本 ' + info.latest + '）';
  stateEl.style.fontWeight = '600';
  stateEl.style.color = '#e07a1f';
  notice.hidden = false;
  notice.innerHTML =
    '发现新版本 <b>' + escapeHtml(info.latest) + '</b>（当前 ' + escapeHtml(info.current) + '）。' +
    'Docker 部署升级：<code>' + escapeHtml(UPGRADE_CMD) + '</code>　' +
    '<a href="' + escapeHtml(info.release_url || '#') + '" target="_blank" rel="noopener">查看发布说明</a>';
}

async function runUpdateCheck(force) {
  try {
    renderUpdateInfo(await fetchUpdateInfo(force));
  } catch (e) { /* 静默：检查失败不影响使用 */ }
}

function bindUpdateCheck() {
  // 非管理员只保留「检查更新」与「历史更新」，不显示开关与间隔
  if (state.role !== 'admin') {
    const label = document.getElementById('updateCheckToggle');
    if (label && label.parentElement) label.parentElement.style.display = 'none';
    const sel = document.getElementById('updateIntervalSel');
    if (sel) sel.style.display = 'none';
  }

  const toggle = document.getElementById('updateCheckToggle');
  if (toggle) {
    toggle.addEventListener('change', async () => {
      try {
        await API.post(API_BASE + 'settings.php?action=save', { update_check: toggle.checked ? '1' : '0' });
        toast(toggle.checked ? '已开启自动检查更新' : '已关闭自动检查更新', 'success');
        // 开关状态变了，丢掉会话缓存后重新取一次
        try { sessionStorage.removeItem(UPDATE_SESSION_KEY); } catch (e) { /* 忽略 */ }
        runUpdateCheck(false);
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  }

  const sel = document.getElementById('updateIntervalSel');
  if (sel) {
    sel.addEventListener('change', async () => {
      try {
        await API.post(API_BASE + 'settings.php?action=save', { update_check_interval: sel.value });
        toast('检查间隔已保存', 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  }

  const btn = document.getElementById('checkUpdateBtn');
  if (btn) {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const old = btn.textContent;
      btn.textContent = '检查中…';
      try {
        const info = await fetchUpdateInfo(true);
        renderUpdateInfo(info);
        toast(info && info.has_update ? '发现新版本 ' + info.latest : '已是最新版本', 'success');
      } catch (e) {
        toast('检查失败：' + e.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = old;
      }
    });
  }

  runUpdateCheck(false);
}

function renderEngineRows(engines) {
  const wrap = document.getElementById('engineRows');
  wrap.innerHTML = '';
  (engines || []).forEach(eng => addEngineRow(eng.name, eng.url));
  refreshEngineDefaults();
}

function addEngineRow(name, url) {
  const row = document.createElement('div');
  row.className = 'engine-row';
  row.innerHTML =
    '<input class="input engine-name" placeholder="名称" maxlength="20">' +
    '<input class="input engine-url" placeholder="https://…/%s" maxlength="500">' +
    '<button class="btn btn-sm btn-danger" type="button" data-del>删除</button>';
  row.querySelector('.engine-name').value = name || '';
  row.querySelector('.engine-url').value = url || '';
  row.querySelector('[data-del]').onclick = () => {
    row.remove();
    refreshEngineDefaults();
  };
  row.querySelectorAll('input').forEach(inp => inp.addEventListener('change', refreshEngineDefaults));
  document.getElementById('engineRows').appendChild(row);
}

function refreshEngineDefaults() {
  const sel = document.getElementById('s_search_default');
  const current = sel.value;
  sel.innerHTML = '';
  document.querySelectorAll('#engineRows .engine-row').forEach(row => {
    const name = row.querySelector('.engine-name').value.trim();
    if (!name) return;
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    sel.appendChild(opt);
  });
  if ([...sel.options].some(o => o.value === current)) sel.value = current;
}

/* 分区定义：每个分区独立保存，只提交自己的设置项（后端白名单兼容部分提交）
   分区顺序与站点设置的二级导航一一对应：站点信息（含访问控制）→ 外观与卡片 → 导航与搜索 → 热点新闻 → NAS 监控 */
const SETTING_SECTIONS = {
  basic:  { label: '站点信息', keys: ['site_title', 'site_url', 'footer', 'site_logo', 'icp_show', 'icp_number', 'icp_link', 'police_show', 'police_number', 'police_link', 'default_lan_mode', 'lan_hostnames', 'guest_access_enabled', 'guest_password_hash'] },
  theme:  { label: '外观与卡片', keys: ['default_theme', 'theme_style', 'card_style', 'card_opacity', 'card_icon_size', 'default_group', 'content_maxwidth', 'content_pad_lr', 'content_pad_top', 'content_pad_bottom', 'page_font', 'clock_font', 'clock_show', 'weather_show', 'weather_city', 'wallpaper', 'mask_opacity', 'wallpaper_blur', 'wallpaper_source'] },
  search: { label: '导航与搜索', keys: ['search_bar_enabled', 'search_engines', 'search_default', 'search_width'] },
  news:   { label: '热点新闻', keys: ['news_show', 'news_auto_refresh', 'news_sources', 'news_order'] },
  nas:    { label: 'NAS 监控', keys: ['nas_show', 'nas_layout', 'nas_refresh', 'nas_guest', 'nas_disk_paths', 'nas_modal_alpha', 'nas_alert_enable', 'nas_alert_disk', 'nas_alert_temp', 'nas_alert_webhook'] },
  clip:   { label: '剪藏管理', keys: ['clip_enabled', 'clip_default_group', 'clip_default_capture'] },
};

function numSetting(id, def) {
  const n = parseInt(document.getElementById(id).value, 10);
  return isNaN(n) ? def : String(n);
}

/** 按设置项键名收集当前表单值（特殊键单独处理，其余按 s_键名 取输入值） */
function collectSetting(key) {
  if (key === 'search_engines') {
    const engines = [];
    document.querySelectorAll('#engineRows .engine-row').forEach(row => {
      const name = row.querySelector('.engine-name').value.trim();
      const url = row.querySelector('.engine-url').value.trim();
      if (name && url) engines.push({ name: name, url: url });
    });
    return JSON.stringify(engines);
  }
  if (key === 'mask_opacity') {
    const v = document.getElementById('s_mask_opacity').value.trim();
    return v === '' ? '0.35' : v;
  }
  if (key === 'clip_enabled') {
    return document.getElementById('s_clip_enabled').checked ? '1' : '0';
  }
  if (key === 'content_maxwidth') return numSetting('s_content_maxwidth', '1200');
  if (key === 'content_pad_lr') return numSetting('s_content_pad_lr', '20');
  if (key === 'content_pad_top') return numSetting('s_content_pad_top', '0');
  if (key === 'content_pad_bottom') return numSetting('s_content_pad_bottom', '40');
  if (key === 'search_width') return numSetting('s_search_width', '640');
  if (key === 'card_opacity') return numSetting('s_card_opacity', '100');
  if (key === 'wallpaper_blur') return numSetting('s_wallpaper_blur', '6');
  if (key === 'nas_refresh') {
    const n = parseInt(document.getElementById('s_nas_refresh').value, 10);
    return String(isNaN(n) ? 3 : Math.min(60, Math.max(2, n)));
  }
  if (key === 'nas_alert_enable') {
    return document.getElementById('s_nas_alert_enable').value === '1' ? '1' : '0';
  }
  if (key === 'nas_alert_disk') {
    const n = parseInt(document.getElementById('s_nas_alert_disk').value, 10);
    return String(isNaN(n) ? 90 : Math.min(100, Math.max(50, n)));
  }
  if (key === 'nas_alert_temp') {
    const n = parseInt(document.getElementById('s_nas_alert_temp').value, 10);
    return String(isNaN(n) ? 75 : Math.min(110, Math.max(40, n)));
  }
  if (key === 'news_sources') {
    // 始终保存显式 id 列表：全选时也写入全部 id，避免后端把空值判定为“未启用”
    // 列表未加载成功则不提交，避免误存空数组关掉全部源
    const boxes = document.querySelectorAll('#newsSourceRows input[type="checkbox"]');
    if (!boxes.length) return undefined;
    const ids = [];
    boxes.forEach(cb => { if (cb.checked && cb.value) ids.push(cb.value); });
    return JSON.stringify(ids);
  }
  if (key === 'news_order') {
    // 全部数据源（含未勾选）的显示顺序，按当前行排列收集；列表未加载成功则不提交
    const rows = document.querySelectorAll('#newsSourceRows .news-source-item');
    if (!rows.length) return undefined;
    const ids = [];
    rows.forEach(r => { if (r.dataset.id) ids.push(r.dataset.id); });
    return JSON.stringify(ids);
  }
  if (key === 'guest_password_hash') {
    // 访客密码：前端输入明文（id=s_guest_password），留空=不改，返回 undefined 让后端跳过
    const el = document.getElementById('s_guest_password');
    if (!el) return undefined;
    const v = el.value.trim();
    return v === '' ? undefined : v;
  }
  const el = document.getElementById('s_' + key);
  if (!el) return undefined;
  return el.value.trim();
}

/* ================= 时钟 / 天气字体 ================= */
function ensurePageFontOptions() {
  const sel = document.getElementById('s_page_font');
  if (!sel || sel.dataset.ready === '1') return;
  const opts = ['<option value="">跟随系统（默认）</option>'];
  SP_PAGE_FONTS.forEach(f => {
    opts.push('<option value="' + f.id + '">' + esc(f.name) + '</option>');
  });
  sel.innerHTML = opts.join('');
  sel.dataset.ready = '1';
  sel.addEventListener('change', updatePageFontPreview);
}

function updatePageFontPreview() {
  const sel = document.getElementById('s_page_font');
  const preview = document.getElementById('pageFontPreview');
  if (!sel || !preview) return;
  const id = sel.value;
  const stack = spPageFontStack(id);
  if (stack) spLoadPageFont(id);
  preview.style.fontFamily = stack || '';
}

function ensureClockFontOptions() {
  const sel = document.getElementById('s_clock_font');
  if (!sel || sel.dataset.ready === '1') return;
  const opts = ['<option value="">跟随系统（默认）</option>'];
  SP_CLOCK_FONTS.forEach(f => {
    opts.push('<option value="' + f.id + '">' + esc(f.name) + '</option>');
  });
  sel.innerHTML = opts.join('');
  sel.dataset.ready = '1';
  sel.addEventListener('change', updateClockFontPreview);
}

function updateClockFontPreview() {
  const sel = document.getElementById('s_clock_font');
  const preview = document.getElementById('clockFontPreview');
  if (!sel || !preview) return;
  const id = sel.value;
  const stack = spClockFontStack(id);
  if (stack) spLoadClockFont(id);
  preview.style.fontFamily = stack || '';
}

/** 字体预览里的农历行：跟随「显示时钟 = 显示（含农历）」显示或隐藏 */
function updateLunarPreview() {
  const sel = document.getElementById('s_clock_show');
  const on = !!sel && sel.value === 'lunar';
  ['pageFontLunar', 'clockFontLunar'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.hidden = !on;
  });
}

/* 分区内部二级导航：通用实现（外观 / 导航 / 新闻） */
function bindPaneNav(navId, formSel, storageKey) {
  const nav = document.getElementById(navId);
  if (!nav) return;
  const panes = Array.from(document.querySelectorAll(formSel + ' .subpane'));
  const tabs = Array.from(nav.querySelectorAll('.subtab'));
  if (!panes.length || !tabs.length) return;

  const show = (pane) => {
    tabs.forEach(t => t.classList.toggle('active', t.dataset.subpane === pane));
    panes.forEach(p => { p.hidden = p.dataset.pane !== pane; });
    try { localStorage.setItem(storageKey, pane); } catch (e) { /* 隐私模式忽略 */ }
  };

  tabs.forEach(t => t.addEventListener('click', () => show(t.dataset.subpane)));

  let saved = null;
  try { saved = localStorage.getItem(storageKey); } catch (e) { /* 忽略 */ }
  if (!saved || !tabs.some(t => t.dataset.subpane === saved)) {
    saved = tabs[0].dataset.subpane;
  }
  show(saved);
}

function bindClipSubnav() {
  // 剪藏与接入：基础设置 / 摘要与图片 / 快照检索 / 令牌与地址 / 各端接入
  bindPaneNav('clipSubnav', '#tab-clip', 'sp_clip_pane');
}

/** 卡片内可保存的设置项：只取本分区白名单里、输入控件落在本卡片内的键 */
function cardSettingsKeys(card) {
  const form = card.closest('form[data-section]');
  const sec = form && SETTING_SECTIONS[form.dataset.section];
  const keys = [];
  if (!sec) return keys;
  sec.keys.forEach(function (k) {
    const el = document.getElementById('s_' + k);
    if (el && card.contains(el) && keys.indexOf(k) < 0) keys.push(k);
  });
  // 访客密码：输入框 id 为 s_guest_password，提交键是 guest_password_hash（留空=不改）
  const gp = document.getElementById('s_guest_password');
  if (gp && card.contains(gp) && keys.indexOf('guest_password_hash') < 0) keys.push('guest_password_hash');
  // 搜索引擎与新闻数据源是动态容器，没有 s_ 前缀的输入框
  if (card.querySelector('#engineRows') && keys.indexOf('search_engines') < 0) keys.push('search_engines');
  if (card.querySelector('#newsSourceRows')) {
    if (keys.indexOf('news_sources') < 0) keys.push('news_sources');
    if (keys.indexOf('news_order') < 0) keys.push('news_order');
  }
  return keys;
}

/** 保证每张卡片头部都有「独立保存」按钮（已有分组保存按钮的卡片跳过） */
function ensureCardSave(card) {
  if (card.querySelector('.group-save')) return;
  const keys = cardSettingsKeys(card);
  if (!keys.length) return; // 无设置项的卡片（如自定义 RSS 源，增删即时生效）
  let head = null;
  Array.prototype.forEach.call(card.children, function (n) {
    if (n.classList && n.classList.contains('sub-group-head')) head = n;
  });
  if (!head) {
    const h4 = Array.prototype.filter.call(card.children, function (n) {
      return n.nodeType === 1 && n.matches('h4.sub-group-title');
    })[0];
    if (!h4) return;
    head = document.createElement('div');
    head.className = 'sub-group-head';
    card.insertBefore(head, h4);
    head.appendChild(h4);
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn btn-primary btn-sm group-save';
  btn.dataset.keys = keys.join(',');
  btn.textContent = '保存';
  head.appendChild(btn);
}

/** 站点设置：把每个「小标题 + 设置项」包成独立卡片，避免设置项一长串平铺看不清 */
function wrapSettingsCards() {
  // 从标题节点开始，把它和后续同级设置项收进一张卡片，遇到下一个标题即停
  const wrapFrom = function (start) {
    const card = document.createElement('div');
    card.className = 'set-card';
    start.parentNode.insertBefore(card, start);
    let node = start;
    while (node) {
      const next = node.nextSibling;
      if (node !== start && node.nodeType === 1 &&
          (node.matches('h4.sub-group-title') || node.matches('.sub-group-head') ||
           node.querySelector('h4.sub-group-title'))) break;
      card.appendChild(node);
      node = next;
    }
    return card;
  };

  document.querySelectorAll('#tab-settings form').forEach(function (form) {
    const heads = Array.prototype.slice.call(form.querySelectorAll('h4.sub-group-title'));
    heads.forEach(function (h) {
      const headRow = h.closest('.sub-group-head');
      if (headRow) {
        // 「页面字体 / 时钟与天气」在外层 form-item 里，直接让该 form-item 当卡片
        const box = headRow.closest('.form-item');
        if (box) { box.classList.add('set-card'); ensureCardSave(box); return; }
        ensureCardSave(wrapFrom(headRow));
        return;
      }
      ensureCardSave(wrapFrom(h));
    });
  });
}

function bindSettings() {
  // 外观与卡片已合并为单页，不再需要内部二级导航
  // 剪藏与接入内部二级导航
  bindClipSubnav();
  // 字体下拉：整页 + 时钟，填充 12 款字体并绑定预览
  ensurePageFontOptions();
  ensureClockFontOptions();
  // 显示时钟切换为「含农历」时，字体预览同步显示农历行
  const clockShowSel = document.getElementById('s_clock_show');
  if (clockShowSel) clockShowSel.addEventListener('change', updateLunarPreview);
  // 内容区域滑条：拖动时同步显示当前数值
  ['maxwidth', 'pad_lr', 'pad_top', 'pad_bottom'].forEach(k => {
    const range = document.getElementById('s_content_' + k);
    const out = document.getElementById('v_content_' + k);
    if (range && out) {
      range.addEventListener('input', () => { out.textContent = range.value; });
    }
  });

  // 搜索栏宽度滑条联动
  const swRange = document.getElementById('s_search_width');
  const swOut = document.getElementById('v_search_width');
  if (swRange && swOut) swRange.addEventListener('input', () => { swOut.textContent = swRange.value; });

  // 遮罩透明度 / 壁纸模糊 / 卡片透明度滑条联动
  [['s_mask_opacity', 'v_mask_opacity'], ['s_wallpaper_blur', 'v_wallpaper_blur'], ['s_card_opacity', 'v_card_opacity']].forEach(([rid, oid]) => {
    const r = document.getElementById(rid);
    const o = document.getElementById(oid);
    if (r && o) r.addEventListener('input', () => { o.textContent = r.value; });
  });

  // 卡片图标大小滑条：0 显示「主题默认」
  const ciRange = document.getElementById('s_card_icon_size');
  const ciOut = document.getElementById('v_card_icon_size');
  if (ciRange && ciOut) {
    ciRange.addEventListener('input', () => {
      const n = parseInt(ciRange.value, 10) || 0;
      ciOut.textContent = n > 0 ? n + ' px' : '主题默认';
    });
  }

  // 壁纸图库弹窗：打开时加载最新列表
  const openGalleryBtn = document.getElementById('openGalleryBtn');
  if (openGalleryBtn) openGalleryBtn.onclick = () => {
    document.getElementById('wpGalleryModal').classList.add('show');
    loadWallpaperGallery();
  };
  // 图库分区切换：我的上传 / 内置壁纸
  const wpTabs = document.getElementById('wpGalleryTabs');
  if (wpTabs) {
    wpTabs.addEventListener('click', e => {
      const btn = e.target.closest('.wp-tab');
      if (!btn) return;
      state.wpTab = btn.dataset.wpTab === 'preset' ? 'preset' : 'uploaded';
      renderWallpaperGallery();
    });
  }

  // 壁纸清空：地址置空并取消图库选中态
  const clearWpBtn = document.getElementById('clearWallpaperBtn');
  if (clearWpBtn) clearWpBtn.onclick = () => {
    document.getElementById('s_wallpaper').value = '';
    updateSettingPreview('s_wallpaper');
    syncGalleryActive('');
  };

  document.getElementById('addEngineBtn').onclick = () => addEngineRow('', '');
  ['s_site_logo', 's_wallpaper'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => updateSettingPreview(id));
  });

  // 主题实时预览：切换选择立即在后台生效
  ['s_default_theme', 's_theme_style'].forEach(id => {
    document.getElementById(id).addEventListener('change', () => {
      applyTheme({
        default_theme: document.getElementById('s_default_theme').value,
        theme_style: document.getElementById('s_theme_style').value,
      });
      document.getElementById('s_default_theme_note').textContent =
        document.getElementById('s_default_theme').value === 'system'
          ? '跟随系统：访客未手动切换主题时，随其系统深浅自动变化'
          : '';
    });
  });

  // 分区独立保存：每个分区表单只提交自己的设置项
  document.querySelectorAll('#tab-settings form[data-section]').forEach(form => {
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const key = form.dataset.section;
      const sec = SETTING_SECTIONS[key];
      if (!sec) return;
      const btn = e.submitter || document.querySelector('.section-save[form="' + form.id + '"]') ||
        form.querySelector('[type="submit"]');
      if (btn) { btn.disabled = true; btn.textContent = '保存中…'; }
      try {
        const payload = {};
        sec.keys.forEach(k => { payload[k] = collectSetting(k); });
        await API.post(API_BASE + 'settings.php?action=save', payload);
        if (key === 'basic') state.siteUrl = (payload.site_url || '').replace(/\/+$/, '');
        if (key === 'theme') {
          applyTheme({
            default_theme: document.getElementById('s_default_theme').value,
            theme_style: document.getElementById('s_theme_style').value,
          });
        }
        toast(sec.label + '已保存' + (key === 'theme' ? '，部分设置需刷新主页生效' : ''), 'success');
        // 跨标签广播：让已打开的主页（另一个标签）自动拉新设置并重渲染
        try { localStorage.setItem('sp_settings_updated', Date.now().toString()); } catch (e) {}
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '保存'; }
      }
    });
  });

  // 外观分组独立保存：每个分组标题旁的「保存」只提交自己那一组设置项
  document.querySelectorAll('#tab-settings .group-save').forEach(btn => {
    btn.addEventListener('click', async () => {
      const keys = String(btn.dataset.keys || '').split(',').filter(Boolean);
      if (!keys.length) return;
      const oldText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '保存中…';
      try {
        const payload = {};
        keys.forEach(k => {
          const v = collectSetting(k);
          if (v !== undefined) payload[k] = v;
        });
        await API.post(API_BASE + 'settings.php?action=save', payload);
        if (keys.indexOf('default_theme') >= 0 || keys.indexOf('theme_style') >= 0) {
          applyTheme({
            default_theme: document.getElementById('s_default_theme').value,
            theme_style: document.getElementById('s_theme_style').value,
          });
        }
        toast('已保存，部分设置需刷新主页生效', 'success');
        try { localStorage.setItem('sp_settings_updated', Date.now().toString()); } catch (e) {}
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = oldText;
      }
    });
  });
}

/* ================= 站点设置：二级导航分区切换 ================= */
function bindSettingsSubnav() {
  const nav = document.getElementById('settingsSubnav');
  if (!nav) return;
  // 分区卡片通过 form[data-section] 与导航 data-panel 对应，避免调整分区顺序后错位
  const sections = Array.from(document.querySelectorAll('#tab-settings .settings-section'));
  const tabs = Array.from(nav.querySelectorAll('.subtab'));

  function show(panel) {
    tabs.forEach(t => t.classList.toggle('active', t.dataset.panel === panel));
    sections.forEach(sec => {
      const form = sec.querySelector('form[data-section]');
      sec.hidden = !(form && form.dataset.section === panel);
    });
    try { localStorage.setItem('sp_settings_panel', panel); } catch (e) { /* 隐私模式忽略 */ }
  }

  tabs.forEach(t => t.addEventListener('click', () => show(t.dataset.panel)));

  let saved = null;
  try { saved = localStorage.getItem('sp_settings_panel'); } catch (e) { /* 忽略 */ }
  if (!saved || !tabs.some(t => t.dataset.panel === saved)) saved = 'basic';
  show(saved);
}

/* ================= 备份与恢复 ================= */
function bindBackup() {
  const exportBtn = document.getElementById('exportBackupBtn');
  const importBtn = document.getElementById('importBackupBtn');
  const resetBtn = document.getElementById('resetBackupBtn');
  const fileInput = document.getElementById('importBackupFile');
  if (!exportBtn || !importBtn || !fileInput) return;

  const exportFormatSel = document.getElementById('exportFormatSel');
  // 导出：直接下载（GET 带登录态 Cookie），可选 JSON 完整备份或 HTML 书签
  exportBtn.onclick = () => {
    const format = exportFormatSel ? exportFormatSel.value : 'json';
    exportBtn.disabled = true;
    setTimeout(() => { exportBtn.disabled = false; }, 2000);
    location.href = API_BASE + 'backup.php?action=export&format=' + encodeURIComponent(format) + '&t=' + Date.now();
  };

  // 导入：选文件 → 强确认 → 上传 → 成功后整页刷新
  importBtn.onclick = () => fileInput.click();

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (!/\.json$/i.test(file.name)) {
      toast('请选择 .json 备份文件（SolarPanel 备份或 Sun Panel 导出）', 'error');
      return;
    }
    if (!await uiConfirm('导入将【清空】当前全部分组、卡片、站点设置和图标 / 壁纸文件，然后用「' + file.name + '」恢复。\n用户账号不受影响。\n\n确定继续吗？', { danger: true })) return;
    if (!await uiConfirm('再次确认：此操作不可撤销，建议先点「导出配置」备份当前数据。现在开始导入吗？', { danger: true })) return;

    importBtn.disabled = true;
    const oldText = importBtn.textContent;
    importBtn.textContent = '导入中…';
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await API.postForm(API_BASE + 'backup.php?action=import', fd);
      let msg = '导入完成：' + res.groups + ' 个分组、' + res.items + ' 张卡片、' + res.settings + ' 项设置、' + res.files + ' 个文件，页面即将刷新';
      if (res.orphan_items) msg += '（跳过 ' + res.orphan_items + ' 张引用失效分组的卡片）';
      if (res.sunpanel) msg += '（已自动从 Sun Panel 备份转换）';
      toast(msg, 'success');
      setTimeout(() => location.reload(), 1200);
    } catch (err) {
      toast('导入失败：' + err.message, 'error');
    } finally {
      importBtn.disabled = false;
      importBtn.textContent = oldText;
    }
  });

  // 清空恢复初始状态
  if (resetBtn) {
    resetBtn.onclick = async () => {
      if (!await uiConfirm('此操作将【删除】全部分组、卡片、自定义站点设置和图标 / 壁纸文件，恢复到刚安装时的默认状态。\n用户账号不受影响。\n\n确定继续吗？', { danger: true })) return;
      if (!await uiConfirm('再次确认：此操作不可撤销，建议先点「导出配置」备份当前数据。现在开始恢复初始状态吗？', { danger: true })) return;
      resetBtn.disabled = true;
      const oldText = resetBtn.textContent;
      resetBtn.textContent = '恢复中…';
      try {
        const res = await API.post(API_BASE + 'backup.php?action=reset', {});
        const info = res || {};
        toast('已恢复初始状态：写入 ' + (info.settings || 0) + ' 项默认设置，清除 ' + (info.files_cleared || 0) + ' 个上传文件，页面即将刷新', 'success');
        setTimeout(() => location.reload(), 1200);
      } catch (err) {
        toast('恢复失败：' + err.message, 'error');
      } finally {
        resetBtn.disabled = false;
        resetBtn.textContent = oldText;
      }
    };
  }

  // ===== 自动备份 =====
  const autoToggle = document.getElementById('autoBackupToggle');
  const autoIntervalSel = document.getElementById('autoBackupIntervalSel');
  const manualBackupBtn = document.getElementById('manualBackupBtn');

  if (autoToggle) {
    autoToggle.addEventListener('change', async () => {
      try {
        await API.post(API_BASE + 'settings.php?action=save', { auto_backup_enabled: autoToggle.checked ? '1' : '0' });
        toast(autoToggle.checked ? '已开启自动备份' : '已关闭自动备份', 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  }
  if (autoIntervalSel) {
    autoIntervalSel.addEventListener('change', async () => {
      try {
        await API.post(API_BASE + 'settings.php?action=save', { auto_backup_interval: autoIntervalSel.value });
        toast('自动备份间隔已设为每 ' + autoIntervalSel.value + ' 天', 'success');
      } catch (e) {
        toast(e.message, 'error');
      }
    });
  }
  if (manualBackupBtn) {
    manualBackupBtn.onclick = async () => {
      manualBackupBtn.disabled = true;
      const oldText = manualBackupBtn.textContent;
      manualBackupBtn.textContent = '备份中…';
      try {
        const res = await API.post(API_BASE + 'backup.php?action=create', {});
        toast('已生成手动备份：' + res.name, 'success');
        await loadBackupList();
      } catch (e) {
        toast('备份失败：' + e.message, 'error');
      } finally {
        manualBackupBtn.disabled = false;
        manualBackupBtn.textContent = oldText;
      }
    };
  }

  if (state.role === 'admin') loadBackupList();
}

/** 回填审计日志保存时长（值来自 settings.php?action=list） */
function applyAuditSettings(s) {
  const sel = document.getElementById('auditRetentionSel');
  if (sel) sel.value = s.audit_retention_days || '7';
}

/** 回填自动备份开关与间隔（值来自 settings.php?action=list） */
function applyBackupSettings(s) {
  const toggle = document.getElementById('autoBackupToggle');
  const sel = document.getElementById('autoBackupIntervalSel');
  if (toggle) toggle.checked = (s.auto_backup_enabled ?? '0') === '1';
  if (sel) sel.value = s.auto_backup_interval || '3';
}

function fmtBackupSize(n) {
  if (!n) return '0 B';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

function renderBackupList(el, list, type) {
  el.innerHTML = '';
  if (!list || !list.length) {
    const empty = document.createElement('div');
    empty.className = 'backup-list-empty';
    empty.textContent = type === 'auto' ? '暂无自动备份' : '暂无手动备份';
    el.appendChild(empty);
    return;
  }
  list.forEach(item => {
    const row = document.createElement('div');
    row.className = 'backup-item';

    const meta = document.createElement('div');
    meta.className = 'backup-item-meta';
    const name = document.createElement('span');
    name.className = 'backup-item-name';
    name.textContent = item.name;
    const sub = document.createElement('span');
    sub.className = 'backup-item-sub';
    sub.textContent = (item.created || '') + ' · ' + fmtBackupSize(item.size);
    meta.appendChild(name);
    meta.appendChild(sub);

    const actions = document.createElement('div');
    actions.className = 'backup-item-actions';

    const dl = document.createElement('a');
    dl.className = 'btn btn-sm';
    dl.textContent = '下载';
    dl.href = API_BASE + 'backup.php?action=download&type=' + encodeURIComponent(type) + '&name=' + encodeURIComponent(item.name);

    const restore = document.createElement('button');
    restore.type = 'button';
    restore.className = 'btn btn-sm';
    restore.textContent = '恢复';
    restore.onclick = () => restoreBackup(type, item.name);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn btn-sm btn-danger';
    del.textContent = '删除';
    del.onclick = () => deleteBackup(type, item.name);

    actions.appendChild(dl);
    actions.appendChild(restore);
    actions.appendChild(del);
    row.appendChild(meta);
    row.appendChild(actions);
    el.appendChild(row);
  });
}

// loadClipStorageStats 备份页显示正文快照与整页截图的占用体积
async function loadClipStorageStats() {
  const hint = document.getElementById('clipStorageHint');
  if (!hint || state.role !== 'admin') return;
  try {
    const s = await API.get(API_BASE + 'backup.php?action=stats');
    hint.textContent =
      '正文快照 ' + (s.snapshot_count || 0) + ' 条（' + formatSize(s.snapshot_bytes) + '） · ' +
      '整页截图 ' + (s.screenshot_count || 0) + ' 张（' + formatSize(s.screenshot_bytes) + '） · ' +
      '合计 ' + formatSize(s.total_bytes);
  } catch (e) {
    hint.textContent = '占用统计失败：' + e.message;
  }
}

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(2) + ' MB';
}

async function loadBackupList() {
  const autoEl = document.getElementById('autoBackupList');
  const manualEl = document.getElementById('manualBackupList');
  if (!autoEl || !manualEl || state.role !== 'admin') return;
  try {
    const res = await API.get(API_BASE + 'backup.php?action=list');
    renderBackupList(autoEl, res.auto || [], 'auto');
    renderBackupList(manualEl, res.manual || [], 'manual');
    loadClipStorageStats();
  } catch (e) {
    autoEl.innerHTML = '';
    const err = document.createElement('div');
    err.className = 'backup-list-empty';
    err.textContent = '备份列表读取失败：' + e.message;
    autoEl.appendChild(err);
    manualEl.innerHTML = '';
  }
}

async function restoreBackup(type, name) {
  const label = type === 'auto' ? '自动备份' : '手动备份';
  if (!await uiConfirm('将用' + label + '「' + name + '」覆盖当前全部分组、卡片和站点设置（用户账号不受影响，图片文件保持不变）。\n\n确定继续吗？', { danger: true })) return;
  if (!await uiConfirm('再次确认：此操作不可撤销，当前配置将被覆盖。现在恢复吗？', { danger: true })) return;
  try {
    const res = await API.post(API_BASE + 'backup.php?action=restore', { type, name });
    toast('恢复完成：' + res.groups + ' 个分组、' + res.items + ' 张卡片、' + res.settings + ' 项设置，页面即将刷新', 'success');
    setTimeout(() => location.reload(), 1200);
  } catch (e) {
    toast('恢复失败：' + e.message, 'error');
  }
}

async function deleteBackup(type, name) {
  if (!await uiConfirm('确定删除备份「' + name + '」吗？删除后无法找回。', { danger: true })) return;
  try {
    await API.post(API_BASE + 'backup.php?action=delete', { type, name });
    toast('已删除备份：' + name, 'success');
    await loadBackupList();
  } catch (e) {
    toast('删除失败：' + e.message, 'error');
  }
}

/* ================= 主题化确认弹窗（替代浏览器原生 confirm：与主题风格同步 + 居中） ================= */
// 用法：await uiConfirm('文案') / await uiConfirm('文案', { title, okText, danger })
function uiConfirm(message, opts) {
  const m = document.getElementById('confirmModal');
  if (!m) return Promise.resolve(window.confirm(message)); // 弹窗缺失时兜底原生
  const o = opts || {};
  const t = document.getElementById('confirmTitle');
  const txt = document.getElementById('confirmText');
  const ok = document.getElementById('confirmOkBtn');
  const cancel = document.getElementById('confirmCancelBtn');
  const x = document.getElementById('confirmXBtn');
  t.textContent = o.title || '确认操作';
  txt.textContent = message;
  ok.textContent = o.okText || '确定';
  ok.className = 'btn ' + (o.danger ? 'btn-danger' : 'btn-primary');
  m.classList.add('show');
  return new Promise(resolve => {
    function done(v) {
      m.classList.remove('show');
      ok.onclick = cancel.onclick = x.onclick = null;
      m.removeEventListener('click', onBg);
      document.removeEventListener('keydown', onKey);
      resolve(v);
    }
    function onBg(e) { if (e.target === m) done(false); }
    function onKey(e) { if (e.key === 'Escape') done(false); }
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
    x.onclick = () => done(false);
    m.addEventListener('click', onBg);
    document.addEventListener('keydown', onKey);
  });
}

/* ================= 账号 & 用户管理 ================= */
async function loadUsers() {
  const tbody = document.getElementById('usersTbody');
  if (!tbody) return;
  if (state.role !== 'admin') return; // 仅管理员可管理用户
  try {
    const data = await API.get(API_BASE + 'user.php?action=list');
    tbody.innerHTML = '';
    (data.users || []).forEach(u => {
      const role = ROLE_LABEL[u.role] ? u.role : 'admin';
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + u.id + '</td>' +
        '<td>' + esc(u.username) + (u.id === data.current_id ? ' <span style="font-size:12px;color:var(--accent)">（当前）</span>' : '') + '</td>' +
        '<td style="color:var(--text-muted)">' + esc(u.name || '-') + '</td>' +
        '<td><span class="role-badge role-' + role + '">' + ROLE_LABEL[role] + '</span></td>' +
        '<td><div class="actions">' +
        '<button class="btn btn-sm" data-act="pwd">重置密码</button>' +
        '<button class="btn btn-sm" data-act="role" ' + (u.id === data.current_id ? 'disabled title="不能修改当前登录账号的权限组"' : '') + '>权限</button>' +
        '<button class="btn btn-sm btn-danger" data-act="del" ' + (u.id === data.current_id ? 'disabled title="不能删除当前登录账号"' : '') + '>删除</button>' +
        '</div></td>';
      tr.querySelectorAll('[data-act]').forEach(btn => {
        btn.onclick = () => userAction(btn.dataset.act, u);
      });
      tbody.appendChild(tr);
    });
  } catch (e) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text-muted)">用户列表加载失败：' + esc(e.message) + '</td></tr>';
  }
}

async function userAction(act, u) {
  if (act === 'pwd') {
    document.getElementById('userPwdTitle').textContent = '重置密码 - ' + u.username;
    document.getElementById('up_id').value = u.id;
    document.getElementById('up_password').value = '';
    document.getElementById('userPwdModal').classList.add('show');
    return;
  }
  if (act === 'role') {
    document.getElementById('userRoleTitle').textContent = '权限分配 - ' + (u.name || u.username);
    document.getElementById('ur_id').value = u.id;
    document.getElementById('ur_role').value = ROLE_LABEL[u.role] ? u.role : 'admin';
    document.getElementById('userRoleModal').classList.add('show');
    return;
  }
  if (act === 'del') {
    if (!await uiConfirm('确定删除用户「' + (u.name || u.username) + '」？', { danger: true })) return;
    API.post(API_BASE + 'user.php?action=delete', { id: u.id })
      .then(() => { toast('已删除', 'success'); loadUsers(); })
      .catch(e => toast(e.message, 'error'));
  }
}

function bindAccount() {
  document.getElementById('saveNameBtn').onclick = async () => {
    try {
      const res = await API.post(API_BASE + 'user.php?action=update', {
        name: document.getElementById('accName').value.trim(),
      });
      document.getElementById('whoami').textContent = res.name || '';
      toast('已保存', 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  document.getElementById('pwdForm').addEventListener('submit', async e => {
    e.preventDefault();
    const oldPwd = document.getElementById('oldPwd').value;
    const newPwd = document.getElementById('newPwd').value;
    const newPwd2 = document.getElementById('newPwd2').value;
    if (newPwd !== newPwd2) {
      toast('两次输入的新密码不一致', 'error');
      return;
    }
    const btn = document.getElementById('savePwdBtn');
    btn.disabled = true;
    try {
      await API.post(API_BASE + 'user.php?action=change_password', {
        old_password: oldPwd,
        new_password: newPwd,
      });
      toast('密码已修改', 'success');
      document.getElementById('oldPwd').value = '';
      document.getElementById('newPwd').value = '';
      document.getElementById('newPwd2').value = '';
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // 新增用户（可指定权限组）
  document.getElementById('userAddForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = document.getElementById('userAddBtn');
    btn.disabled = true;
    try {
      await API.post(API_BASE + 'user.php?action=create', {
        username: document.getElementById('u_username').value.trim(),
        name: document.getElementById('u_name').value.trim(),
        password: document.getElementById('u_password').value,
        role: document.getElementById('u_role').value,
      });
      toast('用户已创建', 'success');
      document.getElementById('u_username').value = '';
      document.getElementById('u_name').value = '';
      document.getElementById('u_password').value = '';
      loadUsers();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // 修改指定用户权限组
  document.getElementById('userRoleForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = document.getElementById('userRoleSaveBtn');
    btn.disabled = true;
    try {
      await API.post(API_BASE + 'user.php?action=set_role', {
        id: Number(document.getElementById('ur_id').value) || 0,
        role: document.getElementById('ur_role').value,
      });
      document.getElementById('userRoleModal').classList.remove('show');
      toast('权限已更新', 'success');
      loadUsers();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // 重置指定用户密码
  document.getElementById('userPwdForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = document.getElementById('userPwdSaveBtn');
    btn.disabled = true;
    try {
      await API.post(API_BASE + 'user.php?action=set_password', {
        id: Number(document.getElementById('up_id').value) || 0,
        new_password: document.getElementById('up_password').value,
      });
      document.getElementById('userPwdModal').classList.remove('show');
      toast('密码已重置', 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  loadUsers();
}

/* ================= 审计日志 tab ================= */
const AUDIT_PAGE_SIZE = 20; // 审计日志每页条数

function bindAudit() {
  if (state.role !== 'admin') return;
  const tbody = document.getElementById('auditTbody');
  if (!tbody) return;
  document.getElementById('auditRefreshBtn')?.addEventListener('click', () => {
    state.auditPage = 1;
    loadAudit();
  });
  document.getElementById('auditFilterType')?.addEventListener('change', () => {
    state.auditPage = 1;
    loadAudit();
  });
  document.getElementById('auditClearBtn')?.addEventListener('click', async () => {
    const filter = document.getElementById('auditFilterType')?.value || '';
    const scope = filter ? '当前筛选类型' : '全部';
    if (!await uiConfirm('确定清空' + scope + '审计日志？此操作不可撤销', { danger: true })) return;
    try {
      await API.post(API_BASE + 'audit.php?action=clear' + (filter ? '&filter=' + encodeURIComponent(filter) : ''));
      toast('已清空' + scope + '审计日志', 'success');
      state.auditPage = 1;
      loadAudit();
    } catch (e) { toast(e.message, 'error'); }
  });
  // 保存时长：7/15/30/60/90 天，后端每小时按此清理最旧日志
  document.getElementById('auditRetentionSel')?.addEventListener('change', async e => {
    const days = e.target.value;
    try {
      await API.post(API_BASE + 'settings.php?action=save', { audit_retention_days: days });
      toast('审计日志保存时长已设为 ' + days + ' 天', 'success');
      state.auditPage = 1;
      loadAudit();
    } catch (err) { toast(err.message, 'error'); }
  });
  // tab 切换到 audit 时自动加载
  document.querySelectorAll('.admin-tabs .tab').forEach(t => {
    if (t.dataset.tab === 'audit') t.addEventListener('click', () => {
      state.auditPage = 1;
      loadAudit();
    });
  });
  // 分页按钮（事件委托）
  document.getElementById('auditPager')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-audit-page]');
    if (!btn || btn.disabled) return;
    const pages = Math.max(1, Math.ceil(state.auditTotal / AUDIT_PAGE_SIZE));
    if (btn.dataset.auditPage === 'prev' && state.auditPage > 1) state.auditPage--;
    else if (btn.dataset.auditPage === 'next' && state.auditPage < pages) state.auditPage++;
    else return;
    loadAudit();
  });
}

async function loadAudit() {
  const tbody = document.getElementById('auditTbody');
  if (!tbody) return;
  const filter = document.getElementById('auditFilterType')?.value || '';
  tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:20px">加载中…</td></tr>';
  try {
    const url = API_BASE + 'audit.php?action=list&page=' + state.auditPage +
      '&pagesize=' + AUDIT_PAGE_SIZE + (filter ? '&filter=' + encodeURIComponent(filter) : '');
    const data = await API.get(url);
    state.auditTotal = data.total || 0;
    const pages = Math.max(1, Math.ceil(state.auditTotal / AUDIT_PAGE_SIZE));
    if (state.auditPage > pages) {
      state.auditPage = pages;
      return loadAudit();
    }
    const list = data.list || [];
    tbody.innerHTML = list.length === 0
      ? '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:30px">暂无日志</td></tr>'
      : list.map(r => {
          const typeTag = r.action.startsWith('auth') ? '登录'
            : (r.action.startsWith('2fa') ? '2FA'
            : (r.action.startsWith('guest') ? '访客'
            : (r.action.startsWith('item') || r.action.startsWith('group') ? '操作' : '系统')));
          const typeColor = r.action.startsWith('auth') ? 'var(--blue)'
            : (r.action === 'audit.clear' ? 'var(--danger)' : 'var(--text-muted)');
          const resultTag = r.result === 'success'
            ? '<span style="color:#2fa85a">成功</span>'
            : '<span style="color:var(--danger)">失败</span>';
          return `<tr>
            <td style="white-space:nowrap">${(r.created_at || '').replace('T', ' ').slice(0, 19)}</td>
            <td><span style="background:${typeColor}22;color:${typeColor};padding:2px 8px;border-radius:4px;font-size:12px">${typeTag}</span></td>
            <td>${esc(r.actor || '')}</td>
            <td style="font-family:monospace;font-size:12px">${esc(r.action)}</td>
            <td>${esc(r.target || '')}</td>
            <td>${resultTag}</td>
            <td style="font-family:monospace;font-size:12px">${esc(r.ip || '')}</td>
            <td title="${esc(r.region || '')}">${esc(r.region || '—')}</td>
          </tr>`;
        }).join('');
    // 分页
    const pager = document.getElementById('auditPager');
    if (pager) {
      pager.hidden = false;
      pager.innerHTML = '<div class="pager-nav">' +
        '<button class="pager-btn" type="button" data-audit-page="prev"' + (state.auditPage <= 1 ? ' disabled' : '') + '>‹ 上一页</button>' +
        '<span class="pager-info">第 ' + state.auditPage + ' / ' + pages + ' 页 · 共 ' + state.auditTotal + ' 条</span>' +
        '<button class="pager-btn" type="button" data-audit-page="next"' + (state.auditPage >= pages ? ' disabled' : '') + '>下一页 ›</button>' +
        '</div>';
    }
  } catch (e) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--danger);padding:20px">' + esc(e.message) + '</td></tr>';
  }
}

/* ================= 自定义 RSS 源 ================= */
function bindFeeds() {
  const tbody = document.getElementById('feedsTbody');
  if (!tbody) return;
  loadFeeds();
  document.getElementById('addFeedBtn')?.addEventListener('click', async () => {
    const title = document.getElementById('feedTitle').value.trim();
    const url = document.getElementById('feedURL').value.trim();
    if (!title) { toast('请填写标题', 'error'); return; }
    if (!/^https?:\/\//i.test(url)) { toast('URL 必须以 http:// 或 https:// 开头', 'error'); return; }
    try {
      await API.post(API_BASE + 'feeds.php?action=save', { title, url, sort: 0, enabled: 1 });
      document.getElementById('feedTitle').value = '';
      document.getElementById('feedURL').value = '';
      toast('已添加', 'success');
      loadFeeds();
    } catch (e) { toast(e.message, 'error'); }
  });
}
async function loadFeeds() {
  const tbody = document.getElementById('feedsTbody');
  tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:14px">加载中…</td></tr>';
  try {
    const feeds = await API.get(API_BASE + 'feeds.php?action=list');
    tbody.innerHTML = feeds.length === 0
      ? '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:20px">尚无自定义 RSS 源，在上方添加</td></tr>'
      : feeds.map(f => `
          <tr>
            <td>${f.id}</td>
            <td>${esc(f.title)}</td>
            <td style="font-family:monospace;font-size:12px;word-break:break-all">${esc(f.url)}</td>
            <td><input type="checkbox" ${f.enabled ? 'checked' : ''} data-feed-id="${f.id}" class="feed-toggle"></td>
            <td>${f.sort ?? 0}</td>
            <td>
              <button class="btn btn-sm" data-feed-del="${f.id}">删除</button>
            </td>
          </tr>
        `).join('');
    // 事件委托
    tbody.querySelectorAll('.feed-toggle').forEach(cb => cb.addEventListener('change', async () => {
      const id = cb.dataset.feedId;
      try {
        await API.post(API_BASE + 'feeds.php?action=toggle', { id });
        toast('状态已切换', 'success');
      } catch (e) { toast(e.message, 'error'); cb.checked = !cb.checked; }
    }));
    tbody.querySelectorAll('[data-feed-del]').forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.dataset.feedDel;
      if (!await uiConfirm('确定删除该 RSS 源？', { danger: true })) return;
      try { await API.post(API_BASE + 'feeds.php?action=delete', { id }); toast('已删除', 'success'); loadFeeds(); }
      catch (e) { toast(e.message, 'error'); }
    }));
  } catch (e) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--danger);padding:20px">' + esc(e.message) + '</td></tr>';
  }
}

/* ================= 书签导入 ================= */
function bindImportBookmarks() {
  const openBtn = document.getElementById('openBookmarksBtn');
  const fileInput = document.getElementById('bookmarksFile');
  const preview = document.getElementById('bookmarksPreview');
  const applyBtn = document.getElementById('applyBookmarksBtn');
  const modeSel = document.getElementById('bookmarksMode');
  if (!openBtn) return;

  openBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    if (!f) { preview.textContent = ''; applyBtn.hidden = true; return; }
    preview.textContent = `解析 ${f.name}…`;
    applyBtn.hidden = true;
    const form = new FormData();
    form.append('file', f);
    try {
      const data = await API.postForm(API_BASE + 'import.php?action=bookmarks', form);
      preview.textContent = `✅ ${data.total} 条 / ${data.groups.length} 个分组 可导入`;
      applyBtn.hidden = false;
      applyBtn.onclick = async () => {
        const mode = modeSel ? modeSel.value : 'merge';
        const tip = mode === 'overwrite'
          ? `覆盖导入会先删除现有的全部分组和卡片，再导入 ${data.total} 条链接，是否继续？`
          : `将增量导入 ${data.groups.length} 个分组、${data.total} 张卡片，已有链接不会重复，是否继续？`;
        if (!await uiConfirm(tip, { danger: mode === 'overwrite' })) return;
        applyBtn.disabled = true;
        try {
          // 后端不缓存解析结果，确认后重新上传同一文件执行写入
          const form2 = new FormData();
          form2.append('file', f);
          form2.append('mode', mode);
          const r = await API.postForm(API_BASE + 'import.php?action=import', form2);
          const prefix = r.mode === 'overwrite' ? '覆盖导入完成' : '导入完成';
          toast(`${prefix}：新增 ${r.imported} 张，跳过重复 ${r.skipped} 张，新建 ${r.groups_created} 个分组`, 'success');
          preview.textContent = `✅ 已导入 ${r.imported} 张卡片到 ${data.groups.length} 个分组`;
          applyBtn.hidden = true;
          fileInput.value = '';
        } catch (e) {
          toast(e.message, 'error');
        } finally {
          applyBtn.disabled = false;
        }
      };
    } catch (e) {
      preview.textContent = '❌ 解析失败：' + e.message;
    }
  });
}

/* ================= 两步验证 (2FA) ================= */
function bindTwoFA() {
  const status = document.getElementById('twofaStatus');
  const setupBtn = document.getElementById('twofaSetupBtn');
  const enableBtn = document.getElementById('twofaEnableBtn');
  const disableBtn = document.getElementById('twofaDisableBtn');
  const cancelBtn = document.getElementById('twofaCancelBtn');
  const setupBox = document.getElementById('twofaSetup');
  const qr = document.getElementById('twofaQR');
  const secretEl = document.getElementById('twofaSecret');

  if (!status) return;
  refresh2FAStatus();

  setupBtn?.addEventListener('click', async () => {
    try {
      const data = await API.post(API_BASE + 'auth.php?action=2fa_setup');
      // 用 qrcode-generator 库渲染真正的二维码 + 显示 secret
      if (typeof qrcode === 'function') {
        const qrg = qrcode(0, 'M');
        qrg.addData(data.url);
        qrg.make();
        qr.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:10px">${qrg.createImgTag(4, 4)}</div>`;
        // 修正 img 样式：白底圆角 + 适当尺寸
        const img = qr.querySelector('img');
        if (img) {
          img.style.background = '#fff';
          img.style.padding = '6px';
          img.style.borderRadius = '12px';
          img.style.width = '200px';
          img.style.height = '200px';
          img.style.display = 'block';
        }
      } else {
        // 降级：无 QR 库时显示纯文本 URL
        qr.innerHTML = `<div style="background:rgba(255,255,255,0.08);padding:16px;border-radius:12px;font-family:monospace;font-size:13px;max-width:320px;word-break:break-all">${esc(data.url)}</div>`;
      }
      secretEl.textContent = data.secret;
      setupBox.hidden = false;
      setupBtn.style.display = 'none';
    } catch (e) { toast(e.message, 'error'); }
  });
  cancelBtn?.addEventListener('click', () => { setupBox.hidden = true; setupBtn.style.display = 'inline-block'; });

  enableBtn?.addEventListener('click', async () => {
    const code = document.getElementById('twofaCode').value.trim();
    if (!code) { toast('请输入 6 位动态码', 'error'); return; }
    const secret = secretEl.textContent;
    try {
      await API.post(API_BASE + 'auth.php?action=2fa_enable', { secret, code });
      toast('2FA 已开启', 'success');
      setupBox.hidden = true;
      refresh2FAStatus();
    } catch (e) { toast(e.message, 'error'); }
  });

  disableBtn?.addEventListener('click', async () => {
    const pwd = prompt('请输入当前登录密码以确认关闭 2FA：');
    if (!pwd) return;
    const code = prompt('请输入 6 位动态码：');
    if (!code) return;
    try {
      await API.post(API_BASE + 'auth.php?action=2fa_disable', { password: pwd, code });
      toast('2FA 已关闭', 'success');
      refresh2FAStatus();
    } catch (e) { toast(e.message, 'error'); }
  });
}
async function refresh2FAStatus() {
  try {
    const u = await API.get(API_BASE + 'auth.php?action=me');
    const enabled = u.has_2fa;
    document.getElementById('twofaStatus').textContent = `状态：${enabled ? '✅ 已开启' : '未开启'}`;
    const setupBtn = document.getElementById('twofaSetupBtn');
    const disableBtn = document.getElementById('twofaDisableBtn');
    if (enabled) {
      setupBtn.style.display = 'none';
      disableBtn.style.display = 'inline-block';
    } else {
      setupBtn.style.display = 'inline-block';
      disableBtn.style.display = 'none';
    }
    // 受信任设备卡片：仅 2FA 开启时显示
    const tc = document.getElementById('trustedDevicesCard');
    if (enabled) {
      tc.hidden = false;
      loadTrustedDevices();
    } else {
      tc.hidden = true;
    }
  } catch (e) { /* ignore */ }
}

/* ================= 受信任设备 ================= */
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
async function loadTrustedDevices() {
  const body = document.getElementById('trustedDevicesBody');
  if (!body) return;
  try {
    const list = await API.get(API_BASE + 'auth.php?action=list_trusted_devices');
    if (!Array.isArray(list) || list.length === 0) {
      body.innerHTML = '<div class="form-hint">暂无，2FA 登录时勾选「信任此设备」即可加入（每账号最多 10 台，30 天自动过期）</div>';
      return;
    }
    const rows = list.map(d => `
      <div class="td-row${d.is_current ? ' td-current' : ''}">
        <div class="td-main">
          <span class="td-name">${escapeHtml(d.device_name)}${d.is_current ? ' <span class="td-tag">当前设备</span>' : ''}</span>
          <span class="td-sub">${escapeHtml(d.ip_snippet)} · 上次 ${d.last_used_at || '—'} · 到期 ${d.expires_at}</span>
        </div>
        <button class="btn btn-danger td-revoke" data-id="${d.id}" type="button">撤销信任</button>
      </div>
    `).join('');
    body.innerHTML = `<div class="td-list">${rows}</div>
      <div style="margin-top:12px;text-align:right">
        <button class="btn btn-danger" type="button" id="revokeAllTrusted">⚠️ 一键清除所有受信任设备</button>
      </div>`;
    // 绑定
    body.querySelectorAll('.td-revoke').forEach(btn => btn.addEventListener('click', async () => {
      if (!await uiConfirm('确认撤销此设备的信任？该设备下次 2FA 登录时必须重新输入动态码。', { danger: true })) return;
      API.post(API_BASE + 'auth.php?action=delete_trusted_device', { id: Number(btn.dataset.id) }).then(() => {
        toast('已撤销', 'success'); loadTrustedDevices();
      }).catch(e => toast(e.message, 'error'));
    }));
    const ra = document.getElementById('revokeAllTrusted');
    if (ra) ra.addEventListener('click', async () => {
      if (!await uiConfirm('确认清除所有受信任设备？所有设备下次登录都必须输入 2FA 动态码。')) return;
      API.post(API_BASE + 'auth.php?action=revoke_all_trusted_devices').then(() => {
        toast('已清除全部受信任设备', 'success'); loadTrustedDevices();
      }).catch(e => toast(e.message, 'error'));
    });
  } catch (e) {
    body.innerHTML = `<div style="color:var(--danger);font-size:13px">加载失败：${escapeHtml(e.message)}</div>`;
  }
}

/* ================= 每日壁纸源下拉 ================= */
function bindDailyWallpaper() {
  // 每日壁纸源 select：change 事件给用户即时提示；实际保存走 settings.php form
  const sel = document.getElementById('s_wallpaper_source');
  if (!sel) return;
  sel.addEventListener('change', () => {
    if (sel.value) {
      toast('已选择：' + sel.options[sel.selectedIndex].text + '，刷新主页后生效', 'info');
    }
  });
  const previewBtn = document.getElementById('dailyPreviewBtn');
  if (previewBtn) previewBtn.onclick = openDailyWpModal;
  const disableBtn = document.getElementById('dailyWpDisable');
  if (disableBtn) {
    disableBtn.onclick = () => {
      sel.value = '';
      document.getElementById('dailyWpModal')?.classList.remove('show');
      toast('已关闭每日壁纸，记得点击分区「保存」生效', 'info');
    };
  }
}

const DAILY_WP_SOURCES = [
  { id: 'bing_cn', name: '🇨🇳 Bing 中文', desc: '每日必应壁纸（zh-CN）' },
  { id: 'picsum', name: '📷 Lorem Picsum', desc: '随机精选风景' },
];

/** 每日壁纸源预览弹窗：每个源随机 10 张缩略图，点选后才下载生效 */
function openDailyWpModal() {
  const modal = document.getElementById('dailyWpModal');
  const wrap = document.getElementById('dailyWpGrid');
  if (!modal || !wrap) return;

  wrap.innerHTML = DAILY_WP_SOURCES.map(s => (
    '<section class="dwp-section" id="dwpSec_' + s.id + '" data-source="' + s.id + '">' +
      '<div class="dwp-head">' +
        '<b>' + s.name + '</b>' +
        '<span class="dwp-state" id="dwpState_' + s.id + '" hidden>已固定</span>' +
        '<span class="dwp-actions">' +
          '<button class="btn btn-sm" type="button" data-dwp-refresh="' + s.id + '">🔄 换一批</button>' +
          '<button class="btn btn-sm" type="button" data-dwp-unpin="' + s.id + '" hidden>↩️ 恢复每日自动</button>' +
        '</span>' +
      '</div>' +
      '<div class="dwp-grid" id="dwpGrid_' + s.id + '"><div class="dwp-loading">加载预览…</div></div>' +
    '</section>'
  )).join('');

  wrap.querySelectorAll('[data-dwp-refresh]').forEach(btn => {
    btn.onclick = () => loadDailyPreviews(btn.dataset.dwpRefresh);
  });
  wrap.querySelectorAll('[data-dwp-unpin]').forEach(btn => {
    btn.onclick = () => unpinDailyWallpaper(btn.dataset.dwpUnpin);
  });

  modal.classList.add('show');
  DAILY_WP_SOURCES.forEach(s => loadDailyPreviews(s.id));
}

/** 拉取某源随机 10 张远程缩略图（服务端只取元数据，不下载原图） */
async function loadDailyPreviews(source) {
  const grid = document.getElementById('dwpGrid_' + source);
  if (!grid) return;
  grid.innerHTML = '<div class="dwp-loading">加载预览…</div>';
  try {
    const r = await API.get(API_BASE + 'wallpaper.php?action=preview&source=' + encodeURIComponent(source) +
      '&n=10&_=' + Date.now());
    const list = (r && r.list) || [];
    const stateEl = document.getElementById('dwpState_' + source);
    const unpinBtn = document.querySelector('[data-dwp-unpin="' + source + '"]');
    const pinned = !!(r && r.pinned);
    if (stateEl) { stateEl.hidden = !pinned; }
    if (unpinBtn) { unpinBtn.hidden = !pinned; }

    if (list.length === 0) {
      grid.innerHTML = '<div class="dwp-loading">暂无预览</div>';
      return;
    }
    grid.innerHTML = '';
    list.forEach(it => {
      const card = document.createElement('div');
      card.className = 'dwp-thumb';
      card.title = it.title || '';
      const img = document.createElement('img');
      img.src = it.thumb;
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      const tip = document.createElement('span');
      tip.className = 'dwp-tip';
      tip.textContent = it.title || '';
      card.appendChild(img);
      card.appendChild(tip);
      card.onclick = () => pinDailyWallpaper(source, it, card);
      grid.appendChild(card);
    });
  } catch (e) {
    grid.innerHTML = '<div class="dwp-loading">预览失败：' + esc(e.message) + '</div>';
  }
}

/** 点选预览图：此时才下载原图并固定为该源壁纸，同时立即保存源设置 */
async function pinDailyWallpaper(source, item, card) {
  card.classList.add('loading');
  try {
    await API.post(API_BASE + 'wallpaper.php?action=pin', {
      source,
      url: item.full,
      title: item.title || '',
      copyright: item.copyright || '',
    });
    let applied = true;
    try {
      await API.post(API_BASE + 'settings.php?action=save', { wallpaper_source: source });
    } catch (e) {
      applied = false; // 编辑者账号无权改设置，但固定图已生效
    }
    const sel = document.getElementById('s_wallpaper_source');
    if (sel && applied) sel.value = source;
    document.getElementById('dailyWpModal')?.classList.remove('show');
    toast(applied ? '已设为壁纸，刷新主页即可看到' : '图片已固定，但当前账号无权修改壁纸源设置', applied ? 'success' : 'info');
  } catch (e) {
    card.classList.remove('loading');
    toast(e.message, 'error');
  }
}

/** 取消固定，恢复每日自动抓取 */
async function unpinDailyWallpaper(source) {
  try {
    await API.post(API_BASE + 'wallpaper.php?action=unpin', { source });
    toast('已恢复每日自动壁纸', 'success');
    loadDailyPreviews(source);
  } catch (e) {
    toast(e.message, 'error');
  }
}

/* ================= 剪藏与接入 ================= */
function bindClip() {
  const copyServer = document.getElementById('copyServerAddrBtn');
  if (!copyServer) return;

  copyServer.addEventListener('click', () => copyClipText(location.origin, copyServer));
  document.getElementById('copyTokenBtn').addEventListener('click', () =>
    copyClipText(document.getElementById('tokenValueText').value, document.getElementById('copyTokenBtn')));
  document.getElementById('copyBookmarkletBtn').addEventListener('click', () =>
    copyClipText(document.getElementById('bookmarkletCode').value, document.getElementById('copyBookmarkletBtn')));
  document.getElementById('saveClipSettingsBtn').addEventListener('click', saveClipSettings);
  document.getElementById('createTokenBtn').addEventListener('click', createClipToken);
  // AI 供应商切换：仅「外部 API」时展开接口地址/Key/模型，避免本地规则时显示无关输入框
  document.getElementById('s_clip_ai_provider').addEventListener('change', syncClipAiFields);

  // 正文快照检索
  document.getElementById('clipSearchBtn').addEventListener('click', runClipSearch);
  document.getElementById('clipSearchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runClipSearch();
    }
  });

  document.getElementById('tokensTbody').addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('button[data-copy-token]');
    if (copyBtn) {
      copyClipText(copyBtn.dataset.copyToken, copyBtn);
      return;
    }
    const btn = e.target.closest('button[data-revoke]');
    if (!btn) return;
    const id = parseInt(btn.dataset.revoke, 10);
    const ok = await uiConfirm('删除后该 Token 立即失效且不可恢复，扩展与快捷指令需要重新配置。确定删除？', { danger: true, okText: '删除' });
    if (!ok) return;
    btn.disabled = true;
    try {
      await API.request('/api/v1/tokens', { method: 'DELETE', data: { id } });
      toast('Token 已删除', 'success');
      loadClipTokens();
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
    }
  });

  // 书签小工具只做顶层跳转，避免页面 CSP / CORS 拦截
  document.getElementById('bookmarkletCode').value =
    "javascript:(function(){var u=location.origin+'/clip?url='+encodeURIComponent(location.href)+'&title='+encodeURIComponent(document.title);window.open(u,'_blank');})();";
}

async function loadClipPage() {
  document.getElementById('clipServerAddrText').value = location.origin;
  buildClipGroupOptions();
  try {
    const s = await API.get(API_BASE + 'settings.php?action=list');
    document.getElementById('s_clip_enabled').checked = (s.clip_enabled || '1') !== '0';
    const g = document.getElementById('s_clip_default_group');
    g.value = s.clip_default_group || '0';
    if (g.value !== (s.clip_default_group || '0')) g.value = '0';
    document.getElementById('s_clip_default_capture').value =
      (s.clip_default_capture === 'snapshot') ? 'snapshot' : 'card';
    document.getElementById('s_clip_ai_enabled').checked = (s.clip_ai_enabled || '1') !== '0';
    document.getElementById('s_clip_ai_provider').value = s.clip_ai_provider === 'api' ? 'api' : 'local';
    document.getElementById('s_clip_ai_base_url').value = s.clip_ai_base_url || '';
    document.getElementById('s_clip_ai_api_key').value = s.clip_ai_api_key || '';
    document.getElementById('s_clip_ai_model').value = s.clip_ai_model || '';
    document.getElementById('s_clip_image_domains').value = s.clip_image_domains || '';
    syncClipAiFields();
  } catch (_) {
    /* 编辑者无站点设置读取权限时保持默认展示 */
  }
  loadClipTokens();
}

/** AI 供应商为「外部 API」时才展开接口配置，本地规则时不显示无关输入框 */
function syncClipAiFields() {
  const sel = document.getElementById('s_clip_ai_provider');
  const box = document.getElementById('clipAiApiFields');
  if (!sel || !box) return;
  box.hidden = sel.value !== 'api';
}

function buildClipGroupOptions() {
  const sel = document.getElementById('s_clip_default_group');
  sel.innerHTML = '<option value="0">自动（剪藏收纳箱）</option>';
  const groups = state.groups || [];
  groups.filter(g => !g.parent_id).forEach(top => {
    const opt = document.createElement('option');
    opt.value = String(top.id);
    opt.textContent = top.title;
    sel.appendChild(opt);
    groups.filter(c => c.parent_id === top.id).forEach(child => {
      const copt = document.createElement('option');
      copt.value = String(child.id);
      copt.textContent = '　└ ' + child.title;
      sel.appendChild(copt);
    });
  });
}

async function saveClipSettings() {
  if (state.role !== 'admin') {
    toast('仅管理员可以修改剪藏设置', 'error');
    return;
  }
  const btn = document.getElementById('saveClipSettingsBtn');
  btn.disabled = true;
  btn.textContent = '保存中…';
  try {
    await API.post(API_BASE + 'settings.php?action=save', {
      clip_enabled: collectSetting('clip_enabled'),
      clip_default_group: collectSetting('clip_default_group'),
      clip_default_capture: collectSetting('clip_default_capture'),
      clip_ai_enabled: collectSetting('clip_ai_enabled'),
      clip_ai_provider: collectSetting('clip_ai_provider'),
      clip_ai_base_url: collectSetting('clip_ai_base_url'),
      clip_ai_api_key: collectSetting('clip_ai_api_key'),
      clip_ai_model: collectSetting('clip_ai_model'),
      clip_image_domains: collectSetting('clip_image_domains'),
    });
    toast('剪藏设置已保存', 'success');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '保存设置';
  }
}

// 正文快照检索：结果渲染到后台表格，标题进入阅读页
async function runClipSearch() {
  const q = document.getElementById('clipSearchInput').value.trim();
  const wrap = document.getElementById('clipSearchWrap');
  if (!q) {
    wrap.hidden = true;
    return;
  }
  const btn = document.getElementById('clipSearchBtn');
  btn.disabled = true;
  btn.textContent = '检索中…';
  try {
    const list = await API.get('/api/v1/clips/search?q=' + encodeURIComponent(q) + '&limit=50');
    renderClipSearch(list || []);
  } catch (e) {
    toast(e.message || '检索失败', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '检索';
  }
}

function renderClipSearch(list) {
  const wrap = document.getElementById('clipSearchWrap');
  const tbody = document.getElementById('clipSearchTbody');
  const empty = document.getElementById('clipSearchEmpty');
  wrap.hidden = false;
  tbody.innerHTML = '';
  empty.hidden = list.length > 0;

  list.forEach((hit) => {
    const tr = document.createElement('tr');

    const tdTitle = document.createElement('td');
    const link = document.createElement('a');
    link.href = '/read/' + parseInt(hit.id, 10);
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = hit.title || hit.url || '未命名剪藏';
    tdTitle.appendChild(link);
    if (hit.snippet) {
      const tip = document.createElement('div');
      tip.className = 'form-hint';
      tip.style.marginTop = '2px';
      tip.textContent = hit.snippet;
      tdTitle.appendChild(tip);
    }
    if (Array.isArray(hit.tags) && hit.tags.length) {
      const tagLine = document.createElement('div');
      tagLine.className = 'form-hint';
      tagLine.style.marginTop = '2px';
      tagLine.textContent = hit.tags.map(t => '#' + t).join(' ');
      tdTitle.appendChild(tagLine);
    }
    tr.appendChild(tdTitle);

    const tdGroup = document.createElement('td');
    tdGroup.textContent = hit.group || '—';
    tr.appendChild(tdGroup);

    const tdWords = document.createElement('td');
    tdWords.textContent = hit.word_count ? hit.word_count + ' 字' : '—';
    tr.appendChild(tdWords);

    const tdTime = document.createElement('td');
    tdTime.textContent = hit.fetched_at || '—';
    tr.appendChild(tdTime);

    const tdOp = document.createElement('td');
    const read = document.createElement('a');
    read.href = '/read/' + parseInt(hit.id, 10);
    read.target = '_blank';
    read.rel = 'noopener';
    read.textContent = '阅读';
    tdOp.appendChild(read);
    tr.appendChild(tdOp);

    tbody.appendChild(tr);
  });
}

async function createClipToken() {
  const input = document.getElementById('tokenNameInput');
  const name = input.value.trim();
  if (!name) {
    toast('请先填写令牌名称', 'error');
    input.focus();
    return;
  }
  const btn = document.getElementById('createTokenBtn');
  btn.disabled = true;
  btn.textContent = '生成中…';
  try {
    const res = await API.post('/api/v1/tokens', {
      name,
      scopes: ['clip:write', 'groups:read'],
      expires_days: parseInt(document.getElementById('tokenExpiresSel').value, 10) || 0,
    });
    document.getElementById('tokenValueText').value = res.token;
    document.getElementById('tokenRevealBox').style.display = 'block';
    input.value = '';
    loadClipTokens();
    toast('Token 已生成，列表中可随时复制', 'success');
  } catch (e) {
    toast(e.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '生成 Token';
  }
}

async function loadClipTokens() {
  const tbody = document.getElementById('tokensTbody');
  const hint = document.getElementById('tokensEmptyHint');
  try {
    const list = await API.get('/api/v1/tokens');
    tbody.innerHTML = '';
    (list || []).forEach(t => {
      const stateInfo = clipTokenState(t);
      const tokenCell = t.token
        ? '<code class="token-text" title="' + esc(t.token) + '">' + esc(t.token) + '</code>' +
          '<button class="btn btn-sm" type="button" data-copy-token="' + esc(t.token) + '">复制</button>'
        : '<span class="form-hint" style="margin:0">旧令牌未保存明文，建议重新生成</span>';
      const tr = document.createElement('tr');
      tr.innerHTML = '<td>' + esc(t.name) + '</td>' +
        '<td>' + esc(t.owner || '') + '</td>' +
        '<td>' + esc(t.scopes || '') + '</td>' +
        '<td>' + (t.expires_at ? esc(t.expires_at.slice(0, 10)) : '永久') + '</td>' +
        '<td>' + (t.last_used_at ? esc(t.last_used_at.slice(0, 16)) : '从未') + '</td>' +
        '<td class="token-cell">' + tokenCell + '</td>' +
        '<td><span class="' + stateInfo.cls + '">' + stateInfo.label + '</span></td>' +
        '<td><button class="btn btn-sm" type="button" data-revoke="' + t.id + '">吊销</button></td>';
      tbody.appendChild(tr);
    });
    hint.hidden = (list || []).length > 0;
  } catch (e) {
    tbody.innerHTML = '';
    hint.hidden = false;
    hint.textContent = 'Token 读取失败：' + e.message;
  }
}

function clipTokenState(t) {
  if (t.revoked_at) return { label: '已吊销', cls: 'form-hint' };
  if (t.expires_at) {
    const exp = new Date(t.expires_at.replace(' ', 'T')).getTime();
    if (!isNaN(exp) && exp < Date.now()) return { label: '已过期', cls: 'form-hint' };
  }
  return { label: '有效', cls: 'form-hint' };
}

function copyClipText(text, btn) {
  const done = () => toast('已复制', 'success');
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      done();
    } catch (_) {
      toast('复制失败，请手动选择复制', 'error');
    }
    ta.remove();
  };
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done).catch(fallback);
  } else {
    fallback();
  }
}

