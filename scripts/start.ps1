param(
    [int]$Port = 8000,
    [string]$BindHost = "127.0.0.1",
    [switch]$NoBrowser,
    [switch]$Background,
    [switch]$Restart,
    [switch]$Stop
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

$PortablePyDir = Join-Path $ProjectRoot "runtime\python"
$PythonExe = Join-Path $PortablePyDir "python.exe"
$EnvReadyMarker = Join-Path $PortablePyDir ".env_ready"
if ((-not $Stop) -and ((-not (Test-Path $PythonExe)) -or (-not (Test-Path $EnvReadyMarker)))) {
    Write-Host "未检测到内置 Python 3.12 便携环境，正在自动下载并初始化..." -ForegroundColor Yellow
    & "$PSScriptRoot\setup_env.ps1"
}

if (Test-Path $PortablePyDir) {
    $env:PATH = "$PortablePyDir;$PortablePyDir\Scripts;$env:PATH"
    $env:PYTHONUTF8 = "1"
}

$LogDir = Join-Path $ProjectRoot "data\logs"
if (-not (Test-Path $LogDir)) {
    New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
}
$PidFile = Join-Path $LogDir "server.pid"
$StdOutLog = Join-Path $LogDir "server.out.log"
$StdErrLog = Join-Path $LogDir "server.err.log"

function Stop-ExistingServer {
    param(
        [int]$TargetPort,
        [string]$SavedPidFile,
        [bool]$DeepCleanup
    )

    $PidsToStop = New-Object System.Collections.Generic.HashSet[int]

    # 1. Check saved PID file
    if (Test-Path $SavedPidFile) {
        $RawPid = (Get-Content -Path $SavedPidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        $ParsedPid = 0
        if ($RawPid -and [int]::TryParse($RawPid.Trim(), [ref]$ParsedPid) -and $ParsedPid -gt 4) {
            $SavedProc = Get-Process -Id $ParsedPid -ErrorAction SilentlyContinue
            if ($SavedProc -and $SavedProc.ProcessName -like "python*") {
                [void]$PidsToStop.Add($ParsedPid)
            }
        }
    }

    # 2. Check all processes listening on TargetPort
    try {
        $ExistingConns = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue
        foreach ($Conn in $ExistingConns) {
            if ($Conn.OwningProcess -and $Conn.OwningProcess -gt 4) {
                [void]$PidsToStop.Add([int]$Conn.OwningProcess)
            }
        }
    } catch {}

    # 3. Deep cleanup for restart: match any uvicorn backend.app:app process under this project
    if ($DeepCleanup) {
        try {
            $PyProcs = Get-CimInstance Win32_Process -Filter "Name like 'python%.exe'" -ErrorAction Stop
            foreach ($P in $PyProcs) {
                if ($P.CommandLine -and $P.CommandLine -match "uvicorn" -and $P.CommandLine -match "backend\.app:app") {
                    [void]$PidsToStop.Add([int]$P.ProcessId)
                }
            }
        } catch {}
    }

    foreach ($OldPid in $PidsToStop) {
        if (-not $Background) {
            Write-Host "检测到旧服务进程 (PID: $OldPid)，正在停止..." -ForegroundColor Yellow
        }
        Stop-Process -Id $OldPid -Force -ErrorAction SilentlyContinue
    }

    if ($PidsToStop.Count -gt 0) {
        for ($i = 0; $i -lt 20; $i++) {
            $StillListening = $null
            try {
                $StillListening = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue
            } catch {}
            if (-not $StillListening) {
                break
            }
            Start-Sleep -Milliseconds 250
        }
    }

    if (Test-Path $SavedPidFile) {
        Remove-Item -Path $SavedPidFile -Force -ErrorAction SilentlyContinue
    }
}

Stop-ExistingServer -TargetPort $Port -SavedPidFile $PidFile -DeepCleanup ([bool]($Restart -or $Stop))

if ($Stop) {
    if (-not $Background) {
        Write-Host "双语字幕工作台服务已停止。" -ForegroundColor Green
    }
    exit 0
}

$Url = "http://${BindHost}:${Port}"

if ($Background) {
    $Proc = Start-Process -FilePath $PythonExe `
        -ArgumentList @("-m", "uvicorn", "backend.app:app", "--host", $BindHost, "--port", "$Port") `
        -WorkingDirectory $ProjectRoot `
        -WindowStyle Hidden `
        -RedirectStandardOutput $StdOutLog `
        -RedirectStandardError $StdErrLog `
        -PassThru

    Set-Content -Path $PidFile -Value $Proc.Id -Encoding Ascii

    $HealthUrl = "${Url}/api/health"
    $Ready = $false
    for ($i = 0; $i -lt 50; $i++) {
        if ($Proc.HasExited) {
            break
        }
        try {
            $Req = [System.Net.HttpWebRequest]::Create($HealthUrl)
            $Req.Method = "GET"
            $Req.Timeout = 2000
            $Resp = $Req.GetResponse()
            $Code = [int]$Resp.StatusCode
            $Resp.Close()
            if ($Code -eq 200) {
                $Ready = $true
                break
            }
        } catch {
            Start-Sleep -Milliseconds 300
        }
    }

    if ($Ready -and (-not $NoBrowser)) {
        Start-Process $Url
    }

    if (-not $Ready) {
        exit 1
    }
    exit 0
}

Write-Host "正在启动双语字幕工作台：$Url" -ForegroundColor Cyan
Write-Host "按 Ctrl+C 停止服务。" -ForegroundColor DarkGray

if (-not $NoBrowser) {
    Start-Job -ScriptBlock {
        param($u)
        Start-Sleep -Seconds 2
        Start-Process $u
    } -ArgumentList $Url | Out-Null
}

& $PythonExe -m uvicorn backend.app:app --host $BindHost --port $Port
