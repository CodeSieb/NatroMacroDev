# Updates this Natro Macro build to a newer commit of its GitHub branch, as safely as possible.
#
# Started by natro_macro.ahk (Misc > Check for Updates, the check on start-up or the web dashboard) right before it closes.
#  1. Waits for Natro to close. Only one update can run at a time.
#  2. Downloads the commit as a .zip (with retries) and checks it: it must be the commit that was asked for, contain
#     the files Natro needs, and every Natro script in it must pass AutoHotkey's own syntax check (/validate).
#     Nothing in the Natro folder is touched until all of this has passed.
#  3. Keeps a full copy of the current program files in update_backup\previous and of the settings in
#     settings_before_update. The settings folder itself is never changed by an update.
#  4. Copies the new files in. If that fails, the previous version is put back straight away.
#  5. Starts the new version and waits until it confirms that it started (it deletes settings\update_verify.txt).
#     If it doesn't, the previous version is put back and started instead, and that version isn't offered again
#     automatically.
# If the PC crashes or loses power while files are being copied, START.bat runs the copy of this script in
# update_backup with -Recover on the next start, which puts the previous version back.
#
# Other modes: -Rollback goes back to the version in update_backup\previous (Misc > Check for Updates menu),
# -Recover undoes an interrupted update (START.bat).

param(
	[string]$Repo = '',
	[string]$Sha = '',
	[Parameter(Mandatory = $true)][string]$Dir,
	[int]$WaitPid = 0,
	[switch]$Rollback,
	[switch]$Recover
)

$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}
try { $Host.UI.RawUI.WindowTitle = 'Natro Macro Update' } catch {}
$Dir = [IO.Path]::GetFullPath($Dir).TrimEnd('\')
$settings = Join-Path $Dir 'settings'
$backupRoot = Join-Path $Dir 'update_backup'
$previous = Join-Path $backupRoot 'previous'
$logFile = Join-Path $settings 'update_log.txt'
$stateFile = Join-Path $settings 'update_inprogress.txt'
$verifyFile = Join-Path $settings 'update_verify.txt'
$resultFile = Join-Path $settings 'update_result.txt'
$failedFile = Join-Path $settings 'update_failed_sha.txt'
$shaFile = Join-Path $settings 'build_sha.txt'
# folders an update never copies over, deletes or backs up
$keepDirs = @('settings', 'update_backup', 'settings_before_update')
$startTimeout = 180

function Say([string]$text, [string]$color = 'Cyan') {
	Write-Host $text -ForegroundColor $color
	try { Add-Content -Path $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text) } catch {}
}

function Write-Small([string]$path, [string]$text) {
	[IO.File]::WriteAllText($path, $text, [Text.Encoding]::ASCII)
}

function Read-Small([string]$path) {
	if (Test-Path -LiteralPath $path) { return ([IO.File]::ReadAllText($path)).Trim() }
	return ''
}

# AutoHotkey processes started from this Natro folder (Natro, Status, StatMonitor, Heartbeat, background, timers)
function Get-NatroProcesses {
	Get-Process -Name 'AutoHotkey32', 'AutoHotkey64', 'AutoHotkey' -ErrorAction SilentlyContinue |
		Where-Object { try { $_.Path -and $_.Path.StartsWith($Dir + '\', [StringComparison]::OrdinalIgnoreCase) } catch { $false } }
}

function Stop-Natro([int]$graceSeconds) {
	$procs = @(Get-NatroProcesses)
	if ($procs.Count -eq 0) { return }
	if ($graceSeconds -gt 0) {
		try { $procs | Wait-Process -Timeout $graceSeconds -ErrorAction SilentlyContinue } catch {}
		$procs = @(Get-NatroProcesses)
	}
	if ($procs.Count) {
		Say "Closing $($procs.Count) Natro script(s) that are still running..."
		$procs | ForEach-Object { try { $_.Kill() } catch {} }
		Start-Sleep -Seconds 2
	}
}

function Invoke-Robocopy([string]$from, [string]$to, [string[]]$extra) {
	# /R and /W retry files that are briefly in use, /XD keeps the settings and backup folders out of it
	$rcArgs = @($from, $to) + $extra + @('/XD') + $keepDirs + @('/R:10', '/W:2', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
	& robocopy @rcArgs | Out-Null
	return $LASTEXITCODE
}

function Start-Natro {
	Start-Process -FilePath (Join-Path $Dir 'START.bat') -WorkingDirectory $Dir
}

# put the files from update_backup\previous back; /MIR also removes files the failed version added
function Restore-Previous {
	if (-not (Test-Path -LiteralPath (Join-Path $previous 'submacros\natro_macro.ahk'))) { throw 'There is no backup of the previous version.' }
	Stop-Natro 0
	$code = Invoke-Robocopy $previous $Dir @('/MIR')
	if ($code -ge 8) {
		Start-Sleep -Seconds 5
		$code = Invoke-Robocopy $previous $Dir @('/MIR')
		if ($code -ge 8) { throw "Putting the previous version back failed (robocopy code $code). Your settings are safe; copy the files from update_backup\previous into the Natro folder by hand." }
	}
	$prevSha = Read-Small (Join-Path $backupRoot 'previous_sha.txt')
	if ($prevSha) { Write-Small $shaFile $prevSha }
}

# AutoHotkey's own syntax check, so a build with a syntax error never replaces a working one
function Test-Scripts([string]$root) {
	$ahk = Join-Path $root 'submacros\AutoHotkey32.exe'
	foreach ($name in 'natro_macro.ahk', 'Status.ahk', 'StatMonitor.ahk', 'Heartbeat.ahk', 'background.ahk', 'PlanterTimers.ahk') {
		$script = Join-Path $root "submacros\$name"
		if (-not (Test-Path -LiteralPath $script)) { continue }
		$psi = [Diagnostics.ProcessStartInfo]::new($ahk, "/ErrorStdOut=UTF-8 /validate `"$script`"")
		$psi.UseShellExecute = $false
		$psi.RedirectStandardError = $true
		$psi.RedirectStandardOutput = $true
		$psi.CreateNoWindow = $true
		$psi.WorkingDirectory = Join-Path $root 'submacros'
		$p = [Diagnostics.Process]::Start($psi)
		$errTask = $p.StandardError.ReadToEndAsync()
		$outTask = $p.StandardOutput.ReadToEndAsync()
		if (-not $p.WaitForExit(60000)) {
			try { $p.Kill() } catch {}
			throw "The syntax check of $name did not finish."
		}
		if ($p.ExitCode -ne 0) {
			$msg = (($errTask.Result + ' ' + $outTask.Result) -replace '\s+', ' ').Trim()
			if ($msg.Length -gt 300) { $msg = $msg.Substring(0, 300) + '...' }
			throw "The new version has an error in $name. $msg"
		}
	}
}

function Get-FolderSize([string]$path) {
	$sum = [long]0
	foreach ($f in Get-ChildItem -LiteralPath $path -Recurse -File -Force -ErrorAction SilentlyContinue) {
		$rel = $f.FullName.Substring($path.Length + 1)
		$skip = $false
		foreach ($k in $keepDirs) { if ($rel.StartsWith($k + '\', [StringComparison]::OrdinalIgnoreCase)) { $skip = $true; break } }
		if (-not $skip) { $sum += $f.Length }
	}
	return $sum
}

function Fail-Exit([string]$text) {
	Say $text 'Red'
	try { Write-Small $resultFile $text } catch {}
	Read-Host 'Press Enter to close'
	exit 1
}

if (-not (Test-Path -LiteralPath $settings)) { New-Item -ItemType Directory -Path $settings | Out-Null }

# only one update at a time (for example the dashboard button pressed twice)
$mutex = [Threading.Mutex]::new($false, 'Local\NatroMacroSelfUpdate')
$owned = $false
# an abandoned mutex (an earlier update that was killed) still counts as free
try { $owned = $mutex.WaitOne(0) } catch { $owned = $true }
if (-not $owned) { Write-Host 'Another Natro update is already running.' -ForegroundColor Yellow; Start-Sleep -Seconds 5; exit 1 }

# ---------- -Recover: started by START.bat when an update was interrupted while copying files ----------
if ($Recover) {
	$state = Read-Small $stateFile
	try {
		Say 'An update was interrupted while copying files. Putting the previous version back...' 'Yellow'
		Restore-Previous
		$failed = ($state -split '\s+')[1]
		if ($failed) { Write-Small $failedFile $failed }
		Remove-Item -LiteralPath $stateFile, $verifyFile -Force -ErrorAction SilentlyContinue
		Write-Small $resultFile 'The last update was interrupted, so Natro went back to the version you had before. Your settings were not changed.'
		Say 'The previous version is back. Starting Natro Macro...' 'Green'
		Start-Natro
		Start-Sleep -Seconds 2
		exit 0
	}
	catch {
		Fail-Exit "Undoing the interrupted update failed: $($_.Exception.Message)"
	}
}

# ---------- -Rollback: go back to the previous version on request ----------
if ($Rollback) {
	try {
		if ($WaitPid) { Say 'Waiting for Natro Macro to close...'; try { Wait-Process -Id $WaitPid -Timeout 60 } catch {} }
		Stop-Natro 20
		$current = Read-Small $shaFile
		Say 'Going back to the previous version (your settings are kept)...'
		Restore-Previous
		if ($current) { Write-Small $failedFile $current }
		Write-Small $resultFile 'Natro went back to the previous version. Your settings were not changed.'
		Say 'Done! Starting Natro Macro...' 'Green'
		Start-Natro
		Start-Sleep -Seconds 2
		exit 0
	}
	catch {
		Fail-Exit "Going back failed: $($_.Exception.Message)"
	}
}

# ---------- normal update ----------
if ($Repo -notmatch '^[\w.\-]+/[\w.\-]+$' -or $Sha -notmatch '^[0-9a-fA-F]{40}$') { Fail-Exit 'Update failed: missing or invalid -Repo / -Sha.' }
$work = Join-Path $env:TEMP ('natro_update_' + $Sha.Substring(0, 7))
$swapped = $false
try {
	if ($WaitPid) {
		Say 'Waiting for Natro Macro to close...'
		try { Wait-Process -Id $WaitPid -Timeout 60 } catch {}
	}

	# download and check everything before the Natro folder is touched
	if (Test-Path $work) { Remove-Item $work -Recurse -Force }
	New-Item -ItemType Directory -Path $work | Out-Null
	$zip = Join-Path $work 'update.zip'
	$url = "https://github.com/$Repo/archive/$Sha.zip"
	for ($try = 1; ; $try++) {
		Say "Downloading $Repo ($($Sha.Substring(0, 7)))$(if ($try -gt 1) { ", try $try" })..."
		try {
			$wc = [Net.WebClient]::new()
			$wc.Headers['User-Agent'] = 'NatroMacroUpdater'
			$wc.DownloadFile($url, $zip)
			$wc.Dispose()
			Say 'Checking the download...'
			if (Test-Path (Join-Path $work 'new')) { Remove-Item (Join-Path $work 'new') -Recurse -Force }
			Expand-Archive -Path $zip -DestinationPath (Join-Path $work 'new') -Force
			break
		}
		catch {
			if ($try -ge 3) { throw "Downloading failed: $($_.Exception.Message)" }
			Say "Download problem: $($_.Exception.Message) Trying again..." 'Yellow'
			Start-Sleep -Seconds (5 * $try)
		}
	}
	$new = @(Get-ChildItem (Join-Path $work 'new') -Directory)
	if ($new.Count -ne 1) { throw 'The download does not look like a Natro Macro build.' }
	$new = $new[0].FullName
	# GitHub names the folder in the zip <repo>-<full commit id>
	if (-not $new.EndsWith('-' + $Sha, [StringComparison]::OrdinalIgnoreCase)) { throw 'The download is not the version that was asked for.' }
	foreach ($f in 'START.bat', 'submacros\natro_macro.ahk', 'submacros\Status.ahk', 'submacros\AutoHotkey32.exe', 'submacros\SelfUpdate.ps1', 'lib', 'nm_image_assets') {
		if (-not (Test-Path -LiteralPath (Join-Path $new $f))) { throw "The download is incomplete ($f is missing)." }
	}
	if (@(Get-ChildItem -LiteralPath $new -Recurse -File).Count -lt 100) { throw 'The download is incomplete (too few files).' }
	Say 'Checking the new scripts for errors...'
	Test-Scripts $new

	# enough room for the backup and the new files?
	$need = (Get-FolderSize $Dir) + (Get-FolderSize $new) + 50MB
	$free = ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($Dir))).AvailableFreeSpace
	if ($free -lt $need) { throw "Not enough free disk space ($([math]::Round($free / 1MB)) MB free, about $([math]::Round($need / 1MB)) MB needed)." }

	# Natro and its helper scripts must be closed before files are replaced
	Stop-Natro 20

	Say 'Backing up the current version to update_backup\previous...'
	if (-not (Test-Path -LiteralPath $backupRoot)) { New-Item -ItemType Directory -Path $backupRoot | Out-Null }
	$code = Invoke-Robocopy $Dir $previous @('/MIR')
	if ($code -ge 8) { throw "Backing up the current version failed (robocopy code $code)." }
	Write-Small (Join-Path $backupRoot 'previous_sha.txt') (Read-Small $shaFile)
	# the copy of this script that START.bat uses to undo an interrupted update
	Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $backupRoot 'SelfUpdate.ps1') -Force

	Say 'Backing up settings to settings_before_update...'
	& robocopy $settings (Join-Path $Dir 'settings_before_update') /MIR /R:3 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
	if ($LASTEXITCODE -ge 8) { throw "Backing up the settings failed (robocopy code $LASTEXITCODE)." }

	Say 'Copying new files (settings are kept)...'
	# while this file exists, START.bat puts the previous version back instead of starting a half-copied one
	Write-Small $stateFile "copying $Sha"
	$swapped = $true
	$code = Invoke-Robocopy $new $Dir @('/E')
	if ($code -ge 8) { throw "Copying the new files failed (robocopy code $code)." }
	Write-Small $shaFile $Sha
	Remove-Item -LiteralPath $stateFile -Force

	# start the new version and wait for it to confirm that it started
	Write-Small $verifyFile $Sha
	Say "Starting the new version (waiting up to $startTimeout seconds for it to finish loading)..."
	Start-Natro
	$started = $false
	$deadline = (Get-Date).AddSeconds($startTimeout)
	$noProcessSince = $null
	while ((Get-Date) -lt $deadline) {
		Start-Sleep -Seconds 2
		if (-not (Test-Path -LiteralPath $verifyFile)) { $started = $true; break }
		# Natro closed (or never started) without confirming
		if (@(Get-NatroProcesses).Count -eq 0) {
			if (-not $noProcessSince) { $noProcessSince = Get-Date }
			elseif (((Get-Date) - $noProcessSince).TotalSeconds -ge 20) { break }
		}
		else { $noProcessSince = $null }
	}
	if (-not $started) { throw 'The new version did not start.' }

	Remove-Item -LiteralPath $failedFile -Force -ErrorAction SilentlyContinue
	Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
	Say 'Update complete! The new version is running.' 'Green'
	Start-Sleep -Seconds 3
}
catch {
	$reason = $_.Exception.Message
	Say "Update failed: $reason" 'Red'
	Remove-Item -LiteralPath $verifyFile -Force -ErrorAction SilentlyContinue
	if ($swapped) {
		try {
			Say 'Putting the previous version back...' 'Yellow'
			Restore-Previous
			Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
			Write-Small $failedFile $Sha
			Write-Small $resultFile "Update $($Sha.Substring(0, 7)) failed ($reason), so Natro went back to the version you had before. Your settings were not changed."
			Say 'The previous version is back. Starting it...' 'Green'
			Start-Natro
		}
		catch {
			Say $_.Exception.Message 'Red'
			Read-Host 'Press Enter to close'
		}
	}
	else {
		Write-Small $failedFile $Sha
		Write-Small $resultFile "Update $($Sha.Substring(0, 7)) was not installed: $reason Nothing was changed."
		Say 'Nothing was changed. Starting Natro again...' 'Yellow'
		Start-Natro
	}
	Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
	Start-Sleep -Seconds 8
}
finally {
	try { $mutex.ReleaseMutex() } catch {}
}
