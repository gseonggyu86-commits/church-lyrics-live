param(
  [string]$AppDir = '',
  [int]$Port = 38471,
  [switch]$NoAutoShutdown
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($AppDir)) {
  $AppDir = Split-Path -Parent $PSScriptRoot
}
$rootDir = (Resolve-Path -LiteralPath $AppDir).Path.TrimEnd('\')

$bridgeCode = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public class ChurchBridgeServer
{
    private readonly string _appDir;
    private readonly int _port;
    private readonly bool _noAutoShutdown;
    private readonly string _screenProfileDir;
    private readonly string _browserExe;
    private readonly string _browserName;
    private readonly bool _hasPowerPoint;
    private readonly string _pptRenderScript;
    private readonly JavaScriptSerializer _json;

    private TcpListener _listener;
    private volatile bool _running = false;
    private volatile bool _stopRequested = false;
    private volatile bool _restartAfterStop = false;
    private volatile bool _sleepPrevented = false;

    private readonly object _stateLock = new object();
    private string _lastSlideJson = "";
    private readonly List<SseClient> _screenClients = new List<SseClient>();
    private readonly List<SseClient> _consoleClients = new List<SseClient>();

    private readonly object _winLock = new object();
    private Process _screenProc = null;
    private IntPtr _screenHwnd = IntPtr.Zero;
    private int _screenMonitorIndex = -1;
    private bool _screenFullscreen = true;

    private volatile bool _hasEverHadConsole = false;
    private DateTime _startedAtUtc = DateTime.UtcNow;
    private DateTime _consoleZeroSinceUtc = DateTime.MinValue;

    private class SseClient
    {
        public string Role;
        public TcpClient Client;
        public NetworkStream Stream;
        public readonly object WriteLock = new object();
        public volatile bool Alive = true;
    }

    public class MonitorInfo
    {
        public int index;
        public string id;
        public string deviceName;
        public string friendlyName;
        public string label;
        public bool primary;
        public int x;
        public int y;
        public int width;
        public int height;
        public int workX;
        public int workY;
        public int workWidth;
        public int workHeight;
        public int scale;
    }

    // ---- Win32 P/Invoke (C# 5.0 compatible) ----
    private static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_NOZORDER = 0x0004;
    private const uint SWP_NOACTIVATE = 0x0010;
    private const uint SWP_FRAMECHANGED = 0x0020;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private const uint WM_CLOSE = 0x0010;
    private const int SW_RESTORE = 9;
    private const int SW_SHOW = 5;
    private const int SW_SHOWNOACTIVATE = 4;
    private const int MONITOR_DEFAULTTONEAREST = 2;
    private const int MDT_EFFECTIVE_DPI = 0;
    private const uint MONITORINFOF_PRIMARY = 1;
    private const uint ES_CONTINUOUS = 0x80000000u;
    private const uint ES_SYSTEM_REQUIRED = 0x00000001u;
    private const uint ES_DISPLAY_REQUIRED = 0x00000002u;

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MONITORINFOEX
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string szDevice;
    }

    private delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DISPLAY_DEVICE
    {
        public int cb;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string DeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string DeviceString;
        public int StateFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string DeviceID;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string DeviceKey;
    }

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

    [DllImport("user32.dll")]
    private static extern bool SetProcessDPIAware();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool EnumDisplayDevices(string lpDevice, uint iDevNum, ref DISPLAY_DEVICE lpDisplayDevice, uint dwFlags);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

    [DllImport("user32.dll")]
    private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFOEX lpmi);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint SetThreadExecutionState(uint esFlags);

    [DllImport("shcore.dll")]
    private static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    public ChurchBridgeServer(string appDir, int port, bool noAutoShutdown)
    {
        _appDir = Path.GetFullPath(appDir).TrimEnd('\\');
        _port = port;
        _noAutoShutdown = noAutoShutdown;
        _json = new JavaScriptSerializer();
        _json.MaxJsonLength = int.MaxValue;

        string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        _screenProfileDir = Path.Combine(Path.Combine(localApp, "JuChanYangSubtitle"), "screen-profile");

        string exe;
        string name;
        DetectBrowser(out exe, out name);
        _browserExe = exe;
        _browserName = name;
        _pptRenderScript = Path.Combine(Path.Combine(_appDir, "tools"), "render_ppt_json.ps1");
        bool hasPpt = false;
        try { hasPpt = (Type.GetTypeFromProgID("PowerPoint.Application") != null) && File.Exists(_pptRenderScript); } catch { }
        _hasPowerPoint = hasPpt;

        try
        {
            if (!SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2))
            {
                SetProcessDPIAware();
            }
        }
        catch
        {
            try { SetProcessDPIAware(); } catch { }
        }
    }

    private static void DetectBrowser(out string exePath, out string name)
    {
        string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        string pfx86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);

        string[][] candidates = new string[][] {
            new string[] { "Google Chrome", Path.Combine(pf, @"Google\Chrome\Application\chrome.exe") },
            new string[] { "Google Chrome", Path.Combine(pfx86, @"Google\Chrome\Application\chrome.exe") },
            new string[] { "Google Chrome", Path.Combine(local, @"Google\Chrome\Application\chrome.exe") },
            new string[] { "Microsoft Edge", Path.Combine(pfx86, @"Microsoft\Edge\Application\msedge.exe") },
            new string[] { "Microsoft Edge", Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe") }
        };

        for (int i = 0; i < candidates.Length; i++)
        {
            string p = candidates[i][1];
            if (!string.IsNullOrEmpty(p) && File.Exists(p))
            {
                name = candidates[i][0];
                exePath = p;
                return;
            }
        }
        name = "";
        exePath = "";
    }

    public void Run()
    {
        _listener = new TcpListener(IPAddress.Loopback, _port);
        _listener.Start();
        _running = true;
        _startedAtUtc = DateTime.UtcNow;

        Thread watchdog = new Thread(WatchdogLoop);
        watchdog.IsBackground = true;
        watchdog.Start();

        try
        {
            while (_running && !_stopRequested)
            {
                if (!_listener.Pending())
                {
                    Thread.Sleep(25);
                    continue;
                }
                TcpClient client = _listener.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(HandleClientSafe, client);
            }
        }
        catch (SocketException)
        {
        }
        finally
        {
            _running = false;
            try { _listener.Stop(); } catch { }
            CloseManagedScreenInternal();
            CloseAllSseClients();
            if (_restartAfterStop)
            {
                try
                {
                    Thread.Sleep(250);
                    string psExe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), @"System32\WindowsPowerShell\v1.0\powershell.exe");
                    if (!File.Exists(psExe)) psExe = "powershell.exe";
                    string bridgePath = Path.Combine(Path.Combine(_appDir, "tools"), "local-bridge.ps1");
                    ProcessStartInfo relaunch = new ProcessStartInfo();
                    relaunch.FileName = psExe;
                    relaunch.Arguments = string.Format(
                        "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"{0}\" -AppDir \"{1}\" -Port {2}",
                        bridgePath, _appDir, _port
                    );
                    relaunch.UseShellExecute = false;
                    relaunch.CreateNoWindow = true;
                    relaunch.WorkingDirectory = _appDir;
                    Process.Start(relaunch);
                }
                catch { }
            }
        }
    }

    public void RequestStop()
    {
        _stopRequested = true;
        _running = false;
        try { if (_listener != null) _listener.Stop(); } catch { }
    }

    private void WatchdogLoop()
    {
        int tick = 0;
        bool prevScreenOpen = false;
        try
        {
            while (_running && !_stopRequested)
            {
                Thread.Sleep(500);
                tick++;

                // Periodically send SSE keepalive & monitor screen window life
                if (tick % 30 == 0)
                {
                    SendKeepAlive(_screenClients);
                    SendKeepAlive(_consoleClients);
                }

                if (tick % 3 == 0)
                {
                    bool nowOpen = IsManagedScreenAlive();
                    if (nowOpen != prevScreenOpen)
                    {
                        prevScreenOpen = nowOpen;
                        UpdateSleepPreventionOnWatchdogThread(nowOpen);
                        BroadcastBridgeStatusToConsoles();
                        if (!nowOpen)
                        {
                            BroadcastToRole("console", "{\"__churchSync\":true,\"type\":\"SCREEN_BYE\",\"fromBridge\":true}");
                        }
                    }
                    else if (nowOpen && tick % 60 == 0)
                    {
                        // Refresh execution state periodically during long worship services / sermons
                        UpdateSleepPreventionOnWatchdogThread(true);
                    }
                }

                if (!_noAutoShutdown)
                {
                    int consoleCount;
                    lock (_stateLock) { consoleCount = _consoleClients.Count; }

                    if (_hasEverHadConsole)
                    {
                        if (consoleCount == 0)
                        {
                            if (_consoleZeroSinceUtc == DateTime.MinValue)
                            {
                                _consoleZeroSinceUtc = DateTime.UtcNow;
                            }
                            else if ((DateTime.UtcNow - _consoleZeroSinceUtc).TotalSeconds >= 10.0)
                            {
                                RequestStop();
                                return;
                            }
                        }
                        else
                        {
                            _consoleZeroSinceUtc = DateTime.MinValue;
                        }
                    }
                    else
                    {
                        if ((DateTime.UtcNow - _startedAtUtc).TotalSeconds >= 60.0)
                        {
                            RequestStop();
                            return;
                        }
                    }
                }
            }
        }
        finally
        {
            UpdateSleepPreventionOnWatchdogThread(false);
        }
    }

    private void UpdateSleepPreventionOnWatchdogThread(bool prevent)
    {
        try
        {
            if (prevent)
            {
                SetThreadExecutionState(ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED);
                _sleepPrevented = true;
            }
            else if (_sleepPrevented)
            {
                SetThreadExecutionState(ES_CONTINUOUS);
                _sleepPrevented = false;
            }
        }
        catch { }
    }

    private void HandleClientSafe(object state)
    {
        TcpClient client = (TcpClient)state;
        bool keepOpenForSse = false;
        try
        {
            client.NoDelay = true;
            client.ReceiveTimeout = 15000;
            client.SendTimeout = 15000;
            NetworkStream stream = client.GetStream();

            string method;
            string rawPath;
            Dictionary<string, string> headers;
            byte[] body;
            bool payloadTooLarge;
            if (!ReadHttpRequest(stream, out method, out rawPath, out headers, out body, out payloadTooLarge))
            {
                return;
            }
            if (payloadTooLarge)
            {
                var err = new Dictionary<string, object>();
                err["ok"] = false;
                err["error"] = "파일 크기가 너무 큽니다 (최대 128MB). 이미지를 줄이거나 분할해 주세요.";
                WriteJson(stream, 413, err);
                return;
            }

            string pathOnly = rawPath;
            string query = "";
            int qIdx = rawPath.IndexOf('?');
            if (qIdx >= 0)
            {
                pathOnly = rawPath.Substring(0, qIdx);
                query = rawPath.Substring(qIdx + 1);
            }

            bool isHeadReq = (method == "HEAD");
            if (!IsAllowedHostHeader(headers) || !IsAllowedOriginHeaders(headers))
            {
                WriteResponse(stream, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"), "no-store", isHeadReq);
                return;
            }

            if (method == "OPTIONS")
            {
                WriteResponse(stream, 204, "No Content", "text/plain", new byte[0], "no-cache");
                return;
            }

            if (pathOnly == "/api/ping")
            {
                var resp = new Dictionary<string, object>();
                resp["ok"] = true;
                resp["app"] = "ChurchLyricsLive";
                resp["bridgeVersion"] = 5;
                resp["hasPowerPoint"] = _hasPowerPoint;
                resp["appDir"] = _appDir;
                resp["port"] = _port;
                resp["pid"] = Process.GetCurrentProcess().Id;
                WriteJson(stream, 200, resp);
                return;
            }

            if (pathOnly == "/api/status" || pathOnly == "/api/monitors")
            {
                WriteJson(stream, 200, BuildStatusPayload());
                return;
            }

            if (pathOnly == "/api/events" && method == "GET")
            {
                string role = GetQueryParam(query, "role");
                if (role != "screen") role = "console";
                keepOpenForSse = true;
                HandleSseConnection(client, stream, role);
                return;
            }

            if (pathOnly == "/api/state" && method == "POST")
            {
                string jsonStr = Encoding.UTF8.GetString(body ?? new byte[0]);
                string trimmedState = (jsonStr ?? "").Trim();
                if (!string.IsNullOrEmpty(trimmedState) && trimmedState.StartsWith("{") && trimmedState.EndsWith("}") && jsonStr.IndexOf('\0') < 0)
                {
                    if (jsonStr.IndexOf("\"RENDER_SLIDE\"", StringComparison.Ordinal) >= 0)
                    {
                        lock (_stateLock) { _lastSlideJson = jsonStr; }
                    }
                    int delivered = BroadcastToRole("screen", jsonStr);
                    var resp = new Dictionary<string, object>();
                    resp["ok"] = true;
                    resp["screenClients"] = delivered;
                    WriteJson(stream, 200, resp);
                }
                else
                {
                    var resp = new Dictionary<string, object>();
                    resp["ok"] = false;
                    WriteJson(stream, 400, resp);
                }
                return;
            }

            if (pathOnly == "/api/screen-event" && method == "POST")
            {
                string jsonStr = Encoding.UTF8.GetString(body ?? new byte[0]);
                if (!string.IsNullOrEmpty(jsonStr))
                {
                    BroadcastToRole("console", jsonStr);
                }
                var resp = new Dictionary<string, object>();
                resp["ok"] = true;
                WriteJson(stream, 200, resp);
                return;
            }

            if (pathOnly == "/api/screen/open" && method == "POST")
            {
                string reqStr = Encoding.UTF8.GetString(body ?? new byte[0]);
                int monitorIndex = -1;
                bool? fullscreenOpt = null;
                if (!string.IsNullOrEmpty(reqStr))
                {
                    try
                    {
                        var dict = _json.Deserialize<Dictionary<string, object>>(reqStr);
                        if (dict != null)
                        {
                            if (dict.ContainsKey("monitorIndex") && dict["monitorIndex"] != null)
                            {
                                monitorIndex = Convert.ToInt32(dict["monitorIndex"]);
                            }
                            if (dict.ContainsKey("fullscreen") && dict["fullscreen"] != null)
                            {
                                fullscreenOpt = Convert.ToBoolean(dict["fullscreen"]);
                            }
                        }
                    }
                    catch { }
                }

                Dictionary<string, object> result = OpenOrMoveScreen(monitorIndex, fullscreenOpt);
                BroadcastBridgeStatusToConsoles();
                WriteJson(stream, 200, result);
                return;
            }

            if (pathOnly == "/api/screen/close" && method == "POST")
            {
                CloseManagedScreenInternal();
                BroadcastBridgeStatusToConsoles();
                BroadcastToRole("console", "{\"__churchSync\":true,\"type\":\"SCREEN_BYE\",\"fromBridge\":true}");
                var resp = BuildStatusPayload();
                resp["closed"] = true;
                WriteJson(stream, 200, resp);
                return;
            }

            if (pathOnly == "/api/console-bye" && method == "POST")
            {
                var resp = new Dictionary<string, object>();
                resp["ok"] = true;
                WriteJson(stream, 200, resp);
                return;
            }

            if (pathOnly == "/api/ppt/render" && method == "POST")
            {
                HandlePptRenderRequest(stream, query, body);
                return;
            }

            if (pathOnly == "/api/version" && method == "GET")
            {
                HandleVersionRequest(stream);
                return;
            }

            if (pathOnly == "/api/update/check" && method == "GET")
            {
                HandleUpdateScriptRequest(stream, "CheckOnly", false);
                return;
            }

            if (pathOnly == "/api/update/apply" && method == "POST")
            {
                HandleUpdateScriptRequest(stream, "Apply", true);
                return;
            }

            if (pathOnly == "/api/shutdown" && method == "POST")
            {
                var resp = new Dictionary<string, object>();
                resp["ok"] = true;
                WriteJson(stream, 200, resp);
                ThreadPool.QueueUserWorkItem(delegate { Thread.Sleep(100); RequestStop(); });
                return;
            }

            // Static file serving
            if (method == "GET" || method == "HEAD")
            {
                ServeStaticFile(stream, pathOnly, isHeadReq);
                return;
            }

            WriteResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not Found"), "no-cache", isHeadReq);
        }
        catch
        {
        }
        finally
        {
            if (!keepOpenForSse)
            {
                try { client.Close(); } catch { }
            }
        }
    }

    private void HandleSseConnection(TcpClient client, NetworkStream stream, string role)
    {
        client.ReceiveTimeout = 0;
        client.SendTimeout = 8000;

        string header =
            "HTTP/1.1 200 OK\r\n" +
            "Content-Type: text/event-stream; charset=utf-8\r\n" +
            "Cache-Control: no-cache, no-transform\r\n" +
            "Connection: keep-alive\r\n" +
            "X-Accel-Buffering: no\r\n\r\n";
        byte[] headerBytes = Encoding.ASCII.GetBytes(header);
        stream.Write(headerBytes, 0, headerBytes.Length);
        stream.Flush();

        SseClient sse = new SseClient();
        sse.Role = role;
        sse.Client = client;
        sse.Stream = stream;

        string initialSlide = "";
        lock (_stateLock)
        {
            if (role == "screen")
            {
                _screenClients.Add(sse);
                initialSlide = _lastSlideJson;
            }
            else
            {
                _consoleClients.Add(sse);
                _hasEverHadConsole = true;
                _consoleZeroSinceUtc = DateTime.MinValue;
            }
        }

        if (role == "screen")
        {
            if (!string.IsNullOrEmpty(initialSlide))
            {
                TryWriteSse(sse, null, initialSlide);
            }
            BroadcastToRole("console", "{\"__churchSync\":true,\"type\":\"SCREEN_HELLO\",\"fromBridge\":true}");
            BroadcastBridgeStatusToConsoles();
        }
        else
        {
            TryWriteSse(sse, "bridge-status", _json.Serialize(BuildStatusPayload()));
        }

        // Block reading until client disconnects
        try
        {
            byte[] buf = new byte[64];
            while (_running && sse.Alive)
            {
                int read = stream.Read(buf, 0, buf.Length);
                if (read <= 0) break;
            }
        }
        catch
        {
        }
        finally
        {
            sse.Alive = false;
            int remainingScreens = 0;
            lock (_stateLock)
            {
                if (role == "screen")
                {
                    _screenClients.Remove(sse);
                    remainingScreens = _screenClients.Count;
                }
                else
                {
                    _consoleClients.Remove(sse);
                }
            }
            try { client.Close(); } catch { }

            if (role == "screen" && remainingScreens == 0 && !IsManagedScreenAlive())
            {
                BroadcastToRole("console", "{\"__churchSync\":true,\"type\":\"SCREEN_BYE\",\"fromBridge\":true}");
                BroadcastBridgeStatusToConsoles();
            }
        }
    }

    private static bool TryWriteSse(SseClient sse, string eventName, string data)
    {
        if (sse == null || !sse.Alive) return false;
        try
        {
            string cleanData = (data ?? "").Replace("\r", "").Replace("\n", " ");
            StringBuilder sb = new StringBuilder();
            if (!string.IsNullOrEmpty(eventName))
            {
                sb.Append("event: ").Append(eventName).Append("\n");
            }
            sb.Append("data: ").Append(cleanData).Append("\n\n");
            byte[] bytes = Encoding.UTF8.GetBytes(sb.ToString());
            lock (sse.WriteLock)
            {
                sse.Stream.Write(bytes, 0, bytes.Length);
                sse.Stream.Flush();
            }
            return true;
        }
        catch
        {
            sse.Alive = false;
            try { sse.Client.Close(); } catch { }
            return false;
        }
    }

    private void SendKeepAlive(List<SseClient> list)
    {
        SseClient[] snapshot;
        lock (_stateLock) { snapshot = list.ToArray(); }
        byte[] ping = Encoding.ASCII.GetBytes(": keepalive\n\n");
        for (int i = 0; i < snapshot.Length; i++)
        {
            SseClient c = snapshot[i];
            if (!c.Alive) continue;
            try
            {
                lock (c.WriteLock)
                {
                    c.Stream.Write(ping, 0, ping.Length);
                    c.Stream.Flush();
                }
            }
            catch
            {
                c.Alive = false;
                try { c.Client.Close(); } catch { }
            }
        }
    }

    private int BroadcastToRole(string role, string jsonPayload)
    {
        SseClient[] snapshot;
        lock (_stateLock)
        {
            snapshot = (role == "screen" ? _screenClients : _consoleClients).ToArray();
        }
        int ok = 0;
        for (int i = 0; i < snapshot.Length; i++)
        {
            if (TryWriteSse(snapshot[i], null, jsonPayload)) ok++;
        }
        return ok;
    }

    private void BroadcastBridgeStatusToConsoles()
    {
        string payload = _json.Serialize(BuildStatusPayload());
        SseClient[] snapshot;
        lock (_stateLock) { snapshot = _consoleClients.ToArray(); }
        for (int i = 0; i < snapshot.Length; i++)
        {
            TryWriteSse(snapshot[i], "bridge-status", payload);
        }
    }

    private void CloseAllSseClients()
    {
        SseClient[] all;
        lock (_stateLock)
        {
            List<SseClient> tmp = new List<SseClient>();
            tmp.AddRange(_screenClients);
            tmp.AddRange(_consoleClients);
            _screenClients.Clear();
            _consoleClients.Clear();
            all = tmp.ToArray();
        }
        for (int i = 0; i < all.Length; i++)
        {
            all[i].Alive = false;
            try { all[i].Client.Close(); } catch { }
        }
    }

    public List<MonitorInfo> GetMonitors()
    {
        List<MonitorInfo> rawList = new List<MonitorInfo>();
        try
        {
            EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData) {
                MONITORINFOEX mi = new MONITORINFOEX();
                mi.cbSize = Marshal.SizeOf(typeof(MONITORINFOEX));
                if (GetMonitorInfo(hMonitor, ref mi))
                {
                    MonitorInfo m = new MonitorInfo();
                    m.id = mi.szDevice ?? "";
                    m.deviceName = mi.szDevice ?? "";
                    m.friendlyName = GetFriendlyMonitorName(m.deviceName);
                    m.primary = (mi.dwFlags & MONITORINFOF_PRIMARY) != 0;
                    m.x = mi.rcMonitor.Left;
                    m.y = mi.rcMonitor.Top;
                    m.width = mi.rcMonitor.Right - mi.rcMonitor.Left;
                    m.height = mi.rcMonitor.Bottom - mi.rcMonitor.Top;
                    m.workX = mi.rcWork.Left;
                    m.workY = mi.rcWork.Top;
                    m.workWidth = mi.rcWork.Right - mi.rcWork.Left;
                    m.workHeight = mi.rcWork.Bottom - mi.rcWork.Top;
                    m.scale = GetMonitorScalePercent(new Rectangle(m.x, m.y, m.width, m.height));
                    rawList.Add(m);
                }
                return true;
            }, IntPtr.Zero);
        }
        catch { }

        if (rawList.Count == 0)
        {
            Screen[] all = Screen.AllScreens;
            for (int i = 0; i < all.Length; i++)
            {
                Screen s = all[i];
                MonitorInfo m = new MonitorInfo();
                m.id = s.DeviceName;
                m.deviceName = s.DeviceName;
                m.friendlyName = GetFriendlyMonitorName(s.DeviceName);
                m.primary = s.Primary;
                m.x = s.Bounds.X;
                m.y = s.Bounds.Y;
                m.width = s.Bounds.Width;
                m.height = s.Bounds.Height;
                m.workX = s.WorkingArea.X;
                m.workY = s.WorkingArea.Y;
                m.workWidth = s.WorkingArea.Width;
                m.workHeight = s.WorkingArea.Height;
                m.scale = GetMonitorScalePercent(s.Bounds);
                rawList.Add(m);
            }
        }

        List<MonitorInfo> ordered = new List<MonitorInfo>();
        List<MonitorInfo> secondaries = new List<MonitorInfo>();
        for (int i = 0; i < rawList.Count; i++)
        {
            if (rawList[i].primary) ordered.Add(rawList[i]);
            else secondaries.Add(rawList[i]);
        }
        secondaries.Sort(delegate(MonitorInfo a, MonitorInfo b) {
            int cmp = a.x.CompareTo(b.x);
            return cmp != 0 ? cmp : a.y.CompareTo(b.y);
        });
        ordered.AddRange(secondaries);

        for (int i = 0; i < ordered.Count; i++)
        {
            MonitorInfo m = ordered[i];
            m.index = i;
            string roleTag = m.primary ? "주 모니터 · 방송실" : "확장 모니터 · 스크린";
            if (!string.IsNullOrEmpty(m.friendlyName) && m.friendlyName != "Generic PnP Monitor" && m.friendlyName != "일반 PnP 모니터")
            {
                m.label = string.Format("모니터 {0} ({1} · {2})", i + 1, roleTag, m.friendlyName);
            }
            else
            {
                m.label = string.Format("모니터 {0} ({1})", i + 1, roleTag);
            }
        }
        return ordered;
    }

    private static string GetFriendlyMonitorName(string deviceName)
    {
        try
        {
            DISPLAY_DEVICE dd = new DISPLAY_DEVICE();
            dd.cb = Marshal.SizeOf(dd);
            if (EnumDisplayDevices(deviceName, 0, ref dd, 0))
            {
                return (dd.DeviceString ?? "").Trim();
            }
        }
        catch { }
        return "";
    }

    private static int GetMonitorScalePercent(Rectangle bounds)
    {
        try
        {
            POINT pt = new POINT();
            pt.X = bounds.X + bounds.Width / 2;
            pt.Y = bounds.Y + bounds.Height / 2;
            IntPtr hmon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
            if (hmon != IntPtr.Zero)
            {
                uint dx;
                uint dy;
                if (GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, out dx, out dy) == 0 && dx > 0)
                {
                    return (int)Math.Round(dx * 100.0 / 96.0);
                }
            }
        }
        catch { }
        return 100;
    }

    private bool IsManagedScreenAlive()
    {
        lock (_winLock)
        {
            if (_screenHwnd != IntPtr.Zero && IsWindow(_screenHwnd))
            {
                return true;
            }
            if (_screenProc != null)
            {
                try
                {
                    if (!_screenProc.HasExited) return true;
                }
                catch { }
            }
            int sseCount;
            lock (_stateLock) { sseCount = _screenClients.Count; }
            return sseCount > 0;
        }
    }

    private Dictionary<string, object> BuildStatusPayload()
    {
        List<MonitorInfo> monitors = GetMonitors();
        bool hasExtended = monitors.Count > 1;
        int recommendedIndex = hasExtended ? 1 : 0;

        int screenSseCount;
        lock (_stateLock) { screenSseCount = _screenClients.Count; }

        bool alive = IsManagedScreenAlive();

        var resp = new Dictionary<string, object>();
        resp["ok"] = true;
        resp["bridge"] = true;
        resp["bridgeVersion"] = 5;
        resp["port"] = _port;
        resp["browserName"] = _browserName;
        resp["hasPowerPoint"] = _hasPowerPoint;
        resp["sleepPrevented"] = alive;
        resp["hasExtendedMonitor"] = hasExtended;
        resp["recommendedMonitorIndex"] = recommendedIndex;
        resp["screenOpen"] = alive;
        resp["screenClients"] = screenSseCount;
        resp["screenMonitorIndex"] = alive ? _screenMonitorIndex : -1;
        resp["screenFullscreen"] = _screenFullscreen;
        resp["monitors"] = monitors;
        return resp;
    }

    private static List<IntPtr> FindScreenWindows()
    {
        List<IntPtr> found = new List<IntPtr>();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
            if (!IsWindowVisible(hWnd)) return true;
            StringBuilder sb = new StringBuilder(256);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString();
            if (title.IndexOf("주찬양 예배 스크린", StringComparison.Ordinal) >= 0)
            {
                found.Add(hWnd);
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    private static IntPtr FindNewScreenWindow(HashSet<IntPtr> before, int launchedPid, int timeoutMs)
    {
        DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (DateTime.UtcNow < deadline)
        {
            IntPtr match = IntPtr.Zero;
            EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
                if (!IsWindowVisible(hWnd)) return true;
                if (before.Contains(hWnd)) return true;

                uint pid;
                GetWindowThreadProcessId(hWnd, out pid);
                StringBuilder sb = new StringBuilder(256);
                GetWindowText(hWnd, sb, sb.Capacity);
                string title = sb.ToString();

                if (title.IndexOf("주찬양 예배 스크린", StringComparison.Ordinal) >= 0 || (launchedPid > 0 && pid == (uint)launchedPid && !string.IsNullOrEmpty(title)))
                {
                    match = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            if (match != IntPtr.Zero) return match;
            Thread.Sleep(60);
        }
        return IntPtr.Zero;
    }

    private void PositionWindowOnMonitor(IntPtr hwnd, MonitorInfo target, bool fullscreen)
    {
        if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return;

        int x, y, w, h;
        if (fullscreen)
        {
            x = target.x;
            y = target.y;
            w = target.width;
            h = target.height;
        }
        else
        {
            w = Math.Min(1280, Math.Max(800, (int)(target.workWidth * 0.78)));
            h = Math.Min(720, Math.Max(480, (int)(target.workHeight * 0.78)));
            x = target.workX + Math.Max(0, (target.workWidth - w) / 2);
            y = target.workY + Math.Max(0, (target.workHeight - h) / 2);
        }

        // First move onto the target monitor so Windows fires WM_DPICHANGED for crisp per-monitor DPI scaling
        SetWindowPos(hwnd, IntPtr.Zero, x, y, w, h, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
        Thread.Sleep(140);
        // Re-apply exact physical bounds after DPI adjustment settles
        SetWindowPos(hwnd, IntPtr.Zero, x, y, w, h, SWP_FRAMECHANGED | SWP_SHOWWINDOW);
    }

    private Dictionary<string, object> OpenOrMoveScreen(int requestedMonitorIndex, bool? requestedFullscreen)
    {
        List<MonitorInfo> monitors = GetMonitors();
        if (monitors.Count == 0)
        {
            var err = BuildStatusPayload();
            err["ok"] = false;
            err["error"] = "연결된 모니터를 찾을 수 없습니다.";
            return err;
        }

        int targetIdx = requestedMonitorIndex;
        if (targetIdx < 0 || targetIdx >= monitors.Count)
        {
            targetIdx = monitors.Count > 1 ? 1 : 0;
        }
        MonitorInfo target = monitors[targetIdx];
        bool useFullscreen = requestedFullscreen.HasValue ? requestedFullscreen.Value : (!target.primary);

        IntPtr prevForeground = GetForegroundWindow();

        lock (_winLock)
        {
            // If already open with same fullscreen mode, just move cleanly to target monitor
            if (_screenHwnd != IntPtr.Zero && IsWindow(_screenHwnd) && _screenFullscreen == useFullscreen)
            {
                _screenMonitorIndex = targetIdx;
                PositionWindowOnMonitor(_screenHwnd, target, useFullscreen);
                if (!target.primary && prevForeground != IntPtr.Zero && prevForeground != _screenHwnd)
                {
                    Thread.Sleep(80);
                    SetForegroundWindow(prevForeground);
                }
                var movedResp = BuildStatusPayload();
                movedResp["action"] = "moved";
                return movedResp;
            }

            // Close existing screen if switching between windowed <-> kiosk fullscreen
            if (_screenHwnd != IntPtr.Zero || _screenProc != null)
            {
                CloseManagedScreenInternal();
                Thread.Sleep(180);
            }

            if (string.IsNullOrEmpty(_browserExe) || !File.Exists(_browserExe))
            {
                var err = BuildStatusPayload();
                err["ok"] = false;
                err["error"] = "Chrome 또는 Edge 브라우저를 찾을 수 없습니다.";
                return err;
            }

            try
            {
                Directory.CreateDirectory(_screenProfileDir);
                // 이전 주 다른 모니터 배치가 남아 오동작하지 않도록 창 위치 캐시만 초기화
                string prefFile = Path.Combine(Path.Combine(_screenProfileDir, "Default"), "Preferences");
                if (File.Exists(prefFile)) { File.Delete(prefFile); }
            }
            catch { }

            HashSet<IntPtr> beforeWindows = new HashSet<IntPtr>(FindScreenWindows());

            string screenUrl = string.Format(
                "http://127.0.0.1:{0}/screen.html?bridge=1&fs={1}&mon={2}",
                _port,
                useFullscreen ? "1" : "0",
                targetIdx
            );

            int primaryScale = monitors.Count > 0 ? Math.Max(100, monitors[0].scale) : 100;
            int winW = useFullscreen ? target.width : Math.Min(1280, Math.Max(800, (int)(target.workWidth * 0.78)));
            int winH = useFullscreen ? target.height : Math.Min(720, Math.Max(480, (int)(target.workHeight * 0.78)));
            int winX = useFullscreen ? target.x : (target.workX + Math.Max(0, (target.workWidth - winW) / 2));
            int winY = useFullscreen ? target.y : (target.workY + Math.Max(0, (target.workHeight - winH) / 2));

            int argX = (int)Math.Round(winX * 100.0 / primaryScale);
            int argY = (int)Math.Round(winY * 100.0 / primaryScale);
            int argW = Math.Max(640, (int)Math.Round(winW * 100.0 / Math.Max(100, target.scale)));
            int argH = Math.Max(360, (int)Math.Round(winH * 100.0 / Math.Max(100, target.scale)));

            StringBuilder args = new StringBuilder();
            args.Append("--user-data-dir=\"").Append(_screenProfileDir).Append("\" ");
            args.Append("--app=\"").Append(screenUrl).Append("\" ");
            args.Append("--no-first-run --no-default-browser-check --disable-session-crashed-bubble --disable-infobars --disable-features=Translate ");
            args.Append("--window-position=").Append(argX).Append(",").Append(argY).Append(" ");
            args.Append("--window-size=").Append(argW).Append(",").Append(argH).Append(" ");
            if (useFullscreen)
            {
                args.Append("--kiosk ");
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = _browserExe;
            psi.Arguments = args.ToString();
            psi.UseShellExecute = false;
            psi.WorkingDirectory = _appDir;

            Process proc = Process.Start(psi);
            _screenProc = proc;
            _screenMonitorIndex = targetIdx;
            _screenFullscreen = useFullscreen;

            IntPtr hwnd = FindNewScreenWindow(beforeWindows, proc != null ? proc.Id : 0, 4500);
            _screenHwnd = hwnd;

            if (hwnd != IntPtr.Zero)
            {
                PositionWindowOnMonitor(hwnd, target, useFullscreen);
                // When displaying on extended monitor, return keyboard focus to the console on primary monitor
                if (!target.primary && prevForeground != IntPtr.Zero && prevForeground != hwnd)
                {
                    Thread.Sleep(100);
                    SetForegroundWindow(prevForeground);
                }
            }
        }

        var okResp = BuildStatusPayload();
        okResp["action"] = "opened";
        return okResp;
    }

    private void CloseManagedScreenInternal()
    {
        // Ask screen page itself to close via SSE (handles both managed & manual tabs)
        BroadcastToRole("screen", "{\"__churchSync\":true,\"type\":\"CLOSE_SCREEN\"}");

        lock (_winLock)
        {
            if (_screenHwnd != IntPtr.Zero && IsWindow(_screenHwnd))
            {
                try { PostMessage(_screenHwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero); } catch { }
            }

            // Also close any leftover visible screen windows
            List<IntPtr> openScreens = FindScreenWindows();
            for (int i = 0; i < openScreens.Count; i++)
            {
                try { PostMessage(openScreens[i], WM_CLOSE, IntPtr.Zero, IntPtr.Zero); } catch { }
            }

            if (_screenProc != null)
            {
                try
                {
                    if (!_screenProc.HasExited)
                    {
                        _screenProc.WaitForExit(900);
                    }
                    if (!_screenProc.HasExited)
                    {
                        _screenProc.Kill();
                    }
                }
                catch { }
                try { _screenProc.Dispose(); } catch { }
                _screenProc = null;
            }

            _screenHwnd = IntPtr.Zero;
            _screenMonitorIndex = -1;
        }
    }

    private void HandlePptRenderRequest(NetworkStream stream, string query, byte[] body)
    {
        if (!_hasPowerPoint)
        {
            var err = new Dictionary<string, object>();
            err["ok"] = false;
            err["error"] = "이 PC에 Microsoft PowerPoint가 설치되어 있지 않습니다.";
            WriteJson(stream, 200, err);
            return;
        }
        if (body == null || body.Length < 128)
        {
            var err = new Dictionary<string, object>();
            err["ok"] = false;
            err["error"] = "비어 있거나 올바르지 않은 PPT 파일입니다.";
            WriteJson(stream, 400, err);
            return;
        }

        string fileName = GetQueryParam(query, "filename");
        string ext = ".pptx";
        try
        {
            string rawExt = Path.GetExtension(fileName ?? "").ToLowerInvariant();
            if (rawExt == ".ppt" || rawExt == ".pptx" || rawExt == ".pps" || rawExt == ".ppsx" || rawExt == ".pptm")
            {
                ext = rawExt;
            }
        }
        catch { }

        string hideF5 = GetQueryParam(query, "hideF5") == "0" ? "0" : "1";
        string skipHidden = GetQueryParam(query, "skipHidden") == "0" ? "0" : "1";

        string workDir = Path.Combine(Path.GetTempPath(), "jcy_ppt_in_" + Guid.NewGuid().ToString("N"));
        string inFile = Path.Combine(workDir, "input" + ext);
        string outJson = Path.Combine(workDir, "result.json");

        try
        {
            Directory.CreateDirectory(workDir);
            File.WriteAllBytes(inFile, body);

            string psExe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), @"System32\WindowsPowerShell\v1.0\powershell.exe");
            if (!File.Exists(psExe)) psExe = "powershell.exe";

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = psExe;
            psi.Arguments = string.Format(
                "-STA -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"{0}\" -InputPath \"{1}\" -OutJsonPath \"{2}\" -HideF5Buttons {3} -SkipHidden {4}",
                _pptRenderScript, inFile, outJson, hideF5, skipHidden
            );
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WorkingDirectory = _appDir;

            using (Process p = Process.Start(psi))
            {
                if (!p.WaitForExit(90000))
                {
                    try { p.Kill(); } catch { }
                    var err = new Dictionary<string, object>();
                    err["ok"] = false;
                    err["error"] = "PowerPoint 변환 시간이 초과되었습니다. 파일에 암호가 걸려 있는지 확인해 주세요.";
                    WriteJson(stream, 200, err);
                    return;
                }
            }

            if (File.Exists(outJson))
            {
                byte[] jsonBytes = File.ReadAllBytes(outJson);
                WriteResponse(stream, 200, "OK", "application/json; charset=utf-8", jsonBytes, "no-store");
            }
            else
            {
                var err = new Dictionary<string, object>();
                err["ok"] = false;
                err["error"] = "PowerPoint 변환 결과를 생성하지 못했습니다.";
                WriteJson(stream, 200, err);
            }
        }
        catch (Exception ex)
        {
            var err = new Dictionary<string, object>();
            err["ok"] = false;
            err["error"] = "PowerPoint 연동 오류: " + ex.Message;
            WriteJson(stream, 200, err);
        }
        finally
        {
            try { if (Directory.Exists(workDir)) Directory.Delete(workDir, true); } catch { }
        }
    }

    private void HandleVersionRequest(NetworkStream stream)
    {
        var resp = new Dictionary<string, object>();
        resp["ok"] = true;
        resp["version"] = "1.0.0";
        resp["build"] = 1;
        resp["notes"] = "";
        resp["githubRepo"] = "";
        resp["updateEnabled"] = true;
        resp["isDevSource"] = File.Exists(Path.Combine(_appDir, ".dev-source"));

        try
        {
            string verPath = Path.Combine(_appDir, "version.json");
            if (File.Exists(verPath))
            {
                var vObj = _json.DeserializeObject(File.ReadAllText(verPath, Encoding.UTF8)) as Dictionary<string, object>;
                if (vObj != null)
                {
                    if (vObj.ContainsKey("version")) resp["version"] = vObj["version"];
                    if (vObj.ContainsKey("build")) resp["build"] = vObj["build"];
                    if (vObj.ContainsKey("notes")) resp["notes"] = vObj["notes"];
                    if (vObj.ContainsKey("releasedAt")) resp["releasedAt"] = vObj["releasedAt"];
                }
            }
        }
        catch { }

        try
        {
            string cfgPath = Path.Combine(_appDir, "update-config.json");
            if (File.Exists(cfgPath))
            {
                var cObj = _json.DeserializeObject(File.ReadAllText(cfgPath, Encoding.UTF8)) as Dictionary<string, object>;
                if (cObj != null)
                {
                    if (cObj.ContainsKey("githubRepo")) resp["githubRepo"] = cObj["githubRepo"];
                    if (cObj.ContainsKey("enabled")) resp["updateEnabled"] = cObj["enabled"];
                }
            }
        }
        catch { }

        try
        {
            string noticePath = Path.Combine(_appDir, "update-notice.json");
            if (File.Exists(noticePath))
            {
                var nObj = _json.DeserializeObject(File.ReadAllText(noticePath, Encoding.UTF8));
                if (nObj != null)
                {
                    resp["justUpdated"] = nObj;
                }
                try { File.Delete(noticePath); } catch { }
            }
        }
        catch { }

        WriteJson(stream, 200, resp);
    }

    private void HandleUpdateScriptRequest(NetworkStream stream, string mode, bool restartOnApply)
    {
        string scriptPath = Path.Combine(Path.Combine(_appDir, "tools"), "check-update.ps1");
        if (!File.Exists(scriptPath))
        {
            var err = new Dictionary<string, object>();
            err["ok"] = false;
            err["error"] = "업데이트 스크립트(check-update.ps1)를 찾을 수 없습니다.";
            WriteJson(stream, 200, err);
            return;
        }

        try
        {
            string psExe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), @"System32\WindowsPowerShell\v1.0\powershell.exe");
            if (!File.Exists(psExe)) psExe = "powershell.exe";

            string extraFlags = restartOnApply ? " -NoUi -SkipBridgeShutdown" : " -NoUi";
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = psExe;
            psi.Arguments = string.Format(
                "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \"{0}\" -AppDir \"{1}\" -Mode {2}{3}",
                scriptPath, _appDir, mode, extraFlags
            );
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.StandardOutputEncoding = Encoding.UTF8;
            psi.WorkingDirectory = _appDir;

            string stdout = "";
            using (Process p = Process.Start(psi))
            {
                // Drain StandardError asynchronously to prevent buffer deadlock
                p.ErrorDataReceived += delegate { };
                p.BeginErrorReadLine();
                StringBuilder outSb = new StringBuilder();
                p.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                    if (e.Data != null) outSb.AppendLine(e.Data);
                };
                p.BeginOutputReadLine();
                if (!p.WaitForExit(restartOnApply ? 60000 : 12000))
                {
                    try { p.Kill(); } catch { }
                }
                else
                {
                    p.WaitForExit();
                }
                stdout = outSb.ToString();
            }

            string trimmed = "";
            string rawOut = (stdout ?? "").TrimStart('\uFEFF').Trim();
            if (rawOut.StartsWith("{") && rawOut.EndsWith("}"))
            {
                trimmed = rawOut;
            }
            else if (!string.IsNullOrEmpty(rawOut))
            {
                string[] outLines = rawOut.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
                for (int li = outLines.Length - 1; li >= 0; li--)
                {
                    string cand = outLines[li].TrimStart('\uFEFF').Trim();
                    if (cand.StartsWith("{") && cand.EndsWith("}"))
                    {
                        trimmed = cand;
                        break;
                    }
                }
            }

            if (trimmed.StartsWith("{") && trimmed.EndsWith("}"))
            {
                byte[] outBytes = Encoding.UTF8.GetBytes(trimmed);
                WriteResponse(stream, 200, "OK", "application/json; charset=utf-8", outBytes, "no-store");

                if (restartOnApply && trimmed.Contains("\"applied\":true"))
                {
                    _restartAfterStop = true;
                    ThreadPool.QueueUserWorkItem(delegate {
                        Thread.Sleep(250);
                        RequestStop();
                    });
                }
                return;
            }

            var fallbackErr = new Dictionary<string, object>();
            fallbackErr["ok"] = false;
            fallbackErr["error"] = "업데이트 확인 응답을 읽지 못했습니다.";
            WriteJson(stream, 200, fallbackErr);
        }
        catch (Exception ex)
        {
            var err = new Dictionary<string, object>();
            err["ok"] = false;
            err["error"] = "업데이트 처리 오류: " + ex.Message;
            WriteJson(stream, 200, err);
        }
    }

    private bool IsAllowedHostHeader(Dictionary<string, string> headers)
    {
        if (headers == null || !headers.ContainsKey("Host")) return true;
        string host = (headers["Host"] ?? "").Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(host)) return true;
        return host == "127.0.0.1"
            || host == "localhost"
            || host == "[::1]"
            || host == ("127.0.0.1:" + _port)
            || host == ("localhost:" + _port)
            || host == ("[::1]:" + _port);
    }

    private bool IsAllowedOriginHeaders(Dictionary<string, string> headers)
    {
        if (headers == null) return true;
        if (headers.ContainsKey("Sec-Fetch-Site"))
        {
            string sfs = (headers["Sec-Fetch-Site"] ?? "").Trim().ToLowerInvariant();
            if (sfs == "cross-site") return false;
        }
        if (headers.ContainsKey("Origin"))
        {
            string origin = (headers["Origin"] ?? "").Trim().ToLowerInvariant();
            if (!string.IsNullOrEmpty(origin))
            {
                string allowIp = "http://127.0.0.1:" + _port;
                string allowLocal = "http://localhost:" + _port;
                if (origin != allowIp && origin != allowLocal) return false;
            }
        }
        return true;
    }

    private static bool IsBlockedRelativePath(string relCanonical)
    {
        if (string.IsNullOrEmpty(relCanonical)) return true;
        string[] segs = relCanonical.Split(new char[] { '\\', '/' }, StringSplitOptions.RemoveEmptyEntries);
        if (segs.Length == 0) return true;

        for (int i = 0; i < segs.Length; i++)
        {
            string seg = segs[i];
            if (seg.StartsWith(".")) return true;
            if (seg.StartsWith("_update_", StringComparison.OrdinalIgnoreCase)) return true;
        }

        string top = segs[0];
        if (top.Equals("tools", StringComparison.OrdinalIgnoreCase) || top.Equals("원격설정", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        string leaf = segs[segs.Length - 1];
        if (leaf.Equals("AGENTS.md", StringComparison.OrdinalIgnoreCase)
            || leaf.Equals("CLAUDE.md", StringComparison.OrdinalIgnoreCase)
            || leaf.Equals("blueprint.md", StringComparison.OrdinalIgnoreCase)
            || leaf.Equals("HANDOFF.md", StringComparison.OrdinalIgnoreCase)
            || leaf.Equals("_현황판.md", StringComparison.OrdinalIgnoreCase)
            || leaf.StartsWith("_지시서_", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        string ext = Path.GetExtension(leaf).ToLowerInvariant();
        if (ext == ".bat" || ext == ".ps1" || ext == ".vbs" || ext == ".lnk" || ext == ".bak" || ext == ".log")
        {
            return true;
        }
        return false;
    }

    private void ServeStaticFile(NetworkStream stream, string urlPath, bool headOnly)
    {
        string decoded;
        try
        {
            decoded = Uri.UnescapeDataString(urlPath ?? "/");
        }
        catch
        {
            WriteResponse(stream, 400, "Bad Request", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Bad Request"), "no-cache", headOnly);
            return;
        }
        if (decoded == "/" || string.IsNullOrEmpty(decoded)) decoded = "/index.html";
        decoded = decoded.TrimStart('/').Replace('/', '\\');

        string fullPath;
        try
        {
            fullPath = Path.GetFullPath(Path.Combine(_appDir, decoded));
        }
        catch
        {
            WriteResponse(stream, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"), "no-cache", headOnly);
            return;
        }

        string rootPrefix = _appDir + "\\";
        if (!fullPath.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
        {
            WriteResponse(stream, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"), "no-cache", headOnly);
            return;
        }

        string relCanonical = fullPath.Substring(rootPrefix.Length);
        if (IsBlockedRelativePath(relCanonical))
        {
            WriteResponse(stream, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"), "no-cache", headOnly);
            return;
        }

        if (!File.Exists(fullPath))
        {
            WriteResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not Found"), "no-cache", headOnly);
            return;
        }

        string ext = Path.GetExtension(fullPath).ToLowerInvariant();
        string mime = GetMimeType(ext);
        bool isImmutableAsset =
            (ext == ".woff2" || ext == ".woff" || ext == ".ttf" || ext == ".ico") ||
            (ext == ".webp" && relCanonical.StartsWith("sheets\\", StringComparison.OrdinalIgnoreCase));
        string cacheControl = isImmutableAsset ? "public, max-age=86400" : "no-cache";

        byte[] data = headOnly ? new byte[0] : File.ReadAllBytes(fullPath);
        long contentLen = headOnly ? new FileInfo(fullPath).Length : data.Length;

        StringBuilder sb = new StringBuilder();
        sb.Append("HTTP/1.1 200 OK\r\n");
        sb.Append("Content-Type: ").Append(mime).Append("\r\n");
        sb.Append("Content-Length: ").Append(contentLen).Append("\r\n");
        sb.Append("Cache-Control: ").Append(cacheControl).Append("\r\n");
        sb.Append("Connection: close\r\n\r\n");
        byte[] hdr = Encoding.ASCII.GetBytes(sb.ToString());
        stream.Write(hdr, 0, hdr.Length);
        if (!headOnly && data.Length > 0)
        {
            stream.Write(data, 0, data.Length);
        }
        stream.Flush();
    }

    private static string GetMimeType(string ext)
    {
        switch (ext)
        {
            case ".html": case ".htm": return "text/html; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".js": case ".mjs": return "application/javascript; charset=utf-8";
            case ".json": return "application/json; charset=utf-8";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".jpg": case ".jpeg": return "image/jpeg";
            case ".webp": return "image/webp";
            case ".gif": return "image/gif";
            case ".ico": return "image/x-icon";
            case ".woff2": return "font/woff2";
            case ".woff": return "font/woff";
            case ".ttf": return "font/ttf";
            case ".txt": return "text/plain; charset=utf-8";
            default: return "application/octet-stream";
        }
    }

    private void WriteJson(NetworkStream stream, int code, object obj)
    {
        string json = _json.Serialize(obj);
        byte[] bytes = Encoding.UTF8.GetBytes(json);
        WriteResponse(stream, code, code == 200 ? "OK" : "Error", "application/json; charset=utf-8", bytes, "no-store");
    }

    private static void WriteResponse(NetworkStream stream, int code, string reason, string contentType, byte[] body, string cacheControl, bool omitBody = false)
    {
        StringBuilder sb = new StringBuilder();
        sb.Append("HTTP/1.1 ").Append(code).Append(" ").Append(reason).Append("\r\n");
        sb.Append("Content-Type: ").Append(contentType).Append("\r\n");
        sb.Append("Content-Length: ").Append(body.Length).Append("\r\n");
        sb.Append("Cache-Control: ").Append(cacheControl).Append("\r\n");
        sb.Append("Connection: close\r\n\r\n");
        byte[] hdr = Encoding.ASCII.GetBytes(sb.ToString());
        stream.Write(hdr, 0, hdr.Length);
        if (!omitBody && body.Length > 0)
        {
            stream.Write(body, 0, body.Length);
        }
        stream.Flush();
    }

    private static bool ReadHttpRequest(NetworkStream stream, out string method, out string path, out Dictionary<string, string> headers, out byte[] body, out bool payloadTooLarge)
    {
        method = "";
        path = "/";
        headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        body = new byte[0];
        payloadTooLarge = false;

        string headerText;
        using (MemoryStream headerBuf = new MemoryStream())
        {
            byte[] one = new byte[1];
            int matchState = 0;
            while (headerBuf.Length < 65536)
            {
                int n = stream.Read(one, 0, 1);
                if (n <= 0) return false;
                byte b = one[0];
                headerBuf.WriteByte(b);
                if ((matchState == 0 || matchState == 2) && b == 13) matchState++;
                else if ((matchState == 1 || matchState == 3) && b == 10) matchState++;
                else matchState = (b == 13) ? 1 : 0;
                if (matchState == 4) break;
            }
            if (matchState != 4) return false;
            headerText = Encoding.ASCII.GetString(headerBuf.ToArray());
        }
        string[] lines = headerText.Split(new string[] { "\r\n" }, StringSplitOptions.None);
        if (lines.Length == 0) return false;

        string[] parts = lines[0].Split(' ');
        if (parts.Length < 2) return false;
        method = parts[0].ToUpperInvariant();
        path = parts[1];

        for (int i = 1; i < lines.Length; i++)
        {
            string line = lines[i];
            if (string.IsNullOrEmpty(line)) continue;
            int col = line.IndexOf(':');
            if (col > 0)
            {
                string k = line.Substring(0, col).Trim();
                string v = line.Substring(col + 1).Trim();
                headers[k] = v;
            }
        }

        long contentLen = 0;
        if (headers.ContainsKey("Content-Length"))
        {
            long.TryParse(headers["Content-Length"], out contentLen);
        }

        const long maxBodyBytes = 128L * 1024 * 1024;
        if (contentLen < 0)
        {
            return false;
        }
        if (contentLen > maxBodyBytes)
        {
            payloadTooLarge = true;
            return true;
        }

        if (contentLen > 0)
        {
            int lenInt = (int)contentLen;
            body = new byte[lenInt];
            int offset = 0;
            while (offset < lenInt)
            {
                int r = stream.Read(body, offset, lenInt - offset);
                if (r <= 0) return false;
                offset += r;
            }
        }

        return true;
    }

    private static string GetQueryParam(string query, string key)
    {
        if (string.IsNullOrEmpty(query)) return "";
        string[] pairs = query.Split('&');
        for (int i = 0; i < pairs.Length; i++)
        {
            int eq = pairs[i].IndexOf('=');
            if (eq > 0)
            {
                string k = Uri.UnescapeDataString(pairs[i].Substring(0, eq));
                if (string.Equals(k, key, StringComparison.OrdinalIgnoreCase))
                {
                    return Uri.UnescapeDataString(pairs[i].Substring(eq + 1));
                }
            }
        }
        return "";
    }
}
'@

Add-Type -TypeDefinition $bridgeCode -ReferencedAssemblies @(
  'System.Windows.Forms',
  'System.Drawing',
  'System.Web.Extensions'
)

$server = New-Object ChurchBridgeServer($rootDir, $Port, [bool]$NoAutoShutdown)
$server.Run()
