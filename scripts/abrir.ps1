# Abre o Aquino's Hub como app: sobe o servidor (ou reaproveita o que ja roda), abre uma janela
# propria do navegador e, quando a ultima janela do Hub fecha, derruba o servidor que este script subiu.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$data = Join-Path $root 'data'
$port = if ($env:PORT) { $env:PORT } else { 3777 }
$url = "http://127.0.0.1:$port"
$pidFile = Join-Path $data 'server.pid'
$perfil = Join-Path $data 'navegador'   # perfil proprio: o processo do navegador vive enquanto a janela do Hub existir
New-Item -ItemType Directory -Force $data | Out-Null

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

# Espera ate nao sobrar nenhum processo do navegador usando o perfil do Hub (cobre abrir o atalho duas vezes).
$filtro = "CommandLine LIKE '%--user-data-dir=%" + ($perfil -replace '\\', '\\') + "%'"
do { Start-Sleep -Seconds 2 } while (Get-CimInstance Win32_Process -Filter $filtro)

# So derruba o servidor que o atalho subiu; um `npm start` aberto no terminal fica em paz.
if (Test-Path $pidFile) {
  $id = [int](Get-Content $pidFile)
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $id }
  Remove-Item $pidFile -ErrorAction SilentlyContinue
}
