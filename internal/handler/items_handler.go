package handler

import (
	"context"
	"crypto/md5"
	"database/sql"
	"encoding/hex"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"

	"solarpanel/internal/auth"
	"solarpanel/internal/config"
	"solarpanel/internal/db"
	"solarpanel/internal/urlutil"
)

type ItemsHandler struct {
	cfg *config.Config
}

func NewItemsHandler(cfg *config.Config) *ItemsHandler {
	return &ItemsHandler{cfg: cfg}
}

// ItemRow 卡片行
type ItemRow struct {
	ID          int    `json:"id"`
	GroupID     int    `json:"group_id"`
	Title       string `json:"title"`
	URL         string `json:"url"`
	LanURL      string `json:"lan_url"`
	Description string `json:"description"`
	IconType    string `json:"icon_type"`
	IconValue   string `json:"icon_value"`
	// IconVer 本地图标文件 mtime（秒），用于前端拼 ?v= 破缓存
	IconVer int64 `json:"icon_ver,omitempty"`
	// IconData 首屏前 N 张图标的 data URL（仅 /api/public.php 输出时填充）
	IconData   string   `json:"icon_data,omitempty"`
	IconBG     string   `json:"icon_bg"`
	OpenMethod int      `json:"open_method"`
	Sort       int      `json:"sort"`
	IsHidden   int      `json:"is_hidden"`
	UserID     int      `json:"user_id"`
	CreatedAt  string   `json:"created_at"`
	Tags       []string `json:"tags,omitempty"`
}

func isValidURL(s string) bool {
	return strings.HasPrefix(s, "http://") || strings.HasPrefix(s, "https://")
}
func isValidIconType(s string) bool {
	return s == "image" || s == "text" || s == "favicon"
}
func isValidOpenMethod(n int) bool {
	return n == 1 || n == 2 || n == 3
}

var htmlDecodeReplacer = strings.NewReplacer(
	"&amp;", "&", "&lt;", "<", "&gt;", ">", "&quot;", "\"", "&#39;", "'", "&nbsp;", " ",
)

var (
	reTitle      = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
	reOGTitle    = regexp.MustCompile(`(?is)<meta[^>]+(?:property|name)\s*=\s*["']og:title["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>`)
	reOGTitle2   = regexp.MustCompile(`(?is)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*(?:property|name)\s*=\s*["']og:title["'][^>]*>`)
	reTwTitle    = regexp.MustCompile(`(?is)<meta[^>]+name\s*=\s*["']twitter:title["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>`)
	reTwTitle2   = regexp.MustCompile(`(?is)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']twitter:title["'][^>]*>`)
	reMetaDesc   = regexp.MustCompile(`(?is)<meta[^>]+(?:name|property)\s*=\s*["']description["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>`)
	reMetaDesc2  = regexp.MustCompile(`(?is)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*(?:name|property)\s*=\s*["']description["'][^>]*>`)
	reOGDesc     = regexp.MustCompile(`(?is)<meta[^>]+(?:property|name)\s*=\s*["']og:description["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>`)
	reOGDesc2    = regexp.MustCompile(`(?is)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*(?:property|name)\s*=\s*["']og:description["'][^>]*>`)
	reTwDesc     = regexp.MustCompile(`(?is)<meta[^>]+name\s*=\s*["']twitter:description["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>`)
	reTwDesc2    = regexp.MustCompile(`(?is)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']twitter:description["'][^>]*>`)
	reOGImage    = regexp.MustCompile(`(?is)<meta[^>]+(?:property|name)\s*=\s*["']og:image["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>`)
	reOGImage2   = regexp.MustCompile(`(?is)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*(?:property|name)\s*=\s*["']og:image["'][^>]*>`)
	reTwImage    = regexp.MustCompile(`(?is)<meta[^>]+name\s*=\s*["']twitter:image["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>`)
	reTwImage2   = regexp.MustCompile(`(?is)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']twitter:image["'][^>]*>`)
	reKeywords   = regexp.MustCompile(`(?is)<meta[^>]+name\s*=\s*["']keywords["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>`)
	reKeywords2  = regexp.MustCompile(`(?is)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*name\s*=\s*["']keywords["'][^>]*>`)
	reSiteName   = regexp.MustCompile(`(?is)<meta[^>]+(?:property|name)\s*=\s*["'](?:og:site_name|application-name)["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>`)
	reSiteName2  = regexp.MustCompile(`(?is)<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*(?:property|name)\s*=\s*["'](?:og:site_name|application-name)["'][^>]*>`)
	reParagraph  = regexp.MustCompile(`(?is)<p[^>]*>(.*?)</p>`)
	reNoContent  = regexp.MustCompile(`(?is)<(nav|header|footer|aside|noscript|form|svg)\b[^>]*>[\s\S]*?</(nav|header|footer|aside|noscript|form|svg)>`)
	reComment    = regexp.MustCompile(`(?s)<!--.*?-->`)
	reLinkIcon   = regexp.MustCompile(`(?is)<link\b([^>]*)>`)
	reLinkRel    = regexp.MustCompile(`(?is)\brel\s*=\s*["']([^"']+)["']`)
	reLinkHref   = regexp.MustCompile(`(?is)\bhref\s*=\s*["']([^"']+)["']`)
	reLinkSizes  = regexp.MustCompile(`(?is)\bsizes\s*=\s*["']([^"']+)["']`)
	reScriptTag  = regexp.MustCompile(`(?is)<script[^>]*>[\s\S]*?</script>`)
	reStyleTag   = regexp.MustCompile(`(?is)<style[^>]*>[\s\S]*?</style>`)
	reStripTags  = regexp.MustCompile(`<[^>]+>`)
	reMultiSpace = regexp.MustCompile(`\s+`)

	// SVG 清洗规则：上传/抓取/导入的 SVG 均不可信，需移除脚本与可执行协议
	reSvgDangerTag = regexp.MustCompile(`(?is)<(iframe|embed|object|foreignObject)\b[^>]*>[\s\S]*?</(iframe|embed|object|foreignObject)>`)
	reSvgBareTag   = regexp.MustCompile(`(?is)<(iframe|embed|object|script)\b[^>]*/>`)
	reSvgEventAttr = regexp.MustCompile(`(?is)\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)`)
	reSvgBadScheme = regexp.MustCompile(`(?is)((?:xlink:)?href\s*=\s*["']\s*)(?:javascript|vbscript|data:text/html)[^"']*`)
)

// 仅拦截本机回环、链路本地（含云元数据 169.254.169.254）与 0.0.0.0/8；
// RFC1918 内网段允许访问，便于自建 NAS / 内网服务自动获取标题、描述与图标。
var privateCIDRs []*net.IPNet

func init() {
	cidrs := []string{"127.0.0.0/8", "0.0.0.0/8", "169.254.0.0/16"}
	for _, c := range cidrs {
		_, n, err := net.ParseCIDR(c)
		if err == nil {
			privateCIDRs = append(privateCIDRs, n)
		}
	}
}

func isPrivateIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsUnspecified() {
		return true
	}
	for _, c := range privateCIDRs {
		if c.Contains(ip) {
			return true
		}
	}
	return false
}

func isPrivateHost(host string) bool {
	host = strings.TrimSpace(host)
	if host == "" {
		return true
	}
	if ip := net.ParseIP(host); ip != nil {
		return isPrivateIP(ip)
	}
	ips, err := net.LookupIP(host)
	if err != nil || len(ips) == 0 {
		return true
	}
	for _, ip := range ips {
		if isPrivateIP(ip) {
			return true
		}
	}
	return false
}

// blockPrivateDial 在建立连接时校验真实目标 IP，防止 DNS 重绑定绕过前置域名检查
func blockPrivateDial(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	if isPrivateIP(net.ParseIP(host)) {
		return fmt.Errorf("blocked private address: %s", host)
	}
	return nil
}

// 共享 Transport：连接池复用，避免每次抓取都重新建连（TLS 握手是主要耗时）
var safeHTTPTransport = &http.Transport{
	Proxy: nil, ForceAttemptHTTP2: false,
	MaxIdleConns: 32, MaxIdleConnsPerHost: 6,
	IdleConnTimeout: 30 * time.Second, TLSHandshakeTimeout: 10 * time.Second,
	ExpectContinueTimeout: 1 * time.Second,
	DialContext: (&net.Dialer{
		Timeout:   8 * time.Second,
		KeepAlive: 30 * time.Second,
		Control:   blockPrivateDial,
	}).DialContext,
}

func newSafeHTTPClient(timeout time.Duration) *http.Client {
	client := &http.Client{Timeout: timeout, Transport: safeHTTPTransport}
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return fmt.Errorf("too many redirects")
		}
		if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
			return fmt.Errorf("redirect to non-http scheme")
		}
		if isPrivateHost(req.URL.Hostname()) {
			return fmt.Errorf("redirect to private IP")
		}
		return nil
	}
	return client
}

func md5Hex(s string) string {
	h := md5.Sum([]byte(s))
	return hex.EncodeToString(h[:])
}

// 以最终页面 URL 为基准解析相对/协议相对地址，兼容重定向后的域名与子路径
func absolutizeURL(href string, base *url.URL) string {
	href = strings.TrimSpace(href)
	if href == "" {
		return ""
	}
	href = htmlDecodeReplacer.Replace(href)
	u, err := url.Parse(href)
	if err != nil {
		return ""
	}
	abs := base.ResolveReference(u)
	if abs.Scheme != "http" && abs.Scheme != "https" {
		return ""
	}
	return abs.String()
}

// extractIconLinks 兼容旧调用：仅解析 HTML 中的 <link rel=icon>，按质量排序并补 /favicon.ico
func extractIconLinks(html string, base *url.URL) []string {
	cands := extractIconCandidates(html, base)
	sort.SliceStable(cands, func(i, j int) bool { return cands[i].Score > cands[j].Score })
	seen := make(map[string]bool, len(cands)+1)
	out := make([]string, 0, len(cands)+1)
	for _, c := range cands {
		if seen[c.URL] {
			continue
		}
		seen[c.URL] = true
		out = append(out, c.URL)
	}
	ico := base.Scheme + "://" + base.Host + "/favicon.ico"
	if !seen[ico] {
		out = append(out, ico)
	}
	return out
}

func sanitizeSVG(data []byte) []byte {
	s := string(data)
	s = reScriptTag.ReplaceAllString(s, "")
	s = reSvgDangerTag.ReplaceAllString(s, "")
	s = reSvgBareTag.ReplaceAllString(s, "")
	s = reSvgEventAttr.ReplaceAllString(s, "")
	s = reSvgBadScheme.ReplaceAllString(s, `${1}#`)
	return []byte(s)
}

func extFromURL(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	p := u.Path
	idx := strings.LastIndex(p, ".")
	if idx == -1 {
		return ""
	}
	ext := strings.ToLower(p[idx:])
	if len(ext) > 6 {
		return ""
	}
	return ext
}

// fetchPageHTML 抓取页面 HTML，返回最终 URL（跟随重定向后）作为相对资源解析基准
func fetchPageHTML(rawURL string) (string, *url.URL, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return "", nil, err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", nil, fmt.Errorf("unsupported scheme")
	}
	if isPrivateHost(u.Hostname()) {
		return "", nil, fmt.Errorf("private host")
	}
	client := newSafeHTTPClient(8 * time.Second)
	req, err := http.NewRequest("GET", rawURL, nil)
	if err != nil {
		return "", nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
	// Sink 前再次校验 URL，防止 request forgery
	if req.URL == nil || (req.URL.Scheme != "http" && req.URL.Scheme != "https") {
		return "", nil, fmt.Errorf("invalid request URL scheme")
	}
	if isPrivateHost(req.URL.Hostname()) {
		return "", nil, fmt.Errorf("request to private host blocked")
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 400 {
		return "", nil, fmt.Errorf("http status %d", resp.StatusCode)
	}
	ct := strings.ToLower(resp.Header.Get("Content-Type"))
	if !strings.Contains(ct, "text/html") && !strings.Contains(ct, "application/xhtml") {
		return "", nil, fmt.Errorf("not html: %s", ct)
	}
	// meta 信息都在 head，2MB 足够；避免下载整站大页面
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024))
	if err != nil {
		return "", nil, err
	}
	final := u
	if resp.Request != nil && resp.Request.URL != nil {
		final = resp.Request.URL
	}
	return string(body), final, nil
}

// iconFetchSem 全局图标抓取并发闸门：单次选优最多 12 个候选，
// 批量剪藏/后台迁移可能同时发起多组，若无全局限流会把出站连接打满。
var iconFetchSem = make(chan struct{}, 4)

func fetchIconBytes(ctx context.Context, rawURL string, timeout time.Duration) ([]byte, string, error) {
	// 全局限流：等待名额，或上下文取消（候选聚合到期）时立即退出
	select {
	case iconFetchSem <- struct{}{}:
		defer func() { <-iconFetchSem }()
	case <-ctx.Done():
		return nil, "", ctx.Err()
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, "", err
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, "", fmt.Errorf("unsupported scheme")
	}
	if isPrivateHost(u.Hostname()) {
		return nil, "", fmt.Errorf("private host")
	}
	reqCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	client := newSafeHTTPClient(timeout)
	req, err := http.NewRequestWithContext(reqCtx, "GET", u.String(), nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")
	req.Header.Set("Accept", "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8")
	req.Header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 400 {
		return nil, "", fmt.Errorf("http status %d", resp.StatusCode)
	}
	cl := resp.Header.Get("Content-Length")
	if cl != "" {
		var n int64
		fmt.Sscanf(cl, "%d", &n)
		if n > 2*1024*1024 {
			return nil, "", fmt.Errorf("too large")
		}
	}
	ct := strings.ToLower(resp.Header.Get("Content-Type"))
	body, err := io.ReadAll(io.LimitReader(resp.Body, 2*1024*1024+1))
	if err != nil {
		return nil, "", err
	}
	if len(body) > 2*1024*1024 {
		return nil, "", fmt.Errorf("too large")
	}
	return body, ct, nil
}

var faviconExts = []string{".png", ".ico", ".svg", ".jpg", ".gif", ".webp"}

// iconHostKey 校验并归一化站点主机名，仅允许字母、数字与 .-_:，
// 保证参与文件名生成的输入不含路径分隔符等危险字符
func iconHostKey(host string) string {
	host = strings.ToLower(strings.TrimSpace(host))
	if host == "" || len(host) > 253 {
		return ""
	}
	for i := 0; i < len(host); i++ {
		c := host[i]
		if (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '_' || c == ':' {
			continue
		}
		return ""
	}
	return host
}

func saveFavicon(cfg *config.Config, host, ext string, data []byte) string {
	host = iconHostKey(host)
	if host == "" {
		return ""
	}
	md5h := md5Hex(host)
	dir := filepath.Join(cfg.UploadDir, "favicon")
	os.MkdirAll(dir, 0755)
	// 扩展名只可能来自固定白名单常量，杜绝外部字符串进入文件名
	ext = normalizeFaviconExt(ext)
	if !validIconData(data, ext) {
		return ""
	}
	if ext == ".svg" {
		data = sanitizeSVG(data)
	}
	// 位图统一缩到 ≤64px（转 PNG），卡片实际只显示 52~58px，原图浪费带宽与解码时间
	data, ext = optimizeFaviconImage(data, ext)
	// 文件名由 md5(host) + 白名单扩展名组成；再显式校验最终路径仍落在 favicon 目录内
	base := filepath.Clean(dir)
	p := filepath.Clean(filepath.Join(base, md5h+normalizeFaviconExt(ext)))
	if !strings.HasPrefix(p, base+string(os.PathSeparator)) {
		return ""
	}
	if err := os.WriteFile(p, data, 0644); err != nil {
		return ""
	}
	// 同 host 的旧扩展名文件（如旧 256px .ico）不再需要，避免读到旧图
	for _, e := range faviconExts {
		if e == ext {
			continue
		}
		os.Remove(filepath.Join(base, md5h+e))
	}
	info, err := os.Stat(p)
	if err != nil || info.Size() < 50 {
		os.Remove(p)
		return ""
	}
	return "/frontend/uploads/favicon/" + md5h + ext
}

var faviconFallbackServices = []string{
	"https://favicon.cccyun.cc/%s",
	"https://favicon.im/%s?larger=true",
	"https://icon.horse/icon/%s",
	"https://www.google.com/s2/favicons?domain=%s&sz=128",
}

// normalizeFaviconExt 把外部传入的扩展名归一化到固定白名单常量，
// 保证拼进文件名的部分不可能包含目录分隔符或其他用户可控字符
func normalizeFaviconExt(ext string) string {
	switch strings.ToLower(strings.TrimSpace(ext)) {
	case ".png", "png":
		return ".png"
	case ".ico", "ico":
		return ".ico"
	case ".svg", "svg":
		return ".svg"
	case ".jpg", ".jpeg", "jpg", "jpeg":
		return ".jpg"
	case ".gif", "gif":
		return ".gif"
	case ".webp", "webp":
		return ".webp"
	default:
		return ".png"
	}
}

func extractExtFromCT(ct string) string {
	switch {
	case strings.Contains(ct, "svg"):
		return ".svg"
	case strings.Contains(ct, "png"):
		return ".png"
	case strings.Contains(ct, "jpeg") || strings.Contains(ct, "jpg"):
		return ".jpg"
	case strings.Contains(ct, "gif"):
		return ".gif"
	case strings.Contains(ct, "webp"):
		return ".webp"
	case strings.Contains(ct, "x-icon") || strings.Contains(ct, "icon"):
		return ".ico"
	default:
		return ""
	}
}

func detectImageExt(data []byte) string {
	if len(data) < 4 {
		return ""
	}
	if data[0] == 0x89 && data[1] == 0x50 && data[2] == 0x4E && data[3] == 0x47 {
		return ".png"
	}
	if data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF {
		return ".jpg"
	}
	if data[0] == 0x47 && data[1] == 0x49 && data[2] == 0x46 && data[3] == 0x38 {
		return ".gif"
	}
	if data[0] == 0x00 && data[1] == 0x00 && data[2] == 0x01 && data[3] == 0x00 {
		return ".ico"
	}
	if len(data) >= 12 && data[0] == 0x52 && data[1] == 0x49 && data[2] == 0x46 && data[3] == 0x46 &&
		data[8] == 0x57 && data[9] == 0x45 && data[10] == 0x42 && data[11] == 0x50 {
		return ".webp"
	}
	if strings.Contains(string(data[:min(len(data), 512)]), "<svg") {
		return ".svg"
	}
	return ""
}

// trySaveIconFromCandidates 把调用方给定的顺序视为优先级，交给统一的质量选优逻辑
func trySaveIconFromCandidates(cfg *config.Config, host string, candidates []string) string {
	cands := make([]iconCandidate, 0, len(candidates))
	for i, u := range candidates {
		cands = append(cands, iconCandidate{URL: u, Score: 20 - i})
	}
	return fetchBestIcon(cfg, host, cands)
}

func isPrivateHostMustParse(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return true
	}
	return isPrivateHost(u.Hostname())
}

func firstMetaContent(html string, patterns ...*regexp.Regexp) string {
	for _, re := range patterns {
		if m := re.FindStringSubmatch(html); m != nil {
			if v := cleanText(htmlDecodeReplacer.Replace(m[1])); v != "" {
				return v
			}
		}
	}
	return ""
}

// cleanText 去掉零宽字符、压缩空白，避免把缩进/换行带进标题与简介
func cleanText(s string) string {
	s = strings.NewReplacer("\u200b", "", "\u200c", "", "\u200d", "", "\ufeff", "", "\u00a0", " ").Replace(s)
	return strings.TrimSpace(reMultiSpace.ReplaceAllString(s, " "))
}

// firstParagraphText 从正文首段提取简介；剔除导航/页脚/脚本等噪声，避免整页文字被当成简介
func firstParagraphText(html string) string {
	cleaned := reComment.ReplaceAllString(html, " ")
	cleaned = reScriptTag.ReplaceAllString(cleaned, " ")
	cleaned = reStyleTag.ReplaceAllString(cleaned, " ")
	cleaned = reNoContent.ReplaceAllString(cleaned, " ")
	for _, m := range reParagraph.FindAllStringSubmatch(cleaned, -1) {
		t := cleanText(reStripTags.ReplaceAllString(m[1], " "))
		if len([]rune(t)) >= 12 {
			return t
		}
	}
	return ""
}

func extractMeta(html string) (title, description string) {
	title = firstMetaContent(html, reOGTitle, reOGTitle2, reTwTitle, reTwTitle2)
	if title == "" {
		if m := reTitle.FindStringSubmatch(html); m != nil {
			title = cleanText(reStripTags.ReplaceAllString(m[1], " "))
		}
	}
	if title == "" {
		title = firstMetaContent(html, reSiteName, reSiteName2)
	}
	// 简介优先级：og → twitter → meta description → 正文首段（不再用 keywords 凑数）
	description = firstMetaContent(html, reOGDesc, reOGDesc2, reTwDesc, reTwDesc2, reMetaDesc, reMetaDesc2)
	if description == "" {
		description = firstParagraphText(html)
	}
	if runes := []rune(title); len(runes) > 50 {
		title = strings.TrimSpace(string(runes[:50]))
	}
	if runes := []rune(description); len(runes) > 120 {
		description = strings.TrimSpace(string(runes[:120])) + "…"
	}
	return title, description
}

// ===== Dispatch 与 CRUD =====

func (h *ItemsHandler) Dispatch(w http.ResponseWriter, r *http.Request) {
	action := r.URL.Query().Get("action")
	switch action {
	case "", "list":
		h.List(w, r)
	case "edit":
		h.Edit(w, r)
	case "delete":
		h.Delete(w, r)
	case "batch_move":
		h.BatchMove(w, r)
	case "batch_delete":
		h.BatchDelete(w, r)
	case "sort":
		h.Sort(w, r)
	case "sort_batch":
		h.SortBatch(w, r)
	case "toggle_hidden":
		h.ToggleHidden(w, r)
	case "favicon":
		h.FaviconCandidates(w, r)
	case "favicon_save":
		h.FaviconSave(w, r)
	case "favicon_batch_start":
		h.FaviconBatchStart(w, r)
	case "favicon_batch_status":
		h.FaviconBatchStatus(w, r)
	case "favicon_batch_cancel":
		h.FaviconBatchCancel(w, r)
	case "fetch_meta":
		h.FetchMeta(w, r)
	default:
		Fail(w, "未知操作")
	}
}

func scanItem(row *sql.Row) (*ItemRow, error) {
	var it ItemRow
	// 旧库（V2 导入）created_at 为 NULL，直接扫进 string 会报错，这里做空值兜底
	var createdAt sql.NullString
	err := row.Scan(&it.ID, &it.GroupID, &it.Title, &it.URL, &it.LanURL, &it.Description,
		&it.IconType, &it.IconValue, &it.IconBG, &it.OpenMethod, &it.Sort, &it.IsHidden,
		&it.UserID, &createdAt)
	if err != nil {
		return &it, err
	}
	it.CreatedAt = createdAt.String
	it.Tags = loadItemTags(it.ID)
	return &it, nil
}

// FaviconCandidates 返回站点图标候选列表（只解析页面，不下载、不落盘）
func (h *ItemsHandler) FaviconCandidates(w http.ResponseWriter, r *http.Request) {
	// 会触发服务端外网请求，仅编辑者及以上可用
	if s := auth.GetSessionFromRequest(r); s == nil || (s.Role != "admin" && s.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	rawURL := r.URL.Query().Get("url")
	if rawURL == "" {
		Fail(w, "url 不能为空")
		return
	}
	if !isValidURL(rawURL) {
		Fail(w, "URL 必须以 http:// 或 https:// 开头")
		return
	}
	list, err := siteFaviconCandidates(rawURL)
	if err != nil {
		Fail(w, "获取站点图标列表失败："+err.Error())
		return
	}
	OK(w, map[string]any{"list": list, "count": len(list)})
}

// FaviconSave 下载用户选中的图标并落盘，返回可访问的静态路径
func (h *ItemsHandler) FaviconSave(w http.ResponseWriter, r *http.Request) {
	if s := auth.GetSessionFromRequest(r); s == nil || (s.Role != "admin" && s.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	rawURL := r.URL.Query().Get("url")
	if rawURL == "" {
		Fail(w, "url 不能为空")
		return
	}
	if !isValidURL(rawURL) {
		Fail(w, "URL 必须以 http:// 或 https:// 开头")
		return
	}
	if h.cfg == nil {
		Fail(w, "handler 未初始化")
		return
	}
	// site 为卡片站点地址，用于按站点 host 去重存储；未传时回退到图标地址的 host
	site := r.URL.Query().Get("site")
	saved, err := downloadFavicon(h.cfg, hostOfURL(site), rawURL)
	if err != nil {
		Fail(w, "保存图标失败："+err.Error())
		return
	}
	OK(w, map[string]any{"url": saved})
}

// metaCacheEntry 页面元信息内存缓存：重复点击「自动获取」不再重新抓页面
type metaCacheEntry struct {
	title string
	desc  string
	icon  string // 自动选优后的本地图标路径（为空表示本站没抓到）
	ok    bool
	at    time.Time
}

var metaCache sync.Map // key -> metaCacheEntry

const (
	metaCacheTTL     = 30 * time.Minute
	metaCacheFailTTL = 2 * time.Minute
)

func metaCacheKey(u *url.URL) string {
	p := u.EscapedPath()
	if p == "" {
		p = "/"
	}
	return strings.ToLower(u.Scheme + "://" + u.Host + p)
}

func (h *ItemsHandler) FetchMeta(w http.ResponseWriter, r *http.Request) {
	// 会触发服务端外网请求，仅编辑者及以上可用
	if s := auth.GetSessionFromRequest(r); s == nil || (s.Role != "admin" && s.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	rawURL := r.URL.Query().Get("url")
	if rawURL == "" {
		Fail(w, "url 不能为空")
		return
	}
	if !isValidURL(rawURL) {
		Fail(w, "URL 必须以 http:// 或 https:// 开头")
		return
	}
	if h.cfg == nil {
		Fail(w, "handler 未初始化")
		return
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		Fail(w, "URL 解析失败")
		return
	}
	host := strings.ToLower(u.Hostname())
	if isPrivateHost(host) {
		// 允许 192.168 / 10 / 172.16 等内网地址；仅拦截本机回环与链路本地
		Fail(w, "禁止访问本机回环或链路本地地址")
		return
	}

	resp := map[string]any{"title": "", "description": "", "warn": "", "icon": ""}
	// icon=1 时顺带自动选优站点图标（标题/描述与图标一次请求返回，避免前端再发一次抓取）
	wantIcon := r.URL.Query().Get("icon") == "1"

	key := metaCacheKey(u)
	var entry metaCacheEntry
	hit := false
	if v, ok := metaCache.Load(key); ok {
		e := v.(metaCacheEntry)
		ttl := metaCacheTTL
		if !e.ok {
			ttl = metaCacheFailTTL
		}
		if time.Since(e.at) < ttl {
			entry, hit = e, true
		}
	}

	if hit {
		resp["title"] = entry.title
		resp["description"] = entry.desc
		resp["cached"] = true
		if !entry.ok {
			resp["warn"] = "站点暂时无法访问，已使用缓存结果"
		}
		if wantIcon {
			resp["icon"] = entry.icon
			// 上次没抓到图标（超时/反爬）时补抓一次，避免命中缓存后永远拿不到图
			if entry.icon == "" {
				if p, ierr := autoPickFaviconFromURL(h.cfg, rawURL); ierr == nil {
					entry.icon = p
					resp["icon"] = p
					metaCache.Store(key, entry)
				}
			}
		}
	} else {
		html, base, ferr := fetchPageHTML(rawURL)
		entry = metaCacheEntry{at: time.Now()}
		if ferr != nil {
			resp["warn"] = "无法访问目标站点：" + ferr.Error()
			// 页面抓不到（反爬/超时）时仍尝试默认路径与公共图标源
			if wantIcon {
				if p, ierr := autoPickFavicon(h.cfg, host, u, ""); ierr == nil {
					entry.icon = p
					resp["icon"] = p
				}
			}
		} else {
			entry.ok = true
			if base != nil {
				host = strings.ToLower(base.Hostname())
			}
			entry.title, entry.desc = extractMeta(html)
			if entry.title == "" {
				// 连 title 都没有的站点，用域名兜底，保证标题框一定有值
				entry.title = strings.TrimPrefix(host, "www.")
			}
			resp["title"] = entry.title
			resp["description"] = entry.desc
			if wantIcon {
				// 复用已抓到的 HTML，避免为图标再请求一次页面
				if p, ierr := autoPickFavicon(h.cfg, host, base, html); ierr == nil {
					entry.icon = p
					resp["icon"] = p
				}
			}
		}
		metaCache.Store(key, entry)
	}
	OK(w, resp)
}

func (h *ItemsHandler) List(w http.ResponseWriter, r *http.Request) {
	query := "SELECT id, group_id, title, url, lan_url, description, icon_type, icon_value, icon_bg, open_method, sort, is_hidden, user_id, created_at FROM items"
	args := []any{}
	if gid := r.URL.Query().Get("group_id"); gid != "" {
		query += " WHERE group_id = ?"
		args = append(args, gid)
	}
	query += " ORDER BY sort ASC, id ASC"
	rows, err := db.DB.Query(query, args...)
	if err != nil {
		Err(w, http.StatusInternalServerError, 1, "读取卡片失败")
		return
	}
	defer rows.Close()
	var items []ItemRow
	for rows.Next() {
		var it ItemRow
		var createdAt sql.NullString
		if err := rows.Scan(&it.ID, &it.GroupID, &it.Title, &it.URL, &it.LanURL, &it.Description,
			&it.IconType, &it.IconValue, &it.IconBG, &it.OpenMethod, &it.Sort, &it.IsHidden,
			&it.UserID, &createdAt); err != nil {
			log.Printf("[items] 跳过无法解析的卡片行: %v", err)
			continue
		}
		it.CreatedAt = createdAt.String
		items = append(items, it)
	}
	if items == nil {
		items = []ItemRow{}
	}
	// 批量补齐标签，避免逐条查询
	ids := make([]int, 0, len(items))
	for _, it := range items {
		ids = append(ids, it.ID)
	}
	tagMap := loadTagsForItems(ids)
	for i := range items {
		if tags, ok := tagMap[items[i].ID]; ok {
			items[i].Tags = tags
		}
	}
	OK(w, items)
}

func (h *ItemsHandler) Edit(w http.ResponseWriter, r *http.Request) {
	sess := auth.GetSessionFromRequest(r)
	if sess == nil || (sess.Role != "admin" && sess.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	var body struct {
		ID          uint      `json:"id"`
		GroupID     uint      `json:"group_id"`
		Title       string    `json:"title"`
		URL         string    `json:"url"`
		LanURL      string    `json:"lan_url"`
		Description string    `json:"description"`
		IconType    string    `json:"icon_type"`
		IconValue   string    `json:"icon_value"`
		IconBG      string    `json:"icon_bg"`
		OpenMethod  int       `json:"open_method"`
		Sort        *int      `json:"sort"`
		IsHidden    int       `json:"is_hidden"`
		Tags        *[]string `json:"tags"`
	}
	if err := BindJSON(r, &body); err != nil {
		Fail(w, "参数错误")
		return
	}
	if body.GroupID == 0 {
		Fail(w, "请选择分组")
		return
	}
	var groupExists int
	if err := db.DB.QueryRow("SELECT COUNT(*) FROM item_groups WHERE id=?", body.GroupID).Scan(&groupExists); err != nil || groupExists == 0 {
		Fail(w, "分组不存在")
		return
	}
	if body.Title == "" {
		Fail(w, "标题不能为空")
		return
	}
	if body.URL != "" && !isValidURL(body.URL) {
		Fail(w, "URL 必须以 http:// 或 https:// 开头")
		return
	}
	if body.LanURL != "" && !isValidURL(body.LanURL) {
		Fail(w, "LAN URL 必须以 http:// 或 https:// 开头")
		return
	}
	if !isValidIconType(body.IconType) {
		Fail(w, "icon_type 必须是 image/text/favicon")
		return
	}
	if body.OpenMethod == 0 {
		body.OpenMethod = 2
	}
	if !isValidOpenMethod(body.OpenMethod) {
		Fail(w, "open_method 必须是 1/2/3")
		return
	}
	if body.IsHidden != 1 {
		body.IsHidden = 0
	}

	if body.ID == 0 {
		// 新卡片固定追加到分组末尾：旧客户端不传 sort，避免默认 0 插到最前面
		var nextSort int
		db.DB.QueryRow("SELECT COALESCE(MAX(sort), -1) + 1 FROM items WHERE group_id = ?", body.GroupID).Scan(&nextSort)
		res, err := db.DB.Exec("INSERT INTO items (group_id, title, url, lan_url, description, icon_type, icon_value, icon_bg, open_method, sort, is_hidden, url_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
			body.GroupID, body.Title, body.URL, body.LanURL, body.Description, body.IconType, body.IconValue, body.IconBG, body.OpenMethod, nextSort, body.IsHidden, urlutil.Key(body.URL))
		if err != nil {
			Fail(w, "创建失败")
			return
		}
		lastID, _ := res.LastInsertId()
		if body.Tags != nil {
			setItemTags(int(lastID), *body.Tags)
		}
		it, _ := scanItem(db.DB.QueryRow("SELECT id, group_id, title, url, lan_url, description, icon_type, icon_value, icon_bg, open_method, sort, is_hidden, user_id, created_at FROM items WHERE id=?", lastID))
		OK(w, it)
		return
	}

	// 编辑：未显式传 sort 时保留原顺序；换了分组则追加到新分组末尾
	sortVal := 0
	var curGroupID uint
	if err := db.DB.QueryRow("SELECT group_id, sort FROM items WHERE id=?", body.ID).Scan(&curGroupID, &sortVal); err != nil {
		Fail(w, "卡片不存在")
		return
	}
	if body.Sort != nil {
		sortVal = *body.Sort
	} else if curGroupID != body.GroupID {
		var nextSort int
		db.DB.QueryRow("SELECT COALESCE(MAX(sort), -1) + 1 FROM items WHERE group_id = ?", body.GroupID).Scan(&nextSort)
		sortVal = nextSort
	}

	_, err := db.DB.Exec("UPDATE items SET group_id=?, title=?, url=?, lan_url=?, description=?, icon_type=?, icon_value=?, icon_bg=?, open_method=?, sort=?, is_hidden=?, url_key=? WHERE id=?",
		body.GroupID, body.Title, body.URL, body.LanURL, body.Description, body.IconType, body.IconValue, body.IconBG, body.OpenMethod, sortVal, body.IsHidden, urlutil.Key(body.URL), body.ID)
	if err != nil {
		Fail(w, "保存失败")
		return
	}
	if body.Tags != nil {
		setItemTags(int(body.ID), *body.Tags)
	} else {
		// 标题可能变化，刷新全文索引里的标题字段
		refreshClipFTS(int(body.ID))
	}
	it, err := scanItem(db.DB.QueryRow("SELECT id, group_id, title, url, lan_url, description, icon_type, icon_value, icon_bg, open_method, sort, is_hidden, user_id, created_at FROM items WHERE id=?", body.ID))
	if err != nil {
		Fail(w, "卡片不存在")
		return
	}
	OK(w, it)
}

func (h *ItemsHandler) Delete(w http.ResponseWriter, r *http.Request) {
	sess := auth.GetSessionFromRequest(r)
	if sess == nil || (sess.Role != "admin" && sess.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	var body struct {
		ID uint `json:"id"`
	}
	if err := BindJSON(r, &body); err != nil || body.ID == 0 {
		Fail(w, "参数错误")
		return
	}
	// 先删主记录，成功后再清理快照、截图与标签，避免删除失败时文件已删卡片残留
	res, err := db.DB.Exec("DELETE FROM items WHERE id=?", body.ID)
	if err != nil {
		Fail(w, "删除失败")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		Fail(w, "卡片不存在")
		return
	}
	dropClipSnapshotWithFiles(h.cfg, int(body.ID))
	deleteItemTags(int(body.ID))
	OK(w, nil)
}

// BatchMove 批量移动卡片到指定分组（ids 传 1 条即单张移动）
func (h *ItemsHandler) BatchMove(w http.ResponseWriter, r *http.Request) {
	sess := auth.GetSessionFromRequest(r)
	if sess == nil || (sess.Role != "admin" && sess.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	var body struct {
		IDs     []uint `json:"ids"`
		GroupID uint   `json:"group_id"`
	}
	if err := BindJSON(r, &body); err != nil || len(body.IDs) == 0 || body.GroupID == 0 {
		Fail(w, "参数错误")
		return
	}
	var groupExists int
	if err := db.DB.QueryRow("SELECT COUNT(*) FROM item_groups WHERE id=?", body.GroupID).Scan(&groupExists); err != nil || groupExists == 0 {
		Fail(w, "分组不存在")
		return
	}

	var nextSort int
	db.DB.QueryRow("SELECT COALESCE(MAX(sort), -1) + 1 FROM items WHERE group_id = ?", body.GroupID).Scan(&nextSort)

	// 已在目标分组内的卡片保持原位，只把其余卡片按选中顺序追加到目标分组末尾
	moved := 0
	for _, id := range body.IDs {
		if id == 0 {
			continue
		}
		var curGroupID uint
		if err := db.DB.QueryRow("SELECT group_id FROM items WHERE id=?", id).Scan(&curGroupID); err != nil {
			continue
		}
		if curGroupID == body.GroupID {
			continue
		}
		if _, err := db.DB.Exec("UPDATE items SET group_id=?, sort=? WHERE id=?", body.GroupID, nextSort+moved, id); err != nil {
			continue
		}
		moved++
	}
	OK(w, map[string]int{"moved": moved})
}

// BatchDelete 批量删除卡片，快照/标签/全文索引随卡片一起清理
func (h *ItemsHandler) BatchDelete(w http.ResponseWriter, r *http.Request) {
	sess := auth.GetSessionFromRequest(r)
	if sess == nil || (sess.Role != "admin" && sess.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	var body struct {
		IDs []uint `json:"ids"`
	}
	if err := BindJSON(r, &body); err != nil || len(body.IDs) == 0 {
		Fail(w, "参数错误")
		return
	}
	deleted := 0
	for _, id := range body.IDs {
		if id == 0 {
			continue
		}
		// 先删主记录，成功后再清理快照与标签，避免删除失败时文件已删卡片残留
		res, err := db.DB.Exec("DELETE FROM items WHERE id=?", id)
		if err != nil {
			continue
		}
		if n, _ := res.RowsAffected(); n > 0 {
			dropClipSnapshotWithFiles(h.cfg, int(id))
			deleteItemTags(int(id))
			deleted++
		}
	}
	OK(w, map[string]int{"deleted": deleted})
}

func (h *ItemsHandler) Sort(w http.ResponseWriter, r *http.Request) {
	sess := auth.GetSessionFromRequest(r)
	if sess == nil || (sess.Role != "admin" && sess.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	var body struct {
		ID  uint   `json:"id"`
		Dir string `json:"dir"`
	}
	if err := BindJSON(r, &body); err != nil || body.ID == 0 {
		Fail(w, "参数错误")
		return
	}

	if body.Dir != "up" && body.Dir != "down" {
		Fail(w, "参数错误")
		return
	}

	var curGroupID, curSort int
	err := db.DB.QueryRow("SELECT group_id, sort FROM items WHERE id=?", body.ID).Scan(&curGroupID, &curSort)
	if err != nil {
		Fail(w, "卡片不存在")
		return
	}

	var otherSort int
	if body.Dir == "up" {
		err = db.DB.QueryRow("SELECT sort FROM items WHERE group_id=? AND sort < ? ORDER BY sort DESC, id DESC LIMIT 1", curGroupID, curSort).Scan(&otherSort)
	} else {
		err = db.DB.QueryRow("SELECT sort FROM items WHERE group_id=? AND sort > ? ORDER BY sort ASC, id ASC LIMIT 1", curGroupID, curSort).Scan(&otherSort)
	}
	if err != nil {
		Fail(w, map[string]string{"up": "已经是第一个", "down": "已经是最后一个"}[body.Dir])
		return
	}
	db.DB.Exec("UPDATE items SET sort=? WHERE id=?", otherSort, body.ID)
	var otherID int
	if body.Dir == "up" {
		db.DB.QueryRow("SELECT id FROM items WHERE group_id=? AND sort=? AND id!=? ORDER BY sort ASC, id ASC LIMIT 1", curGroupID, otherSort, body.ID).Scan(&otherID)
	} else {
		db.DB.QueryRow("SELECT id FROM items WHERE group_id=? AND sort=? AND id!=? ORDER BY sort DESC, id DESC LIMIT 1", curGroupID, otherSort, body.ID).Scan(&otherID)
	}
	if otherID > 0 {
		db.DB.Exec("UPDATE items SET sort=? WHERE id=?", curSort, otherID)
	}
	OK(w, nil)
}

func (h *ItemsHandler) SortBatch(w http.ResponseWriter, r *http.Request) {
	sess := auth.GetSessionFromRequest(r)
	if sess == nil || (sess.Role != "admin" && sess.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	var body struct {
		IDs []uint `json:"ids"`
	}
	if err := BindJSON(r, &body); err != nil || len(body.IDs) == 0 {
		Fail(w, "参数错误")
		return
	}
	tx, err := db.DB.Begin()
	if err != nil {
		Fail(w, "排序失败")
		return
	}
	defer tx.Rollback()
	for i, id := range body.IDs {
		if _, err := tx.Exec("UPDATE items SET sort=? WHERE id=?", i, id); err != nil {
			tx.Rollback()
			Fail(w, "排序失败")
			return
		}
	}
	tx.Commit()
	OK(w, nil)
}

func (h *ItemsHandler) ToggleHidden(w http.ResponseWriter, r *http.Request) {
	sess := auth.GetSessionFromRequest(r)
	if sess == nil || (sess.Role != "admin" && sess.Role != "editor") {
		Err(w, http.StatusForbidden, 1, "无操作权限")
		return
	}
	var body struct {
		ID       uint `json:"id"`
		IsHidden int  `json:"is_hidden"`
	}
	if err := BindJSON(r, &body); err != nil || body.ID == 0 {
		Fail(w, "参数错误")
		return
	}
	if body.IsHidden != 0 && body.IsHidden != 1 {
		body.IsHidden = 0
	}

	tx, err := db.DB.Begin()
	if err != nil {
		Fail(w, "保存失败")
		return
	}
	defer tx.Rollback()

	_, err = tx.Exec("UPDATE items SET is_hidden=? WHERE id=?", body.IsHidden, body.ID)
	if err != nil {
		Fail(w, "保存失败")
		return
	}
	it, err := scanItem(tx.QueryRow("SELECT id, group_id, title, url, lan_url, description, icon_type, icon_value, icon_bg, open_method, sort, is_hidden, user_id, created_at FROM items WHERE id=?", body.ID))
	if err != nil {
		Fail(w, "卡片不存在")
		return
	}
	if err := tx.Commit(); err != nil {
		Fail(w, "保存失败")
		return
	}
	OK(w, it)
}
