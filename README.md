# 声谱 VocalScore

> 唱一句，谱一页。把随口哼唱的旋律，自动整理成五线谱或简谱。

在线使用：**https://v59n5vpr45-hue.github.io/vocal-score/**

一个完全在浏览器本地运行的人声听写工具。它通过麦克风录下一段单声部演唱，逐帧分析音高与节奏，估计调性和速度，然后生成可切换、可编辑、可导出的五线谱 / 简谱。

![声谱界面](docs/screenshot.png)

## 功能

- **在线录音**：浏览器麦克风录制，实时显示波形、输入电平和当前音高；支持 WAV / MP3 / M4A / OGG 上传，也内置一段可试听的原创示例。
- **音高识别**：YIN 基频检测 + 中值平滑 + 八度清理，输出半音级旋律。
- **节奏识别**：起音能量包络、速度估计、拍点对齐和十六分音符量化；自动补全休止符与跨小节延音。
- **调性判断**：基于 Krumhansl–Schmuckler 音级轮廓的调性估计，可在界面中修改。
- **双谱式输出**：同一个旋律模型实时排版为五线谱（VexFlow）或简谱（自绘 SVG），可切换、可缩放。
- **可编辑谱面**：调整曲名、调号、BPM、拍号，显示音名；播放时高亮当前音符。
- **试听与导出**：内置合成器试听、节拍器、0.75–1.5× 变速；导出 PNG、SVG、MIDI，或通过浏览器打印为 PDF。
- **隐私优先**：无后端、无上传、无第三方字体或分析服务。音频和乐谱只存在于当前浏览器标签页。

## 本地运行

```bash
pnpm install
pnpm dev
# http://127.0.0.1:5180
```

生产构建与本地预览：

```bash
pnpm build
pnpm serve
# 静态服务 http://127.0.0.1:5180/
```

测试：

```bash
pnpm test
```

## 在本机常驻运行（Windows）

如果需要关掉 DSH 后网站仍然能打开，可以注册一个当前用户的计划任务：

```powershell
pnpm build
powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1
```

它会创建 `VocalScore-Web` 计划任务，登录 Windows 时自动启动 `server.mjs`，并由任务计划程序在异常退出后重试。健康检查地址为 `http://127.0.0.1:5180/health`，日志写入 `site.log`。

卸载常驻任务：

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall-autostart.ps1
```

注意：这只是让网站**在这台电脑上**常驻。它只监听 `127.0.0.1`，不能从外网或手机直接访问。

### 公网访问（Cloudflare Quick Tunnel）

这台机器已经安装了 `cloudflared`，并注册了 `VocalScore-Public` 计划任务。登录 Windows 后它会自动建立一条 HTTPS 公网隧道，把本机站点暴露到 `https://*.trycloudflare.com`。

当前公网地址会写入：

```text
public-url.txt
```

安装 / 卸载公网隧道的计划任务：

```powershell
powershell -ExecutionPolicy Bypass -File .\install-public.ps1
powershell -ExecutionPolicy Bypass -File .\uninstall-public.ps1
```

注意事项：

- Quick Tunnel 不需要账号，但**没有可用性保证**，地址在隧道或电脑重启后会变化；它不是固定域名。
- 电脑关机、休眠或断网时，公网地址会失效。
- 需要「固定域名 + 电脑关机也能访问」时，请把 `dist/` 部署到 Cloudflare Pages、Netlify、Vercel、GitHub Pages 等静态托管平台。这个项目是纯静态站点，部署时不需要后端；麦克风要求托管地址使用 HTTPS。

## 部署到 GitHub Pages

这个仓库使用 GitHub Pages 的 **main 分支 /docs 目录** 发布，不需要 Actions，也不需要后端。

首次或更新发布：

```bash
pnpm install
pnpm build:pages
git add docs
git commit -m "Update GitHub Pages build"
git push
```

然后在 GitHub 仓库的 **Settings → Pages** 中把 Source 设为：

```text
Deploy from a branch
Branch: main
Folder: /docs
```

发布地址是：

```text
https://<你的用户名>.github.io/<仓库名>/
```

`vite.config.ts` 使用了相对 `base: './'`，所以项目页（`/vocal-score/`）和用户主页都能正常加载 JS、CSS 和录音分析 Worker。麦克风在 GitHub Pages 的 HTTPS 地址下可用。

> `docs/screenshot.png` 是 README 的截图，也会随 Pages 一起发布，不影响站点。

## 浏览器要求

推荐最新版 Chrome / Edge / Safari。麦克风录音需要安全上下文（`localhost` 或 HTTPS）；直接以 `file://` 打开页面时浏览器不会授予麦克风权限。首次录音需要在浏览器弹窗中允许麦克风。

## 识别流程

1. **解码与重采样**：将录音混为单声道，重采样到 22.05 kHz。
2. **逐帧音高**：1024 点帧长、256 点 hop 的 YIN 检测，得到频率、清晰度和 RMS。
3. **有声帧筛选**：自适应噪声门限过滤环境噪声，平滑音高轨迹。
4. **音符切分**：按音高稳定性与停顿切分，并用起音能量切开同音重复的咬字。
5. **速度与调性**：用起音包络自相关估计速度，再以音符时值加权估计调性。
6. **量化排版**：按 1/16 拍网格量化，处理小节线、跨小节延音、休止符与附点；再交给五线谱或简谱渲染器。

识别结果是「听写」，不是修音：它会尽量记录你实际唱出的音高和时值。音准偏差会归到最近的半音，节拍自由度较高时可以通过 BPM 和拍号手动修正。

## 使用建议

- 在安静环境中，麦克风离嘴 15–25 cm。
- 一次只唱一条单声部旋律；不要同时唱和声，也尽量不要有伴奏串音。
- 用「啦」「啊」或直接唱歌词都可以；清晰的咬字有助于节奏切分。
- 录音最长 60 秒，上传音频最长 90 秒。
- 识别后可先播放试听，再按需要修改调号 / BPM / 拍号。

## 项目结构

```
src/
  audio/
    pitch.ts          YIN 基频检测与信号工具
    analyze.ts        帧分析、音符切分、速度 / 调性估计
    analysis.worker.ts  Web Worker 入口
    score.ts          量化、小节切分、休止符与渲染事件
    theory.ts         调号、音名拼写、简谱级数、调性检测
    playback.ts       Web Audio 合成器与节拍器
    demo.ts           内置示例旋律
  notation/
    renderStaff.ts    VexFlow 五线谱排版
    renderJianpu.ts   简谱 SVG 排版
    export.ts         SVG / PNG / MIDI / 打印导出
  components/         录音室、波形、谱面、图标
  hooks/useRecorder.ts 录音、上传、解码、Worker 调度
server.mjs           生产静态文件服务器（/health、缓存、SPA fallback）
start-site.ps1       本地服务计划任务入口
start-public.ps1     公网隧道计划任务入口
install-autostart.ps1 / uninstall-autostart.ps1
                     注册 / 移除 Windows 登录自启任务
install-public.ps1 / uninstall-public.ps1
                     注册 / 移除公网 Quick Tunnel 任务
```

## 已知限制

- 只支持单声部人声；合唱、和声、强伴奏会影响识别。
- 「调号」只改变五线谱 / 简谱的调号与音名拼写，不改变实际音高，也不会移调。
- 不生成歌词，也不做歌词对齐。
- 自动速度 / 调性可能把快歌判断成半速或把关系大小调判断反；可在界面中即时修正。
- 五线谱跨系统的延音线暂不绘制；同一行内的延音线会正常显示。
- 识别质量取决于录音环境、麦克风距离和演唱的稳定程度。
