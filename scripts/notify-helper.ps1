param(
  [Parameter(Mandatory = $true)][string]$ProfileDir,
  [string]$IconPath = ''
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class HubNotifyWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  public static extern int SetCurrentProcessExplicitAppUserModelID(string AppID);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern int GetWindowTextLength(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

  [DllImport("kernel32.dll")]
  public static extern uint GetCurrentThreadId();

  public static IntPtr FindVisibleWindowByPids(uint[] pids) {
    if (pids == null || pids.Length == 0) return IntPtr.Zero;
    var set = new HashSet<uint>(pids);
    IntPtr found = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      if (set.Contains(pid) && IsWindowVisible(hWnd) && GetWindowTextLength(hWnd) > 0) {
        found = hWnd;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static IntPtr FindVisibleWindowByTitle(string needle) {
    if (string.IsNullOrEmpty(needle)) return IntPtr.Zero;
    IntPtr found = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      if (IsWindowVisible(hWnd)) {
        int len = GetWindowTextLength(hWnd);
        if (len > 0) {
          var sb = new StringBuilder(len + 1);
          GetWindowText(hWnd, sb, sb.Capacity);
          if (sb.ToString().IndexOf(needle, StringComparison.OrdinalIgnoreCase) >= 0) {
            found = hWnd;
            return false;
          }
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static bool FocusWindow(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    if (IsIconic(hWnd)) {
      ShowWindowAsync(hWnd, 9); // SW_RESTORE
    }
    IntPtr fg = GetForegroundWindow();
    uint dummy;
    uint curTid = GetCurrentThreadId();
    uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
    uint targetTid = GetWindowThreadProcessId(hWnd, out dummy);

    bool attachedFg = false;
    bool attachedTarget = false;
    try {
      if (fgTid != 0 && fgTid != curTid) {
        attachedFg = AttachThreadInput(curTid, fgTid, true);
      }
      if (targetTid != 0 && targetTid != curTid && targetTid != fgTid) {
        attachedTarget = AttachThreadInput(curTid, targetTid, true);
      }
      BringWindowToTop(hWnd);
      ShowWindow(hWnd, 5); // SW_SHOW
      SetForegroundWindow(hWnd);
    } finally {
      if (attachedTarget) AttachThreadInput(curTid, targetTid, false);
      if (attachedFg) AttachThreadInput(curTid, fgTid, false);
    }
    return true;
  }
}
"@

# Identifica o processo no Windows como "Aquino Code" para os avisos nativos
$appId = 'AquinoCode'
try {
  $regPath = "HKCU:\Software\Classes\AppUserModelId\$appId"
  if (-not (Test-Path $regPath)) { New-Item -Path $regPath -Force | Out-Null }
  Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'Aquino Code' -ErrorAction SilentlyContinue
  if ($IconPath -and (Test-Path $IconPath)) {
    Set-ItemProperty -Path $regPath -Name 'IconUri' -Value $IconPath -ErrorAction SilentlyContinue
  }
  [void][HubNotifyWin32]::SetCurrentProcessExplicitAppUserModelID($appId)
} catch {}

$perfilSql = $ProfileDir -replace '\\', '\\'
$filtroBrowser = "CommandLine LIKE '%--user-data-dir=%$perfilSql%' AND NOT CommandLine LIKE '%--type=%'"

function Focus-HubWindow {
  $hWnd = [IntPtr]::Zero
  try {
    $procs = Get-CimInstance Win32_Process -Filter $filtroBrowser -ErrorAction SilentlyContinue
    if ($procs) {
      [uint32[]]$pids = @($procs | ForEach-Object { [uint32]$_.ProcessId })
      $hWnd = [HubNotifyWin32]::FindVisibleWindowByPids($pids)
      if ($hWnd -eq [IntPtr]::Zero) {
        foreach ($wp in $procs) {
          $p = Get-Process -Id $wp.ProcessId -ErrorAction SilentlyContinue
          if ($p -and $p.MainWindowHandle -ne [IntPtr]::Zero) {
            $hWnd = $p.MainWindowHandle
            break
          }
        }
      }
    }
  } catch {}

  if ($hWnd -eq [IntPtr]::Zero) {
    $hWnd = [HubNotifyWin32]::FindVisibleWindowByTitle('Aquino Code')
  }

  if ($hWnd -ne [IntPtr]::Zero) {
    return [HubNotifyWin32]::FocusWindow($hWnd)
  }
  return $false
}

function Emit-Event($obj) {
  try {
    [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
  } catch {}
}

$form = New-Object System.Windows.Forms.Form
$form.ShowInTaskbar = $false
$form.WindowState = [System.Windows.Forms.FormWindowState]::Minimized
$form.Opacity = 0
$null = $form.Handle # garante criacao do handle na thread UI para BeginInvoke

$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Text = 'Aquino Code'
if ($IconPath -and (Test-Path $IconPath)) {
  try { $notifyIcon.Icon = New-Object System.Drawing.Icon($IconPath) }
  catch { $notifyIcon.Icon = [System.Drawing.SystemIcons]::Application }
} else {
  $notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
}
$notifyIcon.Visible = $false

$script:active = $null

$onActivate = {
  # Captura antes de focar: focar a janela faz a página mandar "dismiss", que zerava o convId no meio do caminho.
  $cur = $script:active
  $script:active = $null
  [void](Focus-HubWindow)
  $notifyIcon.Visible = $false
  Emit-Event @{
    type   = 'click'
    id     = if ($cur) { $cur.id } else { $null }
    convId = if ($cur) { $cur.convId } else { $null }
  }
}

$notifyIcon.Add_BalloonTipClicked($onActivate)
$notifyIcon.Add_MouseClick({
  param($s, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
    & $onActivate
  }
})
# Sem tratar BalloonTipClosed de propósito: no Windows 11 o aviso vai para a central de notificações depois de alguns
# segundos e dispara "Closed". Esconder o ícone ali matava o clique posterior. O ícone some no clique, no dismiss,
# no próximo aviso ou pelo tempo limite do timer abaixo.

$handleMessage = {
  param([string]$line)
  try {
    $msg = $line | ConvertFrom-Json
  } catch { return }

  if ($msg.type -eq 'notify') {
    $title = if ($msg.title) { [string]$msg.title } else { 'Aquino Code' }
    $body = if ($msg.body) { [string]$msg.body } else { 'Nova atualização' }
    if ($title.Length -gt 63) { $title = $title.Substring(0, 62) + '…' }
    if ($body.Length -gt 250) { $body = $body.Substring(0, 249) + '…' }
    $script:active = @{ id = $msg.id; convId = $msg.convId }
    $script:shownAt = Get-Date
    $notifyIcon.Visible = $true
    $notifyIcon.ShowBalloonTip(10000, $title, $body, [System.Windows.Forms.ToolTipIcon]::None)
  } elseif ($msg.type -eq 'focus') {
    [void](Focus-HubWindow)
  } elseif ($msg.type -eq 'dismiss') {
    if ($script:active -and $msg.id -and $script:active.id -eq $msg.id) {
      $script:active = $null
      $notifyIcon.Visible = $false
    }
  }
}

$queue = [System.Collections.Concurrent.ConcurrentQueue[string]]::new()
$eofFlag = [ref]$false

$readerScript = {
  param($q, $eof)
  try {
    while ($true) {
      $line = [Console]::In.ReadLine()
      if ($null -eq $line) { break }
      if (-not [string]::IsNullOrWhiteSpace($line)) {
        $q.Enqueue($line)
      }
    }
  } finally {
    $eof.Value = $true
  }
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 50
$timer.Add_Tick({
  if ($script:active -and $script:shownAt -and ((Get-Date) - $script:shownAt).TotalMinutes -gt 30) {
    $script:active = $null
    $notifyIcon.Visible = $false
  }
  $line = $null
  while ($queue.TryDequeue([ref]$line)) {
    & $handleMessage $line
  }
  if ($eofFlag.Value) {
    $timer.Stop()
    $notifyIcon.Visible = $false
    $notifyIcon.Dispose()
    [System.Windows.Forms.Application]::ExitThread()
  }
})
$timer.Start()

$ps = [PowerShell]::Create()
$null = $ps.AddScript($readerScript).AddArgument($queue).AddArgument($eofFlag)
$async = $ps.BeginInvoke()

Emit-Event @{ type = 'ready' }
[System.Windows.Forms.Application]::Run()

try { $timer.Dispose() } catch {}
try { $ps.EndInvoke($async) } catch {}
try { $ps.Dispose() } catch {}
try { $notifyIcon.Dispose() } catch {}
try { $form.Dispose() } catch {}
