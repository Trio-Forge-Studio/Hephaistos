# Prints one JSON object that splits the working set of a process by where its pages come from:
# private memory, images (exe and dll files) and mapped files. It also names the mapped files that
# hold the most resident memory, by their folder and file name.
param(
	[Parameter(Mandatory = $true)][int]$ProcessId,
	[int]$Top = 5
)

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class WorkingSetMap {
	[StructLayout(LayoutKind.Sequential)]
	struct Region {
		public IntPtr BaseAddress; public IntPtr AllocationBase; public uint AllocationProtect; public ushort PartitionId;
		public IntPtr RegionSize; public uint State; public uint Protect; public uint Type;
	}

	[DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
	[DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
	[DllImport("kernel32.dll")] static extern IntPtr VirtualQueryEx(IntPtr handle, IntPtr address, out Region region, IntPtr length);
	[DllImport("psapi.dll", SetLastError = true)] static extern bool QueryWorkingSet(IntPtr handle, IntPtr buffer, int size);
	[DllImport("psapi.dll", CharSet = CharSet.Unicode)] static extern uint GetMappedFileNameW(IntPtr handle, IntPtr address, StringBuilder name, uint size);

	const uint MEM_COMMIT = 0x1000, MEM_IMAGE = 0x1000000, MEM_MAPPED = 0x40000;

	public class Row { public string Kind; public string Name; public long Pages; public long CommittedBytes; }

	public static List<Row> Read(int pid) {
		IntPtr handle = OpenProcess(0x0400 | 0x0010, false, pid);
		if (handle == IntPtr.Zero) throw new Exception("Cannot open process " + pid + ", error " + Marshal.GetLastWin32Error());
		try {
			var starts = new List<long>(); var sizes = new List<long>(); var keys = new List<string>();
			var rows = new Dictionary<string, Row>();
			long address = 0; Region region;
			while (VirtualQueryEx(handle, new IntPtr(address), out region, new IntPtr(Marshal.SizeOf(typeof(Region)))) != IntPtr.Zero) {
				long size = region.RegionSize.ToInt64();
				if (region.State == MEM_COMMIT) {
					string kind = region.Type == MEM_IMAGE ? "image" : region.Type == MEM_MAPPED ? "mapped" : "private";
					string name = "";
					if (kind == "mapped") {
						var text = new StringBuilder(1024);
						name = GetMappedFileNameW(handle, region.BaseAddress, text, 1024) > 0 ? text.ToString() : "(pagefile-backed section)";
					}
					string key = kind + "|" + name;
					Row row;
					if (!rows.TryGetValue(key, out row)) { row = new Row { Kind = kind, Name = name }; rows[key] = row; }
					row.CommittedBytes += size;
					starts.Add(region.BaseAddress.ToInt64()); sizes.Add(size); keys.Add(key);
				}
				address = region.BaseAddress.ToInt64() + size;
				if (address <= 0) break;
			}

			int bytes = 1 << 24; IntPtr buffer;
			for (;;) {
				buffer = Marshal.AllocHGlobal(bytes);
				if (QueryWorkingSet(handle, buffer, bytes)) break;
				Marshal.FreeHGlobal(buffer);
				bytes *= 2;
				if (bytes > (1 << 30)) throw new Exception("The working set does not fit in 1 GB of entries");
			}
			try {
				long count = Marshal.ReadIntPtr(buffer).ToInt64();
				long[] startArray = starts.ToArray();
				for (long i = 0; i < count; i++) {
					long page = Marshal.ReadIntPtr(buffer, (int)((i + 1) * IntPtr.Size)).ToInt64() & ~0xFFFL;
					int index = Array.BinarySearch(startArray, page);
					if (index < 0) index = ~index - 1;
					if (index >= 0 && page < startArray[index] + sizes[index]) rows[keys[index]].Pages++;
				}
			} finally { Marshal.FreeHGlobal(buffer); }
			return new List<Row>(rows.Values);
		} finally { CloseHandle(handle); }
	}
}
'@

$rows = [WorkingSetMap]::Read($ProcessId)
$mb = { param($pages) [int][Math]::Round($pages * 4 / 1024) }
$byKind = @{}
foreach ($kind in 'private', 'image', 'mapped') {
	$byKind[$kind] = & $mb (($rows | Where-Object Kind -eq $kind | Measure-Object Pages -Sum).Sum)
}
$files = @($rows | Where-Object { $_.Kind -eq 'mapped' } | Sort-Object Pages -Descending | Select-Object -First $Top | ForEach-Object {
	# Keep the folder and the file name only, so the result holds no user name.
	$parts = $_.Name -split '\\'
	$short = if ($parts.Count -ge 2) { ($parts[-2..-1]) -join '\' } else { $_.Name }
	@{ file = $short; residentMb = (& $mb $_.Pages); committedMb = [int][Math]::Round($_.CommittedBytes / 1MB) }
})
@{ pid = $ProcessId; residentMb = $byKind; mappedFiles = $files } | ConvertTo-Json -Compress -Depth 4
