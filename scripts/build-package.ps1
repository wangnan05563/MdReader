#requires -Version 5.1
<#
.SYNOPSIS
    MdReader 构建打包脚本（由 scripts\构建打包.bat 调用，也可直接 powershell -File 执行）。

.DESCRIPTION
    1. 环境与目录检测
    2. 生成当日递增构建号（YYYYMMDD-NNN，同一天从 001 起递增、跨天重置），写回根 package.json 的 version 并回显校验
    3. 语法检查 + 自动化测试（tests/verify.js、tests/verify-extended.js、desktop Rust 单元测试）
    4. 清空并重建 release/ 目录（一次性产物目录，可整体删除后重建）
    5. 组装 release/MdReader-<version>/（docs/demo 静态站点、README、文档、品牌资产、version.json）
    6. 构建单文件 Windows 桌面版 release/MdReader.exe（内嵌前端与图标资源，LTO + strip）及校验文件
    7. 压缩 release/MdReader-<version>.zip，生成 .sha256 与 latest.json
    8. 产物完整性自检（重新解压校验入口文件与版本标记，校验 MdReader.exe 为有效 PE 且可输出版本号）

    所有可变参数来自 scripts/build-config.json，脚本内不写死项目名/路径/版本。

.PARAMETER ConfigFile
    配置文件路径，默认 scripts/build-config.json。

.PARAMETER SkipTests
    跳过自动化测试（仍会执行 node --check 语法检查，仅当 node 可用时）。

.PARAMETER SkipBump
    不生成新的构建号（沿用 package.json 当前 version），用于本地调试。

.PARAMETER SkipExe
    跳过单文件桌面版（release/MdReader.exe）构建，仅产出静态站点 zip。

.PARAMETER Quiet
    精简输出（测试子进程输出仍会回显）。

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-package.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-package.ps1 -SkipTests
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-package.ps1 -SkipExe
#>
param(
    [string]$ConfigFile = '',
    [switch]$SkipTests,
    [switch]$SkipBump,
    [switch]$SkipExe,
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
try { $OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$RepoRoot = [System.IO.Path]::GetFullPath((Join-Path $ScriptDir '..'))
if (-not $ConfigFile) { $ConfigFile = Join-Path $ScriptDir 'build-config.json' }
$CommonScript = Join-Path $ScriptDir 'common.ps1'
if (-not (Test-Path -LiteralPath $CommonScript)) { throw ("找不到公共辅助脚本：{0}" -f $CommonScript) }
. $CommonScript

$script:LogLines = New-Object System.Collections.ArrayList

function Write-Log {
    param([string]$Text = '', [string]$Color = '')
    if ($Color) { Write-Host $Text -ForegroundColor $Color } else { Write-Host $Text }
    [void]$script:LogLines.Add($Text)
}

function Write-Step {
    param([int]$Index, [int]$Total, [string]$Title)
    Write-Log ''
    Write-Log ("[{0}/{1}] {2}" -f $Index, $Total, $Title) 'Cyan'
}

function Get-RepoPath {
    param([string]$RelativePath)
    return [System.IO.Path]::GetFullPath((Join-Path $RepoRoot $RelativePath))
}

function Write-Utf8NoBom {
    param([string]$Path, [string]$Text)
    $enc = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Text, $enc)
}

function New-ZipFromDirectory {
    # 用 .NET ZipFile 实现（不依赖 Compress-Archive 模块，兼容受限/被污染 PSModulePath 的 Windows PowerShell 5.1）
    param([string]$SourceDir, [string]$ZipPath)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path -LiteralPath $ZipPath) { Remove-Item -LiteralPath $ZipPath -Force }
    [System.IO.Compression.ZipFile]::CreateFromDirectory($SourceDir, $ZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)
}

function Resolve-Tool {
    param([string]$Name)
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

try {
    Write-Log '============================================================' 'DarkGray'
    Write-Log '  MdReader 构建打包' 'White'
    Write-Log ("  仓库根目录：{0}" -f $RepoRoot) 'DarkGray'
    Write-Log '============================================================' 'DarkGray'

    if (-not (Test-Path -LiteralPath $ConfigFile)) { throw ("找不到配置文件：{0}" -f $ConfigFile) }
    $cfg = [System.IO.File]::ReadAllText($ConfigFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $projectName = [string]$cfg.project.name
    $pkgPath = Get-RepoPath ([string]$cfg.project.packageJson)
    $seqPath = Get-RepoPath ([string]$cfg.project.seqStateFile)
    $releaseDir = Get-RepoPath ([string]$cfg.build.releaseDir)
    $exeCfg = $cfg.build.exe
    $buildExe = (-not $SkipExe) -and ($null -ne $exeCfg) -and (([string]$exeCfg.enabled) -ne 'false')
    $totalSteps = if ($buildExe) { 8 } else { 7 }
    $zipStep = if ($buildExe) { 7 } else { 6 }
    $verifyStep = if ($buildExe) { 8 } else { 7 }
    $exeOut = ''
    $exeSha = ''
    $exeSize = [int64]0
    $script:VersionApplied = $false
    $script:PkgOriginal = $null
    $script:SeqOriginalExists = $false
    $script:SeqOriginal = $null

    # ------------------------------------------------------------------ [1]
    Write-Step 1 $totalSteps '环境与目录检测'
    if (-not (Test-Path -LiteralPath $pkgPath)) { throw ("找不到 {0}" -f $pkgPath) }
    foreach ($rel in @($cfg.build.requiredFiles)) {
        $p = Get-RepoPath ([string]$rel)
        if (-not (Test-Path -LiteralPath $p)) { throw ("缺少必需源文件：{0}（请确认在 {1} 仓库内执行）" -f $rel, $projectName) }
    }
    $nodeExe = Resolve-Tool 'node'
    if ($nodeExe) {
        $nodeVer = (& $nodeExe --version 2>$null | Select-Object -First 1)
        Write-Log ("  源文件检查：通过（{0} 项）" -f (@($cfg.build.requiredFiles).Count)) 'Green'
        Write-Log ("  Node.js：{0}（{1}）" -f $nodeVer, $nodeExe)
    } else {
        Write-Log '  Node.js：未检测到（将跳过 Node 测试，cargo 测试仍会执行；建议安装 Node.js 18+）' 'Yellow'
    }
    if ($buildExe) {
        $cargoCmd = Resolve-Tool 'cargo'
        if (-not $cargoCmd) { throw '未找到 cargo：构建单文件 MdReader.exe 需要 Rust 工具链（https://rustup.rs）；仅构建静态包可加 -SkipExe' }
        $cargoVer = (& $cargoCmd --version 2>&1 | Select-Object -First 1)
        Write-Log ("  Rust / Cargo：{0}（{1}）" -f $cargoVer, $cargoCmd)
    } else {
        Write-Log '  -SkipExe：跳过单文件桌面版 MdReader.exe 构建' 'Yellow'
    }
    Write-Log ("  配置文件：{0}" -f $ConfigFile)

    # ------------------------------------------------------------------ [2/7]
    Write-Step 2 $totalSteps '计算当日递增构建号（测试通过后写回 package.json）'
    $today = Get-Date -Format 'yyyyMMdd'
    $pkgRaw = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8)
    $pkgObj = $pkgRaw | ConvertFrom-Json
    $currentVer = [string]$pkgObj.version
    $versionNeedsWrite = $false
    $pendingPkgRaw = $null
    $pendingSeqText = $null

    if ($SkipBump) {
        $version = $currentVer
        Write-Log ("  -SkipBump：沿用当前版本 {0}" -f $version) 'Yellow'
    } else {
        $maxSeq = 0
        $seqRe = '^' + $today + '-(\d{3,})$'
        # 来源 A：序号状态文件（scripts/.build-seq.json，跨构建持久）
        if (Test-Path -LiteralPath $seqPath) {
            try {
                $st = ([System.IO.File]::ReadAllText($seqPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json)
                if ([string]$st.date -eq $today -and $st.seq) {
                    $maxSeq = [Math]::Max($maxSeq, [int]$st.seq)
                    Write-Log ("  状态文件记录：{0} 已用序号 {1}" -f $today, $st.seq)
                }
            } catch {
                Write-Log ("  警告：序号状态文件无法解析，已忽略（{0}）" -f $_.Exception.Message) 'Yellow'
            }
        }
        # 来源 B：package.json 当前版本（状态文件丢失时的兜底）
        if ($currentVer -match $seqRe) {
            $maxSeq = [Math]::Max($maxSeq, [int]$Matches[1])
        }
        # 来源 C：Git 标签 v<today>-NNN（避免与历史发布标签撞号）
        $gitExe = Resolve-Tool 'git'
        if ($gitExe) {
            try {
                $tags = & $gitExe -C $RepoRoot tag --list ("v" + $today + "-*") 2>$null
                foreach ($t in @($tags)) {
                    if ([string]$t -match ('^v' + $today + '-(\d{3,})$')) {
                        $maxSeq = [Math]::Max($maxSeq, [int]$Matches[1])
                    }
                }
            } catch { }
        }
        $nextSeq = $maxSeq + 1
        $version = '{0}-{1:000}' -f $today, $nextSeq

        $pattern = '"version"\s*:\s*"[^"]*"'
        $regex = New-Object System.Text.RegularExpressions.Regex($pattern)
        if (-not $regex.IsMatch($pkgRaw)) { throw 'package.json 中找不到 "version" 字段' }
        $newRaw = $regex.Replace($pkgRaw, ('"version": "' + $version + '"'), 1)
        # 写入前先用 JSON 解析验证，确保仍是合法 JSON
        $check = $newRaw | ConvertFrom-Json
        if ([string]$check.version -ne $version) { throw ("写回版本失败：期望 {0}，实际 {1}" -f $version, $check.version) }
        $pendingPkgRaw = $newRaw

        $state = [ordered]@{
            date      = $today
            seq       = $nextSeq
            version   = $version
            updatedAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ssK')
        }
        $pendingSeqText = (($state | ConvertTo-Json -Depth 3) + "`n")
        $versionNeedsWrite = $true

        Write-Log ("  计算构建号（待测试通过后写回）：{0}" -f $version) 'Green'
        Write-Log ("  预期 package.json 内容（version = {0}）：" -f $version)
        Write-Log '  ----------------------------------------------------------'
        foreach ($line in ($newRaw -split "`r?`n")) { Write-Log ("  | " + $line) }
        Write-Log '  ----------------------------------------------------------'
    }

    # ------------------------------------------------------------------ [3/7]
    Write-Step 3 $totalSteps '语法检查与自动化测试'
    if ($SkipTests) {
        Write-Log '  -SkipTests：跳过自动化测试' 'Yellow'
    } else {
        $testsToRun = @()
        foreach ($tc in @($cfg.build.testCommands)) {
            $exe = [string]$tc.exe
            $args = @($tc.args | ForEach-Object { [string]$_ })
            $title = [string]$tc.title
            $resolved = Resolve-Tool $exe
            if (-not $resolved) {
                Write-Log ("  [跳过] {0}：未找到可执行文件 {1}" -f $title, $exe) 'Yellow'
                continue
            }
            $testsToRun += [pscustomobject]@{ Exe = $resolved; Args = $args; Title = $title }
        }
        $ran = 0
        Push-Location $RepoRoot
        try {
            foreach ($t in $testsToRun) {
                $sw = [System.Diagnostics.Stopwatch]::StartNew()
                Write-Log ("  > {0}  ({1} {2})  [预计 1~40 秒]" -f $t.Title, (Split-Path -Leaf $t.Exe), ($t.Args -join ' '))
                $global:LASTEXITCODE = 0
                $prevEap = $ErrorActionPreference
                $code = 1
                try {
                    # 部分测试（如 cargo）会向 stderr 输出进度，PS 5.1 在 Stop 模式下会误当异常
                    $ErrorActionPreference = 'Continue'
                    & $t.Exe @($t.Args) 2>&1 | ForEach-Object {
                        $line = [string]$_
                        if ($Quiet -and ($line -match '^PASS \|')) {
                            [void]$script:LogLines.Add($line)
                        } else {
                            Write-Host ("    " + $line)
                            [void]$script:LogLines.Add($line)
                        }
                    }
                    $code = $LASTEXITCODE
                } finally {
                    $ErrorActionPreference = $prevEap
                }
                $sw.Stop()
                if ($code -ne 0) {
                    throw ("测试失败：{0} 退出码 {1}（耗时 {2:N1}s）。修复后再重新构建。" -f $t.Title, $code, $sw.Elapsed.TotalSeconds)
                }
                Write-Log ("  通过：{0}（{1:N1}s）" -f $t.Title, $sw.Elapsed.TotalSeconds) 'Green'
                $ran++
            }
        } finally {
            Pop-Location
        }
        if ($ran -eq 0) { Write-Log '  未运行任何自动化测试（缺少 Node.js / cargo？）' 'Yellow' }
    }

    # 测试全部通过后才写回构建版本（失败时 catch 会回滚）
    if ($versionNeedsWrite) {
        $script:PkgOriginal = $pkgRaw
        $script:SeqOriginalExists = Test-Path -LiteralPath $seqPath
        if ($script:SeqOriginalExists) { $script:SeqOriginal = [System.IO.File]::ReadAllText($seqPath, [System.Text.Encoding]::UTF8) }
        $script:VersionApplied = $true
        Write-Utf8NoBom -Path $pkgPath -Text $pendingPkgRaw
        Write-Utf8NoBom -Path $seqPath -Text $pendingSeqText
        Write-Log ("  package.json 已写回 version = {0}；序号状态文件已更新：{1}" -f $version, $seqPath) 'Green'
    }

    # ------------------------------------------------------------------ [4/7]
    Write-Step 4 $totalSteps '清空并重建 release 目录'
    if (Test-Path -LiteralPath $releaseDir) {
        Remove-Item -LiteralPath $releaseDir -Recurse -Force -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $releaseDir) {
            # 兜底：原生 .NET 物理删除，避免回收站/只读属性干扰
            [System.IO.Directory]::Delete($releaseDir, $true)
        }
        if (Test-Path -LiteralPath $releaseDir) { throw ("无法清空旧产物目录：{0}（请关闭占用该目录的程序后重试）" -f $releaseDir) }
    }
    [void](New-Item -ItemType Directory -Path $releaseDir -Force)
    Write-Log ("  已清空并创建：{0}" -f $releaseDir) 'Green'

    # ------------------------------------------------------------------ [5/7]
    Write-Step 5 $totalSteps '组装发布目录与版本信息'
    $stagingName = ([string]$cfg.build.stagingName).Replace('{name}', $projectName).Replace('{version}', $version)
    $stagingDir = Join-Path $releaseDir $stagingName
    [void](New-Item -ItemType Directory -Path $stagingDir -Force)

    foreach ($inc in @($cfg.build.include)) {
        $srcRel = ([string]$inc.from).Replace('{name}', $projectName).Replace('{version}', $version)
        $dstRel = ([string]$inc.to).Replace('{staging}', $stagingName).Replace('{name}', $projectName).Replace('{version}', $version)
        $src = Get-RepoPath $srcRel
        $dst = Join-Path $releaseDir $dstRel
        if (-not (Test-Path -LiteralPath $src)) {
            Write-Log ("  [警告] 条目源不存在，已跳过：{0}" -f $srcRel) 'Yellow'
            continue
        }
        $dstParent = Split-Path -Parent $dst
        if ($dstParent -and -not (Test-Path -LiteralPath $dstParent)) { [void](New-Item -ItemType Directory -Path $dstParent -Force) }
        Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
        Write-Log ("  复制：{0} -> {1}" -f $srcRel, $dstRel)
    }

    $commit = ''
    $gitForInfo = Resolve-Tool 'git'
    if ($gitForInfo) {
        try { $commit = [string](& $gitForInfo -C $RepoRoot rev-parse --short HEAD 2>$null) } catch { $commit = '' }
    }
    $builtAt = (Get-Date).ToString('yyyy-MM-ddTHH:mm:ssK')
    $fileList = @()
    Get-ChildItem -LiteralPath $stagingDir -Recurse -File | Sort-Object FullName | ForEach-Object {
        $rel = $_.FullName.Substring($stagingDir.Length).TrimStart('\', '/') -replace '\\', '/'
        $fileList += $rel
    }
    $verInfo = [ordered]@{
        name    = $projectName
        version = $version
        commit  = $commit
        builtAt = $builtAt
        files   = $fileList
    }
    $verPath = Join-Path $releaseDir (Join-Path $stagingName 'version.json')
    Write-Utf8NoBom -Path $verPath -Text (($verInfo | ConvertTo-Json -Depth 5) + "`n")
    Write-Log ("  已写入 version.json（version={0}，commit={1}，文件 {2} 个）" -f $version, $(if ($commit) { $commit } else { '未知' }), $fileList.Count) 'Green'

    # ------------------------------------------------------------------ [6] 单文件 exe
    if ($buildExe) {
        Write-Step 6 $totalSteps '构建单文件桌面版并复制到 release 目录'
        $cargoExe = Resolve-Tool 'cargo'
        if (-not $cargoExe) { throw '未找到 cargo：无法构建单文件 MdReader.exe' }
        $exeManifest = Get-RepoPath ([string]$exeCfg.cargoManifest)
        $exeBuilt = Get-RepoPath ([string]$exeCfg.targetBinary)
        if (-not (Test-Path -LiteralPath $exeManifest)) { throw ("找不到桌面端工程：{0}" -f $exeManifest) }
        Push-Location $RepoRoot
        $prevEap = $ErrorActionPreference
        $cargoCode = 1
        try {
            $ErrorActionPreference = 'Continue'
            & $cargoExe build --manifest-path $exeManifest --release 2>&1 | ForEach-Object {
                $line = [string]$_
                Write-Host ("    " + $line)
                [void]$script:LogLines.Add($line)
            }
            $cargoCode = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $prevEap
            Pop-Location
        }
        if ($cargoCode -ne 0) { throw ("cargo build 失败（退出码 {0}）" -f $cargoCode) }
        if (-not (Test-Path -LiteralPath $exeBuilt)) { throw ("未找到桌面端构建产物：{0}" -f $exeBuilt) }
        $exeOut = Join-Path $releaseDir ([string]$exeCfg.outputName)
        Copy-Item -LiteralPath $exeBuilt -Destination $exeOut -Force
        $exeItem = Get-Item -LiteralPath $exeOut
        $exeSize = [int64]$exeItem.Length
        $exeSha = Get-Sha256Hex -Path $exeOut
        Write-Utf8NoBom -Path ($exeOut + '.sha256') -Text ("{0}  {1}`n" -f $exeSha, [System.IO.Path]::GetFileName($exeOut))
        Write-Log ("  单文件 exe：{0}（{1:N0} 字节，{2:N2} MB）" -f ([System.IO.Path]::GetFileName($exeOut)), $exeSize, ($exeSize / 1MB)) 'Green'
        Write-Log ("  SHA256：{0}" -f $exeSha)
    }

    # ------------------------------------------------------------------ zip
    Write-Step $zipStep $totalSteps '压缩发布包并生成校验文件'
    $zipName = ([string]$cfg.build.zipName).Replace('{name}', $projectName).Replace('{version}', $version)
    $zipPath = Join-Path $releaseDir $zipName
    New-ZipFromDirectory -SourceDir $stagingDir -ZipPath $zipPath
    if (-not (Test-Path -LiteralPath $zipPath)) { throw ("压缩失败，未生成 {0}" -f $zipPath) }
    $zipItem = Get-Item -LiteralPath $zipPath
    $sha = Get-Sha256Hex -Path $zipPath
    Write-Utf8NoBom -Path ($zipPath + '.sha256') -Text ("{0}  {1}`n" -f $sha, $zipName)
    $latest = [ordered]@{
        name     = $projectName
        version  = $version
        zip      = $zipName
        size     = [int64]$zipItem.Length
        sha256   = $sha
        commit   = $commit
        builtAt  = $builtAt
        staging  = $stagingName
    }
    if ($exeOut) {
        $latest.exe = [System.IO.Path]::GetFileName($exeOut)
        $latest.exeSize = $exeSize
        $latest.exeSha256 = $exeSha
    }
    Write-Utf8NoBom -Path (Join-Path $releaseDir ([string]$cfg.build.latestFile)) -Text (($latest | ConvertTo-Json -Depth 4) + "`n")
    Write-Log ("  发布包：{0}（{1:N0} 字节）" -f $zipName, $zipItem.Length) 'Green'
    Write-Log ("  SHA256：{0}" -f $sha)

    # ------------------------------------------------------------------ [8]
    Write-Step $verifyStep $totalSteps '产物完整性自检'
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
        $entries = @{}
        foreach ($e in $zip.Entries) {
            $key = ($e.FullName -replace '\\', '/').TrimStart('/')
            $entries[$key] = $e
        }
        $mustHave = @('index.html', 'app.js', 'styles.css', 'version.json')
        foreach ($m in $mustHave) {
            $key = ($stagingName + '/' + $m)
            if (-not $entries.ContainsKey($key)) { throw ("发布包缺少文件：{0}" -f $key) }
            if ($entries[$key].Length -le 0) { throw ("发布包内文件为空：{0}" -f $key) }
        }
        $readEntry = {
            param([string]$Key)
            $sr = New-Object System.IO.StreamReader($entries[$Key].Open(), [System.Text.Encoding]::UTF8)
            try { return $sr.ReadToEnd() } finally { $sr.Dispose() }
        }
        $idx = & $readEntry ($stagingName + '/index.html')
        if ($idx -notmatch 'mdreader-version') { throw '发布包 index.html 缺少版本标记 meta[name=mdreader-version]' }
        $vjson = (& $readEntry ($stagingName + '/version.json')) | ConvertFrom-Json
        if ([string]$vjson.version -ne $version) { throw ("version.json 版本不一致：{0} != {1}" -f $vjson.version, $version) }
        if ($idx -match '(?i)<script[^>]+src\s*=\s*["''](?:https?:)?//') { throw 'index.html 出现外部脚本引用，违反零依赖约束' }
        Write-Log ("  压缩包校验：共 {0} 个条目，index.html / app.js / styles.css / version.json 均存在，版本标记一致" -f $entries.Count) 'Green'
    } finally {
        $zip.Dispose()
    }
    if ($buildExe) {
        if (-not $exeOut -or -not (Test-Path -LiteralPath $exeOut)) { throw '缺少单文件 exe 产物：MdReader.exe' }
        $fs = [System.IO.File]::OpenRead($exeOut)
        try {
            $b1 = $fs.ReadByte()
            $b2 = $fs.ReadByte()
        } finally {
            $fs.Dispose()
        }
        if ($b1 -ne 0x4D -or $b2 -ne 0x5A) { throw 'MdReader.exe 不是有效的 Windows PE 可执行文件（缺少 MZ 头）' }
        $peSubsystem = Get-PeSubsystem -Path $exeOut
        if ($peSubsystem -ne 2) { throw ("MdReader.exe 不是 Windows GUI 子系统（PE Subsystem={0}，期望 2），启动时会弹出控制台窗口" -f $peSubsystem) }
        if ((Get-Item -LiteralPath $exeOut).Length -lt 500KB) { throw 'MdReader.exe 体积异常（过小，可能未成功内嵌资源）' }
        # release 为 GUI 子系统，PS 5.1 直接捕获其输出为空；改用重定向文件读取
        $tmpOut = [System.IO.Path]::GetTempFileName()
        $tmpErr = [System.IO.Path]::GetTempFileName()
        try {
            $p = Start-Process -FilePath $exeOut -ArgumentList '--version' -NoNewWindow -Wait -PassThru -RedirectStandardOutput $tmpOut -RedirectStandardError $tmpErr
            $verText = [System.IO.File]::ReadAllText($tmpOut, [System.Text.Encoding]::UTF8).Trim()
            $verCode = $p.ExitCode
        } finally {
            Remove-Item -LiteralPath $tmpOut, $tmpErr -Force -ErrorAction SilentlyContinue
        }
        if ($verCode -ne 0 -or ($verText -notmatch '^MdReader ')) { throw ("MdReader.exe --version 自检失败（退出码 {0}）：{1}" -f $verCode, $verText) }
        Write-Log ("  exe 校验：PE 头有效（Subsystem={0} Windows GUI，启动无控制台窗口）、SHA256 文件已生成，{1} 自检通过" -f $peSubsystem, $verText) 'Green'
    }

    # 写构建日志（release 已重建，日志落地最新一次构建）
    $logPath = Join-Path $releaseDir ([string]$cfg.build.logFile)
    Write-Utf8NoBom -Path $logPath -Text (($script:LogLines -join "`r`n") + "`r`n")

    Write-Log ''
    Write-Log '============================================================' 'Green'
    Write-Log ("  构建成功：{0} v{1}" -f $projectName, $version) 'Green'
    Write-Log ("  产物目录：{0}" -f $releaseDir)
    Write-Log ("  发布包  ：{0}" -f $zipPath)
    Write-Log ("  校验文件：{0}.sha256" -f $zipName)
    if ($buildExe -and $exeOut) {
        Write-Log ("  单文件  ：{0}" -f $exeOut) 'Green'
    }
    Write-Log '  提示：release 目录是一次性产物目录，可整体删除后重新运行本脚本重建。' 'DarkGray'
    Write-Log '============================================================' 'Green'
    exit 0
} catch {
    Write-Host ''
    Write-Host '[构建失败]' -ForegroundColor Red
    Write-Host ("  原因：{0}" -f $_.Exception.Message) -ForegroundColor Red
    if ($script:VersionApplied) {
        try {
            if ($null -ne $script:PkgOriginal) { Write-Utf8NoBom -Path $pkgPath -Text $script:PkgOriginal }
            if ($script:SeqOriginalExists) {
                Write-Utf8NoBom -Path $seqPath -Text $script:SeqOriginal
            } elseif (Test-Path -LiteralPath $seqPath) {
                Remove-Item -LiteralPath $seqPath -Force
            }
            Write-Host '  已回滚 package.json 与构建序号状态文件（失败构建不保留脏版本号）' -ForegroundColor Yellow
        } catch {
            Write-Host ("  警告：回滚版本文件失败：{0}" -f $_.Exception.Message) -ForegroundColor Yellow
        }
    }
    Write-Host '  建议：' -ForegroundColor Yellow
    Write-Host '    1) 根据上面的原因修复问题（测试失败请先看 FAIL 行对应的用例）' -ForegroundColor Yellow
    Write-Host '    2) 确认没有程序占用 release 目录' -ForegroundColor Yellow
    Write-Host '    3) 重新运行 scripts\构建打包.bat' -ForegroundColor Yellow
    exit 1
}