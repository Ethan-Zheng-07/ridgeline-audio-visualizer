# ridgeline-audio-visualizer Frontend (`player/`)

React 19 + TypeScript + Three.js WebGL2 visualizer & Web Audio engine for **ridgeline-audio-visualizer**.

完整项目说明、功能架构、桌面版 `.exe` 打包与音乐账号网关说明请参阅根目录 [README.md](../README.md)（[English](../README.en.md)）。

## 开发命令

环境要求：Node.js 20+。

```bash
npm ci           # 安装锁定依赖
npm run dev      # 启动本地开发预览 (http://127.0.0.1:5178/)
npm run build    # TypeScript 类型检查 + Vite 生产构建
npm run offline  # 构建并内联生成独立单文件 ridgeline-audio-visualizer.html
```

## 核心模块

- `src/audio/AudioEngine.ts`：队列管理、歌单锁定顺序连播、云端音源懒解析、跨重启进度持久化与续播定位。
- `src/audio/OfflineAudioAnalyzer.ts`：双窗 FFT（2048 瞬态频谱 + 4096 低频音高追踪至 85 Hz）确定性离线特征提取。
- `src/audio/PitchAndBeatAnalyzer.ts`：实时 `AnalyserNode` 环形缓冲回退与平滑交接。
- `src/audio/lyrics.ts`：LRC 原文 / 译文解析与二分时间戳匹配。
- `src/visualizer/RidgelineScene.ts` & `src/visualizer/shaders/`：`832×1` HalfFloat 历史+前瞻纹理、统一高度场、冰川山脉、3D 波带、CAD 网格与火花粒子着色器。
- `src/auth/`：`window.SavingLightMusicAuth` 可插拔账号适配器（网易云 / QQ 音乐 / Spotify / Navidrome）。
- `src/debug/qaSuite.ts`：`?debug=1` 工程遥测与自动化校验套件。
