# Abre o Aquino's Hub como app de instancia unica: se ja estiver aberto, traz a janela para frente;
# senao sobe o servidor (ou reaproveita o que ja roda), abre uma janela propria e, quando fechar, derruba o servidor que subiu.
$ErrorActionPreference = 'Stop'

# Garante execucao elevada (Administrador) para que o servidor Node e os terminais do Claude e Gemini herdem privilegios.
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Start-Process "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" `
    -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`"" `
    -Verb RunAs
  return
}

$root = Split-Path $PSScriptRoot
$data = Join-Path $root 'data'
$port = if ($env:PORT) { $env:PORT } else { 3777 }
$url = "http://127.0.0.1:$port"
$pidFile = Join-Path $data 'server.pid'
$perfil = Join-Path $data 'navegador'   # perfil proprio: o processo do navegador vive enquanto a janela do Hub existir
New-Item -ItemType Directory -Force $data | Out-Null

$perfilSql = $perfil -replace '\\', '\\'
$filtroBrowser = "CommandLine LIKE '%--user-data-dir=%$perfilSql%' AND NOT CommandLine LIKE '%--type=%'"

function Get-HubBrowser {
  Get-CimInstance Win32_Process -Filter $filtroBrowser -ErrorAction SilentlyContinue
}

function Ensure-HubWin32 {
  if (-not ('HubWin32' -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HubWin32 {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern IntPtr LoadImage(IntPtr hInst, string name, uint type, int cx, int cy, uint fuLoad);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@
  }
}

function Set-HubWindowIcon {
  $ico = Join-Path $data 'aquinos-hub.ico'
  if (-not (Test-Path $ico)) { return $false }
  $procs = Get-HubBrowser
  if (-not $procs) { return $false }
  Ensure-HubWin32
  foreach ($wp in $procs) {
    $p = Get-Process -Id $wp.ProcessId -ErrorAction SilentlyContinue
    if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) {
      $big = [HubWin32]::LoadImage([IntPtr]::Zero, $ico, 1, 256, 256, 0x0010)
      $small = [HubWin32]::LoadImage([IntPtr]::Zero, $ico, 1, 32, 32, 0x0010)
      if ($big -ne [IntPtr]::Zero) { [void][HubWin32]::SendMessage($p.MainWindowHandle, 0x0080, [IntPtr]1, $big) }
      if ($small -ne [IntPtr]::Zero) { [void][HubWin32]::SendMessage($p.MainWindowHandle, 0x0080, [IntPtr]0, $small) }
      return $true
    }
  }
  return $false
}

function Focus-HubWindow {
  $procs = Get-HubBrowser
  if (-not $procs) { return $false }
  Ensure-HubWin32
  foreach ($wp in $procs) {
    $p = Get-Process -Id $wp.ProcessId -ErrorAction SilentlyContinue
    if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) {
      if ([HubWin32]::IsIconic($p.MainWindowHandle)) {
        [void][HubWin32]::ShowWindowAsync($p.MainWindowHandle, 9) # SW_RESTORE
      }
      [void][HubWin32]::SetForegroundWindow($p.MainWindowHandle)
      return $true
    }
  }
  # Processo sem janela: pode estar subindo, ou e um fantasma (ex.: Chrome elevado que nao abriu janela).
  # Espera um pouco; se continuar sem janela, derruba para nao travar o atalho para sempre.
  for ($i = 0; $i -lt 12; $i++) {
    Start-Sleep -Milliseconds 250
    foreach ($wp in (Get-HubBrowser)) {
      $p = Get-Process -Id $wp.ProcessId -ErrorAction SilentlyContinue
      if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) { [void][HubWin32]::SetForegroundWindow($p.MainWindowHandle); return $true }
    }
  }
  foreach ($wp in (Get-HubBrowser)) { Stop-Process -Id $wp.ProcessId -Force -ErrorAction SilentlyContinue }
  return $false
}

# Mutex garante instancia unica mesmo em duplo clique rapido no atalho.
$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, "Local\AquinosHubLauncher-$port", [ref]$createdNew)
if (-not $createdNew) {
  [void](Focus-HubWindow)
  $mutex.Dispose()
  return
}

try {
  # Se a janela do Hub ja estiver aberta (ex.: iniciada fora deste launcher), so traz para frente.
  if (Focus-HubWindow) { return }

  function Test-Hub {
    try { (Invoke-WebRequest "$url/api/models" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
  }

  # Sobe o servidor guardando o log da execucao anterior (.prev), para um crash nao apagar a evidencia.
  function Start-HubServer {
    foreach ($n in 'server.log', 'server.err.log') {
      $f = Join-Path $data $n
      if (Test-Path $f) { Move-Item $f ($f -replace '\.log$', '.prev.log') -Force -ErrorAction SilentlyContinue }
    }
    $node = Start-Process (Get-Command node).Source -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput (Join-Path $data 'server.log') -RedirectStandardError (Join-Path $data 'server.err.log')
    Set-Content $pidFile $node.Id
    for ($i = 0; $i -lt 50 -and -not (Test-Hub); $i++) { Start-Sleep -Milliseconds 200 }
  }

  if (-not (Test-Hub)) { Start-HubServer }

  # Qualquer navegador Chromium abre em modo app (--app); sem nenhum, cai no navegador padrao (e o servidor fica rodando).
  $browser = foreach ($base in $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) {
    foreach ($exe in 'Microsoft\Edge\Application\msedge.exe', 'Google\Chrome\Application\chrome.exe', 'BraveSoftware\Brave-Browser\Application\brave.exe') {
      if ($base -and (Test-Path (Join-Path $base $exe))) { Join-Path $base $exe }
    }
  }
  $browser = $browser | Select-Object -First 1
  if (-not $browser) { Start-Process $url; return }

  Start-Process $browser "--app=$url", "--user-data-dir=`"$perfil`"", '--no-first-run', '--no-default-browser-check'

  # Aguarda o navegador subir, aplica o icone na janela e depois monitora ate a janela principal fechar (ignora crashpad/subprocessos).
  for ($i = 0; $i -lt 40 -and -not (Set-HubWindowIcon); $i++) { Start-Sleep -Milliseconds 250 }
  Start-Sleep -Seconds 1
  [void](Set-HubWindowIcon)
  # Enquanto a janela existir, se o servidor cair (ex.: taskkill /IM node.exe de um agente), sobe de novo.
  $falhas = 0
  while (Get-HubBrowser) {
    Start-Sleep -Seconds 2
    if (Test-Hub) { $falhas = 0 } else { $falhas++ }
    if ($falhas -ge 2) { Start-HubServer; $falhas = 0 }
  }

  # So derruba o servidor que o atalho subiu; um `npm start` aberto no terminal fica em paz.
  if (Test-Path $pidFile) {
    $id = [int](Get-Content $pidFile)
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $id }
    Remove-Item $pidFile -ErrorAction SilentlyContinue
  }
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
