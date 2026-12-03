param(
    [switch]$WithWhisperX,
    [switch]$Cuda,
    [string]$PipMirror = "https://mirrors.aliyun.com/pypi/simple/",
    [string]$PythonVersion = "3.12.10"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host "=== 双语字幕工作台 · Python $PythonVersion 便携环境初始化 ===" -ForegroundColor Cyan

$RuntimeRoot = Join-Path $ProjectRoot "runtime"
$PortablePyDir = Join-Path $RuntimeRoot "python"
$DownloadsDir = Join-Path $RuntimeRoot "downloads"
$PythonExe = Join-Path $PortablePyDir "python.exe"
$EnvReadyMarker = Join-Path $PortablePyDir ".env_ready"

function Download-FromMirrors {
    param(
        [string[]]$Urls,
        [string]$Destination,
        [string]$Label
    )

    $ParentDir = Split-Path -Parent $Destination
    if (-not (Test-Path $ParentDir)) {
        New-Item -ItemType Directory -Force -Path $ParentDir | Out-Null
    }

    $TempFile = "$Destination.part"
    if (Test-Path $TempFile) {
        Remove-Item -Path $TempFile -Force -ErrorAction SilentlyContinue
    }

    $CurlCmd = Get-Command curl.exe -ErrorAction SilentlyContinue
    $LastError = $null

    foreach ($Url in $Urls) {
        Write-Host "正在下载 $Label : $Url" -ForegroundColor Cyan
        try {
            if ($CurlCmd) {
                & $CurlCmd.Source -fL --connect-timeout 15 --retry 2 --retry-delay 2 -o $TempFile $Url
                if ($LASTEXITCODE -ne 0) {
                    throw "curl 退出码: $LASTEXITCODE"
                }
            } else {
                Invoke-WebRequest -Uri $Url -OutFile $TempFile -UseBasicParsing -TimeoutSec 120
            }

            if ((Test-Path $TempFile) -and ((Get-Item $TempFile).Length -gt 1024)) {
                Move-Item -Path $TempFile -Destination $Destination -Force
                Write-Host "下载完成: $Label" -ForegroundColor Green
                return
            }
            throw "下载文件无效或为空"
        } catch {
            $LastError = $_
            Write-Host "从该源下载失败，尝试下一个镜像源... ($($_.Exception.Message))" -ForegroundColor Yellow
            if (Test-Path $TempFile) {
                Remove-Item -Path $TempFile -Force -ErrorAction SilentlyContinue
            }
        }
    }

    throw "无法下载 $Label。最后一次错误: $LastError"
}

# 1. Download & extract portable Python 3.12 (embeddable amd64) — completely independent of system Python
if (-not (Test-Path $PythonExe)) {
    $ZipName = "python-$PythonVersion-embed-amd64.zip"
    $ZipPath = Join-Path $DownloadsDir $ZipName
    $PyMirrorUrls = @(
        "https://registry.npmmirror.com/-/binary/python/$PythonVersion/$ZipName",
        "https://repo.huaweicloud.com/python/$PythonVersion/$ZipName",
        "https://www.python.org/ftp/python/$PythonVersion/$ZipName"
    )

    if (-not (Test-Path $ZipPath)) {
        Download-FromMirrors -Urls $PyMirrorUrls -Destination $ZipPath -Label "Python $PythonVersion 便携版"
    }

    Write-Host "正在解压 Python $PythonVersion 便携版到 runtime\python ..." -ForegroundColor Cyan
    if (Test-Path $PortablePyDir) {
        Remove-Item -Path $PortablePyDir -Recurse -Force
    }
    New-Item -ItemType Directory -Force -Path $PortablePyDir | Out-Null
    Expand-Archive -Path $ZipPath -DestinationPath $PortablePyDir -Force

    # Clean up downloaded archive after successful extraction
    Remove-Item -Path $ZipPath -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path $PythonExe)) {
    throw "便携版 Python 解压异常：未找到 $PythonExe"
}

# 2. Configure python312._pth so site-packages and project root (backend.*) are always importable
$VersionParts = $PythonVersion.Split(".")
$PyTag = "python$($VersionParts[0])$($VersionParts[1])"
$PthFile = Join-Path $PortablePyDir "$PyTag._pth"
$PthContent = @(
    "$PyTag.zip",
    ".",
    "..\..",
    "Lib\site-packages",
    "import site"
) -join "`n"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($PthFile, "$PthContent`n", $Utf8NoBom)

$SitePackagesDir = Join-Path $PortablePyDir "Lib\site-packages"
$ScriptsDir = Join-Path $PortablePyDir "Scripts"
if (-not (Test-Path $SitePackagesDir)) {
    New-Item -ItemType Directory -Force -Path $SitePackagesDir | Out-Null
}

# Ensure pip PEP 517 build isolation works on Windows Embeddable Python (._pth ignores PYTHONPATH)
$SiteCustomizePath = Join-Path $SitePackagesDir "sitecustomize.py"
$SiteCustomizeMarker = "# BSS_EMBEDDABLE_PIP_BUILD_ENV_BRIDGE"
$SiteCustomizeBlock = @'
# BSS_EMBEDDABLE_PIP_BUILD_ENV_BRIDGE
# Windows Embeddable Python uses a ._pth file which ignores PYTHONPATH at startup,
# preventing pip's isolated build-env sitecustomize.py from loading when building sdists (e.g. docopt).
import os as _bss_os
import sys as _bss_sys

_bss_pypath = _bss_os.environ.get("PYTHONPATH", "")
if _bss_pypath:
    _bss_exe_dir = _bss_os.path.dirname(_bss_os.path.abspath(_bss_sys.executable))
    for _bss_entry in _bss_pypath.split(_bss_os.pathsep):
        _bss_entry = _bss_entry.strip()
        if not _bss_entry or "pip-build-env-" not in _bss_entry.lower():
            continue
        _bss_pip_sc = _bss_os.path.join(_bss_entry, "sitecustomize.py")
        if _bss_os.path.isfile(_bss_pip_sc):
            try:
                with open(_bss_pip_sc, "r", encoding="utf-8") as _bss_fp:
                    _bss_code = _bss_fp.read()
                exec(
                    compile(_bss_code, _bss_pip_sc, "exec"),
                    {"__name__": "sitecustomize", "__file__": _bss_pip_sc},
                )
            except Exception:
                if _bss_entry not in _bss_sys.path:
                    _bss_sys.path.insert(0, _bss_entry)
            # Embeddable Python stores stdlib .pyd extensions directly beside python.exe (no DLLs/ folder);
            # pip's sitecustomize.py drops sys.prefix via site.getsitepackages(), so restore it at the end.
            if (
                _bss_os.path.isdir(_bss_exe_dir)
                and not _bss_os.path.isdir(_bss_os.path.join(_bss_exe_dir, "DLLs"))
                and not any(_bss_os.path.normcase(p) == _bss_os.path.normcase(_bss_exe_dir) for p in _bss_sys.path)
            ):
                _bss_sys.path.append(_bss_exe_dir)
        elif _bss_os.path.isdir(_bss_entry) and _bss_entry not in _bss_sys.path:
            _bss_sys.path.insert(0, _bss_entry)
'@
if (Test-Path $SiteCustomizePath) {
    $ExistingSc = [System.IO.File]::ReadAllText($SiteCustomizePath, $Utf8NoBom)
    if ($ExistingSc -notmatch [regex]::Escape($SiteCustomizeMarker)) {
        [System.IO.File]::WriteAllText($SiteCustomizePath, ($ExistingSc.TrimEnd() + "`n`n" + $SiteCustomizeBlock + "`n"), $Utf8NoBom)
    }
} else {
    [System.IO.File]::WriteAllText($SiteCustomizePath, ($SiteCustomizeBlock + "`n"), $Utf8NoBom)
}

# Isolate PATH so this session prioritizes the portable Python 3.12
$env:PATH = "$PortablePyDir;$ScriptsDir;$env:PATH"
$env:PYTHONUTF8 = "1"
$env:PIP_DISABLE_PIP_VERSION_CHECK = "1"

Write-Host "使用便携版 Python: $PythonExe" -ForegroundColor Green
& $PythonExe --version

$PipExtra = @("--no-warn-script-location")
if ($PipMirror -and $PipMirror.Trim() -ne "") {
    $TrimmedMirror = $PipMirror.Trim()
    $PipExtra += @("-i", $TrimmedMirror)
    try {
        $MirrorHost = ([Uri]$TrimmedMirror).Host
        if ($MirrorHost) {
            $PipExtra += @("--trusted-host", $MirrorHost)
        }
    } catch {}
}

# 3. Bootstrap pip inside portable Python if not present
$HasPip = $false
try {
    & $PythonExe -m pip --version 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
        $HasPip = $true
    }
} catch {
    $HasPip = $false
}

if (-not $HasPip) {
    Write-Host "正在从阿里云 PyPI 镜像自举安装最新版 pip ..." -ForegroundColor Cyan
    $BootstrapMirror = if ($PipMirror -and $PipMirror.Trim() -ne "") { $PipMirror.Trim() } else { "https://mirrors.aliyun.com/pypi/simple/" }
    $BootstrapScript = @'
import html.parser
import os
import re
import sys
import tempfile
import urllib.parse
import urllib.request

mirror = sys.argv[1].rstrip("/") + "/"
pip_index = mirror + "pip/"

class WheelParser(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.wheels = []
    def handle_starttag(self, tag, attrs):
        if tag.lower() != "a":
            return
        href = dict(attrs).get("href", "")
        if not href:
            return
        clean = href.split("#", 1)[0]
        base = os.path.basename(urllib.parse.urlparse(clean).path)
        m = re.fullmatch(r"pip-(\d+(?:\.\d+)*)-py3-none-any\.whl", base)
        if m:
            ver = tuple(int(p) for p in m.group(1).split("."))
            self.wheels.append((ver, urllib.parse.urljoin(pip_index, clean)))

req = urllib.request.Request(pip_index, headers={"User-Agent": "bilingual-subtitle-studio-setup"})
with urllib.request.urlopen(req, timeout=30) as resp:
    page = resp.read().decode("utf-8", errors="ignore")

parser = WheelParser()
parser.feed(page)
if not parser.wheels:
    raise RuntimeError(f"未在镜像 {pip_index} 找到 pip wheel")

parser.wheels.sort(key=lambda item: item[0])
whl_url = parser.wheels[-1][1]
print(f"下载 pip wheel: {whl_url}", flush=True)
with tempfile.TemporaryDirectory() as tmp:
    whl_path = os.path.join(tmp, os.path.basename(urllib.parse.urlparse(whl_url).path))
    wreq = urllib.request.Request(whl_url, headers={"User-Agent": "bilingual-subtitle-studio-setup"})
    with urllib.request.urlopen(wreq, timeout=60) as wresp, open(whl_path, "wb") as f:
        while True:
            chunk = wresp.read(65536)
            if not chunk:
                break
            f.write(chunk)
    sys.path.insert(0, whl_path)
    from pip._internal.cli.main import main as pip_main
    host = urllib.parse.urlparse(mirror).hostname or ""
    args = ["install", "--no-warn-script-location", "-i", mirror, "pip", "setuptools", "wheel"]
    if host:
        args.extend(["--trusted-host", host])
    rc = pip_main(args)
    sys.exit(rc)
'@

    $BootstrapPy = Join-Path $DownloadsDir "bootstrap_pip.py"
    if (-not (Test-Path $DownloadsDir)) {
        New-Item -ItemType Directory -Force -Path $DownloadsDir | Out-Null
    }
    [System.IO.File]::WriteAllText($BootstrapPy, $BootstrapScript, $Utf8NoBom)

    & $PythonExe $BootstrapPy $BootstrapMirror
    $BootstrapOk = ($LASTEXITCODE -eq 0)
    Remove-Item -Path $BootstrapPy -Force -ErrorAction SilentlyContinue

    if (-not $BootstrapOk) {
        Write-Host "镜像自举 pip 失败，回退尝试官方 get-pip.py ..." -ForegroundColor Yellow
        $GetPipPath = Join-Path $DownloadsDir "get-pip.py"
        $GetPipUrls = @(
            "https://bootstrap.pypa.io/get-pip.py"
        )
        Download-FromMirrors -Urls $GetPipUrls -Destination $GetPipPath -Label "get-pip.py"
        & $PythonExe $GetPipPath @PipExtra
        if ($LASTEXITCODE -ne 0) {
            throw "安装 pip 失败（退出码 $LASTEXITCODE）。"
        }
        Remove-Item -Path $GetPipPath -Force -ErrorAction SilentlyContinue
    }
}

# Ensure setuptools and wheel are available for source builds (Python 3.12+ does not bundle them)
$HasBuildTools = $false
try {
    & $PythonExe -c "import setuptools, wheel" 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
        $HasBuildTools = $true
    }
} catch {
    $HasBuildTools = $false
}
if (-not $HasBuildTools) {
    Write-Host "正在补装 Python 构建工具 (setuptools, wheel) ..." -ForegroundColor Cyan
    & $PythonExe -m pip install setuptools wheel @PipExtra
    if ($LASTEXITCODE -ne 0) {
        throw "安装 setuptools / wheel 失败（退出码 $LASTEXITCODE）。"
    }
}

# Clean up empty downloads dir
if ((Test-Path $DownloadsDir) -and (-not (Get-ChildItem -Path $DownloadsDir -Force))) {
    Remove-Item -Path $DownloadsDir -Force -ErrorAction SilentlyContinue
}

# 4. Install backend core dependencies
Write-Host "正在安装后端核心依赖 (backend/requirements.txt) ..." -ForegroundColor Cyan
& $PythonExe -m pip install -r backend\requirements.txt @PipExtra
if ($LASTEXITCODE -ne 0) {
    throw "安装 backend/requirements.txt 失败（退出码 $LASTEXITCODE）。"
}

if ($WithWhisperX) {
    Write-Host "正在统一解析并安装本地 WhisperX 与 PyTorch 依赖 ..." -ForegroundColor Cyan
    if ($Cuda) {
        Write-Host "安装 PyTorch CUDA 12.1 + WhisperX ..." -ForegroundColor Yellow
        & $PythonExe -m pip install torch torchaudio -r backend\requirements-whisperx.txt --extra-index-url https://download.pytorch.org/whl/cu121 @PipExtra
    } else {
        Write-Host "安装 PyTorch CPU + WhisperX（如有 NVIDIA 显卡可加 -Cuda 参数）..." -ForegroundColor Yellow
        & $PythonExe -m pip install torch torchaudio -r backend\requirements-whisperx.txt @PipExtra
    }
    if ($LASTEXITCODE -ne 0) {
        throw "安装 WhisperX 依赖失败（退出码 $LASTEXITCODE）。"
    }
}

# 5. Verify core imports before marking environment ready
Write-Host "正在校验便携版 Python 3.12 运行环境 ..." -ForegroundColor Cyan
& $PythonExe -c "import fastapi, uvicorn, httpx, pydantic, backend.app; print('Backend core ready!')"
if ($LASTEXITCODE -ne 0) {
    throw "后端核心模块导入校验失败。"
}

# 6. Build frontend only if dist is missing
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

# Mark environment ready so start.bat / start.ps1 can launch immediately next time
Set-Content -Path $EnvReadyMarker -Value "python=$PythonVersion`nready=$(Get-Date -Format 'o')" -Encoding Ascii

Write-Host ""
Write-Host "=== 初始化完成！运行 start.bat 或 .\scripts\start.ps1 启动工作台 ===" -ForegroundColor Green
