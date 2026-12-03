# Abre o Aquino's Hub como app de instancia unica: se ja estiver aberto, traz a janela para frente;
# senao sobe o servidor (ou reaproveita o que ja roda), abre uma janela propria e, quando fechar, derruba o servidor que subiu.
$ErrorActionPreference = 'Stop'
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

function Focus-HubWindow {
  $procs = Get-HubBrowser
  if (-not $procs) { return $false }
  if (-not ('HubWin32' -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class HubWin32 {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
"@
  }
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
  return $true # processo principal ja existe (pode estar inicializando)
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

  if (-not (Test-Hub)) {
    $node = Start-Process (Get-Command node).Source -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput (Join-Path $data 'server.log') -RedirectStandardError (Join-Path $data 'server.err.log')
    Set-Content $pidFile $node.Id
    for ($i = 0; $i -lt 50 -and -not (Test-Hub); $i++) { Start-Sleep -Milliseconds 200 }
  }

  # Qualquer navegador Chromium abre em modo app (--app); sem nenhum, cai no navegador padrao (e o servidor fica rodando).
  $browser = foreach ($base in $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) {
    foreach ($exe in 'Microsoft\Edge\Application\msedge.exe', 'Google\Chrome\Application\chrome.exe', 'BraveSoftware\Brave-Browser\Application\brave.exe') {
      if ($base -and (Test-Path (Join-Path $base $exe))) { Join-Path $base $exe }
    }
  }
  $browser = $browser | Select-Object -First 1
  if (-not $browser) { Start-Process $url; return }

  Start-Process $browser "--app=$url", "--user-data-dir=`"$perfil`"", '--no-first-run', '--no-default-browser-check'

  # Aguarda o navegador subir e depois monitora ate a janela principal fechar (ignora crashpad/subprocessos).
  for ($i = 0; $i -lt 25 -and -not (Get-HubBrowser); $i++) { Start-Sleep -Milliseconds 200 }
  while (Get-HubBrowser) { Start-Sleep -Seconds 2 }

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
