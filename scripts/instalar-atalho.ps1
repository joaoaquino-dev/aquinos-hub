# Cria o atalho "Aquino's Hub" na area de trabalho e no menu Iniciar, com icone proprio.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$data = Join-Path $root 'data'
New-Item -ItemType Directory -Force $data | Out-Null

# Icone: desenha o "A" do public/icon.svg num PNG 256x256 e embrulha num .ico (o Windows aceita PNG dentro do ICO).
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 256, 256
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$r = 64; $s = 256
$path.AddArc(0, 0, $r, $r, 180, 90); $path.AddArc($s - $r, 0, $r, $r, 270, 90)
$path.AddArc($s - $r, $s - $r, $r, $r, 0, 90); $path.AddArc(0, $s - $r, $r, $r, 90, 90); $path.CloseFigure()
$g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(124, 92, 255))), $path)
$pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 20
$pen.StartCap = $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
$g.DrawLines($pen, [System.Drawing.Point[]]@((New-Object System.Drawing.Point 80, 184), (New-Object System.Drawing.Point 128, 64), (New-Object System.Drawing.Point 176, 184)))
$g.DrawLine($pen, 98, 144, 158, 144)
$ms = New-Object System.IO.MemoryStream
$bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$png = $ms.ToArray()
$ico = Join-Path $data 'aquinos-hub.ico'
$w = New-Object System.IO.BinaryWriter ([System.IO.File]::Create($ico))
$w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]1)        # cabecalho: 1 imagem
$w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0); $w.Write([byte]0) # 256x256, sem paleta
$w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$png.Length); $w.Write([UInt32]22)
$w.Write($png); $w.Close()

$shell = New-Object -ComObject WScript.Shell
$targets = @([Environment]::GetFolderPath('Desktop'), (Join-Path ([Environment]::GetFolderPath('Programs')) ''))
foreach ($dir in $targets) {
  $lnk = $shell.CreateShortcut((Join-Path $dir "Aquino's Hub.lnk"))
  $lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $lnk.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$root\scripts\abrir.ps1`""
  $lnk.WorkingDirectory = $root
  $lnk.IconLocation = $ico
  $lnk.WindowStyle = 7
  $lnk.Description = "Aquino's Hub: Claude e Antigravity no seu PC"
  $lnk.Save()
  Write-Host "Atalho criado em $dir"
}
