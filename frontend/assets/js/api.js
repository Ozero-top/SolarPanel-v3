/**
 * 前端公共：API 请求封装 + 工具函数
 */

/* ================= 应用版本与更新日志（每次更新只需改这里） ================= */
const APP_VERSION = 'v3.10.5';
const APP_CHANGELOG = [
  { ver: 'v3.10.5', date: '2026-11-28', items: [
    '🧹 删除分组时同步清理正文快照、截图文件与标签，不再残留孤儿数据',
    '🔒 删除卡片改为先删主记录再清理附属资源，失败时不再出现「文件已删、卡片还在」',
    '🛡️ 补齐多处被忽略的数据库错误，异常时会明确提示而不是静默失败',
    '📌 阅读页「抓取正文」与「重新抓取」不再重复，未保存已读状态时会给出提示',
    '⏱️ 后台控制台时钟定时器不再重复叠加，离开页面自动释放',
    '🧩 批量补图标支持中途取消，再次点击按钮即可停止',
    '🗑️ 清理无用路由、重复主题样式与零引用 CSS 变量',
  ]},
  { ver: 'v3.10.4', date: '2026-11-20', items: [
    '🧲 图标间距可调到 0：Tab 标签页主题的上下 / 左右间距滑杆下限由 1 改为 0',
    '📐 左右间距真正生效：调小后卡片列宽同步收窄，图标逐级靠拢、一行可放更多图标',
    '📱 跨 640px 断点时自动重算图标列宽，旋转屏幕 / 拉伸窗口不错位',
  ]},
  { ver: 'v3.10.3', date: '2026-11-12', items: [
    '🧹 图标缓存自动回收：不再被卡片和分组引用的图标会定期清理，长期运行也不占硬盘',
    '🔍 剪藏搜索支持 2 个字的中文短词，搜「苹果」也能直接命中正文',
    '🛠️ 优化发布流程：版本号没有实际变化时不再中断，后续更新更顺畅',
    '📝 校正剪藏扩展版本说明，与安装包保持一致',
  ]},
  { ver: 'v3.10.2', date: '2026-11-12', items: [
    '🖥️ 后端界面优化：设置区分区/分区保存/功能清晰标注',
    '🗂️ 卡片管理双视图：网格 / 双栏可切换，默认双栏',
    '🌈 剪藏库配色跟随后台主题切换',
    '🖥️ 修复极简白主题下后台登录页刷新时闪现深色背景的问题',
  ]},
  { ver: 'v3.10.1', date: '2026-11-06', items: [
    '🎨 修复后台主题切换后刷新又回退默认的问题',
    '🗑️ 移除旧版后端控制台，启用新版控制台，界面与操作更统一',
    '🧩 卡片图标新增「在线图标库」入口：选择文字图标时显示在线图标库',
    '📂 删除主分组隐藏按钮；点击分组名收起 / 展开组内卡片',
    '🛡️ 加固外部链接抓取与图标文件校验，修复安全扫描发现的 4 项风险',
  ]},
  { ver: 'v3.10.0', date: '2026-11-05', items: [
    '🧩 后台「系统状态」新增「剪藏动态」模块',
    '📋 审计日志预览改为最近20条',
    '🖥️ 快捷操作新增「系统备份」「账号管理」入口',
    '📦 剪藏自动分组「稍后读」更名「剪藏收纳箱」，已有分组升级自动更改',
    '🧹 剪藏库新增全选 / 反选 / 批量删除，单次最多 200 条',
    '📱 修复 Tab标签页主题手机端无法翻页：页面滚到顶 / 底后继续同向滑动，即可触屏切换分组',
    '🗑️ 移除经典后台，仅保留新版「控制台」',
  ]},
  { ver: 'v3.9.0', date: '2026-11-05', items: [
    '🎨 新增「Soft 小浮雕」主题：轻浮雕、小阴影、三档灰蓝分层、内凹小图标与靛蓝主色',
    '🖌️ 五套主题按新方案重做：工程蓝图（两级网格/REF 编号/SECTION 标注）、企业简洁（去投影/发丝线）、新野兽派（统一3px硬边/单一洋红）、复古怀旧（双线框/纸面暗角）、铅笔手绘（细墨线/红笔标题/手剪纸角）',
    '🗑️ 移除「柔和工具」主题，已选该主题的账号会自动回退到默认主题',
    '🎚️ 新增「卡片图标大小」设置：0 = 跟随各主题自带尺寸，24–96px统一覆盖；Tab标签页主题不受影响',
    '🖥️ 后台登录页与控制台改用独立的「后端主题」（极光暗色/赛博霓虹/极简白），不再跟随前台主题',
    '💾 后端主题保存到服务端，换电脑或换浏览器打开保持一致',
    '🧭 后台顶栏新增「后端主题」文字按钮，皮肤列表改为从右上角下拉选择',
  ]},
  { ver: 'v3.8.0', date: '2026-11-04', items: [
    '⚠️ 已安装v3.7.6版本一定要更新：旧版开着NAS信息面板，会一直向NAS索取容器数据，容器越多NAS越吃力',
    '🐢 优化为点开「详情」才会调取NAS信息，平时只显示容器列表，启用面板不消耗NAS性能',
    '🔔 面板后台告警检查不再并行采集资源占用，只检测容器是否在线',
    '🕒 关闭面板详情后继续显示上一轮信息，不再重复轮询NAS',
    '⚡ 点开详情即调取数据，不用等下一轮刷新',
    '🔁 面板收起、只开着详情时数据照常刷新；并优化小模块不刷新的问题',
  ]},
  { ver: 'v3.7.6', date: '2026-11-02', items: [
    '📊 重构新后台功能分类布局，优化调整移动端后台布局',
    '🪟 优化Tab标签页主题滚动时，主视觉改为与页面背景同源，滚动切组时卡片不再与时钟 / 天气 / 搜索硬边叠影',
  ]},
  { ver: 'v3.7.5', date: '2026-11-02', items: [
    '🧹 移除主页顶栏（包含PC端 / 移动端）与其功能按钮统一收进右下角快捷菜单',
    '📢 移除公告功能及后台相关设置，站点信息更精简',
    '🐛 修复 Tab标签页顶部蒙版遮挡壁纸，去除多余的半透明模糊层',
    '🖼️ Tab标签页壁纸改为固定显示，多分组滚动切换时不再随页面位移',
  ]},
  { ver: 'v3.7.4', date: '2026-11-02', items: [
    '📦 剪藏库支持批量导出：按当前筛选导出 ZIP，逐条 Markdown + clips.csv 索引，适合归档与迁移',
    '🔍 剪藏库支持重复链接检测：按链接分组列出重复卡片，可一键保留最新并清理其余',
    '🗓️ 审计日志保存时长可配置：默认 7 天，可选 7 / 15 / 30 / 60 / 90 天，到期自动删除最旧日志',
    '🧰 右下角快捷菜单：返回顶部、安装为应用、检查更新、键盘快捷键、切换主题、内外网切换整合为一个悬浮按钮',
    '⏱️ 时钟数字按当前字体实测定宽，自定义字体下秒数变化不再左右抖动；卡片入场与切组动画重排',
    '🌗 未设置主题时默认跟随系统深浅色；后台表格窄屏改为表格自身横向滚动，筛选栏与分页保持原位',
    '🧩 剪藏扩展 1.0.10：快速保存遵循正文快照设置、未勾选不再抓正文、仅截图卡片可删除快照、HTTP 服务器自动申请访问权限',
  ]},
  { ver: 'v3.7.3', date: '2026-11-01', items: [
    '🗂️ 后台卡片支持批量移动分组 / 批量删除；「所属分组」下拉改为一 / 二级分组层级展示',
    '✨ 液态玻璃与 Tab标签页主题动效重做：分组与卡片入场编排、切换分组过渡、Dock 图标弹性放大、壁纸视差',
    '🖱️ Tab标签页新增滚轮切换分组：滚一格走一档，一级分组内先遍历二级；时钟 / 日期 / 天气 / 搜索栏吸顶常驻；⚙ 面板新增「滚动灵敏度」，按账号保存、换设备沿用',
    '🐛 修复 Tab标签页滚动后顶部出现纯色白条、主视觉被滚走，以及壁纸模式多行标题白色光晕叠成浅白底',
    '🐛 修复旧库 created_at 为空导致分组列表消失；编辑卡片误报「不存在」、卡片上移 / 下移参数错误',
  ]},
  { ver: 'v3.7.2', date: '2026-11-01', items: [
    '🔔 NAS 监控支持阈值告警：存储池使用率、温度超限、容器停止，推送飞书 / 通用 Webhook，后台可配置阈值与测试',
    '📈 NAS 详情新增近 10 分钟 / 1 小时 / 24 小时历史曲线，每 5 分钟落盘，重启不丢',
    '📊 补全磁盘 IO、每核 CPU、内存 Cache、Swap；容器新增健康状态、重启次数与真实启动时长',
    '🕶️ 访客视角脱敏：隐藏 IP、主机名、容器与温度风扇、存储池真实路径',
    '🖱️ NAS 详情支持搜索、表头排序、区间切换与手动刷新，移动端单列',
    '🐛 修复容器 CPU 长期显示 0%、告警检查锁不配对崩溃风险、后台 NAS 设置项被静默丢弃',
  ]},
  { ver: 'v3.7.1', date: '2026-11-01', items: [
    '⚡ 优化Tab标签页主题加载速',
    '🖼️ 优化上传壁纸装换格式，体积更小、前端加载更快',
    '🛡️ 后端性能优化并加固安全',
  ]},
  { ver: 'v3.7.0', date: '2026-10-31', items: [
    '🆕 升级新版「控制台」：左侧导航 + 状态工作台（统计卡、分组环形图、打开方式分布、最近卡片、快捷操作），并保留原经典后台',
    '🎨 新版控制台内置极光暗色、霓虹、极简白三套配色，可随时切换，移动端侧栏自动变为抽屉',
    '🔀 新旧后台同时保留：登录后弹窗选择一套作为默认，在任一后台内随时切换',
    '🔄 镜像更新后首次登录会重新询问一次，确认后继续沿用',
  ]},
  { ver: 'v3.6.2', date: '2026-10-31', items: [
    '🎯 后台新增「默认显示分组」：可指定前端首屏展示的一级或二级分组，未设置时保持自动',
    '🔤 时钟 / 天气与整页字体各新增 6 款免费字体（各 18 款）：Oxanium、Chakra Petch、Share Tech Mono、Teko、Exo 2、Syncopate；柳建毛笔草书、霞鹜文楷、Inter、Lora、Nunito、Fira Code',
    '💾 Tab标签页的界面设置与 Dock 固定卡片保存到后端，换设备打开保持一致',
    '🎚️ Tab标签页界面设置新增「壁纸遮罩透明度」「壁纸模糊」滑杆，与后台「外观」设置共用',
    '↔️ 内容宽度与后台「内容区域最大宽度」同一个设置，滑杆拖动即同步到后台',
    '🖱️ Dock 图标支持拖动排序，顺序随设置同步；设置面板标签不再换行',
  ]},
  { ver: 'v3.6.1', date: '2026-10-31', items: [
    '🌗 Tab标签页新增明暗模式（浅色 / 深色 / 跟随系统，默认浅色），只切换界面明暗，不影响文字随壁纸自动取色',
    '🖥️ Tab标签页默认隐藏顶栏（品牌与按钮），PC 端与移动端一致',
    '🏷️ ⚙ 面板顶部显示当前版本，点击弹出更新日志',
    '🎨 深色模式下面板与下拉文字改为跟随主题色，避免深底深字看不清',
    '📥 备份导入支持 Sun Panel 导出文件，自动转换为分组、卡片、图标与内外网地址',
  ]},
  { ver: 'v3.6.0', date: '2026-10-31', items: [
    '🗂️ 新增 Tab标签页主题（内部标识 wetab）：仿新标签页布局，壁纸主视觉，卡片与分组去底色，只留图标与标题',
    '🧭 左侧悬浮分组条：默认收起，悬停 ≡ 自动浮出、移开自动收起；分组名外置于条外，选中仅高亮图标底框',
    '🖱️ 页面任意位置滚轮逐级切换分组：先遍历当前一级下的二级分组，到末尾再切下一级，反向同理',
    '🧷 底部 Dock 常用栏：右键卡片固定 / 移除，标题显隐，显示 / 隐藏 / 自动隐藏三态，自动隐藏时移到底部浮出',
    '⚙️ 界面设置：图标上下 / 左右间距、图标大小、内容宽度（800–2600px）、Dock 背景（0–100 磨砂）；访客只读',
    '🖼️ 管理员壁纸更换：居中弹窗，预置 / 已上传分区，支持上传壁纸与恢复默认渐变',
    '🎨 卡片、分组、时钟、天气文字随壁纸亮度自动换深 / 浅色，亮底深字、暗底浅字',
    '❓ 常见问题移入 ⚙ 面板，点击弹出居中悬浮窗，再次点击 / Esc / 点空白返回导航页',
    '🔀 后台主题下拉顺序调整为液态玻璃 → Tab标签页 → 柔和浮雕 → 其余按名称排序，并补齐主题说明',
    '🐛 修复 Dock 滚动切组图标闪烁、内容宽度默认满宽、侧栏展开蒙版遮挡图标',
  ]},
  { ver: 'v3.5.0', date: '2026-10-30', items: [
    '📚 新增剪藏库 /clips：搜索、未读 / 收藏 / 正文 / 截图筛选、分组与标签分面、排序、网格 / 列表视图与分页',
    '⭐ 剪藏支持未读 / 收藏标记，打开阅读页自动标记已读',
    '🖼️ 整页截图重构：隐藏吸顶页头、裁掉滚动条、按页面底色填充，消除拼接黑线与重复页头；记录模式与尺寸并支持下载',
    '🧩 扩展 1.0.9 与后端剪藏对齐：截图方式、保存时填标签、保存后直达阅读页、收藏 / 已读、重新抓取正文、删除快照、最近剪藏搜索',
    '📖 阅读页新增字号、夜间、复制 Markdown、打印 / PDF；截图灯箱支持放大 / 缩小 / 适应窗口 / 原始尺寸及滚轮、拖拽、双击',
    '🎨 剪藏库与阅读页跟随站点主题，阅读版心加宽 1.5 倍（760 → 1140px）',
    '🔎 右键保存选中文本写入备注，创建接口支持 tags（重复保存追加标签）',
    '🐛 修复剪藏库搜索框 / 下拉框点击后多出一圈蓝色 focus 轮廓',
  ]},
  { ver: 'v3.4.3', date: '2026-10-30', items: [
    '📰 热点新闻首屏重构：先出缓存快照、后台并发刷新，预热后约 20 毫秒',
    '🔁 同源抓取合并为一次 + 只补拉过期源，不再出现「请求过于频繁」',
    '💾 新闻缓存快照落盘，重启后首屏直接显示上次内容，无需冷启动等待',
    '⏱️ 后台「热点新闻」新增「后台自动刷新」开关（默认关闭），开启后按各源间隔定时刷新',
    '🐛 修复后台「恢复初始状态」报 500，优化为提示写入设置项与清理文件数',
    '🐛 修复进入导航页瞬间顶栏闪现；修复新闻视图下输入误过滤站内卡片',
    '🐛 修复自定义 RSS 源卡片刷新提示「未知数据源」',
    '🎨 时钟与天气同一行整组居中，锁定时钟宽度消除秒数跳动引起的天气抖动',
    '🖱️ 前端删除右侧滚动条，滚轮滚动不受影响',
  ]},
  { ver: 'v3.4.2', date: '2026-10-30', items: [
    '⚡ 图标加载大幅提速：图标统一压缩到 64px，历史缓存自动迁移',
    '🖼️ 首屏图标内联：首个分组的前 10 张图标随页面数据直接下发',
    '💾 新增图标本地缓存（IndexedDB）与首屏后全量预取，切换分组、二次访问秒开',
    '✨ 图标加载态改为微光骨架 + 解码完成淡入，不再空白闪烁',
    '🐛 修复站点图标返回 HTML 错误页被误存为图片、导致图标永久裂图',
    '🧩 快捷键帮助弹窗排版优化',
  ]},
  { ver: 'v3.4.1', date: '2026-10-29', items: [
    '🖼️ 卡片图标优化：获取与加载优化提速',
    '🔥 新增图标预热：启动后自动为已有卡片补齐图标',
  ]},
  { ver: 'v3.4.0', date: '2026-10-29', items: [
    '🎯 拖拽卡片排序：鼠标与触摸同一逻辑，拖拽卡片精准落位',
    '✨ 增强拖拽手感：拖影随甩动倾斜、占位框流动斜纹、松手回弹、其余卡片让位变淡',
    '🖼️ 后台布局优化：调整旧版后端不合理布局',
  ]},
  { ver: 'v3.3.9', date: '2026-10-29', items: [
    '✂️ 新增-剪藏：基础设置 / 摘要与标签 / 快照检索 / 令牌与地址 / 各端接入',
    '🧩 优化前 / 后端功能分区细节',
    '⚠️ 剪藏尚未经过完整测试，使用中遇到任何问题，请到 GitHub Issues 提交反馈',
  ]},
  { ver: 'v3.3.8', date: '2026-10-28', items: [
    '💾 系统备份新增自动备份：默认关闭，可按 1 / 3 / 5 / 7 / 9 天间隔自动备份，也可随时手动备份',
    '🗂️ 自动备份与手动备份各最多保留 5 份，超出后自动删除最早的备份',
    '📥 备份列表支持下载、恢复与删除，恢复后设置、分组、卡片与 RSS 立即还原',
    '📦 自动备份与手动备份完整包含分组、卡片、站点设置与全部上传资源（图标 / Logo / 壁纸 / favicon）',
    '🔖 导出配置支持 JSON / HTML 两种格式，默认 JSON；HTML 可直接导入 Chrome / Edge 收藏夹',
    '🧹 HTML 导出只包含可见分组与未隐藏卡片，不含图标、壁纸与 favicon',
    '📥 浏览器书签导入支持增量 / 覆盖模式，正确识别多级收藏夹，跨分组相同网址不再丢失',
    '🔒 加固备份文件访问：备份类型与文件名改为白名单比对，阻断路径穿越',
  ]},
  { ver: 'v3.3.7', date: '2026-10-25', items: [
    '🐛 修复后台「浏览器书签导入」上传后必定失败的问题，解析与分组统计恢复正常',
  ]},
  { ver: 'v3.3.6', date: '2026-10-25', items: [
    '🔔 新增版本更新提醒',
  ]},
  { ver: 'v3.3.5', date: '2026-10-25', items: [
    '🔄 新增版本检查：后台可查看最新版本，发现新版时给出升级提示与 Docker 升级命令',
    '🔔 主页顶栏对管理员显示新版本徽章，点击即可查看更新说明，访客不受影响',
    '⚙️ 后台可开关自动检查并设置检查间隔（1~24 小时），默认每 6 小时一次',
    '🛡️ 版本探测使用公共订阅源读取，不占用第三方接口配额，离线环境自动静默',
  ]},
  { ver: 'v3.3.4', date: '2026-10-25', items: [
    '🔧 日常性能维护升级：更新底层组件与构建基线，提升运行稳定性与兼容性',
    '⚙️ 构建基线提升至 Go 1.25',
  ]},
  { ver: 'v3.3.3', date: '2026-10-25', items: [
    '🐛 修复从 V2.x 旧数据库升级后接口 500、卡片与分组不显示的问题',
    '🔧 启动时自动检测并补齐旧库缺失字段，原有分组与卡片数据完整保留',
  ]},
  { ver: 'v3.3.2', date: '2026-10-25', items: [
    '🐛 修复 NAS 等慢速存储环境下并发访问偶发接口 500 的问题',
    '⚡ 数据库连接层优化：每条连接独立应用超时与并发参数，读写更稳',
    '📝 补全关键接口的异常日志，便于排查部署环境问题',
  ]},
  { ver: 'v3.3.1', date: '2026-10-25', items: [
    '🔧 日常性能维护升级：多项接口与资源访问链路优化，提升运行稳定性',
    '🗑️ 内置壁纸改为只读，图库删除操作仅限于用户自行上传的壁纸',
  ]},
  { ver: 'v3.3.0', date: '2026-10-24', items: [
    '🖥️ 新增 NAS 运行状态面板：主机名 / 内网 IP / CPU / 内存 / 存储 / 网络 / 温度 / 容器',
    '📌 四种放置方式：右侧悬浮、左侧悬浮、左右双侧、卡片下方状态条；移动端自动使用状态条',
    '📈 近 10 分钟网络实时曲线，上下行分色，容器显示端口映射',
    '🪟 详情弹窗展示完整主机、存储池与容器列表，支持调节不透明度',
    '🔌 兼容群晖 DSM、绿联 UGOS、飞牛 fnOS、威联通 QTS、极空间 ZOS 与 iStoreOS / OpenWrt / ImmortalWrt',
  ]},
  { ver: 'v3.2.3', date: '2026-10-24', items: [
    '🐛 修复部分浏览器中图片类卡片图标显示白色背景的问题，图标背景统一为透明',
    '🎨 深色模式下保留轻量轮廓，兼顾深色图标的可见性',
  ]},
  { ver: 'v3.2.2', date: '2026-10-24', items: [
    '🗑️ 内置壁纸支持删除，删除后重启不会恢复',
    '🗜️ 优化壁纸体积与加载性能',
  ]},
  { ver: 'v3.2.1', date: '2026-10-24', items: [
    '🖼️ 补入 5 张内置壁纸，随镜像一起提供',
  ]},
  { ver: 'v3.2.0', date: '2026-10-24', items: [
    '🔤 页面字体与时钟字体各新增 12 款免费设计字体，按需加载不拖慢首屏',
    '🗂️ 站点设置重构为 5 个一级分区：站点信息 / 外观与卡片 / 导航与搜索 / 访问控制 / 热点新闻',
    '🖼️ 每日壁纸获取算法重写：并发合并、失败重试、跨源兜底，壁纸源设置即时生效',
    '🔍 后台壁纸源预览弹窗：每个源随机 10 张、可刷新重随机、点选后才固定为前端壁纸',
    '📊 审计日志：每页 20 条、服务端筛选、记录访客 IP 与归属地、保留 30 天',
    '🗃️ 壁纸图库区分「内置」与「上传」两个目录',
    '🗜️ 预置壁纸全量转为 WebP，体积下降约 75%',
    '✨ 卡片图标背景透明，图标底色透明度默认 0',
    '🧩 Soft 柔和浮雕主题的卡片透明度联动整卡与分组容器',
    '⚡ 优化添加 / 编辑卡片时自动获取标题、描述与图标的逻辑与效率',
    '🐛 前后台编辑卡片弹窗结构、分组顺序与按钮布局统一',
    '🎨 补齐弹窗主题适配，导航栏胶囊按钮改为微 3D 并打磨白色硬边',
  ]},
  { ver: 'v3.1.2', date: '2026-10-24', items: [
    '🎨 新增 6 套主题：清透极简、柔和工具、动态极光、IRIS 光圈、复古怀旧、企业简洁',
    '✨ 动态主题支持鼠标跟随光晕与卡片聚光效果',
    '🌙 深色模式自动为深色图标添加浅色底板，图标更清晰',
    '🐛 修复热点新闻关闭后主页入口仍显示的问题',
    '🐛 修复热点新闻开启后仍提示未开启的问题',
    '🐛 修复天气组件偶发不显示的问题',
    '✅ 热点新闻数据源新增全选 / 反选操作',
  ]},
  { ver: 'v3.1.1', date: '2026-10-24', items: [
    '🔧 日常性能维护升级：优化接口处理与数据校验流程，提升整体运行稳定性',
    '🐛 修复分组、卡片、设置与备份相关的若干异常行为',
    '⚡ 优化列表查询与首页渲染性能，清理冗余代码',
    '🎨 主题与样式细节更新',
  ]},
  { ver: 'v3.1.0', date: '2026-10-23', items: [
    '🗂️ 首次启动改为空库启动：不再注入预置分组与卡片，只写入默认设置与管理员账号',
    '🔢 默认端口 10080 → 10086，规避 Chromium 受限端口导致的 ERR_UNSAFE_PORT',
    '🌲 分组管理改为树形展示：二级分组紧跟所属一级分组，排序与显示/隐藏均在同级内生效',
    '🐛 修复分组「上移」无效（后端未读取 direction 参数），改挂一级分组时自动排到新父级末尾',
    '🐛 修复审计日志缺少时间：写入时补齐 created_at，并按时间 + id 稳定倒序',
    '💾 备份导入改为整体替换（清空分组/卡片/设置后重建），分组 ID 重映射，文件路径相对 uploads 校验',
    '⚡ favicon 增加 ETag / Last-Modified 协商缓存，二次访问返回 304',
    '🐳 Dockerfile 移除 initdb 预置库步骤，三架构镜像保持约 14MB',
    '📝 README 全量重写：完整路由表、端口说明、备份格式、开发注意事项',
  ]},
  { ver: 'v3.0.0', date: '2026-10-21', items: [
    '⚙️ 架构重写：Go 纯后端（chi + modernc.org/sqlite，零 CGO 单二进制），彻底废弃 PHP 版本',
    '🔌 Docker 单阶段 Alpine 镜像，体积 18MB，依赖项从 50+ 降到 8',
    '🎨 主题体系精简为 soft 柔和浮雕（默认）+ blueprint 工程蓝图（深蓝底 · 白线网格 · 等宽字 · 橙色标注）',
    '🗂️ 两级分组 + 预置 144 张 WebStack 卡片（灵感采集 / 素材资源 / 常用工具 / 学习教程 / 社区资讯 / UED团队）',
    '📰 热点新闻（微博 / 知乎 / B站 / GitHub Trending / IT之家 / V2EX / 少数派等 24 源），后台可独立开关',
    '🛠️ 7.2 节架构升级：设置中心化、前端构建工具链（零依赖 Node 脚本自动注入 SHA1 戳）、主题系统配置化、轻量 OTA（schema_versions 有序幂等迁移）',
    '🔐 CSRF + session + 限流 + 审计 chi middleware 化，支持 trusted_devices 受信设备',
    '🔁 跨标签实时同步：后台设置保存后，已打开的主页自动拉新数据重渲染（localStorage storage 事件）',
    '🐛 修复：SQLite WAL 锁残留、backfillParentIDs 读锁死锁、新闻数据源重复渲染、装饰层伪元素拦截按钮点击、下拉框弹窗深色适配',
  ]},
];

const API = {
  /**
   * 从 cookie 读取 CSRF 令牌（由后端 auth_session_start 以非 HttpOnly cookie 下发）
   */
  _csrfToken() {
    const m = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  },
  /**
   * @param {string} path 接口地址（相对 frontend 目录）
   * @param {{method?:string, data?:object, form?:FormData}} opts
   */
  async request(path, opts = {}) {
    const init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
    // 写请求携带 CSRF 令牌（同步令牌模式，后端按 session 中的值校验）
    if (init.method !== 'GET') {
      const tok = API._csrfToken();
      if (tok) init.headers['X-CSRF-Token'] = tok;
    }
    if (opts.form) {
      init.body = opts.form;
    } else if (opts.data !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.data);
    }
    let res;
    try {
      res = await fetch(path, init);
    } catch (e) {
      throw new Error('网络请求失败，请检查服务是否可用');
    }
    let j;
    try {
      j = await res.json();
    } catch (e) {
      // 响应不是 JSON：通常是反向代理在到达服务前拦截（如 Nginx 413、502 错误页）
      if (res.status === 413) {
        throw new Error('上传内容过大，被反向代理拦截（HTTP 413）。若前置了 Nginx，请调大 client_max_body_size（如 client_max_body_size 512m;）后重试');
      }
      let snippet = '';
      try {
        snippet = (await res.text()).replace(/\s+/g, ' ').trim().slice(0, 150);
      } catch (_) { /* ignore */ }
      throw new Error('接口返回异常（HTTP ' + res.status + (snippet ? '）：' + snippet : '）'));
    }
    if (j.code !== 0) {
      const err = new Error(j.msg || '请求失败');
      err.code = j.code;
      err.data = j.data; // 业务失败仍可能携带明细数据（如升级部分失败的文件列表）
      throw err;
    }
    return j.data;
  },
  get(path) {
    return API.request(path);
  },
  post(path, data) {
    return API.request(path, { method: 'POST', data: data || {} });
  },
  postForm(path, form) {
    return API.request(path, { method: 'POST', form });
  },
};

/** HTML 转义 */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 轻提示 */
let _toastTimer = null;
function toast(msg, type) {
  let box = document.getElementById('toast');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toast';
    document.body.appendChild(box);
  }
  box.textContent = msg;
  box.className = 'toast show ' + (type || 'info');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => {
    box.className = 'toast';
  }, 2600);
}

/**
 * 解析资源地址：后端返回的 /frontend/uploads/... 为站点根路径；
 * 主页位于站点根目录，根部署时直接原样使用；
 * 若部署在子路径（主页 URL 形如 /xxx/index.html），则以页面所在目录为基准自动补全
 */
function assetUrl(u) {
  if (!u) return '';
  if (/^(https?:)?\/\//i.test(u) || /^data:/i.test(u)) return u;
  if (u.startsWith('/frontend/')) {
    if (location.pathname === '/' || /^\/index\.html$/.test(location.pathname)) return u;
    const dir = location.pathname.replace(/[^/]*$/, ''); // 形如 .../（子路径部署）
    return dir + u.slice('/frontend/'.length);
  }
  return u;
}

/**
 * 选择站点图标（Sun-Panel 同款流程）：
 *   1. items.php?action=favicon 取候选列表；
 *   2. 弹窗展示候选缩略图，用户点击后才下载并落盘；
 *   3. 返回保存后的本地静态路径；取消返回 null。
 */
window.pickSiteFavicon = async function (url) {
  const data = await API.get('/api/items.php?action=favicon&url=' + encodeURIComponent(url));
  const list = (data && data.list) || [];
  if (!list.length) throw new Error('未找到可用的站点图标');

  return new Promise(resolve => {
    const m = document.createElement('div');
    m.className = 'modal show';
    m.innerHTML = `
      <div class="modal-box glass-strong" style="max-width:560px">
        <div class="modal-head">
          <h3>选择站点图标</h3>
          <button class="btn btn-sm" type="button" data-picker-close>✕</button>
        </div>
        <div id="favPickerGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:10px;padding:16px 20px"></div>
        <div id="favPickerStatus" style="padding:0 20px 10px;font-size:12px;color:var(--text-muted);min-height:18px"></div>
        <div class="modal-foot">
          <button class="btn" type="button" data-picker-close>取消</button>
        </div>
      </div>`;
    document.body.appendChild(m);
    const grid = m.querySelector('#favPickerGrid');
    const status = m.querySelector('#favPickerStatus');
    let done = false;
    const close = result => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey);
      m.remove();
      resolve(result);
    };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    m.querySelectorAll('[data-picker-close]').forEach(b => { b.onclick = () => close(null); });
    m.addEventListener('click', e => { if (e.target === m) close(null); });

    list.forEach((src, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = src;
      btn.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 4px;border:1px solid var(--border);border-radius:8px;background:var(--surface);cursor:pointer;color:var(--text-muted);font-size:10px';
      const box = document.createElement('span');
      box.style.cssText = 'width:44px;height:44px;display:flex;align-items:center;justify-content:center;font-size:22px;overflow:hidden';
      const img = document.createElement('img');
      img.src = src;
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.style.cssText = 'max-width:44px;max-height:44px;object-fit:contain';
      img.onerror = () => { box.textContent = '🌐'; };
      box.appendChild(img);
      const label = document.createElement('span');
      label.textContent = '图标 ' + (i + 1);
      label.style.cssText = 'width:100%;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
      btn.appendChild(box);
      btn.appendChild(label);
      btn.onclick = async () => {
        if (done) return;
        btn.disabled = true;
        status.textContent = '正在保存图标…';
        try {
          // 附带站点地址：后端按站点 host 去重存储，避免同一站点重复抓取产生多个文件
          const saved = await API.get('/api/items.php?action=favicon_save&site=' + encodeURIComponent(url) + '&url=' + encodeURIComponent(src));
          close((saved && saved.url) || null);
        } catch (e) {
          btn.disabled = false;
          status.textContent = e.message || '保存失败';
        }
      };
      grid.appendChild(btn);
    });
  });
};

/* ================= 文字图标工具（卡片 icon_type=text 专用） ================= */

/** 智能截断：含中文取前 4 码点；纯英文/数字/符号默认只取首字母（自动转大写），
 *  手动填写时可放宽到 2 个字符并保留原始大小写
 *  @param {string} title
 *  @param {number} [enMax]  英文最多取几个字符（1~2），默认 1
 *  @param {boolean} [upper] 英文首字母是否转大写，默认 true
 */
function smartIconText(title, enMax, upper) {
  if (!title) return '';
  const chars = Array.from(String(title).trim()).filter(c => !/\s/.test(c));
  if (!chars.length) return '';
  const hasCN = chars.some(c => /[\u3400-\u9fff]/.test(c));
  if (hasCN) return chars.slice(0, 4).join('');
  const n = Math.max(1, Math.min(2, enMax || 1));
  const out = chars.slice(0, n).join('');
  return upper === false ? out : out.charAt(0).toUpperCase() + out.slice(1);
}

/** 判断中文布局还是英文布局（含任何中文 → cn；全英文/数字/符号 → en） */
function textLayout(text) {
  if (!text) return 'en';
  const cnCount = Array.from(text).filter(c => /[\u3400-\u9fff]/.test(c)).length;
  return cnCount > 0 ? 'cn' : 'en';
}

/**
 * 渲染文字型图标
 * @param {HTMLElement} el        图标容器（已渲染到 DOM，可测 clientWidth）
 * @param {string}      text      已 smartIconText 截断好的文字
 * @param {number}      baseSize  字号上限（不同容器给不同值：主页 21 / 弹窗 18）
 * @param {number}     [boxWidth] 容器固定宽度（主页卡片 52/58）。传入后直接按固定 padding
 *                                计算内容宽，免 getComputedStyle/clientWidth 强制布局；
 *                                不传则维持运行时测量（后台预览等尺寸不固定的容器）
 */
function renderTextIcon(el, text, baseSize, boxWidth) {
  el.innerHTML = '';
  el.classList.remove('icon-grid-cn', 'icon-wrap-en', 'icon-wrap-en-short');
  if (!text) { el.textContent = '?'; return; }

  const chars = Array.from(text);
  const layout = textLayout(text);
  // 英文 1~2 个字母走单行居中，不再用 4 列网格（否则字母会偏左）
  const shortEn = layout === 'en' && chars.length <= 2;
  el.classList.add(layout === 'cn' ? 'icon-grid-cn' : (shortEn ? 'icon-wrap-en-short' : 'icon-wrap-en'));

  let innerW;
  if (boxWidth) {
    // padding 与 .icon-grid-cn(5px) / .icon-wrap-en(4px) / 短英文(2px) 的 CSS 一致
    const pad = layout === 'cn' ? 10 : (shortEn ? 4 : 8);
    innerW = Math.max(10, boxWidth - pad);
  } else {
    // ★ 关键：读真实 padding，算内容区实际可用宽度
    const cs = getComputedStyle(el);
    const padH = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    innerW = Math.max(10, ((el.clientWidth || 52) - padH));
  }

  let size;
  if (layout === 'cn') {
    // 中文 2 列 grid，每格 glyph ≈ innerW/2 → font-size ≈ 0.82 × 格子宽
    size = Math.floor((innerW / 2) * 0.82);
  } else if (shortEn) {
    // 1~2 个字母横向居中：按字符数平分可用宽度
    size = Math.floor((innerW / chars.length) * 0.9);
  } else {
    // 英文 4 列 grid，每格 glyph ≈ innerW/4 → font-size ≈ 1.35 × 格子宽
    // 英文字母（M/W）宽度 ≈ 0.7 × fontSize，需留足空间避免溢出
    size = Math.floor((innerW / 4) * 1.35);
  }
  size = Math.max(7, Math.min(baseSize, size));
  el.style.fontSize = size + 'px';

  chars.forEach(c => {
    const s = document.createElement('span');
    s.className = 'child-text';
    s.textContent = c;
    el.appendChild(s);
  });
}

/**
 * 脏数据检测：icon_type=text 但 icon_value 里存的是图片 URL
 */
function isImageUrlLike(s) {
  if (!s) return false;
  const v = String(s).trim();
  if (!v) return false;
  if (/^https?:\/\//i.test(v)) return true;
  if (/^data:image\//i.test(v)) return true;
  if (/\/uploads\//i.test(v)) return true;
  if (/\/favicon/i.test(v)) return true;
  if (/^\/[^?#]*\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)(\?|$)/i.test(v)) return true;
  if (/\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)(\?|$)/i.test(v) && v.indexOf(' ') === -1) return true;
  return false;
}

/** 颜色合成：透明色存 hex，半透明存 rgba */
function buildBgCss(color, alphaPercent) {
  if (!color) return '';
  if (alphaPercent >= 100) return color.startsWith('#') ? color : color;
  let h = color.trim();
  if (!h.startsWith('#')) return color;
  h = h.slice(1);
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${(alphaPercent / 100).toFixed(2)})`;
}

/** 可选风格主题（与 themes.css 的 html[data-style] 对应） */
const SP_STYLES = ['liquid-glass', 'wetab', 'soft', 'soft-mini', 'aurora', 'blueprint', 'corporate-clean', 'iris', 'neo-brutalist', 'retro-vintage', 'sketch-style'];

/** 时钟/天气可选字体：18 款免费开源（OFL）设计字体，中文自动回退系统黑体 */
const SP_CLOCK_FONTS = [
  { id: 'orbitron',     name: 'Orbitron · 科技未来',        family: 'Orbitron',         google: 'Orbitron:wght@500;700;900' },
  { id: 'rajdhani',     name: 'Rajdhani · 数码棱角',        family: 'Rajdhani',         google: 'Rajdhani:wght@500;600;700' },
  { id: 'audiowide',    name: 'Audiowide · 赛博宽体',       family: 'Audiowide',        google: 'Audiowide' },
  { id: 'michroma',     name: 'Michroma · 几何宽体',        family: 'Michroma',         google: 'Michroma' },
  { id: 'bebas',        name: 'Bebas Neue · 海报窄体',      family: 'Bebas Neue',       google: 'Bebas+Neue' },
  { id: 'poppins',      name: 'Poppins · 圆润现代',         family: 'Poppins',          google: 'Poppins:wght@500;600;700' },
  { id: 'montserrat',   name: 'Montserrat · 几何经典',      family: 'Montserrat',       google: 'Montserrat:wght@500;600;700' },
  { id: 'playfair',     name: 'Playfair Display · 优雅衬线', family: 'Playfair Display', google: 'Playfair+Display:wght@500;600;700' },
  { id: 'righteous',    name: 'Righteous · 装饰复古',       family: 'Righteous',        google: 'Righteous' },
  { id: 'spacegrotesk', name: 'Space Grotesk · 现代几何',   family: 'Space Grotesk',    google: 'Space+Grotesk:wght@500;600;700' },
  { id: 'jetbrains',    name: 'JetBrains Mono · 等宽极客',  family: 'JetBrains Mono',   google: 'JetBrains+Mono:wght@500;700' },
  { id: 'rubik',        name: 'Rubik · 友好圆角',           family: 'Rubik',            google: 'Rubik:wght@500;600;700' },
  { id: 'oxanium',      name: 'Oxanium · 电竞科技',         family: 'Oxanium',          google: 'Oxanium:wght@500;600;700' },
  { id: 'chakrapetch',  name: 'Chakra Petch · 机甲硬朗',    family: 'Chakra Petch',     google: 'Chakra+Petch:wght@500;600;700' },
  { id: 'sharetechmono', name: 'Share Tech Mono · 终端等宽', family: 'Share Tech Mono',  google: 'Share+Tech+Mono' },
  { id: 'teko',         name: 'Teko · 紧凑数字',            family: 'Teko',             google: 'Teko:wght@500;600;700' },
  { id: 'exo2',         name: 'Exo 2 · 未来宽体',           family: 'Exo 2',            google: 'Exo+2:wght@500;600;700' },
  { id: 'syncopate',    name: 'Syncopate · 宽字距',         family: 'Syncopate',        google: 'Syncopate:wght@400;700' },
];

const SP_CJK_FALLBACK = "'PingFang SC','Microsoft YaHei','HarmonyOS Sans SC','MiSans','Noto Sans CJK SC','Source Han Sans SC',sans-serif";

/** 取字体族栈（空 = 跟随系统） */
function spClockFontStack(id) {
  const f = SP_CLOCK_FONTS.find(x => x.id === id);
  return f ? "'" + f.family + "'," + SP_CJK_FALLBACK : '';
}

/** 按需加载字体 CSS（国内可访问的 Google Fonts 镜像） */
function spLoadClockFont(id) {
  const f = SP_CLOCK_FONTS.find(x => x.id === id);
  if (!f) return;
  const linkId = 'sp-font-' + f.id;
  if (document.getElementById(linkId)) return;
  const link = document.createElement('link');
  link.id = linkId;
  link.rel = 'stylesheet';
  link.href = 'https://fonts.loli.net/css2?family=' + f.google + '&display=swap';
  document.head.appendChild(link);
}

/** 应用时钟/天气字体到 --clock-font；空值恢复系统默认 */
function spApplyClockFont(id) {
  const stack = spClockFontStack(id);
  if (!stack) {
    document.documentElement.style.removeProperty('--clock-font');
    return;
  }
  spLoadClockFont(id);
  document.documentElement.style.setProperty('--clock-font', stack);
}

/** 整页可选字体：18 款免费开源（OFL）设计字体（含 10 款中文字体） */
const SP_PAGE_FONTS = [
  { id: 'notosans',     name: 'Noto Sans SC · 思源黑体',      family: 'Noto Sans SC',         google: 'Noto+Sans+SC:wght@400;500;700' },
  { id: 'notoserif',    name: 'Noto Serif SC · 思源宋体',     family: 'Noto Serif SC',        google: 'Noto+Serif+SC:wght@400;600;700' },
  { id: 'zcoolxiaowei', name: '站酷小薇体 · 清秀宋',          family: 'ZCOOL XiaoWei',        google: 'ZCOOL+XiaoWei' },
  { id: 'zcoolqingke',  name: '站酷庆科黄油体 · 圆润标题',    family: 'ZCOOL QingKe HuangYou', google: 'ZCOOL+QingKe+HuangYou' },
  { id: 'zcoolkuaile',  name: '站酷快乐体 · 手写活泼',        family: 'ZCOOL KuaiLe',         google: 'ZCOOL+KuaiLe' },
  { id: 'mashanzheng',  name: '马善政书法 · 毛笔行楷',        family: 'Ma Shan Zheng',        google: 'Ma+Shan+Zheng' },
  { id: 'longcang',     name: '龙藏体 · 硬笔手写',            family: 'Long Cang',            google: 'Long+Cang' },
  { id: 'zhimangxing',  name: '志莽行书 · 飘逸行草',          family: 'Zhi Mang Xing',        google: 'Zhi+Mang+Xing' },
  { id: 'poppins',      name: 'Poppins · 圆润现代（西文）',   family: 'Poppins',              google: 'Poppins:wght@400;500;700' },
  { id: 'montserrat',   name: 'Montserrat · 几何经典（西文）', family: 'Montserrat',           google: 'Montserrat:wght@400;500;700' },
  { id: 'orbitron',     name: 'Orbitron · 科技未来（西文）',  family: 'Orbitron',             google: 'Orbitron:wght@400;500;700' },
  { id: 'jetbrains',    name: 'JetBrains Mono · 等宽极客',    family: 'JetBrains Mono',       google: 'JetBrains+Mono:wght@400;500;700' },
  { id: 'liujianmaocao', name: '柳建毛笔草书 · 狂草',         family: 'Liu Jian Mao Cao',     google: 'Liu+Jian+Mao+Cao' },
  { id: 'lxgwwenkai',   name: '霞鹜文楷 · 手写楷体（繁体）',  family: 'LXGW WenKai TC',       google: 'LXGW+WenKai+TC' },
  { id: 'inter',        name: 'Inter · 现代界面（西文）',     family: 'Inter',                google: 'Inter:wght@400;500;600;700' },
  { id: 'lora',         name: 'Lora · 优雅衬线（西文）',      family: 'Lora',                 google: 'Lora:wght@400;500;600' },
  { id: 'nunito',       name: 'Nunito · 柔和圆润（西文）',    family: 'Nunito',               google: 'Nunito:wght@400;500;600;700' },
  { id: 'firacode',     name: 'Fira Code · 编程等宽（西文）', family: 'Fira Code',            google: 'Fira+Code:wght@400;500;600' },
];

/** 取整页字体族栈（空 = 跟随系统） */
function spPageFontStack(id) {
  const f = SP_PAGE_FONTS.find(x => x.id === id);
  if (!f) return '';
  return "'" + f.family + "'," + SP_CJK_FALLBACK;
}

/** 按需加载整页字体（与时钟字体分开缓存，避免互相覆盖） */
function spLoadPageFont(id) {
  const f = SP_PAGE_FONTS.find(x => x.id === id);
  if (!f) return;
  const linkId = 'sp-pagefont-' + f.id;
  if (document.getElementById(linkId)) return;
  const link = document.createElement('link');
  link.id = linkId;
  link.rel = 'stylesheet';
  link.href = 'https://fonts.loli.net/css2?family=' + f.google + '&display=swap';
  document.head.appendChild(link);
}

/** 应用整页字体到 --page-font；空值恢复系统默认 */
function spApplyPageFont(id) {
  const stack = spPageFontStack(id);
  if (!stack) {
    document.documentElement.style.removeProperty('--page-font');
    return;
  }
  spLoadPageFont(id);
  document.documentElement.style.setProperty('--page-font', stack);
}

/** 应用深浅模式（light/dark/system），system 实时跟随系统深浅 */
function setThemeMode(mode) {
  const root = document.documentElement;
  root.dataset.mode = mode === 'system' ? 'system' : mode;
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  root.dataset.theme = mode === 'system' ? (dark.matches ? 'dark' : 'light') : mode;
}

/**
 * IRIS 风格：鼠标跟随晕光。把指针位置平滑写入 --sp-mx / --sp-my，
 * 由 themes.css 的 .style-fx 径向渐变消费；仅在 iris + 精细指针 + 未减弱动效时启用。
 */
function spIrisField() {
  const root = document.documentElement;
  if (root.dataset.style !== 'iris' || window.__spIrisField) return;
  if (!window.matchMedia || !window.matchMedia('(pointer: fine)').matches) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  window.__spIrisField = true;

  let targetX = 72, targetY = 22, curX = 72, curY = 22, trailX = 72, trailY = 22, raf = 0;
  const loop = () => {
    curX += (targetX - curX) * 0.07;
    curY += (targetY - curY) * 0.07;
    // 第二层拖尾光晕：更慢的跟随，形成流动的视差层次，避免单点"手电筒"感
    trailX += (curX - trailX) * 0.035;
    trailY += (curY - trailY) * 0.035;
    root.style.setProperty('--sp-mx', curX.toFixed(2) + '%');
    root.style.setProperty('--sp-my', curY.toFixed(2) + '%');
    root.style.setProperty('--sp-mx2', trailX.toFixed(2) + '%');
    root.style.setProperty('--sp-my2', trailY.toFixed(2) + '%');
    // 收敛后停止 rAF，避免空闲时持续耗电
    if (Math.abs(targetX - curX) < 0.05 && Math.abs(targetY - curY) < 0.05 &&
        Math.abs(curX - trailX) < 0.05 && Math.abs(curY - trailY) < 0.05) { raf = 0; return; }
    raf = requestAnimationFrame(loop);
  };
  window.addEventListener('pointermove', (e) => {
    targetX = (e.clientX / window.innerWidth) * 100;
    targetY = (e.clientY / window.innerHeight) * 100;
    if (!raf) raf = requestAnimationFrame(loop);
  }, { passive: true });
}

/** 指针跟随型主题（卡片内聚光）：把指针在卡片内的相对位置写入 --px / --py */
function spCardPointerGlow() {
  if (!window.matchMedia || !window.matchMedia('(pointer: fine)').matches) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // 只绑定一次；风格在运行期切换时按当前 data-style 判断，避免切换后失效
  if (window.__spCardPointerGlow) return;
  window.__spCardPointerGlow = true;

  document.addEventListener('pointermove', (e) => {
    const style = document.documentElement.dataset.style;
    if (style !== 'iris' && style !== 'aurora' && style !== 'liquid-glass') return;
    const card = e.target && e.target.closest ? e.target.closest('.card') : null;
    if (!card) return;
    const r = card.getBoundingClientRect();
    if (!r.width || !r.height) return;
    card.style.setProperty('--px', (((e.clientX - r.left) / r.width) * 100).toFixed(1) + '%');
    card.style.setProperty('--py', (((e.clientY - r.top) / r.height) * 100).toFixed(1) + '%');
  }, { passive: true });
}

/** 主题：localStorage 手动锁定 > 后端默认设置；风格主题由 theme_style 决定；返回当前模式 */
function applyTheme(settings) {
  const root = document.documentElement;
  const style = settings && SP_STYLES.includes(settings.theme_style) ? settings.theme_style : 'liquid-glass';
  // 切换风格时给表面元素一段颜色过渡，避免整套配色硬切
  const prev = root.dataset.style;
  if (prev && prev !== style) {
    root.classList.add('sp-theme-swap');
    clearTimeout(window.__spThemeSwapTimer);
    window.__spThemeSwapTimer = setTimeout(() => root.classList.remove('sp-theme-swap'), 260);
  }
  root.dataset.style = style;
  try { localStorage.setItem('sp_style', style); } catch (e) { /* 隐私模式忽略 */ }

  /* 卡片图标大小：后台设置（0 = 跟随各主题自带尺寸；Tab标签页主题不参与）
     主题切换时可能只传 theme_style，这里用上一次的值兜底 */
  const rawIcon = settings && settings.card_icon_size;
  const iconSize = rawIcon != null
    ? Math.min(Math.max(parseInt(rawIcon, 10) || 0, 0), 96)
    : (window.__spIconSize || 0);
  window.__spIconSize = iconSize;
  if (style === 'wetab' || iconSize <= 0) {
    root.removeAttribute('data-card-icon');
    root.style.removeProperty('--card-icon-size');
  } else {
    root.setAttribute('data-card-icon', '1');
    root.style.setProperty('--card-icon-size', iconSize + 'px');
  }

  const saved = localStorage.getItem('sp_theme');
  const mode = saved === 'light' || saved === 'dark' || saved === 'system'
    ? saved
    : (settings && ['light', 'dark', 'system'].includes(settings.default_theme) ? settings.default_theme : 'system');
  setThemeMode(mode);
  spIrisField();
  spCardPointerGlow();

  // 跟随系统：系统深浅变化时实时切换（仅绑定一次）
  if (!window.__spSysThemeHook) {
    window.__spSysThemeHook = true;
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (document.documentElement.dataset.mode === 'system') {
        setThemeMode('system');
        if (typeof updateThemeBtn === 'function' && document.getElementById('toolTheme')) updateThemeBtn();
      }
    });
  }
  return mode;
}

/* ================= PWA Service Worker 注册 ================= */
/** 注册 SW，仅 https 或 localhost 环境下启用。
 *  Docker 版：不显示 update-ready 提示（镜像更新靠 docker pull + 重启，用户自己知道），
 *  updatefound 事件仅静默等下次刷新生效；skipWaiting POST 保留以备未来手动更新。
 */
function spRegisterSW() {
  if (!('serviceWorker' in navigator)) return;
  // 安全上下文：HTTPS / localhost / 127.0.0.1 / 内网私有 IP 段（自托管场景）
  const hn = location.hostname;
  const isPrivateIP = /^(10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+|\[?[fF][cdCD][0-9a-fA-F:]+\]?)$/.test(hn);
  const isSecure = location.protocol === 'https:' || hn === 'localhost' || hn === '127.0.0.1' || isPrivateIP;
  if (!isSecure) return;
  window.addEventListener('load', () => {
    // 用绝对路径注册：/read/{id} 等二级路径页面下相对路径会解析成 /read/sw.js（返回 HTML）导致注册失败
    navigator.serviceWorker.register('/sw.js').then(reg => {
      reg.addEventListener('updatefound', () => {
        const newSW = reg.installing;
        if (!newSW) return;
        newSW.addEventListener('statechange', () => {
          if (newSW.state === 'installed' && navigator.serviceWorker.controller) {
            // 有新版本可用，显示更新提示
            const box = document.getElementById('updateReady');
            if (box) {
              box.hidden = false;
              const btn = document.getElementById('updateApplyBtn');
              if (btn && !btn._bound) {
                btn._bound = true;
                btn.onclick = () => {
                  navigator.serviceWorker.getRegistration().then(r => {
                    if (r && r.waiting) {
                      r.waiting.postMessage({ type: 'SKIP_WAITING' });
                      r.waiting.addEventListener('statechange', () => {
                        if (r.waiting.state === 'activated') location.reload();
                      });
                    }
                  });
                };
              }
            }
          }
        });
      });
    }).catch(err => console.warn('[PWA] SW register failed:', err));
    // 接收已激活 SW 的 postMessage（SKIP_WAITING 触发后 reload）
    navigator.serviceWorker.addEventListener('message', ev => {
      if (ev.data && ev.data.type === 'CLIENTS_CLAIM') location.reload();
    });
  });
}
// 立即尝试注册（api.js 被所有页面加载，统一入口）
spRegisterSW();
