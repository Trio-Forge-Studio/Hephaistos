import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { StudioError } from "./Companion.ts";

const execute = promisify(execFile);
const maxBytes = 128 * 1024 * 1024;

const capture = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public class ClientWindow {
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int Left, Top, Right, Bottom; }
    delegate bool Visit(IntPtr hwnd, IntPtr state);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(int tid);
    [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr desktop, Visit visit, IntPtr state);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, int flags);

    readonly int width, height;
    readonly byte[] colors = new byte[12];
    readonly Dictionary<int, Process> clients = new Dictionary<int, Process>();
    readonly Process parent;

    public ClientWindow(int root, int[] children, string marker, int w, int h) {
        width = w;
        height = h;
        for (int i = 0; i < 12; i++)
            colors[i] = Convert.ToByte(marker.Substring((i / 3 * 3 + 2 - i % 3) * 2, 2), 16);
        parent = Process.GetProcessById(root);
        if (parent.ProcessName != "RobloxStudioBeta") throw new Exception();
        foreach (int child in children) {
            var process = Process.GetProcessById(child);
            if (process.StartTime >= parent.StartTime && process.MainModule.FileName == parent.MainModule.FileName)
                clients.Add(child, process);
        }
        if (clients.Count == 0) throw new Exception();
    }

    bool Marked(byte[] pixels, int start, int stride) {
        for (int y = 0; y < 4; y++)
            for (int x = 0; x < 16; x++)
                for (int c = 0; c < 3; c++)
                    if (Math.Abs(pixels[start + y * stride + x * 3 + c] - colors[x / 4 * 3 + c]) > 3)
                        return false;
        return true;
    }

    byte[] Read(IntPtr desktop) {
        byte[] found = null;
        var handles = new List<IntPtr>();
        if (!EnumDesktopWindows(desktop, (hwnd, state) => {
            int owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (clients.ContainsKey(owner) && IsWindowVisible(hwnd)) handles.Add(hwnd);
            return true;
        }, IntPtr.Zero)) throw new Exception();
        foreach (var hwnd in handles) {
            Rect bounds;
            if (!GetWindowRect(hwnd, out bounds)) continue;
            int w = bounds.Right - bounds.Left, h = bounds.Bottom - bounds.Top;
            if (w < width || h < height || w > 8192 || h > 8192 || w * h > 16 * 1024 * 1024) continue;
            int owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (parent.HasExited || clients[owner].HasExited) throw new Exception();
            using (var bitmap = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
                using (var graphics = Graphics.FromImage(bitmap)) {
                    IntPtr dc = graphics.GetHdc();
                    try {
                        if (!PrintWindow(hwnd, dc, 2)) throw new Exception();
                    } finally {
                        graphics.ReleaseHdc(dc);
                    }
                }
                var bits = bitmap.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, bitmap.PixelFormat);
                int stride = bits.Stride;
                var pixels = new byte[stride * h];
                Marshal.Copy(bits.Scan0, pixels, 0, pixels.Length);
                bitmap.UnlockBits(bits);
                int delta = (height - 4) * stride + (width - 16) * 3;
                for (int y = 0; y <= h - height; y++) {
                    for (int x = 0; x <= w - width; x++) {
                        int offset = y * stride + x * 3;
                        if (!Marked(pixels, offset, stride) || !Marked(pixels, offset + delta, stride)) continue;
                        if (found != null) throw new Exception();
                        using (var crop = bitmap.Clone(new Rectangle(x, y + 4, width, height - 8), bitmap.PixelFormat))
                        using (var stream = new MemoryStream()) {
                            crop.Save(stream, ImageFormat.Png);
                            found = stream.ToArray();
                        }
                    }
                }
            }
        }
        if (found == null) throw new Exception();
        return found;
    }

    public void Capture(int duration, int limit) {
        SetProcessDPIAware();
        IntPtr desktop = GetThreadDesktop(parent.Threads[0].Id);
        if (desktop == IntPtr.Zero) throw new Exception();
        Exception error = null;
        var worker = new Thread(() => {
            try {
                if (!SetThreadDesktop(desktop)) throw new Exception();
                var clock = Stopwatch.StartNew();
                for (int next = 0; next == 0 || next < duration; next += 200) {
                    int delay = next - (int)clock.ElapsedMilliseconds;
                    if (delay > 0) Thread.Sleep(delay);
                    int atMs = next == 0 ? 0 : (int)clock.ElapsedMilliseconds;
                    if (next != 0 && atMs >= duration) break;
                    string data = Convert.ToBase64String(Read(desktop));
                    limit -= data.Length;
                    if (limit < 0) throw new Exception();
                    Console.WriteLine(atMs + " " + data);
                }
            } catch (Exception ex) { error = ex; }
        });
        worker.Start();
        worker.Join();
        if (error != null) throw error;
    }
}
'@
$studios = @(Get-CimInstance Win32_Process -Filter "Name='RobloxStudioBeta.exe'" -Property ProcessId,ParentProcessId)
$family = @($root)
do {
    $previous = $family.Count
    foreach ($studio in $studios) {
        if ($family -contains $studio.ParentProcessId -and $family -notcontains $studio.ProcessId) {
            $family += $studio.ProcessId
        }
    }
} while ($family.Count -gt $previous)
$children = @($family | Where-Object { $_ -ne $root })
[ClientWindow]::new($root, $children, $marker, $width, $height).Capture($duration, $limit)
`;

export async function captureClient(
  pid: number,
  {
    marker,
    width,
    height,
    durationMs,
  }: { marker: string; width: number; height: number; durationMs: number },
): Promise<readonly { atMs: number; data: string }[]> {
  if (!Number.isInteger(pid) || pid <= 0 || pid > 0x7fffffff || process.platform !== "win32")
    throw new StudioError({ message: "Expected a managed Windows Studio PID." });
  if (
    typeof marker !== "string" ||
    !/^[0-9a-f]{24}$/.test(marker) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 16 ||
    height <= 8 ||
    width > 4096 ||
    height > 4096 ||
    width * height > 4 * 1024 * 1024 ||
    !Number.isInteger(durationMs) ||
    (durationMs !== 0 && (durationMs < 1000 || durationMs > 30000))
  )
    throw new StudioError({ message: "Invalid multiplayer capture request." });
  const args = `$root=${pid};$marker='${marker}';$width=${width};$height=${height};$duration=${durationMs};$limit=${maxBytes}`;
  const command = Buffer.from(args + "\n" + capture, "utf16le").toString("base64");
  try {
    const { stdout } = await execute(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-EncodedCommand", command],
      { windowsHide: true, timeout: durationMs + 12_000, maxBuffer: maxBytes + 4096 },
    );
    const frames = stdout
      .trim()
      .split(/\r?\n/)
      .map((line) => {
        const split = line.indexOf(" ");
        return { atMs: Number(line.slice(0, split)), data: line.slice(split + 1) };
      });
    if (
      (durationMs ? frames.length >= 2 : frames.length === 1) &&
      frames.every(
        ({ atMs, data }, i) =>
          Number.isInteger(atMs) &&
          (i === 0 ? atMs === 0 : atMs > frames[i - 1]!.atMs && atMs < durationMs) &&
          data.startsWith("iVBORw0KGgo"),
      )
    )
      return frames;
  } catch {
    throw new StudioError({ message: "Could not isolate the marked multiplayer client viewport." });
  }
  throw new StudioError({ message: "Missing or invalid multiplayer capture frames." });
}
