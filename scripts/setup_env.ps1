param(
    [switch]$WithWhisperX,
    [switch]$Cuda,
    [string]$PipMirror = ""
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host "=== 双语字幕工作台 · 环境初始化 ===" -ForegroundColor Cyan

# Locate Python 3.12+
$PythonExe = $null
$Candidates = @(
    "$env:LOCALAPPDATA\Python\bin\python3.12.exe",
    "$env:LOCALAPPDATA\Python\bin\python.exe",
    (Get-Command python3.12 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
    (Get-Command python -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue)
)
foreach ($c in $Candidates) {
    if ($c -and (Test-Path $c) -and ($c -notlike "*WindowsApps*")) {
        $PythonExe = $c
        break
    }
}
if (-not $PythonExe) {
    throw "未找到可用的 Python 3.10~3.12 可执行文件，请先安装 Python 3.12。"
}
Write-Host "使用 Python: $PythonExe" -ForegroundColor Green

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "正在创建虚拟环境 .venv ..."
    & $PythonExe -m venv .venv
}

$VenvPy = Join-Path $ProjectRoot ".venv\Scripts\python.exe"
$PipExtra = @()
if ($PipMirror) {
    $PipExtra += @("-i", $PipMirror)
}

Write-Host "正在安装后端核心依赖 (backend/requirements.txt) ..." -ForegroundColor Cyan
& $VenvPy -m pip install --upgrade pip @PipExtra
& $VenvPy -m pip install -r backend\requirements.txt @PipExtra

if ($WithWhisperX) {
    Write-Host "正在统一解析并安装本地 WhisperX 与 PyTorch 依赖 ..." -ForegroundColor Cyan
    if ($Cuda) {
        Write-Host "安装 PyTorch CUDA 12.1 + WhisperX ..." -ForegroundColor Yellow
        & $VenvPy -m pip install torch torchaudio -r backend\requirements-whisperx.txt --extra-index-url https://download.pytorch.org/whl/cu121 @PipExtra
    } else {
        Write-Host "安装 PyTorch CPU + WhisperX（如有 NVIDIA 显卡可加 -Cuda 参数）..." -ForegroundColor Yellow
        & $VenvPy -m pip install torch torchaudio -r backend\requirements-whisperx.txt @PipExtra
    }
}

# Build frontend if dist not present
if (-not (Test-Path "frontend\dist\index.html")) {
    if (Get-Command npm.cmd -ErrorAction SilentlyContinue) {
        Write-Host "正在构建前端界面 (frontend) ..." -ForegroundColor Cyan
        Push-Location frontend
        npm.cmd install
        npm.cmd run build
        Pop-Location
    } else {
        throw "未检测到 Node.js / npm，且缺少前端构建产物 frontend\dist\index.html。请先安装 Node.js 18+ 后重新运行 setup_env.ps1。"
    }
}

Write-Host ""
Write-Host "=== 初始化完成！运行 start.bat 或 .\scripts\start.ps1 启动工作台 ===" -ForegroundColor Green
