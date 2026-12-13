param(
  [Parameter(Mandatory = $true)][string]$ProfileDir,
  [string]$IconPath = '',
  [int]$Port = 3777
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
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
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

  [DllImport("user32.dll")]
  public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  [DllImport("kernel32.dll")]
  public static extern uint GetCurrentThreadId();

  private static readonly HashSet<string> IgnoredProcs = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
    "powershell", "pwsh", "cmd", "conhost", "WindowsTerminal", "OpenConsole", "Code", "Cursor"
  };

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
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            try {
              var proc = Process.GetProcessById((int)pid);
              if (IgnoredProcs.Contains(proc.ProcessName)) return true;
            } catch {}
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
      ShowWindow(hWnd, 9); // SW_RESTORE apenas se estiver minimizada (preserva maximizada)
    } else {
      ShowWindow(hWnd, 5); // SW_SHOW
    }
    IntPtr fg = GetForegroundWindow();
    if (fg == hWnd) return true;

    uint dummy;
    uint curTid = GetCurrentThreadId();
    uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
    uint targetTid = GetWindowThreadProcessId(hWnd, out dummy);

    bool attachedFg = false;
    bool attachedTarget = false;
    try {
      // Toque sintetico de Alt libera a trava de foreground do Windows para processos em segundo plano
      keybd_event(0x12, 0, 0, UIntPtr.Zero);
      keybd_event(0x12, 0, 2, UIntPtr.Zero);
      if (fgTid != 0 && fgTid != curTid) {
        attachedFg = AttachThreadInput(curTid, fgTid, true);
      }
      if (targetTid != 0 && targetTid != curTid && targetTid != fgTid) {
        attachedTarget = AttachThreadInput(curTid, targetTid, true);
      }
      BringWindowToTop(hWnd);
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
$toastGroup = 'aquino-code'
$dataDir = Split-Path -Parent $ProfileDir
$activatorExe = Join-Path $dataDir 'notify-activate-v1.exe'

try {
  $regPath = "HKCU:\Software\Classes\AppUserModelId\$appId"
  if (-not (Test-Path $regPath)) { New-Item -Path $regPath -Force | Out-Null }
  Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'Aquino Code' -ErrorAction SilentlyContinue
  if ($IconPath -and (Test-Path $IconPath)) {
    Set-ItemProperty -Path $regPath -Name 'IconUri' -Value $IconPath -ErrorAction SilentlyContinue
  }
  [void][HubNotifyWin32]::SetCurrentProcessExplicitAppUserModelID($appId)
} catch {}

# Compila (uma unica vez) o ativador silencioso do protocolo aquinocode:// para abrir a conversa exata ao clicar no Toast
$winrtReady = $false
try {
  if (-not (Test-Path $activatorExe)) {
    if (-not (Test-Path $dataDir)) { New-Item -ItemType Directory -Force $dataDir | Out-Null }
    $activatorSrc = @"
using System;
using System.IO;
using System.Net;
using System.Text;

public static class AquinoNotifyActivate {
  private static string Esc(string s) {
    if (s == null) return "";
    return s.Replace("\\", "\\\\").Replace("\"", "\\\"");
  }

  public static void Main(string[] args) {
    if (args == null || args.Length == 0) return;
    try {
      var uri = new Uri(args[0]);
      string query = uri.Query.TrimStart('?');
      int port = 3777;
      string convId = null;
      string id = null;
      foreach (var pair in query.Split('&')) {
        if (string.IsNullOrEmpty(pair)) continue;
        int eq = pair.IndexOf('=');
        string k = eq >= 0 ? Uri.UnescapeDataString(pair.Substring(0, eq)) : Uri.UnescapeDataString(pair);
        string v = eq >= 0 ? Uri.UnescapeDataString(pair.Substring(eq + 1)) : "";
        if (k == "port") { int p; if (int.TryParse(v, out p) && p > 0 && p < 65536) port = p; }
        else if (k == "convId") convId = v;
        else if (k == "id") id = v;
      }
      string convJson = "null";
      long convNum;
      if (!string.IsNullOrEmpty(convId) && long.TryParse(convId, out convNum)) convJson = convNum.ToString();
      string idJson = string.IsNullOrEmpty(id) ? "null" : ("\"" + Esc(id) + "\"");
      string body = "{\"id\":" + idJson + ",\"convId\":" + convJson + "}";

      var req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/notify/activate");
      req.Method = "POST";
      req.ContentType = "application/json";
      req.Timeout = 4000;
      byte[] data = Encoding.UTF8.GetBytes(body);
      req.ContentLength = data.Length;
      using (var stream = req.GetRequestStream()) { stream.Write(data, 0, data.Length); }
      using (var resp = req.GetResponse()) {}
    } catch {}
  }
}
"@
    Add-Type -TypeDefinition $activatorSrc -OutputType WindowsApplication -OutputAssembly $activatorExe
  }

  if (Test-Path $activatorExe) {
    $protoKey = 'HKCU:\Software\Classes\aquinocode'
    $cmdKey = "$protoKey\shell\open\command"
    if (-not (Test-Path $cmdKey)) { New-Item -Path $cmdKey -Force | Out-Null }
    Set-ItemProperty -Path $protoKey -Name '(Default)' -Value 'URL:Aquino Code' -ErrorAction SilentlyContinue
    Set-ItemProperty -Path $protoKey -Name 'URL Protocol' -Value '' -ErrorAction SilentlyContinue
    Set-ItemProperty -Path $cmdKey -Name '(Default)' -Value "`"$activatorExe`" `"%1`"" -ErrorAction SilentlyContinue

    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
    $winrtReady = $true
  }
} catch {
  $winrtReady = $false
}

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

function Sanitize-ToastTag([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return 'hub' }
  $clean = $raw -replace '[^a-zA-Z0-9._:-]', '_'
  if ($clean.Length -gt 60) { $clean = $clean.Substring(0, 60) }
  return $clean
}

function Escape-Xml([string]$s) {
  if ($null -eq $s) { return '' }
  return [System.Security.SecurityElement]::Escape($s)
}

function Show-WinRtToast($msg, [string]$title, [string]$body) {
  $idStr = if ($msg.id) { [string]$msg.id } else { '' }
  $convStr = if ($null -ne $msg.convId) { [string]$msg.convId } else { '' }
  $usePort = if ($msg.port) { [int]$msg.port } else { $Port }
  $launch = "aquinocode://open?port=$usePort&convId=$([Uri]::EscapeDataString($convStr))&id=$([Uri]::EscapeDataString($idStr))"
  $xmlStr = "<toast activationType=`"protocol`" launch=`"$(Escape-Xml $launch)`"><visual><binding template=`"ToastGeneric`"><text>$(Escape-Xml $title)</text><text>$(Escape-Xml $body)</text></binding></visual><audio silent=`"true`"/></toast>"
  $doc = New-Object Windows.Data.Xml.Dom.XmlDocument
  $doc.LoadXml($xmlStr)
  $toast = [Windows.UI.Notifications.ToastNotification]::new($doc)
  $toast.Tag = Sanitize-ToastTag $idStr
  $toast.Group = $toastGroup
  $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
  $notifier.Show($toast)
}

# Fallback WinForms NotifyIcon (usado apenas se WinRT Toast falhar)
$form = New-Object System.Windows.Forms.Form
$form.ShowInTaskbar = $false
$form.WindowState = [System.Windows.Forms.FormWindowState]::Minimized
$form.Opacity = 0
$null = $form.Handle

$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Text = 'Aquino Code'
if ($IconPath -and (Test-Path $IconPath) -and $IconPath.EndsWith('.ico', [StringComparison]::OrdinalIgnoreCase)) {
  try { $notifyIcon.Icon = New-Object System.Drawing.Icon($IconPath) }
  catch { $notifyIcon.Icon = [System.Drawing.SystemIcons]::Application }
} else {
  $notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
}
$notifyIcon.Visible = $false
$script:active = $null

$onActivate = {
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

    $shownWinRt = $false
    if ($winrtReady) {
      try {
        Show-WinRtToast $msg $title $body
        $shownWinRt = $true
      } catch {
        $shownWinRt = $false
      }
    }
    if (-not $shownWinRt) {
      $script:active = @{ id = $msg.id; convId = $msg.convId }
      $script:shownAt = Get-Date
      $notifyIcon.Visible = $true
      $notifyIcon.ShowBalloonTip(10000, $title, $body, [System.Windows.Forms.ToolTipIcon]::None)
    }
  } elseif ($msg.type -eq 'focus') {
    [void](Focus-HubWindow)
  } elseif ($msg.type -eq 'dismiss') {
    if ($winrtReady -and $msg.id) {
      try {
        [Windows.UI.Notifications.ToastNotificationManager]::History.Remove((Sanitize-ToastTag ([string]$msg.id)), $toastGroup, $appId)
      } catch {}
    }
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

Emit-Event @{ type = 'ready'; mode = if ($winrtReady) { 'winrt' } else { 'tray' } }
[System.Windows.Forms.Application]::Run()

try { $timer.Dispose() } catch {}
try { $ps.EndInvoke($async) } catch {}
try { $ps.Dispose() } catch {}
try { $notifyIcon.Dispose() } catch {}
try { $form.Dispose() } catch {}
