# 双语字幕工作台（Bilingual Subtitle Studio）

面向英文视频/音频的一站式中英双语字幕制作工作台，支持 **OpenAI 兼容大模型 API** 与 **本地分层目录部署 WhisperX**。

## 核心功能一览

1. **第一步：上传与自动清洗**
   - 支持上传英文文稿（`.txt`）与媒体文件（`.mp4`、`.mp3`）。
   - 自动清洗 `>>>`、`>>`、`[music]`、`[applause]`、`(laughter)`、`♪`、残留时间戳等非语音标记，展示清除统计并支持随时手动微调。
2. **第二步：大模型全文翻译**
   - 接入任意 OpenAI 兼容接口（OpenAI / DeepSeek / SiliconFlow / Kimi / 本地 Ollama 等），可自由配置 `Base URL`、`API Key`、`Model` 与 `Temperature`，支持测试连接与自动拉取模型列表。
   - 生成自然流畅的中文全文译稿，形成英文 + 中文双文稿，支持自定义风格提示与术语表。
3. **第三步：大模型语义智能断句**
   - 支持 **竖屏模式（1–50 英文字符）**、**横屏模式（30–80 英文字符）** 以及自定义范围。
   - 依据语义与句型自然断句，允许超出上限 **20% 以内**（竖屏 ≤ 60，横屏 ≤ 96）以优先保证内容连贯，同时提供**原文词保真度**检测与逐行拆分/合并/编辑。
4. **第四步：本地 WhisperX 对齐生成英文 SRT**
   - 本地按模型等级独立分文件夹管理 WhisperX 权重：
     - `models/whisperx/tiny/`
     - `models/whisperx/base/`
     - `models/whisperx/small/`
     - `models/whisperx/medium/`
     - `models/whisperx/large-v2/`
     - `models/whisperx/large-v3/`
     - `models/whisperx/large-v3-turbo/`
     - `models/whisperx/align/`（英文 Wav2Vec2 强制对齐模型目录）
   - 自动识别音轨词级时间戳并精确映射到第三步断句文本，生成精确英文 SRT，支持 MP4/MP3 实时字幕预览与时间轴微调。
5. **第五步：拆分中文 & 生成双语 SRT**
   - 参考第二步中文全文稿，为每一条英文字幕拆分匹配对应中文字幕。
   - 遇到英文倒装句或长难句时，自动调整相邻字幕的中文语序确保顺畅表达；内置**严格字幕条数 1 对 1 校验与缺条自动补全**机制，确保条数完全一致。
   - 支持双语（英文在上/中文在下、中文在上/英文在下）、仅英文、仅中文 SRT 导出（默认带 UTF-8 BOM，兼容剪映与 Premiere），导出时会自动同步备份一份到项目根目录 `outputs/` 文件夹。
6. **深色 / 浅色双主题**
   - 页面默认深色专业剪辑台主题，右上角支持一键切换深色 / 浅色模式。

---

## 环境要求（Prerequisites）

- **操作系统**：Windows 10 / 11（64 位，提供一键 `.bat` / PowerShell 脚本）
- **Python**：**无需手动安装**（首次运行 `start.bat` 会自动从阿里镜像下载内置 Python 3.12 便携版到 `runtime/python/`，不依赖系统 Python）
- **FFmpeg**：需安装并加入系统 `PATH`（第四步本地 WhisperX 音频解码与时长检测必备）
- **Node.js**（可选，仅修改前端源码重新构建时需要）：仓库已内置构建好的 `frontend/dist/`，普通使用无需安装 Node.js

> 隐私说明：大模型 API Key、上传媒体与历史记录均保存在本地 `data/` 目录（已在 `.gitignore` 中排除），不会随代码提交。

---

## 快速启动（Windows）

### 1. 首次运行与日常启停

首次拉取代码后直接双击 `start.bat`（或运行 `.\scripts\setup_env.ps1`）会自动从阿里镜像下载 Python 3.12 便携版到 `runtime/python/` 并安装后端依赖（仓库已内置 `frontend/dist/`，无需预先安装 Python 或 Node.js）。

- **启动**：双击根目录的 `start.bat`（后台静默运行，运行后自动隐藏命令行窗口并打开浏览器）。
- **重启**：双击根目录的 `restart.bat`（自动结束旧服务进程并后台静默重启，运行后自动隐藏窗口）。
- **停止**：双击根目录的 `stop.bat`（静默结束后台服务进程，运行后自动隐藏窗口）。
- 日志位置：`data/logs/server.out.log`、`data/logs/server.err.log`（进程号记录在 `data/logs/server.pid`）。
- 如需在前台查看实时控制台输出，可在 PowerShell 中运行：

```powershell
.\scripts\start.ps1
```

默认打开：`http://127.0.0.1:8000`

### 2. 部署本地 WhisperX（第四步本地对齐必备）

- **CPU 环境**（无 NVIDIA 显卡，默认使用 `base` + `int8`，也可按需切换 `tiny` / `small` / `medium`）：
  ```powershell
  .\scripts\setup_env.ps1 -WithWhisperX
  ```
- **NVIDIA GPU 环境（CUDA 12.x）**：
  ```powershell
  .\scripts\setup_env.ps1 -WithWhisperX -Cuda
  ```

安装完成后重启 `start.bat`，在右上角 **「WhisperX 模型管理」** 中选择模型等级（默认 `base`，也可按需切换 `small` / `medium` 等）并一键下载到 `models/whisperx/<等级>/` 即可（支持填写国内镜像 `https://hf-mirror.com`）。
