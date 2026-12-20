# ridgeline-audio-visualizer

<p align="center">
  <strong>基于 WebGL2 / Three.js 与 .NET WebView2 的电影级 3D 实时声学山脊音频可视化播放器</strong><br/>
  五阶段物理感地形生成 · 确定性离线 PCM 音频分析 · 左侧悬浮双语歌词 · 网易云原生桌面网关
</p>

<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white"/>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white"/>
  <img alt="Three.js" src="https://img.shields.io/badge/Three.js-0.172-000000?logo=threedotjs&logoColor=white"/>
  <img alt=".NET 10" src="https://img.shields.io/badge/.NET-10_WebView2-512BD4?logo=dotnet&logoColor=white"/>
  <img alt="License MIT" src="https://img.shields.io/badge/License-MIT-EBD07B"/>
</p>

<p align="center">
  中文文档 · <a href="./README.en.md">English</a>
</p>

---

## 画面预览

![ridgeline-audio-visualizer 歌词与右侧对齐工程 HUD 预览](./docs/assets/preview-lyrics.png)

![ridgeline-audio-visualizer 3D 冰川山谷与小节投影预览](./docs/assets/preview-ridgeline.png)

---

## 核心特性

- **五阶段电影级 3D 声学山脊可视化（Three.js / Custom GLSL）**
  - **S00 SEED / S01 CAD**：暖金点光源与局部预热 CAD 工程网格，鼓点触发贯穿竖光柱与冲击环。
  - **S02 RIBBON**：多条交错 3D 声学波带展开，768 点高精度历史曲线 + 60 Hz PCM 微细节响应。
  - **S03 GLACIER**：黑曜岩与冰川积雪程序化地形，统一高度场严格贴合主曲线与波带，前瞻包络锁死音画同步，远景多层丘陵按视差自然错落遮挡。
  - **S04 DIVE / PEAK FLYBY**：镜头贴峰俯冲、世界坐标雪地小节投影（`BAR XX`）、3D 投影峰值音高标注与 4 角落零抖动工程 HUD（实时音高 `F0`、音分偏移、`KICK / SNARE / SUB IMPACT` 毫秒瞬闪、事件概率分类器、28 段频谱条、CAD 标题栏）。
- **确定性双窗离线音频分析引擎**
  - 导入或播放在线音频时在后台分片解码，使用双窗 FFT（2048 瞬态频谱 + 4096 低频音高追踪至 85 Hz）生成确定性声学特征轨，同一首歌每次重放或任意拖拽进度条均呈现一致、可复现的真实山脉走势。
  - 在线音频解码前无缝衔接实时 `AnalyserNode` 环形缓冲并 0.4s 平滑交接。
- **独立 Windows 单文件 `.exe` + 离线单页 `.html`**
  - `desktop/` 基于 **.NET 10 + Microsoft Edge WebView2** 打包为自包含单文件 `ridgeline-audio-visualizer.exe`（免装 `.NET` 运行时），内置 `127.0.0.1` 本地服务、无跨域代理 `/api/proxy`（完整支持 `Range` 分片拖动）、纯 C# 网易云音乐接口网关 `/api/netease/*` 与官方网页登录弹窗。
  - `player/` 支持通过 `npm run offline` 输出单文件离线版 `ridgeline-audio-visualizer.html`，无需后端即可直接双击播放内置曲目或拖入本地音频。
- **歌单锁定队列、双语滚动歌词与断点续播**
  - **歌单内顺序连播**：选中云端歌单内任意歌曲后，播放队列自动锁定为该歌单，支持自动切下一首、跳过无版权曲目与分批拉取大歌单（单次最高 150–200 首）。
  - **左侧悬浮滚动歌词**：自动获取并缓存 LRC 原文与中文译文（`tlyric`），无边框上下渐隐悬浮显示，点击任意歌词行可直接跳转进度。
  - **跨重启续播进度**：首次启动显示「播放示例」，有播放记录后再次打开自动保留上次歌单、曲目与精确秒数，封面主按钮切换为 **「继续聆听」**，云端曲目自动刷新有效音源链接并精准定位续播。

---

## 快速开始

### 方式一：直接运行 Windows 桌面版（推荐）

前往 [Releases](../../releases) 下载最新的 `ridgeline-audio-visualizer.exe`，双击即可运行（需 Windows 10 / 11 系统自带的 Microsoft Edge WebView2 Runtime）。

### 方式二：从源码开发与构建

**环境要求**：
- Node.js 20+
- .NET 10 SDK（仅构建 Windows `.exe` 时需要）

```bash
# 1. 安装前端依赖
cd player
npm ci

# 2. 启动本地 Web 开发预览 (http://127.0.0.1:5178/)
npm run dev

# 3. 构建生产静态文件 + 独立单页离线版 (输出 player/ridgeline-audio-visualizer.html)
npm run offline

# 4. 打包独立单文件 Windows .exe (输出 desktop/publish/ridgeline-audio-visualizer.exe)
cd ../desktop
dotnet publish -c Release -r win-x64 -o ./publish
```

---

## 音乐平台账号接口

播放器内置可扩展的 `window.SavingLightMusicAuth` 账号管理架构，所有凭据仅保存在本地设备：

| 平台 | 桌面版 `.exe` 支持方式 | 网页版支持方式 | 说明 |
| --- | --- | --- | --- |
| **网易云音乐** | 内置纯 C# 网关直连（真二维码扫码 / 官方 WebView2 网页登录 / Cookie） | 配合自托管 `NeteaseCloudMusicApi` 网关 | 支持歌单拉取、搜索、音源解析与双语同步歌词 |
| **QQ 音乐** | 官方 WebView2 网页登录采集 Cookie + 网关适配 | 配合自托管 `QQMusicApi` 网关 | 支持 Cookie 与网关配置 |
| **Navidrome / Subsonic** | 直连私有服务器（免跨域代理） | 需服务端允许 CORS | 支持私有曲库歌单同步与无损串流分析 |
| **Spotify** | 标准 OAuth 2.0 PKCE 授权 | 标准 OAuth 2.0 PKCE 授权 | 需填写自建 Spotify App Client ID；受 DRM 限制无法提取原始音频流 |

---

## 快捷键与交互

| 按键 / 操作 | 功能 |
| --- | --- |
| `Space` | 封面页开始 / 续播；播放中暂停 / 继续 |
| `←` / `→` | 快退 / 快进 2 秒 |
| `↑` / `↓` | 增大 / 减小音量 |
| `M` | 静音切换 |
| `L` | 显示 / 隐藏左侧滚动歌词 |
| `F` / `F11` | 进入 / 退出全屏沉浸模式 |
| `1` / `2` / `3` / `4` | 手动锁定阶段：`S01 CAD` / `S02 波带` / `S03 雪山` / `S04 俯冲` |
| `0` | 恢复 `AUTO` 自动阶段演进 |
| 拖拽音频文件到窗口 | 直接导入播放（支持 `MP3` / `WAV` / `FLAC` / `M4A` / `OGG` / `AAC` / `MP4`） |
| 点击左侧任意歌词行 | 跳转至该句对应时间戳 |

> 播放期间鼠标静止 3.2 秒后，底部控制栏与顶部浮条自动隐藏以呈现纯电影画面；移动鼠标或单击画面即可唤出。

---

## 项目结构

```text
ridgeline-audio-visualizer/
├── player/                         # React 19 + TypeScript + Three.js 前端核心
│   ├── src/
│   │   ├── audio/
│   │   │   ├── AudioEngine.ts              # 播放队列、歌单锁定、跨重启进度持久化、流媒体懒解析
│   │   │   ├── OfflineAudioAnalyzer.ts     # 确定性双窗 FFT 离线音频分析器
│   │   │   ├── PitchAndBeatAnalyzer.ts     # 实时频谱/音高/鼓点瞬态分析与平滑交接
│   │   │   ├── lyrics.ts                   # LRC 原文与译文解析及二分同步
│   │   │   ├── savingLightScore.ts         # 基准演示曲五轨编排参数
│   │   │   └── synthShowcase.ts            # 纯代码合成 42.5s 内置全五段演示音轨
│   │   ├── auth/                           # 可插拔音乐账号适配器 (NetEase / QQ / Spotify / Subsonic)
│   │   ├── components/
│   │   │   ├── EngineeringHUD.tsx          # 四角工程 HUD、左侧滚动歌词、右侧信息卡与峰值标注
│   │   │   ├── TransportDock.tsx           # 自动隐藏底栏控制条与阶段切换
│   │   │   ├── PlaylistDrawer.tsx          # 播放队列、本地导入与云端歌单抽屉
│   │   │   └── AccountLoginModal.tsx       # 扫码 / 官方网页登录 / Cookie / OAuth 登录弹窗
│   │   ├── visualizer/
│   │   │   ├── RidgelineScene.ts           # Three.js 场景、832×1 HalfFloat 历史纹理与镜头系统
│   │   │   └── shaders/                    # 统一高度场、冰川山体、波带、CAD 网格与粒子着色器
│   │   └── debug/qaSuite.ts                # ?debug=1 逐帧遥测与自动化校验套件
│   ├── build-offline.mjs                   # 单文件离线 HTML 打包脚本
│   └── package.json
├── desktop/                        # Windows 独立桌面宿主 (.NET 10 + WebView2)
│   ├── Program.cs                          # 启动入口与 --self-check 自检模式
│   ├── MainForm.cs                         # 深色标题栏窗口、全屏控制与 WebView2 持久化目录
│   ├── LocalHostServer.cs                  # 127.0.0.1 内嵌静态托管与支持 Range 的 /api/proxy
│   ├── NeteaseGateway.cs                   # 纯 C# 网易云音乐 API 网关（扫码/歌单/歌词/音源）
│   ├── WebLoginForm.cs                     # 官方网页登录弹窗与 Cookie 安全采集
│   └── ridgeline-audio-visualizer.csproj
├── docs/assets/                    # README 展示截图
└── .github/workflows/build.yml     # GitHub Actions 自动构建工作流
```

---

## 调试与校验模式

在 URL 后附加 `?debug=1`（或在桌面版命令行传入 `--debug`）可开启工程调试条：
- `?debug=1`：30 fps 逐帧步进（`±1f`）、线框模式、分图层开关、实时光点与山脊残差遥测、`RUN QA` 一键校验。
- `?debug=1&frame=<N>&clean=1`：精确暂停于第 `N` 帧并隐藏全部 UI，便于视觉回归对比。
- `?debug=1&qa=1`：自动执行全帧锚点误差、确定性跳转与合成 WAV 离线分析自检。

---

## 灵感来源与免责声明

1. **视觉灵感与非商业用途**：本项目的 3D 声学山脊与工程 HUD 视觉呈现，灵感致敬自哔哩哔哩视频 [《鸣潮1.0 登录曲「Saving Light」音频分析》](https://b23.tv/xzwx9AW) 的 `0:03–0:17` 片段（原视频为音频分析类视频作品，本项目以实时交互式 WebGL2 音频播放器软件的形式独立重构并扩展了这一视觉风格）。本仓库**不包含任何《鸣潮》官方音频或视频素材**（内置演示音轨为纯代码实时合成），与视频原作者及库洛游戏（Kuro Games）均无官方关联；若原视频作者认为本致敬实现存在不妥，欢迎通过 Issue 联系处理。
2. **音乐平台账号合规说明**：本项目仅作为个人本地播放器，所有云端平台接口均严格基于用户本人的合法账号会话与官方授权范围访问，**不包含任何绕过 VIP、付费墙、DRM 加密或人机校验的功能**。请遵守各音乐平台的服务条款，仅用于个人学习与欣赏。
3. **开源协议**：本项目源代码基于 [MIT License](./LICENSE) 开源。
