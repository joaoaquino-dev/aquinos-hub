# Cria o atalho "Aquino Code" na area de trabalho e no menu Iniciar, com icone proprio.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$data = Join-Path $root 'data'
New-Item -ItemType Directory -Force $data | Out-Null

# Icone: renderiza o desenho atual de public/icon.svg em 256x256 (e downscales 48/32/16) dentro de um .ico.
Add-Type -AssemblyName System.Drawing

function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

$bmp = New-Object System.Drawing.Bitmap 256, 256
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.PixelOffsetMode = 'HighQuality'
$g.Clear([System.Drawing.Color]::Transparent)

$bgPath = New-RoundedRectPath 0 0 256 256 64
$bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush ([System.Drawing.PointF]::new(0, 0)), ([System.Drawing.PointF]::new(256, 256)), ([System.Drawing.Color]::FromArgb(19, 28, 43)), ([System.Drawing.Color]::FromArgb(7, 10, 16))
$bgBlend = New-Object System.Drawing.Drawing2D.ColorBlend 3
$bgBlend.Positions = [single[]]@(0.0, 0.55, 1.0)
$bgBlend.Colors = [System.Drawing.Color[]]@(
  [System.Drawing.Color]::FromArgb(19, 28, 43),
  [System.Drawing.Color]::FromArgb(10, 15, 24),
  [System.Drawing.Color]::FromArgb(7, 10, 16)
)
$bgBrush.InterpolationColors = $bgBlend
$g.FillPath($bgBrush, $bgPath)

# Glow radial (cx=28%, cy=22%, r=72%) recortado no retangulo arredondado
$state = $g.Save()
$g.SetClip($bgPath)
$glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
$cx = 256 * 0.28; $cy = 256 * 0.22; $gr = 256 * 0.72
$glowPath.AddEllipse([float]($cx - $gr), [float]($cy - $gr), [float]($gr * 2), [float]($gr * 2))
$glowBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush $glowPath
$glowBrush.CenterPoint = [System.Drawing.PointF]::new($cx, $cy)
$glowBlend = New-Object System.Drawing.Drawing2D.ColorBlend 3
$glowBlend.Positions = [single[]]@(0.0, 0.4, 1.0)
$glowBlend.Colors = [System.Drawing.Color[]]@(
  [System.Drawing.Color]::FromArgb(0, 7, 10, 16),
  [System.Drawing.Color]::FromArgb(36, 99, 102, 241),
  [System.Drawing.Color]::FromArgb(87, 45, 212, 191)
)
$glowBrush.InterpolationColors = $glowBlend
$g.FillPath($glowBrush, $glowPath)
$g.Restore($state)

# Borda luminosa (rim)
$rimPath = New-RoundedRectPath 4 4 248 248 60
$rimBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush ([System.Drawing.PointF]::new(0, 0)), ([System.Drawing.PointF]::new(256, 256)), ([System.Drawing.Color]::FromArgb(140, 94, 234, 212)), ([System.Drawing.Color]::FromArgb(102, 129, 140, 248))
$rimBlend = New-Object System.Drawing.Drawing2D.ColorBlend 3
$rimBlend.Positions = [single[]]@(0.0, 0.5, 1.0)
$rimBlend.Colors = [System.Drawing.Color[]]@(
  [System.Drawing.Color]::FromArgb(140, 94, 234, 212),
  [System.Drawing.Color]::FromArgb(26, 255, 255, 255),
  [System.Drawing.Color]::FromArgb(102, 129, 140, 248)
)
$rimBrush.InterpolationColors = $rimBlend
$rimPen = New-Object System.Drawing.Pen $rimBrush, 6.0
$g.DrawPath($rimPen, $rimPath)

# Marca principal "A" com gradiente
$markBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush ([System.Drawing.PointF]::new(46.08, 30.72)), ([System.Drawing.PointF]::new(220.16, 230.4)), ([System.Drawing.Color]::FromArgb(94, 234, 212)), ([System.Drawing.Color]::FromArgb(129, 140, 248))
$markBlend = New-Object System.Drawing.Drawing2D.ColorBlend 3
$markBlend.Positions = [single[]]@(0.0, 0.55, 1.0)
$markBlend.Colors = [System.Drawing.Color[]]@(
  [System.Drawing.Color]::FromArgb(94, 234, 212),
  [System.Drawing.Color]::FromArgb(45, 212, 191),
  [System.Drawing.Color]::FromArgb(129, 140, 248)
)
$markBrush.InterpolationColors = $markBlend
$markPen = New-Object System.Drawing.Pen $markBrush, 20.8
$markPen.StartCap = $markPen.EndCap = 'Round'; $markPen.LineJoin = 'Round'
$g.DrawLines($markPen, [System.Drawing.PointF[]]@(
  [System.Drawing.PointF]::new(72, 184),
  [System.Drawing.PointF]::new(128, 64),
  [System.Drawing.PointF]::new(184, 184)
))

# Chevron interno
$crossPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(226, 248, 245)), 14.4
$crossPen.StartCap = $crossPen.EndCap = 'Round'; $crossPen.LineJoin = 'Round'
$g.DrawLines($crossPen, [System.Drawing.PointF[]]@(
  [System.Drawing.PointF]::new(94, 146),
  [System.Drawing.PointF]::new(128, 128),
  [System.Drawing.PointF]::new(162, 146)
))

# Ponto inferior
$dotBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(94, 234, 212))
$g.FillEllipse($dotBrush, 117.6, 171.6, 20.8, 20.8)

# Empacota varios tamanhos (256, 48, 32, 16) no mesmo .ico e tambem salva PNG/ICO em public/ para o modo --app do Chromium
$public = Join-Path $root 'public'
$sizes = @(256, 192, 48, 32, 16)
$pngMap = @{}
foreach ($sz in $sizes) {
  if ($sz -eq 256) {
    $src = $bmp
  } else {
    $src = New-Object System.Drawing.Bitmap $sz, $sz
    $sg = [System.Drawing.Graphics]::FromImage($src)
    $sg.InterpolationMode = 'HighQualityBicubic'
    $sg.SmoothingMode = 'AntiAlias'
    $sg.PixelOffsetMode = 'HighQuality'
    $sg.DrawImage($bmp, 0, 0, $sz, $sz)
    $sg.Dispose()
  }
  $ms = New-Object System.IO.MemoryStream
  $src.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  if ($sz -ne 256) { $src.Dispose() }
  $pngMap[$sz] = $ms.ToArray()
}
$g.Dispose(); $bmp.Dispose()

[System.IO.File]::WriteAllBytes((Join-Path $public 'icon-256.png'), $pngMap[256])
[System.IO.File]::WriteAllBytes((Join-Path $public 'icon-192.png'), $pngMap[192])

$icoSizes = @(256, 48, 32, 16)
$ico = Join-Path $data 'aquinos-hub.ico'
$w = New-Object System.IO.BinaryWriter ([System.IO.File]::Create($ico))
$w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]$icoSizes.Count)
$offset = 6 + 16 * $icoSizes.Count
foreach ($sz in $icoSizes) {
  $bytes = $pngMap[$sz]
  $dim = if ($sz -ge 256) { [byte]0 } else { [byte]$sz }
  $w.Write($dim); $w.Write($dim); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$bytes.Length); $w.Write([UInt32]$offset)
  $offset += $bytes.Length
}
foreach ($sz in $icoSizes) { $w.Write($pngMap[$sz]) }
$w.Close()
Copy-Item -Force $ico (Join-Path $public 'favicon.ico')

$shell = New-Object -ComObject WScript.Shell
$targets = @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('Programs')) ''))
foreach ($dir in $targets) {
  $lnkPath = Join-Path $dir "Aquino Code.lnk"
  $lnk = $shell.CreateShortcut($lnkPath)
  $lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $lnk.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$root\scripts\abrir.ps1`""
  $lnk.WorkingDirectory = $root
  $lnk.IconLocation = "$ico,0"
  $lnk.WindowStyle = 7
  $lnk.Description = "Aquino Code: Claude e Antigravity no seu PC"
  $lnk.Save()
  # Marca "Executar como administrador" (SLDF_RUNAS_USER = 0x20 no byte 21 do .lnk)
  $bytes = [System.IO.File]::ReadAllBytes($lnkPath)
  $bytes[0x15] = $bytes[0x15] -bor 0x20
  [System.IO.File]::WriteAllBytes($lnkPath, $bytes)
  Write-Host "Atalho criado em $dir"
}

# Notifica o Windows Explorer para atualizar o cache de icones imediatamente
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HubShellNotify {
  [DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2);
}
"@
[HubShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)
Start-Process -FilePath "$env:SystemRoot\System32\ie4uinit.exe" -ArgumentList '-show' -WindowStyle Hidden -ErrorAction SilentlyContinue
