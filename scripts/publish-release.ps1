#requires -Version 5.1
<#
.SYNOPSIS
    MdReader 一键发布脚本（由 scripts\一键发布.bat 调用，也可直接 powershell -File 执行）。

.DESCRIPTION
    流程：
      1. 环境检测（git / 构建脚本 / 目录 / remote / 发布凭据）
      2. 调用构建打包脚本生成 release/ 产物（含当日递增版本号）
      3. 确认发布版本号并生成发布说明
      4. git add（仅 package.json 与构建序号状态文件）/ commit / tag / push（支持失败后幂等重跑）
      5. 创建 GitHub Release 并上传 release/ 中符合 assetPattern 的发布包
      6. 校验发布结果并输出汇总
    任意步骤失败立即打印原因并中止（非 0 退出码），关键操作同时记录到控制台与 release/publish.log。

    凭据：只从环境变量 GH_TOKEN / GITHUB_TOKEN（或已登录的 gh CLI）读取，绝不写入脚本或任何文件。

.PARAMETER Version
    发布版本号（不含前缀 v，如 1.2.0 或 20261220-001）。不传则交互输入，直接回车使用构建生成的 package.json 版本。

.PARAMETER ConfigFile
    配置文件路径，默认 scripts/build-config.json。

.PARAMETER SkipBuild
    跳过构建步骤，直接使用 release/latest.json 指向的既有产物（要求 release/ 已由构建脚本生成）。

.PARAMETER SkipTests
    透传给构建脚本，跳过自动化测试。

.PARAMETER DryRun
    预演模式：完整执行环境检测与构建，只打印 Git / GitHub Release 将执行的命令，不做提交、打标签、推送与上传。

.PARAMETER Yes
    非交互模式：版本号使用构建生成值（或 -Version），不等待任何输入。

.EXAMPLE
    scripts\一键发布.bat
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -Version 1.2.0 -Yes
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts\publish-release.ps1 -DryRun -Yes
#>
param(
    [string]$Version = '',
    [string]$ConfigFile = '',
    [switch]$SkipBuild,
    [switch]$SkipTests,
    [switch]$DryRun,
    [switch]$Yes
)

$ErrorActionPreference = 'Stop'
try { $PSNativeCommandUseErrorActionPreference = $false } catch { }
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
try { $OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

$ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$RepoRoot = [System.IO.Path]::GetFullPath((Join-Path $ScriptDir '..'))
if (-not $ConfigFile) { $ConfigFile = Join-Path $ScriptDir 'build-config.json' }

$script:LogFile = $null
$script:LogLines = New-Object System.Collections.ArrayList

function Write-Log {
    param([string]$Text = '', [string]$Color = '')
    if ($Color) { Write-Host $Text -ForegroundColor $Color } else { Write-Host $Text }
    [void]$script:LogLines.Add($Text)
    if ($script:LogFile) {
        try {
            $enc = New-Object System.Text.UTF8Encoding($false)
            [System.IO.File]::AppendAllText($script:LogFile, ($Text + "`r`n"), $enc)
        } catch { }
    }
}

function Write-Step {
    param([int]$Index, [int]$Total, [string]$Title)
    $script:stepNo = $Index
    $script:stepTitle = $Title
    Write-Log ''
    Write-Log ("[{0}/{1}] {2}" -f $Index, $Total, $Title) 'Cyan'
}

function Get-RepoPath {
    param([string]$RelativePath)
    if ([System.IO.Path]::IsPathRooted($RelativePath)) { return $RelativePath }
    return [System.IO.Path]::GetFullPath((Join-Path $RepoRoot $RelativePath))
}

function Resolve-Tool {
    param([string]$Name)
    $cmd = Get-Command $Name -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

function Write-Utf8NoBom {
    param([string]$Path, [string]$Text)
    [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($false)))
}

function Invoke-Native {
    param([string]$Exe, [string[]]$Arguments, [switch]$Echo)
    $lines = New-Object System.Collections.ArrayList
    $oldEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $Exe @Arguments 2>&1 | ForEach-Object {
            $line = [string]$_
            [void]$lines.Add($line)
            if ($Echo) { Write-Host ("    " + $line) }
        }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $oldEap
    }
    return [pscustomobject]@{ Code = $code; Output = @($lines) }
}

function Get-GitHubSlug {
    param([string]$RemoteUrl)
    $u = ([string]$RemoteUrl).Trim()
    if ($u -match 'github\.com[:/]([^/]+)/([^/]+?)(\.git)?/?$') {
        return ($Matches[1] + '/' + $Matches[2])
    }
    return $null
}

function ConvertTo-RepoRelativePath {
    param([string]$Path)
    $p = ([string]$Path).Trim().Replace('\', '/')
    while ($p.StartsWith('./')) { $p = $p.Substring(2) }
    return $p
}

function Get-WorktreeOtherChanges {
    param(
        [string]$GitExe,
        [string]$Root,
        [string[]]$Allowed
    )
    $allowedNorm = @($Allowed | ForEach-Object { ConvertTo-RepoRelativePath $_ })
    $others = New-Object System.Collections.ArrayList
    $queries = @(
        @('diff', '--name-only'),
        @('diff', '--cached', '--name-only'),
        @('ls-files', '--others', '--exclude-standard')
    )
    foreach ($q in $queries) {
        $res = Invoke-Native $GitExe (@('-C', $Root) + $q)
        if ($res.Code -ne 0) { continue }
        foreach ($line in @($res.Output)) {
            $p = ConvertTo-RepoRelativePath ([string]$line)
            if ($p -and ($allowedNorm -notcontains $p) -and ($others -notcontains $p)) {
                [void]$others.Add($p)
            }
        }
    }
    return @($others)
}

try {
    Write-Log '============================================================' 'DarkGray'
    Write-Log '  MdReader 一键发布' 'White'
    Write-Log ("  仓库根目录：{0}" -f $RepoRoot) 'DarkGray'
    if ($DryRun) { Write-Log '  模式：DryRun（预演，不提交/不推送/不创建 Release）' 'Yellow' }
    Write-Log '============================================================' 'DarkGray'

    if (-not (Test-Path -LiteralPath $ConfigFile)) { throw ("找不到配置文件：{0}" -f $ConfigFile) }
    $cfg = [System.IO.File]::ReadAllText($ConfigFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $projectName = [string]$cfg.project.name
    $pkgPath = Get-RepoPath ([string]$cfg.project.packageJson)
    $allowedPublishPaths = @(
        (ConvertTo-RepoRelativePath ([string]$cfg.project.packageJson)),
        (ConvertTo-RepoRelativePath ([string]$cfg.project.seqStateFile))
    ) | Select-Object -Unique
    $releaseDir = Get-RepoPath ([string]$cfg.build.releaseDir)
    $buildPs1 = Get-RepoPath ([string]$cfg.publish.buildScript)
    $totalSteps = 6

    # ------------------------------------------------------------------ [1/6]
    Write-Step 1 $totalSteps '环境检测'
    $gitExe = Resolve-Tool 'git'
    if (-not $gitExe) { throw '未检测到 git，请先安装 Git for Windows 并加入 PATH。' }
    Write-Log ("  git：{0}" -f (& $gitExe --version 2>$null | Select-Object -First 1))

    if (-not (Test-Path -LiteralPath $pkgPath)) { throw ("目录不是有效的 {0} 仓库：找不到 {1}" -f $projectName, $pkgPath) }
    if (-not (Test-Path -LiteralPath $buildPs1)) { throw ("找不到构建脚本：{0}（请确认 scripts 目录完整）" -f $buildPs1) }
    if (-not (Test-Path -LiteralPath (Get-RepoPath 'docs/demo/index.html'))) { throw '缺少 docs/demo/index.html，请确认在项目根目录执行。' }
    Write-Log ("  目录与关键文件：通过（{0}）" -f $RepoRoot) 'Green'

    $r = Invoke-Native $gitExe @('-C', $RepoRoot, 'rev-parse', '--is-inside-work-tree')
    if ($r.Code -ne 0 -or ($r.Output -join '').Trim() -ne 'true') { throw ("{0} 不是 Git 工作区" -f $RepoRoot) }
    $r = Invoke-Native $gitExe @('-C', $RepoRoot, 'rev-parse', '--abbrev-ref', 'HEAD')
    $branch = ($r.Output | Select-Object -First 1)
    if ([string]::IsNullOrWhiteSpace($branch) -or $branch -eq 'HEAD') { throw '当前处于游离 HEAD 状态，请先 git checkout 到一个分支后再发布。' }
    $r = Invoke-Native $gitExe @('-C', $RepoRoot, 'remote', 'get-url', 'origin')
    if ($r.Code -ne 0) { throw '未配置 git remote origin，请先执行 git remote add origin <仓库地址>。' }
    $remoteUrl = [string]($r.Output | Select-Object -First 1)
    $slug = Get-GitHubSlug $remoteUrl
    if (-not $slug) { throw ("无法从 origin 解析 GitHub 仓库（当前：{0}）。本脚本仅支持 github.com 仓库。" -f $remoteUrl) }
    Write-Log ("  Git 分支：{0}" -f $branch)
    Write-Log ("  origin  ：{0}（{1}）" -f $remoteUrl, $slug)
    $r = Invoke-Native $gitExe @('-C', $RepoRoot, 'status', '--porcelain')
    $dirtyCount = @($r.Output | Where-Object { $_ -and $_.Trim() }).Count
    Write-Log ("  工作区变更：{0} 项（仅允许发布版本文件：{1}）" -f $dirtyCount, ($allowedPublishPaths -join ', '))
    $otherDirty = @(Get-WorktreeOtherChanges -GitExe $gitExe -Root $RepoRoot -Allowed $allowedPublishPaths)
    if ($otherDirty.Count -gt 0) {
        throw ("工作区存在非发布版本文件变更，请先提交或清理后再发布：{0}" -f ($otherDirty -join ', '))
    }

    $apiBase = ([string]$cfg.publish.apiBase).TrimEnd('/')
    $uploadBase = ([string]$cfg.publish.uploadBase).TrimEnd('/')
    $ghExe = Resolve-Tool 'gh'
    $tokenVar = $null
    foreach ($cand in @($cfg.publish.tokenEnvCandidates)) {
        if (-not [string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable([string]$cand))) { $tokenVar = [string]$cand; break }
    }
    if ($tokenVar) {
        $publishMode = 'token'
        Write-Log ("  发布方式：GitHub REST API（凭据来自环境变量 {0}）" -f $tokenVar) 'Green'
    } elseif ($ghExe) {
        $publishMode = 'gh'
        Write-Log ("  发布方式：GitHub CLI（{0}）" -f $ghExe) 'Green'
    } else {
        $publishMode = $null
        if ($DryRun) {
            Write-Log '  [DryRun 警告] 未检测到 GH_TOKEN / GITHUB_TOKEN 环境变量，也未安装 gh CLI，真实发布将无法创建 GitHub Release。' 'Yellow'
        } else {
            throw '未检测到发布凭据：请设置环境变量 GH_TOKEN（或 GITHUB_TOKEN，需 repo 权限）后重试，或安装 GitHub CLI 并执行 gh auth login。凭据不会写入任何文件。'
        }
    }
    $nodeExe = Resolve-Tool 'node'
    if ($nodeExe) { Write-Log ("  Node.js：{0}" -f (& $nodeExe --version 2>$null | Select-Object -First 1)) } else { Write-Log '  Node.js：未检测到（前端测试将跳过，cargo 测试仍会执行）' 'Yellow' }

    # ------------------------------------------------------------------ [2/6]
    Write-Step 2 $totalSteps '执行构建打包'
    if ($SkipBuild) {
        Write-Log '  -SkipBuild：跳过构建，沿用 release 目录中的既有产物' 'Yellow'
    } else {
        $psExe = if ($PSHOME) { Join-Path $PSHOME 'powershell.exe' } else { 'powershell.exe' }
        if (-not (Test-Path -LiteralPath $psExe)) { $psExe = 'powershell.exe' }
        $buildArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $buildPs1)
        if ($SkipTests) { $buildArgs += '-SkipTests' }
        $buildArgs += @('-ConfigFile', $ConfigFile)
        Write-Log ("  > powershell {0}" -f ($buildArgs -join ' '))
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $br = Invoke-Native $psExe $buildArgs -Echo
        $sw.Stop()
        if ($br.Code -ne 0) { throw ("构建打包失败（退出码 {0}）。请根据上方 [构建失败] 原因修复后重试。" -f $br.Code) }
        Write-Log ("  构建完成（{0:N1}s）" -f $sw.Elapsed.TotalSeconds) 'Green'
    }

    $latestPath = Join-Path $releaseDir ([string]$cfg.build.latestFile)
    if (-not (Test-Path -LiteralPath $latestPath)) {
        throw ("未找到 {0}，release 产物不存在。请去掉 -SkipBuild 重新执行完整发布。" -f $latestPath)
    }
    # release 目录由构建脚本重建完成，后续日志同时落盘
    $script:LogFile = Join-Path $releaseDir ([string]$cfg.publish.logFile)
    $latest = [System.IO.File]::ReadAllText($latestPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $buildVersion = [string]$latest.version
    $zipName = [string]$latest.zip
    $assetPattern = [string]$cfg.publish.assetPattern
    if (-not $assetPattern) { throw 'build-config.json 缺少 publish.assetPattern 配置。' }
    if (-not ($zipName -like $assetPattern)) {
        throw ("发布包 {0} 与 publish.assetPattern（{1}）不匹配，请检查 build-config.json。" -f $zipName, $assetPattern)
    }
    $zipPath = Join-Path $releaseDir $zipName
    if (-not (Test-Path -LiteralPath $zipPath)) { throw ("发布包不存在：{0}（请重新构建）" -f $zipPath) }
    $zipItem = Get-Item -LiteralPath $zipPath
    Write-Log ("  构建版本：{0}" -f $buildVersion) 'Green'
    Write-Log ("  发布包  ：{0}（{1:N0} 字节，sha256={2}）" -f $zipName, $zipItem.Length, [string]$latest.sha256)

    # ------------------------------------------------------------------ [3/6]
    Write-Step 3 $totalSteps '确认发布版本与发布说明'
    $pkgObj = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $ver = ([string]$Version).Trim()
    if ($ver) {
        Write-Log ("  使用命令行指定的发布版本号：{0}" -f $ver)
    } else {
        $defaultVer = [string]$pkgObj.version
        $nonInteractive = $Yes -or $DryRun
        try { if ([Console]::IsInputRedirected) { $nonInteractive = $true } } catch { $nonInteractive = $true }
        if ($nonInteractive) {
            $ver = $defaultVer
            Write-Log ("  非交互模式：发布版本号取 package.json 版本 {0}" -f $ver)
        } else {
            $inputText = Read-Host ("请输入发布版本号（直接回车使用 {0}）" -f $defaultVer)
            if ([string]::IsNullOrWhiteSpace($inputText)) { $ver = $defaultVer; Write-Log ("  使用默认发布版本号：{0}" -f $ver) }
            else { $ver = $inputText.Trim() }
        }
    }
    if ($ver.StartsWith('v') -or $ver.StartsWith('V')) { $ver = $ver.Substring(1) }
    if ($ver -notmatch '^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$') {
        throw ("版本号格式非法：'{0}'。只允许字母、数字、点、下划线、连字符，且以字母或数字开头。" -f $ver)
    }
    if ($ver -ne $buildVersion) {
        throw ("发布版本 {0} 与构建产物版本 {1} 不一致；请重新构建，或确认 package.json 与 release/latest.json 一致（-SkipBuild 不支持跨版本发布）。" -f $ver, $buildVersion)
    }
    $tagPrefix = [string]$cfg.publish.tagPrefix
    $tag = $tagPrefix + $ver
    Write-Log ("  发布标签：{0}" -f $tag) 'Green'

    # 发布说明
    $notesRel = ([string]$cfg.publish.notesFile).Replace('{tag}', $tag)
    $notesPath = Join-Path $releaseDir $notesRel
    if (-not (Test-Path -LiteralPath $notesPath)) {
        $changeLines = @()
        $lg = Invoke-Native $gitExe @('-C', $RepoRoot, 'log', '--no-merges', '--pretty=format:- %s (%h)', '-n', [string]$cfg.publish.autoNotesCount)
        if ($lg.Code -eq 0 -and @($lg.Output).Count -gt 0) { $changeLines = @($lg.Output) }
        $sb = New-Object System.Text.StringBuilder
        [void]$sb.AppendLine("# $projectName $tag")
        [void]$sb.AppendLine('')
        [void]$sb.AppendLine("- 构建版本：$buildVersion")
        [void]$sb.AppendLine("- 构建时间：$($latest.builtAt)")
        [void]$sb.AppendLine("- 发布包：$zipName（$($zipItem.Length) 字节）")
        [void]$sb.AppendLine("- SHA256：$($latest.sha256)")
        [void]$sb.AppendLine('')
        [void]$sb.AppendLine('## 最近变更')
        [void]$sb.AppendLine('')
        if ($changeLines.Count -gt 0) { foreach ($l in $changeLines) { [void]$sb.AppendLine([string]$l) } }
        else { [void]$sb.AppendLine('- 暂无提交记录') }
        $notesText = $sb.ToString()
        if (-not $DryRun) { Write-Utf8NoBom -Path $notesPath -Text $notesText }
        Write-Log ("  自动生成发布说明（{0} 条提交记录）" -f $changeLines.Count)
    } else {
        $notesText = [System.IO.File]::ReadAllText($notesPath, [System.Text.Encoding]::UTF8)
        Write-Log ("  使用既有发布说明：{0}" -f $notesPath)
    }
    if ($DryRun) { Write-Log '  [DryRun] 发布说明内容预览：' 'Yellow'; foreach ($l in ($notesText -split "`r?`n")) { Write-Log ("    " + $l) } }

    # ------------------------------------------------------------------ [4/6]
    Write-Step 4 $totalSteps '提交并推送 Git'
    $commitMsg = "release: $tag"
    if ($DryRun) {
        Write-Log '  [DryRun] 将执行：' 'Yellow'
        Write-Log ("    git add -- {0}" -f ($allowedPublishPaths -join ' '))
        Write-Log ("    git commit -m `"{0}`"（若无变更则跳过）" -f $commitMsg)
        Write-Log ("    git tag -a {0} -m `"{1} {0}`"（标签已存在且指向当前提交时跳过）" -f $tag, $projectName)
        Write-Log ("    git push origin {0}" -f $branch)
        Write-Log ("    git push origin {0}（远端标签已指向同一提交时跳过）" -f $tag)
    } else {
        $otherDirty = @(Get-WorktreeOtherChanges -GitExe $gitExe -Root $RepoRoot -Allowed $allowedPublishPaths)
        if ($otherDirty.Count -gt 0) {
            throw ("提交前发现非发布版本文件变更，已中止：{0}" -f ($otherDirty -join ', '))
        }

        $headRes = Invoke-Native $gitExe @('-C', $RepoRoot, 'rev-parse', 'HEAD')
        $headCommit = ([string]($headRes.Output | Select-Object -First 1)).Trim()

        $stagePaths = @()
        foreach ($rel in $allowedPublishPaths) {
            if (Test-Path -LiteralPath (Get-RepoPath $rel)) { $stagePaths += $rel }
        }
        if ($stagePaths.Count -gt 0) {
            $a = Invoke-Native $gitExe (@('-C', $RepoRoot, 'add', '--') + $stagePaths)
            if ($a.Code -ne 0) { throw ("git add 失败：{0}" -f ($a.Output -join ' `n')) }
        }
        $d = Invoke-Native $gitExe @('-C', $RepoRoot, 'diff', '--cached', '--quiet')
        if ($d.Code -eq 0) {
            Write-Log '  没有需要提交的版本文件变更，跳过 commit' 'Yellow'
        } else {
            $stagedRes = Invoke-Native $gitExe @('-C', $RepoRoot, 'diff', '--cached', '--name-only')
            $stagedOutside = @($stagedRes.Output | ForEach-Object { ConvertTo-RepoRelativePath ([string]$_) } |
                Where-Object { $_ -and ($allowedPublishPaths -notcontains $_) })
            if ($stagedOutside.Count -gt 0) {
                throw ("暂存区包含非发布版本文件，已中止提交：{0}" -f ($stagedOutside -join ', '))
            }
            $c = Invoke-Native $gitExe @('-C', $RepoRoot, 'commit', '-m', $commitMsg) -Echo
            if ($c.Code -ne 0) { throw ("git commit 失败（退出码 {0}）。请检查上方输出（如用户身份未配置）。" -f $c.Code) }
            Write-Log ("  已提交：{0}" -f $commitMsg) 'Green'
            $headRes = Invoke-Native $gitExe @('-C', $RepoRoot, 'rev-parse', 'HEAD')
            $headCommit = ([string]($headRes.Output | Select-Object -First 1)).Trim()
        }

        # 本地标签：若已存在且指向当前 HEAD，视为上次发布中断后的幂等恢复，跳过创建
        $localTagRef = "refs/tags/$tag"
        $localTagCheck = Invoke-Native $gitExe @('-C', $RepoRoot, 'rev-parse', '-q', '--verify', $localTagRef)
        $localTagCommit = ''
        if ($localTagCheck.Code -eq 0) {
            $tagCommitRes = Invoke-Native $gitExe @('-C', $RepoRoot, 'rev-list', '-n', '1', $localTagRef)
            $localTagCommit = ([string]($tagCommitRes.Output | Select-Object -First 1)).Trim()
            if ($localTagCommit -ne $headCommit) {
                throw ("本地已存在标签 {0}，但指向提交 {1} 而非当前 HEAD {2}；请先处理该标签或更换版本号。" -f $tag, $localTagCommit, $headCommit)
            }
            Write-Log ("  本地标签已存在且指向当前提交，跳过创建：{0}" -f $tag) 'Yellow'
        } else {
            $tg = Invoke-Native $gitExe @('-C', $RepoRoot, 'tag', '-a', $tag, '-m', ("{0} {1}" -f $projectName, $tag))
            if ($tg.Code -ne 0) { throw ("git tag 失败：{0}" -f ($tg.Output -join ' `n')) }
            Write-Log ("  已创建标签：{0}" -f $tag) 'Green'
            $tagCommitRes = Invoke-Native $gitExe @('-C', $RepoRoot, 'rev-list', '-n', '1', $localTagRef)
            $localTagCommit = ([string]($tagCommitRes.Output | Select-Object -First 1)).Trim()
        }

        $p1 = Invoke-Native $gitExe @('-C', $RepoRoot, 'push', 'origin', $branch) -Echo
        if ($p1.Code -ne 0) { throw ("git push origin {0} 失败（退出码 {1}）。本地提交与标签已保留；修复后可重新运行脚本恢复发布。" -f $branch, $p1.Code) }
        Write-Log ("  已推送分支：{0}" -f $branch) 'Green'

        # 远端标签检查：支持中断后重跑，不重复推送且校验是否指向同一提交
        $remotePeeled = Invoke-Native $gitExe @('-C', $RepoRoot, 'ls-remote', '--tags', 'origin', ($localTagRef + '^{}'))
        $remotePeeledSha = ''
        if ($remotePeeled.Code -eq 0) {
            $line = @($remotePeeled.Output | Where-Object { $_ -and $_.Trim() } | Select-Object -First 1)
            if ($line.Count -gt 0) { $remotePeeledSha = (([string]$line[0]) -split '\s+')[0] }
        }
        if ($remotePeeledSha) {
            if ($remotePeeledSha -ne $localTagCommit) {
                throw ("远端标签 {0} 指向提交 {1}，与本地 {2} 不一致；请先处理远端标签。" -f $tag, $remotePeeledSha, $localTagCommit)
            }
            Write-Log ("  远端标签已存在且指向同一提交，跳过推送：{0}" -f $tag) 'Yellow'
        } else {
            $p2 = Invoke-Native $gitExe @('-C', $RepoRoot, 'push', 'origin', $tag) -Echo
            if ($p2.Code -ne 0) { throw ("git push origin {0} 失败（退出码 {1}）。分支已推送，修复网络/权限后可重新运行脚本恢复发布。" -f $tag, $p2.Code) }
            Write-Log ("  已推送标签：{0}" -f $tag) 'Green'
        }
    }

    # ------------------------------------------------------------------ [5/6]
    Write-Step 5 $totalSteps '创建 GitHub Release 并上传发布包'
    $releaseUrl = ''
    $assetUrl = ''
    if ($DryRun) {
        Write-Log '  [DryRun] 将执行：' 'Yellow'
        if ($publishMode -eq 'token') {
            Write-Log ("    POST {0}/repos/{1}/releases  (tag_name={2}, name={3} {2})" -f $apiBase, $slug, $tag, $projectName)
            Write-Log ("    POST {0}/repos/{1}/releases/<id>/assets?name={2}  (Content-Type: application/zip)" -f $uploadBase, $slug, $zipName)
        } elseif ($publishMode -eq 'gh') {
            Write-Log ("    gh release create {0} `"{1}`" --title `"{2} {0}`" --notes-file `"{3}`"" -f $tag, $zipPath, $projectName, $notesPath)
        } else {
            Write-Log '    （未检测到凭据，跳过 GitHub Release 计划）'
        }
        $releaseUrl = "(dry-run) https://github.com/$slug/releases/tag/$tag"
    } elseif ($publishMode -eq 'token') {
        $tokenVal = [Environment]::GetEnvironmentVariable($tokenVar)
        if ([string]::IsNullOrWhiteSpace($tokenVal)) { throw ("环境变量 {0} 为空，无法发布。" -f $tokenVar) }
        $headers = @{
            'Authorization'         = ('Bearer ' + $tokenVal)
            'Accept'                = 'application/vnd.github+json'
            'X-GitHub-Api-Version'  = '2022-11-28'
            'User-Agent'            = ($projectName + '-Publish')
        }
        # 若该标签已存在 Release，直接复用（幂等），否则新建
        $existing = $null
        try {
            $existing = Invoke-RestMethod -Method Get -Uri ("{0}/repos/{1}/releases/tags/{2}" -f $apiBase, $slug, $tag) -Headers $headers
        } catch { $existing = $null }

        if ($existing -and $existing.id) {
            $rel = $existing
            Write-Log ("  该标签已存在 Release（id={0}），复用并检查资产" -f $rel.id) 'Yellow'
        } else {
            $payload = @{
                tag_name = $tag
                name     = ("{0} {1}" -f $projectName, $tag)
                body     = $notesText
                draft    = $false
                prerelease = $false
            } | ConvertTo-Json -Depth 4
            $payloadBytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
            try {
                $rel = Invoke-RestMethod -Method Post -Uri ("{0}/repos/{1}/releases" -f $apiBase, $slug) -Headers $headers -ContentType 'application/json; charset=utf-8' -Body $payloadBytes
            } catch {
                $detail = $_.Exception.Message
                try { if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $detail = $detail + ' | ' + $_.ErrorDetails.Message } } catch { }
                throw ("创建 GitHub Release 失败：{0}（请检查 token 是否有 repo 写权限、标签 {1} 是否已推送）" -f $detail, $tag)
            }
            if (-not ($rel -and $rel.id)) { throw '创建 GitHub Release 未返回 id，无法继续上传资产。' }
            Write-Log ("  已创建 Release：{0}" -f $rel.html_url) 'Green'
        }
        $releaseUrl = [string]$rel.html_url

        # 资产幂等：已上传同名资产则跳过
        $existingAsset = $null
        if ($rel.assets) {
            foreach ($as in @($rel.assets)) { if ([string]$as.name -eq $zipName) { $existingAsset = $as; break } }
        }
        if ($existingAsset) {
            $assetUrl = [string]$existingAsset.browser_download_url
            Write-Log ("  同名资产已存在，跳过上传：{0}" -f $zipName) 'Yellow'
        } else {
            $uploadBaseUrl = [string]$rel.upload_url
            if (-not $uploadBaseUrl) { $uploadBaseUrl = ("{0}/repos/{1}/releases/{2}/assets{{?name,label}}" -f $uploadBase, $slug, $rel.id) }
            $uploadUrl = ($uploadBaseUrl -replace '\{\?name,label\}', '') + '?name=' + [System.Uri]::EscapeDataString($zipName)
            try {
                $asset = Invoke-RestMethod -Method Post -Uri $uploadUrl -Headers $headers -ContentType 'application/zip' -InFile $zipPath
            } catch {
                $detail = $_.Exception.Message
                try { if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $detail = $detail + ' | ' + $_.ErrorDetails.Message } } catch { }
                throw ("上传发布包失败：{0}。Release 已创建（{1}），修复后可重新运行（脚本对同名资产幂等）。" -f $detail, $releaseUrl)
            }
            $assetUrl = [string]$asset.browser_download_url
            Write-Log ("  已上传资产：{0}（{1}，state={2}）" -f $asset.name, $asset.size, $asset.state) 'Green'
        }
    } else {
        # gh CLI
        $gr = Invoke-Native $ghExe @('release', 'create', $tag, $zipPath, '--title', ("{0} {1}" -f $projectName, $tag), '--notes-file', $notesPath, '--repo', $slug) -Echo
        if ($gr.Code -ne 0) { throw ("gh release create 失败（退出码 {0}）。请确认已执行 gh auth login，且标签 {1} 已推送。" -f $gr.Code, $tag) }
        $releaseUrl = [string]($gr.Output | Where-Object { $_ -match '^https?://' } | Select-Object -Last 1)
        if (-not $releaseUrl) { $releaseUrl = "https://github.com/$slug/releases/tag/$tag" }
        Write-Log ("  已创建 Release：{0}" -f $releaseUrl) 'Green'
        $assetUrl = "https://github.com/$slug/releases/download/$tag/$zipName"
    }

    # ------------------------------------------------------------------ [6/6]
    Write-Step 6 $totalSteps '发布结果校验与汇总'
    if (-not $DryRun) {
        if ($publishMode -eq 'token') {
            $tokenVal = [Environment]::GetEnvironmentVariable($tokenVar)
            $headers = @{ 'Authorization' = ('Bearer ' + $tokenVal); 'Accept' = 'application/vnd.github+json'; 'X-GitHub-Api-Version' = '2022-11-28'; 'User-Agent' = ($projectName + '-Publish') }
            try {
                $chk = Invoke-RestMethod -Method Get -Uri ("{0}/repos/{1}/releases/tags/{2}" -f $apiBase, $slug, $tag) -Headers $headers
                $found = $false
                foreach ($as in @($chk.assets)) { if ([string]$as.name -eq $zipName) { $found = $true; $assetUrl = [string]$as.browser_download_url } }
                if ($chk.html_url) { $releaseUrl = [string]$chk.html_url }
                if ($found) { Write-Log '  远端校验：Release 与发布包资产均已就绪' 'Green' } else { Write-Log '  [警告] 远端 Release 已存在但未找到发布包资产，请到 Releases 页面确认' 'Yellow' }
            } catch {
                Write-Log ("  [警告] 远端校验请求失败（不影响已完成的发布）：{0}" -f $_.Exception.Message) 'Yellow'
            }
        }
        $r = Invoke-Native $gitExe @('-C', $RepoRoot, 'rev-parse', '--short', 'HEAD')
        if ($r.Code -eq 0) { Write-Log ("  当前提交：{0}（分支 {1}）" -f ($r.Output | Select-Object -First 1), $branch) }
    }

    Write-Log ''
    Write-Log '============================================================' 'Green'
    if ($DryRun) { Write-Log '  预演完成（DryRun）：未做任何提交、推送与上传' 'Green' } else { Write-Log ("  发布成功：{0} {1}" -f $projectName, $tag) 'Green' }
    Write-Log ("  发布版本：{0}（构建版本 {1}）" -f $ver, $buildVersion)
    Write-Log ("  发布包  ：{0}" -f $zipPath)
    Write-Log ("  Release ：{0}" -f $releaseUrl)
    if ($assetUrl) { Write-Log ("  下载地址：{0}" -f $assetUrl) }
    Write-Log ("  发布日志：{0}" -f $script:LogFile)
    Write-Log '============================================================' 'Green'
    exit 0
} catch {
    Write-Host ''
    Write-Host '[发布中止]' -ForegroundColor Red
    Write-Host ("  原因：{0}" -f $_.Exception.Message) -ForegroundColor Red
    Write-Host ("  位置：第 {0} 步（{1}）" -f $(if ($script:stepNo) { $script:stepNo } else { '?' }), $(if ($script:stepTitle) { $script:stepTitle } else { '?' })) -ForegroundColor Red
    Write-Host '  排查建议：' -ForegroundColor Yellow
    Write-Host '    1) 按上面的原因处理后重新双击 scripts\一键发布.bat 即可（脚本可重入：已提交则不重复提交、同名资产跳过）' -ForegroundColor Yellow
    Write-Host '    2) 仅需本地构建验证可使用 scripts\构建打包.bat' -ForegroundColor Yellow
    Write-Host '    3) 预演发布流程可使用：powershell -File scripts\publish-release.ps1 -DryRun -Yes' -ForegroundColor Yellow
    if ($script:LogFile) { Write-Host ("  发布日志：{0}" -f $script:LogFile) -ForegroundColor Yellow }
    exit 1
}