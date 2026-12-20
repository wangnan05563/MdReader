#requires -Version 5.1
<#
.SYNOPSIS
    MdReader 单文件桌面版（MdReader.exe）构建脚本。

.DESCRIPTION
    1. 检测 cargo / Rust 工具链与 desktop/ 工程
    2. 运行 desktop/ 下的 Rust 单元测试（-SkipTests 可跳过）
    3. cargo build --release：内嵌 docs/demo 与图标资源，LTO + strip 产出单个 exe
    4. 复制到 release/MdReader.exe 并生成 .sha256
    5. 运行 --version / --print-default-status 冒烟自检

.PARAMETER SkipTests
    跳过 Rust 单元测试（仍会执行 cargo build --release）。

.PARAMETER OutputDir
    输出目录，默认仓库根目录下的 release/。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-exe.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-exe.ps1 -SkipTests
#>
param(
    [switch]$SkipTests,
    [string]$OutputDir = ''
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
try { $OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$RepoRoot = [System.IO.Path]::GetFullPath((Join-Path $ScriptDir '..'))

function Write-Step {
    param([int]$Index, [int]$Total, [string]$Title)
    Write-Host ''
    Write-Host ("[{0}/{1}] {2}" -f $Index, $Total, $Title) -ForegroundColor Cyan
}

function Get-Sha256Hex {
    param([string]$Path)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::OpenRead($Path)
    try {
        $hash = $sha.ComputeHash($fs)
    } finally {
        $fs.Dispose()
        $sha.Dispose()
    }
    return ([System.BitConverter]::ToString($hash) -replace '-', '').ToLowerInvariant()
}

function Get-PeSubsystem {
    # 读取 PE OptionalHeader.Subsystem：2 = Windows GUI（无控制台窗口），3 = Windows CUI（控制台）
    param([string]$Path)
    $fs = [System.IO.File]::OpenRead($Path)
    $br = New-Object System.IO.BinaryReader($fs)
    try {
        $fs.Position = 0x3C
        $peOffset = $br.ReadInt32()
        if ($peOffset -lt 0 -or ($peOffset + 0x60) -gt $fs.Length) { throw ("PE 头偏移异常：{0}" -f $peOffset) }
        # 跳过 PE 签名（4 字节）与 COFF 文件头（20 字节），定位 OptionalHeader.Subsystem（可选头偏移 0x44）
        $fs.Position = $peOffset + 24 + 0x44
        return [int]$br.ReadUInt16()
    } finally {
        $br.Dispose()
        $fs.Dispose()
    }
}

try {
    Write-Host '============================================================' -ForegroundColor DarkGray
    Write-Host '  MdReader 单文件桌面版构建' -ForegroundColor White
    Write-Host ("  仓库根目录：{0}" -f $RepoRoot) -ForegroundColor DarkGray
    Write-Host '============================================================' -ForegroundColor DarkGray

    $totalSteps = 5

    Write-Step 1 $totalSteps '检测 Rust 工具链与桌面端源码'
    $manifest = Join-Path $RepoRoot 'desktop\Cargo.toml'
    if (-not (Test-Path -LiteralPath $manifest)) { throw ("找不到桌面端工程：{0}" -f $manifest) }
    $cargoCmd = Get-Command cargo -ErrorAction SilentlyContinue
    if (-not $cargoCmd) { throw '未找到 cargo，请先安装 Rust 工具链（https://rustup.rs）并确保 cargo 在 PATH 中' }
    $cargoExe = $cargoCmd.Source
    $rustVer = (& $cargoExe --version 2>&1 | Select-Object -First 1)
    Write-Host ("  {0}（{1}）" -f $rustVer, $cargoExe) -ForegroundColor Green

    Write-Step 2 $totalSteps 'Rust 单元测试（路径校验、文本解码、默认程序检测等）'
    if ($SkipTests) {
        Write-Host '  -SkipTests：跳过 Rust 单元测试' -ForegroundColor Yellow
    } else {
        Push-Location $RepoRoot
        $prevEap = $ErrorActionPreference
        $cargoCode = 1
        try {
            # cargo 进度信息走 stderr，PS 5.1 在 Stop 模式下会把 stderr 当异常，这里临时放宽
            $ErrorActionPreference = 'Continue'
            & $cargoExe test --manifest-path $manifest 2>&1 | ForEach-Object { Write-Host ("    " + [string]$_) }
            $cargoCode = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $prevEap
            Pop-Location
        }
        if ($cargoCode -ne 0) { throw ("Rust 单元测试失败（退出码 {0}）" -f $cargoCode) }
    }

    Write-Step 3 $totalSteps 'cargo build --release（单文件、LTO、strip）'
    $prevEap = $ErrorActionPreference
    $cargoCode = 1
    try {
        $ErrorActionPreference = 'Continue'
        & $cargoExe build --manifest-path $manifest --release 2>&1 | ForEach-Object { Write-Host ("    " + [string]$_) }
        $cargoCode = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($cargoCode -ne 0) { throw ("cargo build 失败（退出码 {0}）" -f $cargoCode) }
    $built = Join-Path $RepoRoot 'desktop\target\release\MdReader.exe'
    if (-not (Test-Path -LiteralPath $built)) { throw ("未找到构建产物：{0}" -f $built) }

    Write-Step 4 $totalSteps '复制单文件 exe 到产物目录并生成校验文件'
    if (-not $OutputDir) { $OutputDir = Join-Path $RepoRoot 'release' }
    if (-not (Test-Path -LiteralPath $OutputDir)) { [void](New-Item -ItemType Directory -Path $OutputDir -Force) }
    $outExe = Join-Path $OutputDir 'MdReader.exe'
    Copy-Item -LiteralPath $built -Destination $outExe -Force
    $subsystem = Get-PeSubsystem -Path $outExe
    if ($subsystem -ne 2) { throw ("MdReader.exe 不是 Windows GUI 子系统（PE Subsystem={0}，期望 2），启动时会弹出控制台窗口" -f $subsystem) }
    $item = Get-Item -LiteralPath $outExe
    $sha = Get-Sha256Hex -Path $outExe
    [System.IO.File]::WriteAllText(($outExe + '.sha256'), ("{0}  MdReader.exe`n" -f $sha), (New-Object System.Text.UTF8Encoding($false)))
    Write-Host ("  单文件 exe：{0}（{1:N0} 字节，{2:N2} MB）" -f $outExe, $item.Length, ($item.Length / 1MB)) -ForegroundColor Green
    Write-Host ("  SHA256：{0}" -f $sha)
    Write-Host ("  PE Subsystem：{0}（Windows GUI，启动不弹出控制台窗口）" -f $subsystem) -ForegroundColor DarkGray

    Write-Step 5 $totalSteps '产物冒烟自检（--version / --print-default-status）'
    # release 为 GUI 子系统，PS 5.1 直接捕获其输出为空；改用重定向文件读取
    function Invoke-ExeCapture {
        param([string]$FilePath, [string]$Arguments)
        $tmpOut = [System.IO.Path]::GetTempFileName()
        $tmpErr = [System.IO.Path]::GetTempFileName()
        try {
            $p = Start-Process -FilePath $FilePath -ArgumentList $Arguments -NoNewWindow -Wait -PassThru -RedirectStandardOutput $tmpOut -RedirectStandardError $tmpErr
            $outText = [System.IO.File]::ReadAllText($tmpOut, [System.Text.Encoding]::UTF8)
            $errText = [System.IO.File]::ReadAllText($tmpErr, [System.Text.Encoding]::UTF8)
            return [pscustomobject]@{ Code = $p.ExitCode; Out = $outText; Err = $errText }
        } finally {
            Remove-Item -LiteralPath $tmpOut, $tmpErr -Force -ErrorAction SilentlyContinue
        }
    }
    $ver = Invoke-ExeCapture -FilePath $outExe -Arguments '--version'
    if ($ver.Code -ne 0 -or ($ver.Out.Trim()) -notmatch '^MdReader ') {
        throw ("--version 输出异常（退出码 {0}）：{1}" -f $ver.Code, $ver.Out.Trim())
    }
    $status = Invoke-ExeCapture -FilePath $outExe -Arguments '--print-default-status'
    if ($status.Code -ne 0) { throw ("--print-default-status 退出码 {0}" -f $status.Code) }
    $statusText = $status.Out.Trim()
    $statusObj = $null
    try { $statusObj = $statusText | ConvertFrom-Json } catch { throw ("--print-default-status 输出不是合法 JSON：{0}" -f $statusText) }
    if ($null -eq $statusObj.defaultStatus) { throw '--print-default-status 缺少 defaultStatus 字段' }
    $curApp = [string]$statusObj.defaultStatus.md.appName
    Write-Host ("  自检通过：{0}；.md 当前默认程序：{1}" -f $ver.Out.Trim(), $curApp) -ForegroundColor Green

    Write-Host ''
    Write-Host '============================================================' -ForegroundColor Green
    Write-Host ("  构建成功：{0}" -f $outExe) -ForegroundColor Green
    Write-Host '  说明：单个 exe 已内嵌界面资源，可直接双击或拖入 .md / .markdown 文件运行。' -ForegroundColor DarkGray
    Write-Host '============================================================' -ForegroundColor Green
    exit 0
} catch {
    Write-Host ''
    Write-Host '[构建失败]' -ForegroundColor Red
    Write-Host ("  原因：{0}" -f $_.Exception.Message) -ForegroundColor Red
    exit 1
}