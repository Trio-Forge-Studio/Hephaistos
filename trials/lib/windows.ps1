# Prints one JSON line per sample with the visible top-level windows of every
# Roblox Studio process. It stops when the process that started it has ended.
param(
	[int]$IntervalMs = 250,
	[int]$ParentPid = 0
)

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class StudioWindows {
	delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

	[StructLayout(LayoutKind.Sequential)]
	struct Rect { public int Left, Top, Right, Bottom; }

	[DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr lParam);
	[DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
	[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int max);
	[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
	[DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
	[DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out int value, int size);

	const int DwmwaCloaked = 14;

	static string Quote(string value) {
		var result = new StringBuilder("\"");
		foreach (char c in value) {
			if (c == '"' || c == '\\') result.Append('\\').Append(c);
			else if (c < ' ') result.AppendFormat("\\u{0:x4}", (int)c);
			else result.Append(c);
		}
		return result.Append('"').ToString();
	}

	public static string Sample() {
		var studioPids = new HashSet<uint>();
		foreach (var process in Process.GetProcessesByName("RobloxStudioBeta")) {
			studioPids.Add((uint)process.Id);
			process.Dispose();
		}

		var json = new StringBuilder();
		json.Append("{\"studioProcesses\":").Append(studioPids.Count).Append(",\"windows\":[");

		if (studioPids.Count > 0) {
			IntPtr foreground = GetForegroundWindow();
			bool first = true;
			EnumWindows((hwnd, lParam) => {
				uint pid;
				GetWindowThreadProcessId(hwnd, out pid);
				if (!studioPids.Contains(pid) || !IsWindowVisible(hwnd)) return true;

				int cloaked = 0;
				DwmGetWindowAttribute(hwnd, DwmwaCloaked, out cloaked, sizeof(int));
				Rect rect;
				GetWindowRect(hwnd, out rect);
				int width = rect.Right - rect.Left;
				int height = rect.Bottom - rect.Top;
				if (cloaked != 0 || width <= 0 || height <= 0) return true;

				var title = new StringBuilder(256);
				GetWindowText(hwnd, title, title.Capacity);
				var className = new StringBuilder(256);
				GetClassName(hwnd, className, className.Capacity);

				if (!first) json.Append(',');
				first = false;
				json.Append("{\"hwnd\":\"").Append(hwnd.ToInt64()).Append("\"")
					.Append(",\"title\":").Append(Quote(title.ToString()))
					.Append(",\"className\":").Append(Quote(className.ToString()))
					.Append(",\"width\":").Append(width)
					.Append(",\"height\":").Append(height)
					.Append(",\"foreground\":").Append(hwnd == foreground ? "true" : "false")
					.Append('}');
				return true;
			}, IntPtr.Zero);
		}

		return json.Append("]}").ToString();
	}
}
'@

$samples = 0
while ($true) {
	[Console]::Out.WriteLine([StudioWindows]::Sample())
	[Console]::Out.Flush()

	$samples++
	if ($ParentPid -gt 0 -and $samples % 8 -eq 0) {
		if (-not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { exit 0 }
	}
	Start-Sleep -Milliseconds $IntervalMs
}
