# Windows settings toggles for Natro Macro.
#
# Run by lib\WinSetup.ahk (Natro's Misc tab > PC Setup..., the ?pcsetup command and the dashboard's PC setup card).
#
#   -Action display-on   saves the current display settings, then sets every screen to 100% scale and the main screen to 1920x1080
#   -Action display-off  puts the saved display settings back
#   -Action lid-on       saves the current power settings, then sets "closing the lid" to Do nothing and turns off sleep,
#                        hibernate and screen off, so the PC keeps running with the lid closed (for example with an HDMI dummy plug)
#   -Action lid-off      puts the saved power settings back
#
# What was saved lives in settings\winsetup\display_saved.json and power_saved.json; while one of those files exists that toggle
# counts as on. Each run writes its answer to settings\winsetup\result.txt: "ok" or "error" on the first line, then the message.
# Everything is also logged to settings\winsetup\log.txt.

param(
	[Parameter(Mandatory = $true)][ValidateSet('display-on', 'display-off', 'lid-on', 'lid-off')][string]$Action,
	[Parameter(Mandatory = $true)][string]$Dir
)

$ErrorActionPreference = 'Stop'
$stateDir = Join-Path $Dir 'settings\winsetup'
if (-not (Test-Path $stateDir)) { New-Item -ItemType Directory -Path $stateDir | Out-Null }
$displayFile = Join-Path $stateDir 'display_saved.json'
$powerFile = Join-Path $stateDir 'power_saved.json'
$resultFile = Join-Path $stateDir 'result.txt'
$logFile = Join-Path $stateDir 'log.txt'
$utf8 = New-Object Text.UTF8Encoding($false)

function Write-Log([string]$text) {
	try {
		if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 512KB)) { Remove-Item $logFile }
		Add-Content -Path $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text)
	} catch {}
}

function Write-Result([bool]$ok, [string[]]$lines) {
	$text = (@($(if ($ok) { 'ok' } else { 'error' })) + $lines) -join "`r`n"
	[IO.File]::WriteAllText($resultFile, $text, $utf8)
	Write-Log ("{0}: {1}" -f $Action, ($lines -join ' | '))
}

function Save-Json([string]$path, $obj) {
	$tmp = "$path.tmp"
	[IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $obj -Depth 5), $utf8)
	Move-Item -Path $tmp -Destination $path -Force
}

# \\.\DISPLAY2 -> "screen 2"
function Get-ScreenLabel([string]$gdiName) {
	if ($gdiName -match 'DISPLAY(\d+)$') { return "screen $($Matches[1])" }
	return 'screen'
}

# ---------------------------------------------------------------------------------------------------------------------
# display: resolution through ChangeDisplaySettingsEx, scale through DisplayConfigSetDeviceInfo with the
# (undocumented, but what Windows Settings itself uses) DPI scale info types -3 (get) and -4 (set).
# The scale is set relative to the screen's recommended scale, in Windows' fixed steps of 100, 125, 150, ... percent.
# ---------------------------------------------------------------------------------------------------------------------
function Initialize-DisplayApi {
	if ('NatroWinSetup.Display' -as [type]) { return }
	Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace NatroWinSetup {
	public class ScaleInfo {
		public string GdiName; public uint AdapterLow; public int AdapterHigh; public uint SourceId;
		public int Current; public int Recommended; public int Min; public int Max;
	}

	public static class Display {
		[StructLayout(LayoutKind.Sequential)] public struct LUID { public uint Low; public int High; }
		[StructLayout(LayoutKind.Sequential)] struct PATH_SOURCE { public LUID adapterId; public uint id; public uint modeInfoIdx; public uint statusFlags; }
		[StructLayout(LayoutKind.Sequential)] struct PATH_TARGET {
			public LUID adapterId; public uint id; public uint modeInfoIdx; public uint outputTechnology; public uint rotation; public uint scaling;
			public uint refreshNum; public uint refreshDen; public uint scanLineOrdering; public int targetAvailable; public uint statusFlags;
		}
		[StructLayout(LayoutKind.Sequential)] struct PATH_INFO { public PATH_SOURCE source; public PATH_TARGET target; public uint flags; }
		[StructLayout(LayoutKind.Sequential)] struct HEADER { public int type; public uint size; public LUID adapterId; public uint id; }
		[StructLayout(LayoutKind.Sequential)] struct DPI_GET { public HEADER header; public int minRel; public int curRel; public int maxRel; }
		[StructLayout(LayoutKind.Sequential)] struct DPI_SET { public HEADER header; public int scaleRel; }
		[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct SOURCE_NAME {
			public HEADER header; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string gdiName;
		}
		[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct DEVMODE {
			[MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
			public short dmSpecVersion; public short dmDriverVersion; public short dmSize; public short dmDriverExtra;
			public int dmFields; public int dmPositionX; public int dmPositionY; public int dmDisplayOrientation; public int dmDisplayFixedOutput;
			public short dmColor; public short dmDuplex; public short dmYResolution; public short dmTTOption; public short dmCollate;
			[MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
			public short dmLogPixels; public int dmBitsPerPel; public int dmPelsWidth; public int dmPelsHeight; public int dmDisplayFlags; public int dmDisplayFrequency;
			public int dmICMMethod; public int dmICMIntent; public int dmMediaType; public int dmDitherType; public int dmReserved1; public int dmReserved2;
			public int dmPanningWidth; public int dmPanningHeight;
		}

		const uint QDC_ONLY_ACTIVE_PATHS = 2;
		const int GET_SOURCE_NAME = 1, GET_DPI_SCALE = -3, SET_DPI_SCALE = -4;
		const int ENUM_CURRENT_SETTINGS = -1;
		const int DM_BITSPERPEL = 0x40000, DM_PELSWIDTH = 0x80000, DM_PELSHEIGHT = 0x100000, DM_DISPLAYFREQUENCY = 0x400000;
		const uint CDS_UPDATEREGISTRY = 1, CDS_TEST = 2;

		[DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint flags, out uint numPaths, out uint numModes);
		[DllImport("user32.dll")] static extern int QueryDisplayConfig(uint flags, ref uint numPaths, [Out] PATH_INFO[] paths, ref uint numModes, IntPtr modes, IntPtr topology);
		[DllImport("user32.dll", EntryPoint = "DisplayConfigGetDeviceInfo")] static extern int GetDpi(ref DPI_GET packet);
		[DllImport("user32.dll", EntryPoint = "DisplayConfigGetDeviceInfo")] static extern int GetName(ref SOURCE_NAME packet);
		[DllImport("user32.dll", EntryPoint = "DisplayConfigSetDeviceInfo")] static extern int SetDpi(ref DPI_SET packet);
		[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string device, int mode, ref DEVMODE dm);
		[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsExW(string device, ref DEVMODE dm, IntPtr hwnd, uint flags, IntPtr param);

		public static readonly int[] Steps = { 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500 };

		static PATH_INFO[] ActivePaths() {
			for (int tries = 0; tries < 5; tries++) {
				uint np, nm;
				int err = GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, out np, out nm);
				if (err != 0) throw new Exception("GetDisplayConfigBufferSizes failed: " + err);
				PATH_INFO[] paths = new PATH_INFO[np];
				IntPtr modes = Marshal.AllocHGlobal((int)Math.Max(1, nm) * 64);
				try {
					err = QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, ref np, paths, ref nm, modes, IntPtr.Zero);
				} finally { Marshal.FreeHGlobal(modes); }
				if (err == 122) continue; // the setup changed between the two calls
				if (err != 0) throw new Exception("QueryDisplayConfig failed: " + err);
				Array.Resize(ref paths, (int)np);
				return paths;
			}
			throw new Exception("QueryDisplayConfig kept changing");
		}

		static HEADER Header(int type, int size, LUID adapter, uint id) {
			HEADER h = new HEADER(); h.type = type; h.size = (uint)size; h.adapterId = adapter; h.id = id; return h;
		}

		static int StepOrDefault(int index) { return (index >= 0 && index < Steps.Length) ? Steps[index] : 0; }

		// one entry per active screen (screens that mirror each other share a source and count once)
		public static List<ScaleInfo> GetScales() {
			List<ScaleInfo> list = new List<ScaleInfo>();
			HashSet<string> seen = new HashSet<string>();
			foreach (PATH_INFO p in ActivePaths()) {
				string key = p.source.adapterId.Low + ":" + p.source.adapterId.High + ":" + p.source.id;
				if (!seen.Add(key)) continue;
				SOURCE_NAME name = new SOURCE_NAME();
				name.header = Header(GET_SOURCE_NAME, Marshal.SizeOf(typeof(SOURCE_NAME)), p.source.adapterId, p.source.id);
				if (GetName(ref name) != 0) continue;
				DPI_GET dpi = new DPI_GET();
				dpi.header = Header(GET_DPI_SCALE, Marshal.SizeOf(typeof(DPI_GET)), p.source.adapterId, p.source.id);
				if (GetDpi(ref dpi) != 0) continue;
				int rec = -dpi.minRel; // the smallest step is always 100%, so the recommended step sits minRel steps above it
				ScaleInfo s = new ScaleInfo();
				s.GdiName = name.gdiName; s.AdapterLow = p.source.adapterId.Low; s.AdapterHigh = p.source.adapterId.High; s.SourceId = p.source.id;
				s.Recommended = StepOrDefault(rec); s.Current = StepOrDefault(rec + dpi.curRel);
				s.Min = StepOrDefault(rec + dpi.minRel); s.Max = StepOrDefault(rec + dpi.maxRel);
				list.Add(s);
			}
			return list;
		}

		// returns "" when done, else why not
		public static string SetScale(string gdiName, int percent) {
			int target = Array.IndexOf(Steps, percent);
			if (target < 0) return percent + "% is not a Windows scale step";
			foreach (PATH_INFO p in ActivePaths()) {
				SOURCE_NAME name = new SOURCE_NAME();
				name.header = Header(GET_SOURCE_NAME, Marshal.SizeOf(typeof(SOURCE_NAME)), p.source.adapterId, p.source.id);
				if (GetName(ref name) != 0 || !string.Equals(name.gdiName, gdiName, StringComparison.OrdinalIgnoreCase)) continue;
				DPI_GET dpi = new DPI_GET();
				dpi.header = Header(GET_DPI_SCALE, Marshal.SizeOf(typeof(DPI_GET)), p.source.adapterId, p.source.id);
				int err = GetDpi(ref dpi);
				if (err != 0) return "could not read the scale (" + err + ")";
				int rel = target - (-dpi.minRel);
				if (rel < dpi.minRel || rel > dpi.maxRel) return percent + "% is not allowed on this screen";
				if (rel == dpi.curRel) return "";
				DPI_SET set = new DPI_SET();
				set.header = Header(SET_DPI_SCALE, Marshal.SizeOf(typeof(DPI_SET)), p.source.adapterId, p.source.id);
				set.scaleRel = rel;
				err = SetDpi(ref set);
				return (err == 0) ? "" : "Windows refused the scale change (" + err + ")";
			}
			return "screen not found (is it still connected?)";
		}

		static DEVMODE NewDevMode() {
			DEVMODE dm = new DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE)); return dm;
		}

		// width, height, refresh rate, colour bits, orientation; null if the screen is not found
		public static int[] GetMode(string device) {
			DEVMODE dm = NewDevMode();
			if (!EnumDisplaySettingsW(device, ENUM_CURRENT_SETTINGS, ref dm)) return null;
			return new int[] { dm.dmPelsWidth, dm.dmPelsHeight, dm.dmDisplayFrequency, dm.dmBitsPerPel, dm.dmDisplayOrientation };
		}

		// the screen's own mode with this size: the wanted refresh rate if it has it, else the highest one
		static bool FindMode(string device, int width, int height, int frequency, out DEVMODE best) {
			best = NewDevMode();
			bool found = false;
			DEVMODE dm = NewDevMode();
			for (int i = 0; EnumDisplaySettingsW(device, i, ref dm); i++) {
				if (dm.dmPelsWidth == width && dm.dmPelsHeight == height && dm.dmBitsPerPel >= 24) {
					bool better = !found
						|| (dm.dmDisplayFrequency == frequency && best.dmDisplayFrequency != frequency)
						|| (best.dmDisplayFrequency != frequency && dm.dmDisplayFrequency > best.dmDisplayFrequency)
						|| (dm.dmDisplayFrequency == best.dmDisplayFrequency && dm.dmBitsPerPel > best.dmBitsPerPel);
					if (better) { best = dm; found = true; }
				}
				dm = NewDevMode();
			}
			return found;
		}

		public static bool HasMode(string device, int width, int height) {
			DEVMODE dm; return FindMode(device, width, height, 0, out dm);
		}

		// returns "" when done, else why not; frequency 0 = highest
		public static string SetMode(string device, int width, int height, int frequency) {
			DEVMODE dm;
			if (!FindMode(device, width, height, frequency, out dm)) return "this screen has no " + width + "x" + height + " mode";
			dm.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY | DM_BITSPERPEL;
			int r = ChangeDisplaySettingsExW(device, ref dm, IntPtr.Zero, CDS_TEST, IntPtr.Zero);
			if (r != 0) return "Windows says " + width + "x" + height + " does not work on this screen (" + r + ")";
			r = ChangeDisplaySettingsExW(device, ref dm, IntPtr.Zero, CDS_UPDATEREGISTRY, IntPtr.Zero);
			if (r == 1) return "";  // works after a restart; Windows normally does not need one for this
			return (r == 0) ? "" : "Windows refused " + width + "x" + height + " (" + r + ")";
		}
	}
}
'@
}

function Get-PrimaryScreen {
	Add-Type -AssemblyName System.Windows.Forms
	return [System.Windows.Forms.Screen]::PrimaryScreen.DeviceName
}

function Invoke-DisplayOn {
	if (Test-Path $displayFile) {
		Write-Result $true @('Macro-ready display settings are already on.', 'Press the button again to put your own settings back.')
		return
	}
	Initialize-DisplayApi
	$primary = Get-PrimaryScreen
	$mode = [NatroWinSetup.Display]::GetMode($primary)
	$scales = @([NatroWinSetup.Display]::GetScales())
	if (-not $mode) { throw "could not read the settings of the main screen ($primary)" }

	# save first, so whatever happens next can be undone
	$saved = [ordered]@{
		time      = (Get-Date).ToString('s')
		primary   = $primary
		width     = $mode[0]; height = $mode[1]; frequency = $mode[2]
		scales    = @($scales | ForEach-Object { [ordered]@{ screen = $_.GdiName; percent = $_.Current } })
	}
	Save-Json $displayFile $saved

	$done = @(); $problems = @()
	# resolution first: the recommended scale (that the scale is set relative to) depends on it
	if ($mode[4] -ne 0) {
		$problems += "Left the resolution of $(Get-ScreenLabel $primary) alone because it is turned sideways."
	} elseif ($mode[0] -eq 1920 -and $mode[1] -eq 1080) {
		$done += "$(Get-ScreenLabel $primary) was already 1920x1080."
	} else {
		$err = [NatroWinSetup.Display]::SetMode($primary, 1920, 1080, 0)
		if ($err) { $problems += "Resolution of $(Get-ScreenLabel $primary) not changed: $err." }
		else { $done += "$(Get-ScreenLabel $primary): $($mode[0])x$($mode[1]) -> 1920x1080." }
	}
	Start-Sleep -Milliseconds 800
	foreach ($s in @([NatroWinSetup.Display]::GetScales())) {
		if ($s.Current -eq 100) { $done += "$(Get-ScreenLabel $s.GdiName) was already at 100% scale."; continue }
		$err = [NatroWinSetup.Display]::SetScale($s.GdiName, 100)
		if ($err) { $problems += "Scale of $(Get-ScreenLabel $s.GdiName) not changed: $err." }
		else { $done += "$(Get-ScreenLabel $s.GdiName): scale $($s.Current)% -> 100%." }
	}

	$lines = @('Macro-ready display settings are on.') + $done + $problems
	$lines += 'Your old settings are saved. Press the button again to put them back.'
	Write-Result ($problems.Count -eq 0) $lines
}

function Invoke-DisplayOff {
	if (-not (Test-Path $displayFile)) {
		Write-Result $true @('Macro-ready display settings are not on, so there is nothing to put back.')
		return
	}
	Initialize-DisplayApi
	$saved = Get-Content -Raw -Path $displayFile | ConvertFrom-Json
	$done = @(); $problems = @()

	$mode = [NatroWinSetup.Display]::GetMode($saved.primary)
	if (-not $mode) {
		$problems += "$(Get-ScreenLabel $saved.primary) is not connected, so its resolution was not put back."
	} elseif ($mode[0] -eq $saved.width -and $mode[1] -eq $saved.height -and ($mode[2] -eq $saved.frequency -or $saved.frequency -le 1)) {
		$done += "$(Get-ScreenLabel $saved.primary) is already $($saved.width)x$($saved.height)."
	} else {
		$err = [NatroWinSetup.Display]::SetMode($saved.primary, [int]$saved.width, [int]$saved.height, [int]$saved.frequency)
		if ($err) { $problems += "Resolution of $(Get-ScreenLabel $saved.primary) not put back: $err." }
		else { $done += "$(Get-ScreenLabel $saved.primary): back to $($saved.width)x$($saved.height)." }
	}
	Start-Sleep -Milliseconds 800
	$now = @{}
	foreach ($s in @([NatroWinSetup.Display]::GetScales())) { $now[$s.GdiName] = $s.Current }
	foreach ($s in @($saved.scales)) {
		if (-not $now.ContainsKey($s.screen)) { $problems += "$(Get-ScreenLabel $s.screen) is not connected, so its scale was not put back."; continue }
		if ($now[$s.screen] -eq $s.percent) { continue }
		$err = [NatroWinSetup.Display]::SetScale($s.screen, [int]$s.percent)
		if ($err) { $problems += "Scale of $(Get-ScreenLabel $s.screen) not put back: $err." }
		else { $done += "$(Get-ScreenLabel $s.screen): scale back to $($s.percent)%." }
	}

	if ($problems.Count -eq 0) {
		Remove-Item -Path $displayFile -Force
		Write-Result $true (@('Your own display settings are back.') + $done)
	} else {
		# keep the saved settings, so the user can try again once the screen is back
		Write-Result $false (@('Some display settings could not be put back. They stay saved, so press the button again later to retry.') + $done + $problems)
	}
}

# ---------------------------------------------------------------------------------------------------------------------
# power: powercfg on the active power plan, both plugged in (AC) and on battery (DC)
# ---------------------------------------------------------------------------------------------------------------------
$powerSettings = @(
	@{ name = 'Closing the lid';  sub = '4f971e89-eebd-4455-a8de-9e59040e7347'; setting = '5ca83367-6e45-459f-a27b-476b1d01c936' } # 0 = do nothing
	@{ name = 'Sleep after';      sub = '238c9fa8-0aad-41ed-83f4-97be242c8f20'; setting = '29f6c1db-86da-48c5-9fdb-f2b67b1f44da' } # 0 = never
	@{ name = 'Hibernate after';  sub = '238c9fa8-0aad-41ed-83f4-97be242c8f20'; setting = '9d7815a6-7ee4-497e-8888-515a05f02364' } # 0 = never
	@{ name = 'Screen off after'; sub = '7516b95f-f776-4464-8c53-06167f40cc99'; setting = '3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e' } # 0 = never
)

function Invoke-Powercfg([string[]]$arguments) {
	$ErrorActionPreference = 'Continue' # Windows PowerShell turns powercfg's error text into an exception under 'Stop'
	$out = & powercfg.exe @arguments 2>&1 | Out-String
	return @{ code = $LASTEXITCODE; text = $out }
}

function Get-ActiveScheme {
	$r = Invoke-Powercfg @('/getactivescheme')
	if ($r.text -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') { return $Matches[1] }
	throw "could not find the active power plan: $($r.text.Trim())"
}

# the last two hex numbers in powercfg /query are the current plugged-in and battery values (works in every Windows language);
# the exit code is not used, as powercfg does not always return 0. If powercfg shows nothing usable (for example a hidden
# setting), the values come from the registry: the plan's own value if it was changed, else Windows' default for the plan.
function Get-PowerValue([string]$scheme, $s) {
	$r = Invoke-Powercfg @('/query', $scheme, $s.sub, $s.setting)
	$hex = @([regex]::Matches([string]$r.text, '0x([0-9a-fA-F]{8})') | ForEach-Object { [Convert]::ToInt64($_.Groups[1].Value, 16) })
	if ($hex.Count -ge 2) { return @{ ac = $hex[$hex.Count - 2]; dc = $hex[$hex.Count - 1] } }
	$v = Get-PowerValueFromRegistry $scheme $s
	if ($null -eq $v) { Write-Log ("$($s.name): powercfg /query gave (exit $($r.code)): " + ([string]$r.text -replace '\s+', ' ').Trim()) }
	return $v
}

function Get-PowerValueFromRegistry([string]$scheme, $s) {
	$base = 'HKLM:\SYSTEM\CurrentControlSet\Control\Power'
	$ac = $null; $dc = $null
	foreach ($path in @("$base\User\PowerSchemes\$scheme\$($s.sub)\$($s.setting)", "$base\PowerSettings\$($s.sub)\$($s.setting)\DefaultPowerSchemeValues\$scheme")) {
		$k = Get-ItemProperty -Path $path -ErrorAction SilentlyContinue
		if (-not $k) { continue }
		if ($null -eq $ac -and $null -ne $k.ACSettingIndex) { $ac = [long]$k.ACSettingIndex }
		if ($null -eq $dc -and $null -ne $k.DCSettingIndex) { $dc = [long]$k.DCSettingIndex }
	}
	if ($null -eq $ac -or $null -eq $dc) { return $null }
	return @{ ac = $ac; dc = $dc }
}

# returns "" when done, else why not (checked by reading the value back, not by powercfg's exit code)
function Set-PowerValue([string]$scheme, $s, [long]$ac, [long]$dc) {
	$a = Invoke-Powercfg @('/setacvalueindex', $scheme, $s.sub, $s.setting, "$ac")
	$d = Invoke-Powercfg @('/setdcvalueindex', $scheme, $s.sub, $s.setting, "$dc")
	$now = Get-PowerValue $scheme $s
	if ($null -ne $now -and $now.ac -eq $ac -and $now.dc -eq $dc) { return '' }
	$why = (([string]$a.text + ' ' + [string]$d.text) -replace '\s+', ' ').Trim()
	if (-not $why) { $why = 'Windows did not take the new value' }
	return $why
}

function Invoke-LidOn {
	if (Test-Path $powerFile) {
		Write-Result $true @('Keep awake with lid closed is already on.', 'Press the button again to put your own power settings back.')
		return
	}
	$scheme = Get-ActiveScheme
	$saved = [ordered]@{ time = (Get-Date).ToString('s'); scheme = $scheme; settings = @() }
	foreach ($s in $powerSettings) {
		$v = Get-PowerValue $scheme $s
		if ($null -ne $v) { $saved.settings += [ordered]@{ sub = $s.sub; setting = $s.setting; name = $s.name; ac = $v.ac; dc = $v.dc } }
	}
	if (-not ($saved.settings | Where-Object { $_.setting -eq $powerSettings[0].setting })) {
		Write-Result $false @('Could not read the lid setting of this PC, so nothing was changed.', 'Details are in settings/winsetup/log.txt, please send that file.')
		return
	}
	Save-Json $powerFile $saved

	$done = @(); $problems = @()
	foreach ($s in $saved.settings) {
		$err = Set-PowerValue $scheme $s 0 0
		if ($err) { $problems += "$($s.name): $err" } else { $done += $s.name }
	}
	[void](Invoke-Powercfg @('/setactive', $scheme))

	if ($problems.Count -eq 0) {
		Write-Result $true @(
			'Keep awake with lid closed is on.',
			'Closing the lid now does nothing, and sleep, hibernate and turning the screen off are set to never (plugged in and on battery).',
			'With the HDMI dummy plug in, you can close the lid and Natro keeps running on the dummy screen.',
			'Keep the laptop plugged in and somewhere it can cool down. Press the button again to put your own power settings back.')
	} else {
		# put back what did change, so a half-done state is never left behind
		foreach ($s in $saved.settings) { [void](Set-PowerValue $scheme $s $s.ac $s.dc) }
		[void](Invoke-Powercfg @('/setactive', $scheme))
		Remove-Item -Path $powerFile -Force
		Write-Result $false (@('Could not change the power settings, so nothing was changed. Try running Natro as administrator.') + $problems)
	}
}

function Invoke-LidOff {
	if (-not (Test-Path $powerFile)) {
		Write-Result $true @('Keep awake with lid closed is not on, so there is nothing to put back.')
		return
	}
	$saved = Get-Content -Raw -Path $powerFile | ConvertFrom-Json
	$problems = @()
	foreach ($s in @($saved.settings)) {
		$err = Set-PowerValue $saved.scheme $s ([long]$s.ac) ([long]$s.dc)
		if ($err) { $problems += "$($s.name): $err" }
	}
	[void](Invoke-Powercfg @('/setactive', (Get-ActiveScheme)))
	if ($problems.Count -eq 0) {
		Remove-Item -Path $powerFile -Force
		Write-Result $true @('Your own power settings are back: closing the lid, sleep, hibernate and screen off work like before.')
	} else {
		Write-Result $false (@('Some power settings could not be put back. They stay saved, so press the button again to retry.') + $problems)
	}
}

try {
	switch ($Action) {
		'display-on' { Invoke-DisplayOn }
		'display-off' { Invoke-DisplayOff }
		'lid-on' { Invoke-LidOn }
		'lid-off' { Invoke-LidOff }
	}
} catch {
	Write-Result $false @("Something went wrong: $($_.Exception.Message)")
}
