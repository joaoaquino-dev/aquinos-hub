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

# Logo (espelha public/icon.svg, viewBox 64 -> 256): tile claro, A preto e cursor em brasa.
$bgPath = New-RoundedRectPath 0 0 256 256 56
$g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(236, 236, 238))), $bgPath)
$k = 4.0
$aPts = [System.Drawing.PointF[]]@(
  [System.Drawing.PointF]::new(32 * $k, 12 * $k), [System.Drawing.PointF]::new(51 * $k, 52 * $k), [System.Drawing.PointF]::new(40.5 * $k, 52 * $k),
  [System.Drawing.PointF]::new(32 * $k, 33.5 * $k), [System.Drawing.PointF]::new(23.5 * $k, 52 * $k), [System.Drawing.PointF]::new(13 * $k, 52 * $k)
)
$g.FillPolygon((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(11, 11, 12))), $aPts)
$curPath = New-RoundedRectPath (26 * $k) (42 * $k) (12 * $k) (6.5 * $k) (1.5 * $k)
$g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(233, 162, 59))), $curPath)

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
