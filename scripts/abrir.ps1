# Abre o Aquino's Hub como app: sobe o servidor (se ainda nao estiver rodando)
# e abre uma janela propria do Edge, sem abas nem barra de endereco.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$port = if ($env:PORT) { $env:PORT } else { 3777 }
$url = "http://127.0.0.1:$port"

function Test-Hub {
  try { (Invoke-WebRequest "$url/api/models" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false }
}

if (-not (Test-Hub)) {
  New-Item -ItemType Directory -Force (Join-Path $root 'data') | Out-Null
  Start-Process (Get-Command node).Source -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $root 'data\server.log') -RedirectStandardError (Join-Path $root 'data\server.err.log')
  for ($i = 0; $i -lt 50 -and -not (Test-Hub); $i++) { Start-Sleep -Milliseconds 200 }
}

# Qualquer navegador Chromium abre em modo app (--app); sem nenhum, cai no navegador padrao.
$browser = foreach ($base in $env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) {
  foreach ($exe in 'Microsoft\Edge\Application\msedge.exe', 'Google\Chrome\Application\chrome.exe', 'BraveSoftware\Brave-Browser\Application\brave.exe') {
    if ($base -and (Test-Path (Join-Path $base $exe))) { Join-Path $base $exe }
  }
}
$browser = $browser | Select-Object -First 1
if ($browser) { Start-Process $browser "--app=$url" } else { Start-Process $url }
