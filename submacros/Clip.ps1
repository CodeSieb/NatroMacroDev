# Records a clip of the Roblox window for the ?clip / /clip Discord command.
#
# Started by Status.ahk. Uses ffmpeg (downloaded once to %LOCALAPPDATA%\NatroMacro\ffmpeg on first use) to record
# the part of the screen with the Roblox window, keeps the file under Discord's 10 MiB upload limit, and then hands it back to Status.ahk
# through settings\slash_queue as an "upload <file>" command, so the clip is posted as a reply to the request.

param(
	[int]$Seconds = 30,
	[string]$ReplyId = '',
	[string]$UserId = '',
	[Parameter(Mandatory = $true)][string]$Dir
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$queueDir = Join-Path $Dir 'settings\slash_queue'
$clipDir = Join-Path $Dir 'settings\clips'
$maxBytes = 10MB - 256KB

function Write-QueueItem([string]$text) {
	if (-not (Test-Path $queueDir)) { New-Item -ItemType Directory -Path $queueDir | Out-Null }
	$item = @{ content = $text; id = $ReplyId; user_id = $UserId; notBefore = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }
	$name = '{0}_{1}' -f [DateTime]::UtcNow.ToString('yyyyMMddHHmmssfff'), ([guid]::NewGuid().ToString('N').Substring(0, 8))
	$tmp = Join-Path $queueDir "$name.tmp"
	[IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $item -Compress), (New-Object Text.UTF8Encoding($false)))
	Move-Item -Path $tmp -Destination (Join-Path $queueDir "$name.json")
}

# messages are put into a Discord embed by Status.ahk, so leave out characters that would break its JSON
function Clean([string]$text) { return ($text -replace '["\\`\r\n]', ' ').Trim() }

function Get-Ffmpeg {
	$found = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
	if ($found) { return $found.Source }
	$ffDir = Join-Path $env:LOCALAPPDATA 'NatroMacro\ffmpeg'
	$exe = Join-Path $ffDir 'ffmpeg.exe'
	if (Test-Path $exe) { return $exe }

	Write-QueueItem 'clipinfo Downloading the video recorder (ffmpeg, about 100 MB). This only happens for the first clip, so this one takes a bit longer.'
	$work = Join-Path $env:TEMP 'natro_ffmpeg'
	if (Test-Path $work) { Remove-Item $work -Recurse -Force }
	New-Item -ItemType Directory -Path $work | Out-Null
	$zip = Join-Path $work 'ffmpeg.zip'
	$urls = @('https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
		'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip')
	$ok = $false
	foreach ($url in $urls) {
		try { (New-Object Net.WebClient).DownloadFile($url, $zip); $ok = $true; break } catch {}
	}
	if (-not $ok) { throw 'Could not download ffmpeg.' }
	Expand-Archive -Path $zip -DestinationPath (Join-Path $work 'x') -Force
	$src = Get-ChildItem (Join-Path $work 'x') -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1
	if (-not $src) { throw 'The ffmpeg download did not contain ffmpeg.exe.' }
	New-Item -ItemType Directory -Path $ffDir -Force | Out-Null
	Copy-Item $src.FullName $exe
	Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
	return $exe
}

# Roblox draws with DirectX, so recording its window directly (gdigrab title=Roblox) gives a blank white video.
# Instead the part of the screen where the Roblox window is gets recorded, the same way Natro takes screenshots.
$winApi = @'
using System;
using System.Runtime.InteropServices;
public static class NatroClipWin {
	[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
	[StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
	[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
	[DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
	[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
	[DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
	[DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
	[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
}
'@

# screen area (physical pixels) of the Roblox window's game area
function Get-RobloxArea {
	if (-not ('NatroClipWin' -as [type])) { Add-Type -TypeDefinition $winApi }
	[void][NatroClipWin]::SetProcessDPIAware()
	$hwnd = [IntPtr]::Zero
	$p = Get-Process -Name 'RobloxPlayerBeta', 'Windows10Universal' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
	if ($p) { $hwnd = $p.MainWindowHandle }
	if ($hwnd -eq [IntPtr]::Zero) { $hwnd = [NatroClipWin]::FindWindow($null, 'Roblox') }
	if ($hwnd -eq [IntPtr]::Zero -or -not [NatroClipWin]::IsWindow($hwnd)) { throw 'Roblox is not open.' }
	if ([NatroClipWin]::IsIconic($hwnd)) { throw 'Roblox is minimized. Restore the window and try again.' }
	$r = New-Object NatroClipWin+RECT
	[void][NatroClipWin]::GetClientRect($hwnd, [ref]$r)
	$pt = New-Object NatroClipWin+POINT
	[void][NatroClipWin]::ClientToScreen($hwnd, [ref]$pt)
	$x = $pt.X; $y = $pt.Y; $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
	# keep the area on the screen(s), gdigrab fails on areas outside the desktop
	Add-Type -AssemblyName System.Windows.Forms
	$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
	$x2 = [Math]::Min($x + $w, $vs.Right); $y2 = [Math]::Min($y + $h, $vs.Bottom)
	$x = [Math]::Max($x, $vs.Left); $y = [Math]::Max($y, $vs.Top)
	$w = ($x2 - $x) - (($x2 - $x) % 2); $h = ($y2 - $y) - (($y2 - $y) % 2)
	if ($w -lt 100 -or $h -lt 100) { throw 'The Roblox window is too small or off the screen.' }
	return @{ X = $x; Y = $y; W = $w; H = $h }
}

function Invoke-Ffmpeg([string]$ffmpeg, [string[]]$arguments) {
	$p = Start-Process -FilePath $ffmpeg -ArgumentList $arguments -NoNewWindow -Wait -PassThru -RedirectStandardError (Join-Path $clipDir 'ffmpeg_log.txt')
	return $p.ExitCode
}

try {
	$Seconds = [Math]::Max(5, [Math]::Min(120, $Seconds))
	$ffmpeg = Get-Ffmpeg

	if (-not (Test-Path $clipDir)) { New-Item -ItemType Directory -Path $clipDir | Out-Null }
	Get-ChildItem $clipDir -Filter '*.mp4' | Remove-Item -Force -ErrorAction SilentlyContinue # keep only the newest clip
	$stamp = Get-Date -Format 'yyyyMMdd_HHmmss'
	$out = Join-Path $clipDir "clip_$stamp.mp4"

	# bitrate that fits the length into the upload limit (with some room), capped for short clips
	$kbps = [int][Math]::Min(2500, [Math]::Floor(($maxBytes * 8 / 1000) * 0.9 / $Seconds))
	$video = 'scale=1280:720:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p'
	$area = Get-RobloxArea
	$code = Invoke-Ffmpeg $ffmpeg @('-hide_banner', '-loglevel', 'error', '-y', '-f', 'gdigrab', '-draw_mouse', '0', '-framerate', '20',
		'-offset_x', "$($area.X)", '-offset_y', "$($area.Y)", '-video_size', "$($area.W)x$($area.H)",
		'-t', "$Seconds", '-i', 'desktop', '-vf', $video, '-c:v', 'libx264', '-preset', 'veryfast',
		'-b:v', "${kbps}k", '-maxrate', "${kbps}k", '-bufsize', "$($kbps * 2)k", '-movflags', '+faststart', '-an', "`"$out`"")
	if ($code -ne 0 -or -not (Test-Path $out)) {
		throw 'Could not record the Roblox window. Make sure Roblox is open and not minimized.'
	}

	# still too big (very busy footage): shrink it once more at a lower bitrate
	if ((Get-Item $out).Length -gt $maxBytes) {
		$small = Join-Path $clipDir "clip_${stamp}_small.mp4"
		$kbps = [int]($kbps * 0.6)
		$code = Invoke-Ffmpeg $ffmpeg @('-hide_banner', '-loglevel', 'error', '-y', '-i', "`"$out`"", '-vf', 'scale=-2:540', '-c:v', 'libx264', '-preset', 'veryfast',
			'-b:v', "${kbps}k", '-maxrate', "${kbps}k", '-bufsize', "$($kbps * 2)k", '-movflags', '+faststart', '-an', "`"$small`"")
		Remove-Item $out -Force -ErrorAction SilentlyContinue
		if ($code -ne 0 -or -not (Test-Path $small) -or (Get-Item $small).Length -gt $maxBytes) {
			throw 'The clip is too big for Discord. Try a shorter clip.'
		}
		$out = $small
	}

	Write-QueueItem "upload $out"
}
catch {
	Write-QueueItem ('clipfailed ' + (Clean $_.Exception.Message))
}
