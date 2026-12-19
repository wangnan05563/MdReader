#requires -Version 5.1
<#
.SYNOPSIS
    校验 scripts/ 目录下的脚本编码与语法约定（Windows CMD + PowerShell 5.1 兼容性门禁）。

.DESCRIPTION
    规则：
      *.bat：纯 ASCII、无 BOM、CRLF 换行、首行 @echo off、括号块内不出现未转义的 echo 括号
      *.ps1：UTF-8 with BOM（恰好 1 个 BOM）、CRLF 换行、PowerShell 语法解析零错误
      *.json：可被 ConvertFrom-Json 解析
    全部通过退出码 0，否则退出码 1。可单独运行，也建议在提交前执行。
#>
param(
    [string]$ScriptDir = ''
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

if (-not $ScriptDir) {
    $ScriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
}

$fail = 0
$pass = 0

function Report-Pass([string]$msg) {
    $script:pass++
    Write-Host ("[PASS] {0}" -f $msg) -ForegroundColor Green
}
function Report-Fail([string]$msg) {
    $script:fail++
    Write-Host ("[FAIL] {0}" -f $msg) -ForegroundColor Red
}

function Test-Crlf([byte[]]$bytes) {
    $orphanLf = 0
    for ($i = 0; $i -lt $bytes.Length; $i++) {
        if ($bytes[$i] -eq 10 -and ($i -eq 0 -or $bytes[$i - 1] -ne 13)) { $orphanLf++ }
    }
    return $orphanLf
}

Write-Host ("校验目录：{0}" -f $ScriptDir)

# ---- .bat ----
$batFiles = @(Get-ChildItem -LiteralPath $ScriptDir -Filter '*.bat' -File | Sort-Object Name)
if ($batFiles.Count -eq 0) { Report-Fail '未找到任何 .bat 文件' }
foreach ($f in $batFiles) {
    $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
    $name = $f.Name
    $problems = @()
    # BOM 检查
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) { $problems += '存在 UTF-8 BOM（CMD 会把 BOM 当命令解析）' }
    # 非 ASCII 检查
    $nonAscii = 0
    foreach ($b in $bytes) { if ($b -gt 127) { $nonAscii++ } }
    if ($nonAscii -gt 0) { $problems += ("包含 {0} 个非 ASCII 字节（.bat 内容必须纯 ASCII）" -f $nonAscii) }
    # 换行检查
    $orphanLf = Test-Crlf $bytes
    if ($orphanLf -gt 0) { $problems += ("存在 {0} 处孤立 LF（必须 CRLF）" -f $orphanLf) }
    $text = [System.Text.Encoding]::ASCII.GetString($bytes)
    $lines = $text -split "`r`n"
    if ($lines.Count -eq 0 -or $lines[0].Trim() -ne '@echo off') { $problems += '首行不是 @echo off' }
    # 括号陷阱：echo 行中未加引号的括号出现在括号块内
    $depth = 0
    $lineNo = 0
    foreach ($line in $lines) {
        $lineNo++
        $trim = $line.Trim()
        if ($trim -match '^(?i)echo(\s|\.|$)') {
            $payload = $trim.Substring(4)
            if ($depth -gt 0 -and $payload -match '[()]') {
                # 只要括号不在双引号内即视为风险
                $noQuote = $payload -replace '"[^"]*"', ''
                if ($noQuote -match '[()]') { $problems += ("第 {0} 行：括号块内的 echo 含未转义括号" -f $lineNo) }
            }
        }
        if ($trim -match '^(?i)rem(\s|$)') { continue }
        # 粗略统计块深度：行尾 ( 与 ) 增减（排除 echo/引号内容）
        $code = ($trim -replace '"[^"]*"', '')
        if ($code -match '^(?i)echo') { continue }
        foreach ($ch in $code.ToCharArray()) {
            if ($ch -eq '(') { $depth++ }
            elseif ($ch -eq ')') { if ($depth -gt 0) { $depth-- } }
        }
    }
    if ($depth -ne 0) { $problems += ("括号块未闭合（深度 {0}）" -f $depth) }
    if ($problems.Count -eq 0) { Report-Pass (".bat {0}：ASCII / 无 BOM / CRLF / 结构检查通过" -f $name) }
    else { Report-Fail (".bat {0}：{1}" -f $name, ($problems -join '；')) }
}

# ---- .ps1 ----
$psFiles = @(Get-ChildItem -LiteralPath $ScriptDir -Filter '*.ps1' -File | Sort-Object Name)
if ($psFiles.Count -eq 0) { Report-Fail '未找到任何 .ps1 文件' }
foreach ($f in $psFiles) {
    $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
    $name = $f.Name
    $problems = @()
    $bomCount = 0
    $i = 0
    while ($i + 2 -lt $bytes.Length) {
        if ($bytes[$i] -eq 0xEF -and $bytes[$i + 1] -eq 0xBB -and $bytes[$i + 2] -eq 0xBF) { $bomCount++; $i += 3 } else { $i++ }
    }
    if ($bomCount -ne 1) { $problems += ("UTF-8 BOM 数量为 {0}（期望恰好 1 个）" -f $bomCount) }
    $orphanLf = Test-Crlf $bytes
    if ($orphanLf -gt 0) { $problems += ("存在 {0} 处孤立 LF（必须 CRLF）" -f $orphanLf) }
    $tokens = $null
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$tokens, [ref]$errors)
    if ($errors -and $errors.Count -gt 0) {
        $first = $errors[0]
        $problems += ("语法解析错误 {0} 处，首个：第 {1} 行 {2}" -f $errors.Count, $first.Extent.StartLineNumber, $first.Message)
    }
    if ($problems.Count -eq 0) { Report-Pass (".ps1 {0}：UTF-8 BOM / CRLF / 语法解析通过" -f $name) }
    else { Report-Fail (".ps1 {0}：{1}" -f $name, ($problems -join '；')) }
}

# ---- .json ----
$jsonFiles = @(Get-ChildItem -LiteralPath $ScriptDir -Filter '*.json' -File | Sort-Object Name)
foreach ($f in $jsonFiles) {
    try {
        $null = [System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
        Report-Pass (".json {0}：JSON 解析通过" -f $f.Name)
    } catch {
        Report-Fail (".json {0}：解析失败 - {1}" -f $f.Name, $_.Exception.Message)
    }
}

Write-Host ''
Write-Host ("汇总：通过 {0} 项，失败 {1} 项" -f $pass, $fail)
if ($fail -gt 0) { exit 1 }
exit 0