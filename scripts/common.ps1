#requires -Version 5.1
# 公共辅助函数：由构建/发布脚本 dot-source 引用，避免重复实现。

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
    # 校验 MZ/PE 签名并读取 PE OptionalHeader.Subsystem：2 = Windows GUI，3 = Windows CUI
    param([string]$Path)
    $fs = [System.IO.File]::OpenRead($Path)
    $br = New-Object System.IO.BinaryReader($fs)
    try {
        if ($fs.Length -lt 0x40) { throw '文件过小，不是有效的 Windows PE 可执行文件' }
        $fs.Position = 0
        $b1 = $br.ReadByte()
        $b2 = $br.ReadByte()
        if ($b1 -ne 0x4D -or $b2 -ne 0x5A) { throw '缺少 MZ 头，不是有效的 Windows PE 可执行文件' }
        $fs.Position = 0x3C
        $peOffset = $br.ReadInt32()
        if ($peOffset -lt 0x40 -or ($peOffset + 0x60) -gt $fs.Length) { throw ("PE 头偏移异常：{0}" -f $peOffset) }
        $fs.Position = $peOffset
        $sig = $br.ReadUInt32()
        if ($sig -ne 0x00004550) { throw '缺少 PE 签名，不是有效的 Windows PE 可执行文件' }
        $fs.Position = $peOffset + 24
        $magic = $br.ReadUInt16()
        if ($magic -ne 0x10B -and $magic -ne 0x20B) { throw ("OptionalHeader.Magic 异常：0x{0:X4}" -f $magic) }
        # 跳过 PE 签名（4 字节）与 COFF 文件头（20 字节），定位 OptionalHeader.Subsystem（可选头偏移 0x44）
        $fs.Position = $peOffset + 24 + 0x44
        return [int]$br.ReadUInt16()
    } finally {
        $br.Dispose()
        $fs.Dispose()
    }
}