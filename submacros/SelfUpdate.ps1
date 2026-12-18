# Updates this Natro Macro build to a newer commit of its GitHub branch.
#
# Started by natro_macro.ahk (Misc > Check for Updates, or the check on start-up) right before it closes.
# Waits for Natro to close, downloads the commit as a .zip, copies the new program files over this
# folder and leaves the settings folder alone, so all settings stay as they are. A copy of the settings
# is kept in settings_before_update just in case. Afterwards Natro is started again.

param(
	[Parameter(Mandatory = $true)][string]$Repo,
	[Parameter(Mandatory = $true)][string]$Sha,
	[Parameter(Mandatory = $true)][string]$Dir,
	[int]$WaitPid = 0
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Host.UI.RawUI.WindowTitle = 'Natro Macro Update'
$logFile = Join-Path $Dir 'settings\update_log.txt'

function Say([string]$text, [string]$color = 'Cyan') {
	Write-Host $text -ForegroundColor $color
	try { Add-Content -Path $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text) } catch {}
}

$work = Join-Path $env:TEMP ('natro_update_' + $Sha.Substring(0, 7))
try {
	if ($WaitPid) {
		Say 'Waiting for Natro Macro to close...'
		try { Wait-Process -Id $WaitPid -Timeout 60 } catch {}
	}
	# give the submacros (Status, StatMonitor, helpers) time to close so their files are not in use
	$ahk = Get-Process -Name 'AutoHotkey64', 'AutoHotkey32' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($Dir, [StringComparison]::OrdinalIgnoreCase) }
	if ($ahk) { $ahk | Wait-Process -Timeout 20 -ErrorAction SilentlyContinue }
	Start-Sleep -Seconds 2

	if (Test-Path $work) { Remove-Item $work -Recurse -Force }
	New-Item -ItemType Directory -Path $work | Out-Null
	$zip = Join-Path $work 'update.zip'
	Say "Downloading $Repo ($($Sha.Substring(0, 7)))..."
	(New-Object Net.WebClient).DownloadFile("https://github.com/$Repo/archive/$Sha.zip", $zip)

	Say 'Extracting...'
	Expand-Archive -Path $zip -DestinationPath (Join-Path $work 'new') -Force
	$new = Get-ChildItem (Join-Path $work 'new') -Directory | Select-Object -First 1
	if (-not $new -or -not (Test-Path (Join-Path $new.FullName 'submacros\natro_macro.ahk'))) { throw 'The download does not look like a Natro Macro build.' }

	Say 'Backing up settings to settings_before_update...'
	$backup = Join-Path $Dir 'settings_before_update'
	if (Test-Path $backup) { Remove-Item $backup -Recurse -Force }
	Copy-Item (Join-Path $Dir 'settings') $backup -Recurse

	Say 'Copying new files (settings are kept)...'
	# /E copies all subfolders, /XD settings leaves the settings folder untouched, /R and /W retry files still in use
	robocopy $new.FullName $Dir /E /XD settings /R:10 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
	if ($LASTEXITCODE -ge 8) { throw "Copying files failed (robocopy code $LASTEXITCODE)." }

	Set-Content -Path (Join-Path $Dir 'settings\build_sha.txt') -Value $Sha -NoNewline -Encoding ASCII
	Say 'Update complete! Starting Natro Macro...' 'Green'
	Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
	Start-Process -FilePath (Join-Path $Dir 'START.bat') -WorkingDirectory $Dir
	Start-Sleep -Seconds 2
}
catch {
	Say "Update failed: $($_.Exception.Message)" 'Red'
	Say 'Your settings were not changed. You can start Natro again with START.bat.' 'Yellow'
	Read-Host 'Press Enter to close'
}
