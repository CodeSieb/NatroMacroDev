# Local web dashboard for Natro Macro.
#
# Started by Status.ahk when the web dashboard is enabled (Status tab > Web Dashboard).
# Serves the page in submacros\dashboard and a small JSON API built from files the macro writes:
#   settings\dashboard\live.json    current macro state and recent statuses (Status.ahk, every second)
#   settings\dashboard\events.tsv   every status change: time, state, objective (Status.ahk)
#   settings\dashboard\samples.csv  one line per minute: honey, backpack, buffs (StatMonitor.ahk)
#   settings\nm_config.ini          stats, gather fields and planters
# Remote control buttons write a JSON file into settings\dashboard\commands, which Status.ahk runs.
#
# Settings come from environment variables set by Status.ahk:
#   NATRO_DIR, NATRO_STATUS_PID, NATRO_DASHBOARD_PORT, NATRO_DASHBOARD_LAN, NATRO_DASHBOARD_KEY

$ErrorActionPreference = 'Stop'

$root = $env:NATRO_DIR
$parentPid = [int]$env:NATRO_STATUS_PID
$port = [int]$env:NATRO_DASHBOARD_PORT
if ($port -lt 1024 -or $port -gt 65535) { $port = 8070 }
$lan = ($env:NATRO_DASHBOARD_LAN -eq '1')
$key = [string]$env:NATRO_DASHBOARD_KEY
Remove-Item Env:NATRO_DASHBOARD_KEY -ErrorAction SilentlyContinue

$webDir = Join-Path $root 'submacros\dashboard'
$dataDir = Join-Path $root 'settings\dashboard'
$commandDir = Join-Path $dataDir 'commands'
$iniPath = Join-Path $root 'settings\nm_config.ini'
$logFile = Join-Path $root 'settings\dashboard_log.txt'
$utf8 = New-Object Text.UTF8Encoding($false)
$actions = @('start', 'pause', 'stop', 'rejoin', 'screenshot', 'update')
$script:updateCache = $null
$script:updateCacheTime = [DateTime]::MinValue

function Write-Log([string]$text) {
	try {
		if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 1MB)) { Remove-Item $logFile }
		Add-Content -Path $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text)
	} catch {}
}

function Test-ParentAlive {
	return [bool](Get-Process -Id $parentPid -ErrorAction SilentlyContinue)
}

function Get-UnixNow { return [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() }

# reads a file even while the macro is writing to it
function Read-Shared([string]$path) {
	if (-not (Test-Path $path)) { return $null }
	$fs = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite, Delete')
	try { $sr = New-Object IO.StreamReader($fs, $utf8); return $sr.ReadToEnd() } finally { $fs.Dispose() }
}

# only the ini keys the dashboard needs, never tokens or webhooks
function Get-Config {
	$wanted = @{
		'Status'   = '^(Total|Session)\w+$|^HoneyAverage$'
		'Gather'   = '^FieldName\d$'
		'Planters' = '^(Planter(Name|Field|HarvestTime|Nectar|EstPercent)\d|PlanterMode|MaxAllowedPlanters)$'
		'Settings' = '^(HiveSlot|BuildRepo|BuildBranch)$'
		'Quests'   = '^(Polar|Honey|Black|Brown|Bucko|Riley)Quest(Check|Progress)$'
	}
	$result = @{}
	$section = ''
	$text = Read-Shared $iniPath
	if ($null -eq $text) { return $result }
	foreach ($line in ($text -split "`r?`n")) {
		if ($line -match '^\[(.+)\]$') { $section = $Matches[1]; continue }
		if (-not $wanted.ContainsKey($section)) { continue }
		$p = $line.IndexOf('=')
		if ($p -lt 1) { continue }
		$k = $line.Substring(0, $p); $v = $line.Substring($p + 1)
		if ($k -match $wanted[$section]) {
			if (-not $result.ContainsKey($section)) { $result[$section] = @{} }
			$result[$section][$k] = $v
		}
	}
	return $result
}

# lines of a csv/tsv log with a time in the first column at or after $since
function Get-LinesSince([string]$path, [long]$since, [bool]$hasHeader) {
	$text = Read-Shared $path
	if ($null -eq $text) { return '' }
	$lines = $text -split "`n"
	$sb = New-Object Text.StringBuilder
	$start = 0
	if ($hasHeader -and $lines.Count -gt 0) { [void]$sb.Append($lines[0].TrimEnd("`r")).Append("`n"); $start = 1 }
	for ($i = $start; $i -lt $lines.Count; $i++) {
		$l = $lines[$i].TrimEnd("`r")
		if ($l.Length -eq 0) { continue }
		$sep = $l.IndexOfAny([char[]]@(',', "`t"))
		if ($sep -lt 1) { continue }
		$t = 0L
		if ([long]::TryParse($l.Substring(0, $sep), [ref]$t) -and $t -ge $since) { [void]$sb.Append($l).Append("`n") }
	}
	return $sb.ToString()
}

# installed and newest version of this build (checked on GitHub at most every 5 minutes)
function Get-UpdateInfo([bool]$force) {
	$cfg = Get-Config
	$repo = 'CodeSieb/natromacrodev'; $branch = 'web-dashboard'
	if ($cfg.Settings) {
		if ($cfg.Settings.BuildRepo -match '^[\w.\-]+/[\w.\-]+$') { $repo = $cfg.Settings.BuildRepo }
		if ($cfg.Settings.BuildBranch -match '^[\w.\-/]+$') { $branch = $cfg.Settings.BuildBranch }
	}
	$installed = ''
	$shaFile = Join-Path $root 'settings\build_sha.txt'
	if (Test-Path $shaFile) { $installed = (Read-Shared $shaFile).Trim() }
	if ($force -or -not $script:updateCache -or $script:updateCache.key -ne "$repo/$branch" -or ((Get-Date) - $script:updateCacheTime).TotalMinutes -ge 5) {
		$latest = $null
		try {
			[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
			$c = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/commits/$branch" -Headers @{ 'User-Agent' = 'NatroMacroDashboard'; 'Accept' = 'application/vnd.github+json' } -TimeoutSec 8
			$d = $c.commit.committer.date
			if ($d -is [datetime]) { $d = $d.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
			$latest = @{ sha = [string]$c.sha; message = ([string]$c.commit.message -split "`n")[0]; date = [string]$d }
		} catch { Write-Log "Update check failed: $($_.Exception.Message)" }
		$script:updateCache = @{ key = "$repo/$branch"; latest = $latest }
		$script:updateCacheTime = Get-Date
	}
	return @{ repo = $repo; branch = $branch; installed = $installed; latest = $script:updateCache.latest }
}

function Send-Bytes($ctx, [int]$status, [string]$type, [byte[]]$bytes) {
	$res = $ctx.Response
	$res.StatusCode = $status
	$res.ContentType = $type
	$res.Headers['Cache-Control'] = 'no-store'
	$res.Headers['X-Content-Type-Options'] = 'nosniff'
	$res.Headers['X-Frame-Options'] = 'DENY'
	$res.ContentLength64 = $bytes.Length
	$res.OutputStream.Write($bytes, 0, $bytes.Length)
	$res.OutputStream.Close()
}

function Send-Text($ctx, [int]$status, [string]$type, [string]$text) { Send-Bytes $ctx $status $type $utf8.GetBytes($text) }

function Send-Json($ctx, $obj, [int]$status = 200) {
	Send-Text $ctx $status 'application/json; charset=utf-8' (ConvertTo-Json -InputObject $obj -Depth 6 -Compress)
}

function Get-QueryLong($req, [string]$name, [long]$default) {
	$v = 0L
	if ([long]::TryParse([string]$req.QueryString[$name], [ref]$v)) { return $v }
	return $default
}

function Test-Authorized($req) {
	$remote = $req.RemoteEndPoint.Address
	if ([Net.IPAddress]::IsLoopback($remote)) {
		# block other websites from reaching the dashboard through DNS rebinding
		return ($req.Url.Host -in @('localhost', '127.0.0.1', '[::1]', '::1'))
	}
	if (-not $lan -or $key.Length -lt 4) { return $false }
	$given = $req.Headers['X-Natro-Key']
	if (-not $given) { $c = $req.Cookies['natro_key']; if ($c) { $given = $c.Value } }
	if (-not $given) { $given = $req.QueryString['key'] }
	return ($given -ceq $key)
}

$mimeTypes = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon' }

function Invoke-Request($ctx) {
	$req = $ctx.Request
	$path = $req.Url.AbsolutePath

	if (-not (Test-Authorized $req)) {
		Send-Text $ctx 403 'text/plain; charset=utf-8' 'Natro dashboard: access key missing or wrong. Open the dashboard with ?key=YOUR_KEY once on this device.'
		return
	}
	# remember the key on this device so later requests do not need ?key=
	if ($req.QueryString['key'] -and -not [Net.IPAddress]::IsLoopback($req.RemoteEndPoint.Address)) {
		$cookie = New-Object Net.Cookie('natro_key', $key, '/')
		$cookie.HttpOnly = $true
		$cookie.Expires = (Get-Date).AddDays(180)
		$ctx.Response.Cookies.Add($cookie)
	}

	if ($path.StartsWith('/api/')) {
		if ($req.HttpMethod -eq 'POST' -and $path -eq '/api/command') {
			# a custom header cannot be sent cross-site without a CORS preflight, which this server never allows
			if ($req.Headers['X-Natro'] -ne '1') { Send-Json $ctx @{ ok = $false; error = 'missing header' } 400; return }
			$body = (New-Object IO.StreamReader($req.InputStream, $utf8)).ReadToEnd()
			$action = ''
			try { $action = [string](ConvertFrom-Json $body).action } catch {}
			if ($action -notin $actions) { Send-Json $ctx @{ ok = $false; error = 'unknown action' } 400; return }
			if (-not (Test-Path $commandDir)) { New-Item -ItemType Directory -Path $commandDir | Out-Null }
			$file = Join-Path $commandDir ('{0}.json' -f [DateTime]::UtcNow.Ticks)
			[IO.File]::WriteAllText($file, (ConvertTo-Json -InputObject @{ action = $action; time = (Get-UnixNow) } -Compress), $utf8)
			Write-Log "Command: $action from $($req.RemoteEndPoint.Address)"
			Send-Json $ctx @{ ok = $true }
			return
		}
		if ($req.HttpMethod -ne 'GET') { Send-Json $ctx @{ ok = $false; error = 'method not allowed' } 405; return }
		switch ($path) {
			'/api/live' {
				$live = Read-Shared (Join-Path $dataDir 'live.json')
				if (-not $live) { $live = 'null' }
				$alive = if (Test-ParentAlive) { 'true' } else { 'false' }
				Send-Text $ctx 200 'application/json; charset=utf-8' ('{"now":' + (Get-UnixNow) + ',"alive":' + $alive + ',"live":' + $live + '}')
			}
			'/api/config' { Send-Json $ctx (Get-Config) }
			'/api/update' { Send-Json $ctx (Get-UpdateInfo ($req.QueryString['refresh'] -eq '1')) }
			'/api/samples' {
				$since = Get-QueryLong $req 'since' ((Get-UnixNow) - 7 * 86400)
				Send-Text $ctx 200 'text/csv; charset=utf-8' (Get-LinesSince (Join-Path $dataDir 'samples.csv') $since $true)
			}
			'/api/events' {
				$since = Get-QueryLong $req 'since' ((Get-UnixNow) - 7 * 86400)
				Send-Text $ctx 200 'text/tab-separated-values; charset=utf-8' (Get-LinesSince (Join-Path $dataDir 'events.tsv') $since $false)
			}
			'/api/honey' {
				# tell Status.ahk someone is watching, it then saves honey.png every 2 seconds
				try { [IO.File]::WriteAllText((Join-Path $dataDir 'honey.want'), [string](Get-UnixNow)) } catch {}
				$file = Join-Path $dataDir 'honey.png'
				if ((Test-Path $file) -and ((Get-Date) - (Get-Item $file).LastWriteTime).TotalSeconds -lt 30) {
					$fs = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite, Delete')
					try { $ms = New-Object IO.MemoryStream; $fs.CopyTo($ms); Send-Bytes $ctx 200 'image/png' $ms.ToArray() } finally { $fs.Dispose() }
				}
				else { Send-Text $ctx 404 'text/plain' 'no honey picture yet' }
			}
			'/api/reports' {
				$dir = Join-Path $dataDir 'reports'
				$names = @()
				if (Test-Path $dir) { $names = @(Get-ChildItem -Path $dir -Filter '*.jpg' | Where-Object { $_.Name -match '^\d{8}-\d{4}\.jpg$' } | Sort-Object Name -Descending | ForEach-Object { $_.Name }) }
				Send-Json $ctx @{ reports = $names }
			}
			'/api/report' {
				$name = [string]$req.QueryString['name']
				$file = Join-Path (Join-Path $dataDir 'reports') $name
				if ($name -match '^\d{8}-\d{4}\.jpg$' -and (Test-Path $file)) { Send-Bytes $ctx 200 'image/jpeg' ([IO.File]::ReadAllBytes($file)) }
				else { Send-Text $ctx 404 'text/plain' 'not found' }
			}
			'/api/screenshot' {
				$file = Join-Path $dataDir 'screenshot.jpg'
				if (Test-Path $file) { Send-Bytes $ctx 200 'image/jpeg' ([IO.File]::ReadAllBytes($file)) }
				else { Send-Text $ctx 404 'text/plain' 'no screenshot yet' }
			}
			default { Send-Json $ctx @{ ok = $false; error = 'not found' } 404 }
		}
		return
	}

	# static files from submacros\dashboard
	if ($path -eq '/') { $path = '/index.html' }
	$name = $path.TrimStart('/')
	if ($name -notmatch '^[\w\-]+\.(html|js|css|svg|png|ico)$') { Send-Text $ctx 404 'text/plain' 'not found'; return }
	$file = Join-Path $webDir $name
	if (-not (Test-Path $file)) { Send-Text $ctx 404 'text/plain' 'not found'; return }
	Send-Bytes $ctx 200 $mimeTypes[[IO.Path]::GetExtension($name)] ([IO.File]::ReadAllBytes($file))
}

function Start-Listener([string[]]$prefixes) {
	$l = New-Object Net.HttpListener
	foreach ($p in $prefixes) { $l.Prefixes.Add($p) }
	$l.Start()
	return $l
}

# ---------- main ----------

# only one server per Natro folder; a new one waits until the old one has exited
$mutex = [Threading.Mutex]::new($false, 'NatroMacroDashboard_' + ($root -replace '[\\/:]', '_'))
try {
	while (-not $mutex.WaitOne(1000)) { if (-not (Test-ParentAlive)) { exit } }
} catch [Threading.AbandonedMutexException] {}

if (-not (Test-Path $commandDir)) { New-Item -ItemType Directory -Path $commandDir -Force | Out-Null }

$listener = $null
if ($lan) {
	if ($key.Length -lt 4) { Write-Log 'Network access needs an access key of at least 4 characters, only this PC can open the dashboard' }
	else {
		try { $listener = Start-Listener @("http://+:$port/") }
		catch {
			# listening on the network needs a one-time URL reservation and firewall rule (admin prompt)
			Write-Log "Asking for admin rights to allow network access on port $port"
			try {
				$cmd = "netsh http add urlacl url=http://+:$port/ sddl=D:(A;;GX;;;WD) & netsh advfirewall firewall add rule name=`"Natro Macro Dashboard $port`" dir=in action=allow protocol=TCP localport=$port profile=private"
				Start-Process cmd.exe -ArgumentList "/c $cmd" -Verb RunAs -WindowStyle Hidden -Wait
				$listener = Start-Listener @("http://+:$port/")
			} catch { Write-Log "Network access failed: $($_.Exception.Message)"; $listener = $null }
		}
	}
}
if (-not $listener) {
	try { $listener = Start-Listener @("http://localhost:$port/", "http://127.0.0.1:$port/") }
	catch { Write-Log "Could not start the dashboard on port ${port}: $($_.Exception.Message)"; exit }
}
Write-Log ("Dashboard running on port {0}{1}" -f $port, $(if ($lan -and $key.Length -ge 4) { ' (network access on)' } else { '' }))

try {
	$pending = $listener.BeginGetContext($null, $null)
	$lastCheck = Get-UnixNow
	while ($listener.IsListening) {
		if ((Get-UnixNow) -ge $lastCheck + 5) {
			$lastCheck = Get-UnixNow
			if (-not (Test-ParentAlive)) { break }
		}
		if ($pending.AsyncWaitHandle.WaitOne(1000)) {
			$ctx = $null
			try { $ctx = $listener.EndGetContext($pending) } catch {}
			$pending = $listener.BeginGetContext($null, $null)
			if ($ctx) {
				try { Invoke-Request $ctx }
				catch {
					Write-Log "Request failed: $($_.Exception.Message)"
					try { Send-Text $ctx 500 'text/plain' 'error' } catch {}
				}
			}
		}
	}
} finally {
	try { $listener.Stop(); $listener.Close() } catch {}
	try { $mutex.ReleaseMutex() } catch {}
}
