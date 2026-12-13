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

# Logo (espelha public/icon.svg, viewBox 64 -> 256): bloco escuro chanfrado, A em relevo claro e barra em brasa.
$k = 4.0
$bgPath = New-RoundedRectPath (2 * $k) (2 * $k) (60 * $k) (60 * $k) (14 * $k)
$tileBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush (
  [System.Drawing.PointF]::new(0, 8),
  [System.Drawing.PointF]::new(0, 248),
  [System.Drawing.Color]::FromArgb(36, 36, 42),
  [System.Drawing.Color]::FromArgb(12, 12, 14)
)
$g.FillPath($tileBrush, $bgPath)
$rimBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush (
  [System.Drawing.PointF]::new(0, 8),
  [System.Drawing.PointF]::new(0, 248),
  [System.Drawing.Color]::FromArgb(68, 255, 255, 255),
  [System.Drawing.Color]::FromArgb(140, 0, 0, 0)
)
$rimPen = New-Object System.Drawing.Pen $rimBrush, (1.25 * $k)
$g.DrawPath($rimPen, $bgPath)
$innerPath = New-RoundedRectPath (4 * $k) (4 * $k) (56 * $k) (56 * $k) (12 * $k)
$g.DrawPath((New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(14, 255, 255, 255)), (1 * $k)), $innerPath)

$aPts = [System.Drawing.PointF[]]@(
  [System.Drawing.PointF]::new(32 * $k, 13 * $k),
  [System.Drawing.PointF]::new(50 * $k, 50 * $k),
  [System.Drawing.PointF]::new(40.6 * $k, 50 * $k),
  [System.Drawing.PointF]::new(32 * $k, 31.4 * $k),
  [System.Drawing.PointF]::new(23.4 * $k, 50 * $k),
  [System.Drawing.PointF]::new(14 * $k, 50 * $k)
)
$letterBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush (
  [System.Drawing.PointF]::new(0, 13 * $k),
  [System.Drawing.PointF]::new(0, 50 * $k),
  [System.Drawing.Color]::FromArgb(255, 255, 255),
  [System.Drawing.Color]::FromArgb(207, 207, 214)
)
$g.FillPolygon($letterBrush, $aPts)
$curPath = New-RoundedRectPath (25.5 * $k) (42.5 * $k) (13 * $k) (5.5 * $k) (2 * $k)
$g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(240, 136, 62))), $curPath)
$tileBrush.Dispose(); $rimBrush.Dispose(); $rimPen.Dispose(); $letterBrush.Dispose()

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
