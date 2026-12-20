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
$actions = @('start', 'pause', 'stop', 'rejoin', 'screenshot', 'update', 'helplog', 'cmd', 'exportsettings', 'importsettings')
# ini keys never shown in the settings editor
$secretKeys = '^(Webhook|BotToken|MainChannelID|ReportChannelID|discordUID|discordUIDCommands|NightAnnouncementWebhook|NightAnnouncementPingID|PrivServer|FallbackServer\d*|DashboardKey)$'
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
		'Gather'   = '^(FieldName\d|TokenChase|TokenChaseList|TokenChaseWalk|TokenChaseVariation)$'
		'Planters' = '^(Planter(Name|Field|HarvestTime|Nectar|EstPercent)\d|PlanterMode|MaxAllowedPlanters)$'
		'Settings' = '^(HiveSlot|BuildRepo|BuildBranch)$'
		'Quests'   = '^((Polar|Honey|Black|Brown|Bucko|Riley)Quest(Check|Progress)|AutoQuestLoop|QuestAvoidFields|QuestDoneAction|QuestDoneValue)$'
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
	# token chase: token names from the pictures in settings\tokens and the chase counts
	$names = @()
	$tokDir = Join-Path $root 'settings\tokens'
	if (Test-Path $tokDir) { $names = @(Get-ChildItem $tokDir -Filter *.png | ForEach-Object { $_.BaseName -replace '-\d+$', '' } | Sort-Object -Unique) }
	$stats = $null
	$st = Read-Shared (Join-Path $dataDir 'tokens.json')
	if ($st) { try { $stats = $st | ConvertFrom-Json } catch { } }
	$result['TokenChaseInfo'] = @{ names = $names; stats = $stats }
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

# sends a file, with HTTP range support so videos can be seeked
function Send-File($ctx, [string]$file, [string]$type) {
	$res = $ctx.Response
	$fs = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite, Delete')
	try {
		$len = $fs.Length; $start = 0L; $end = $len - 1
		$range = $ctx.Request.Headers['Range']
		if ($range -match '^bytes=(\d*)-(\d*)$' -and $len -gt 0) {
			if ($Matches[1]) { $start = [long]$Matches[1]; if ($Matches[2]) { $end = [Math]::Min([long]$Matches[2], $len - 1) } }
			elseif ($Matches[2]) { $start = [Math]::Max(0, $len - [long]$Matches[2]) }
			$res.StatusCode = 206
			$res.Headers['Content-Range'] = "bytes $start-$end/$len"
		} else { $res.StatusCode = 200 }
		$res.ContentType = $type
		$res.Headers['Accept-Ranges'] = 'bytes'
		$res.Headers['Cache-Control'] = 'no-store'
		$res.ContentLength64 = [Math]::Max(0, $end - $start + 1)
		$fs.Position = $start
		$buf = New-Object byte[] 65536
		$left = $end - $start + 1
		while ($left -gt 0) {
			$n = $fs.Read($buf, 0, [int][Math]::Min($buf.Length, $left))
			if ($n -le 0) { break }
			$res.OutputStream.Write($buf, 0, $n); $left -= $n
		}
	} finally { $fs.Dispose(); try { $res.OutputStream.Close() } catch {} }
}

# settings that "?set" accepts (the settings map in Status.ahk), with their choices when the regex is a plain list
$script:settable = $null
function Get-Settable {
	if ($null -ne $script:settable) { return $script:settable }
	$map = [ordered]@{}
	$patterns = @()
	$patternDir = Join-Path $root 'patterns'
	if (Test-Path $patternDir) { $patterns = @(Get-ChildItem -Path $patternDir -Filter '*.ahk' -File | ForEach-Object { $_.BaseName } | Sort-Object) }
	$statusAhk = Read-Shared (Join-Path $root 'submacros\Status.ahk')
	if ($statusAhk) {
		foreach ($m in [regex]::Matches($statusAhk, '(?m)^settings\["(\w+)"\] := \{enum: \d+, type: "(\w+)", section: "(\w+)", regex: "(.*)"\}\s*$')) {
			$key = $m.Groups[1].Value
			if ($key -match $secretKeys) { continue }
			$item = [ordered]@{ section = $m.Groups[3].Value; type = $m.Groups[2].Value }
			$rx = $m.Groups[4].Value
			if ($rx -eq 'i)^(" patternlist ")$') { $item.choices = $patterns }
			elseif ($rx -match '^i\)\^\(([\w |<>]+)\)\$$') { $item.choices = @($Matches[1] -split '\|') }
			$map[$key] = $item
		}
	}
	$script:settable = $map
	return $map
}

# laptop battery (percent, plugged in), read at most every 30 s; null on a PC without a battery
$script:battery = 'null'; $script:batteryAt = [DateTime]::MinValue
function Get-Battery {
	if (((Get-Date) - $script:batteryAt).TotalSeconds -lt 30) { return $script:battery }
	$script:batteryAt = Get-Date
	try {
		$b = @(Get-CimInstance -ClassName Win32_Battery -ErrorAction Stop)
		if ($b.Count -gt 0) {
			$pct = [int](($b | Measure-Object -Property EstimatedChargeRemaining -Average).Average)
			$plugged = if (@($b | Where-Object { $_.BatteryStatus -ne 1 }).Count -gt 0) { 'true' } else { 'false' }
			$script:battery = '{"percent":' + $pct + ',"plugged":' + $plugged + '}'
		} else { $script:battery = 'null' }
	} catch { $script:battery = 'null' }
	return $script:battery
}

# PC temperatures: GPU from nvidia-smi, CPU from Windows' thermal zones (null when Windows doesn't report one); read at most every 10 s
$script:temps = @{ cpu = $null; gpu = $null }; $script:tempsAt = [DateTime]::MinValue
$script:nvsmi = $null
function Get-Temps([switch]$Fresh) {
	if (-not $Fresh -and ((Get-Date) - $script:tempsAt).TotalSeconds -lt 10) { return $script:temps }
	$script:tempsAt = Get-Date
	$gpu = $null; $cpu = $null
	try {
		if ($null -eq $script:nvsmi) {
			$c = Get-Command nvidia-smi -ErrorAction SilentlyContinue
			$script:nvsmi = if ($c) { $c.Source } elseif (Test-Path "$env:SystemRoot\System32\nvidia-smi.exe") { "$env:SystemRoot\System32\nvidia-smi.exe" } else { '' }
		}
		if ($script:nvsmi) {
			$out = & $script:nvsmi --query-gpu=temperature.gpu --format=csv,noheader,nounits 2>$null
			$vals = @($out | ForEach-Object { [int]($_.Trim()) } | Where-Object { $_ -gt 0 })
			if ($vals.Count) { $gpu = ($vals | Measure-Object -Maximum).Maximum }
		}
	} catch {}
	try {
		$z = @(Get-CimInstance -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation -ErrorAction Stop | ForEach-Object { [double]$_.HighPrecisionTemperature / 10 - 273.15 } | Where-Object { $_ -gt 5 -and $_ -lt 120 })
		if ($z.Count) { $cpu = [Math]::Round(($z | Measure-Object -Maximum).Maximum) }
	} catch {}
	$script:temps = @{ cpu = $cpu; gpu = $gpu }
	return $script:temps
}

# cool down: stop the macro, close Roblox, wait until the PC is cool enough, then start again (Natro reopens Roblox)
$script:cool = $null
function Write-Command([string]$action, [string]$text = '') {
	if (-not (Test-Path $commandDir)) { New-Item -ItemType Directory -Path $commandDir | Out-Null }
	$file = Join-Path $commandDir ('{0}.json' -f [DateTime]::UtcNow.Ticks)
	[IO.File]::WriteAllText($file, (ConvertTo-Json -InputObject @{ action = $action; text = $text; id = ('dash{0}' -f [DateTime]::UtcNow.Ticks); time = (Get-UnixNow) } -Compress), $utf8)
	Start-Sleep -Milliseconds 20
}
function Step-CoolDown {
	if (-not $script:cool) { return }
	$c = $script:cool
	$now = Get-UnixNow
	if ($c.phase -eq 'closing' -and $now -ge $c.since + 4) { Write-Command 'cmd' 'close Roblox'; $c.phase = 'cooling' }
	if ($c.phase -ne 'cooling') { return }
	$t = Get-Temps -Fresh
	$c.temps = $t
	$gpuOk = ($null -eq $t.gpu) -or ($t.gpu -le $c.gpu)
	$cpuOk = ($null -eq $t.cpu) -or ($t.cpu -le $c.cpu)
	$timedOut = $now -ge $c.since + $c.maxMin * 60
	if (($gpuOk -and $cpuOk -and $now -ge $c.since + 60) -or $timedOut) {
		Write-Log ("Cool down done ({0}), starting the macro" -f $(if ($timedOut) { 'time limit' } else { 'cool enough' }))
		Write-Command 'start'
		$script:cool = $null
	}
}

# every ini key except secrets, by section, for the settings editor
function Get-AllSettings {
	$result = [ordered]@{}
	$section = ''
	$text = Read-Shared $iniPath
	if ($null -eq $text) { return $result }
	foreach ($line in ($text -split "`r?`n")) {
		if ($line -match '^\[(.+)\]$') { $section = $Matches[1]; continue }
		$p = $line.IndexOf('=')
		if ($p -lt 1 -or -not $section) { continue }
		$k = $line.Substring(0, $p)
		if ($k -match $secretKeys) { continue }
		if (-not $result.Contains($section)) { $result[$section] = [ordered]@{} }
		$result[$section][$k] = $line.Substring($p + 1)
	}
	return $result
}

$fileTypes = @{ '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.gif' = 'image/gif'; '.webp' = 'image/webp'; '.bmp' = 'image/bmp'; '.mp4' = 'video/mp4'; '.webm' = 'video/webm'; '.txt' = 'text/plain; charset=utf-8'; '.ini' = 'text/plain; charset=utf-8'; '.zip' = 'application/zip' }
function Get-FileType([string]$name) { $t = $fileTypes[[IO.Path]::GetExtension($name).ToLower()]; if ($t) { return $t } else { return 'application/octet-stream' } }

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
			$action = ''; $text = ''
			try { $o = ConvertFrom-Json $body; $action = [string]$o.action; $text = [string]$o.text } catch {}
			if ($action -notin $actions) { Send-Json $ctx @{ ok = $false; error = 'unknown action' } 400; return }
			$text = ($text -replace '[\r\n\t]', ' ').Trim()
			if ($action -eq 'cmd' -and ($text.Length -lt 1 -or $text.Length -gt 500)) { Send-Json $ctx @{ ok = $false; error = 'empty command' } 400; return }
			if (-not (Test-Path $commandDir)) { New-Item -ItemType Directory -Path $commandDir | Out-Null }
			$id = 'dash{0}' -f [DateTime]::UtcNow.Ticks
			$file = Join-Path $commandDir ('{0}.json' -f [DateTime]::UtcNow.Ticks)
			[IO.File]::WriteAllText($file, (ConvertTo-Json -InputObject @{ action = $action; text = $text; id = $id; time = (Get-UnixNow) } -Compress), $utf8)
			Write-Log "Command: $action $text from $($req.RemoteEndPoint.Address)"
			# remember the last quest fields run, so every page (also after a reload or on another device) can show it
			if ($action -eq 'cmd' -and $text -match '^questfields?\b') { [IO.File]::WriteAllText((Join-Path $dataDir 'questfields_last.json'), (ConvertTo-Json -InputObject @{ id = $id; time = (Get-UnixNow) } -Compress), $utf8) }
			Send-Json $ctx @{ ok = $true; id = $id }
			return
		}
		if ($req.HttpMethod -eq 'POST' -and $path -eq '/api/cooldown') {
			if ($req.Headers['X-Natro'] -ne '1') { Send-Json $ctx @{ ok = $false; error = 'missing header' } 400; return }
			$body = (New-Object IO.StreamReader($req.InputStream, $utf8)).ReadToEnd()
			$o = $null; try { $o = ConvertFrom-Json $body } catch {}
			if ($o -and $o.cancel) { $script:cool = $null; Write-Log 'Cool down cancelled'; Send-Json $ctx @{ ok = $true }; return }
			$gpu = 60; $cpu = 70; $max = 30
			try { if ($o.gpu) { $gpu = [Math]::Min(95, [Math]::Max(30, [int]$o.gpu)) }; if ($o.cpu) { $cpu = [Math]::Min(95, [Math]::Max(30, [int]$o.cpu)) }; if ($o.maxMin) { $max = [Math]::Min(240, [Math]::Max(2, [int]$o.maxMin)) } } catch {}
			Write-Command 'stop'
			$script:cool = @{ phase = 'closing'; since = (Get-UnixNow); gpu = $gpu; cpu = $cpu; maxMin = $max; temps = (Get-Temps -Fresh) }
			Write-Log "Cool down started: GPU <= $gpu, CPU <= $cpu, at most $max min"
			Send-Json $ctx @{ ok = $true }
			return
		}
		if ($req.HttpMethod -eq 'POST' -and $path -eq '/api/import-settings') {
			if ($req.Headers['X-Natro'] -ne '1') { Send-Json $ctx @{ ok = $false; error = 'missing header' } 400; return }
			if ($req.ContentLength64 -le 0 -or $req.ContentLength64 -gt 20MB) { Send-Json $ctx @{ ok = $false; error = 'the file must be a zip of at most 20 MB' } 400; return }
			$ms = New-Object IO.MemoryStream
			$req.InputStream.CopyTo($ms)
			$bytes = $ms.ToArray()
			if ($bytes.Length -lt 4 -or $bytes[0] -ne 0x50 -or $bytes[1] -ne 0x4B) { Send-Json $ctx @{ ok = $false; error = 'that is not a zip file' } 400; return }
			[IO.File]::WriteAllBytes((Join-Path $dataDir 'import.zip'), $bytes)
			[IO.File]::WriteAllText((Join-Path $commandDir ('{0}.json' -f [DateTime]::UtcNow.Ticks)), (ConvertTo-Json -InputObject @{ action = 'importsettings'; time = (Get-UnixNow) } -Compress), $utf8)
			Write-Log "Settings import uploaded from $($req.RemoteEndPoint.Address)"
			Send-Json $ctx @{ ok = $true }
			return
		}
		if ($req.HttpMethod -ne 'GET') { Send-Json $ctx @{ ok = $false; error = 'method not allowed' } 405; return }
		switch ($path) {
			'/api/live' {
				$live = Read-Shared (Join-Path $dataDir 'live.json')
				if (-not $live) { $live = 'null' }
				$alive = if (Test-ParentAlive) { 'true' } else { 'false' }
				$extra = ConvertTo-Json -InputObject @{ temps = (Get-Temps); cool = $script:cool } -Compress -Depth 4
				Send-Text $ctx 200 'application/json; charset=utf-8' ('{"now":' + (Get-UnixNow) + ',"alive":' + $alive + ',"battery":' + (Get-Battery) + ',"pc":' + $extra + ',"live":' + $live + '}')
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
			'/api/game' {
				# tell Status.ahk someone is watching, it then saves game.jpg about 3 times a second
				try { [IO.File]::WriteAllText((Join-Path $dataDir 'game.want'), [string](Get-UnixNow)) } catch {}
				$file = Join-Path $dataDir 'game.jpg'
				if ((Test-Path $file) -and ((Get-Date) - (Get-Item $file).LastWriteTime).TotalSeconds -lt 30) {
					$fs = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite, Delete')
					try { $ms = New-Object IO.MemoryStream; $fs.CopyTo($ms); Send-Bytes $ctx 200 'image/jpeg' $ms.ToArray() } finally { $fs.Dispose() }
				}
				else { Send-Text $ctx 404 'text/plain' 'no game picture yet' }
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
			'/api/reply' {
				$id = [string]$req.QueryString['id']
				$file = Join-Path $dataDir "replies\$id.json"
				if ($id -match '^dash\d+$' -and (Test-Path $file)) { Send-Text $ctx 200 'application/json; charset=utf-8' (Read-Shared $file) }
				else { Send-Json $ctx @{ pending = $true } }
			}
			'/api/questfields-last' {
				$file = Join-Path $dataDir 'questfields_last.json'
				if (Test-Path $file) { Send-Text $ctx 200 'application/json; charset=utf-8' (Read-Shared $file) } else { Send-Json $ctx @{ id = '' } }
			}
			'/api/replyfile' {
				$name = [string]$req.QueryString['name']
				$file = Join-Path $dataDir "replies\$name"
				if ($name -match '^dash\d+_\d+\.\w+$' -and (Test-Path $file)) { Send-File $ctx $file (Get-FileType $name) }
				else { Send-Text $ctx 404 'text/plain' 'not found' }
			}
			'/api/clips' {
				$dir = Join-Path $root 'settings\clips'
				$list = @()
				if (Test-Path $dir) { $list = @(Get-ChildItem -Path $dir -File | Where-Object { $_.Name -match '^[\w\-. ]+\.(mp4|webm)$' } | Sort-Object LastWriteTime -Descending | Select-Object -First 30 | ForEach-Object { @{ name = $_.Name; size = $_.Length; time = [DateTimeOffset]::new($_.LastWriteTimeUtc).ToUnixTimeSeconds() } }) }
				Send-Json $ctx @{ clips = $list }
			}
			'/api/clipfile' {
				$name = [string]$req.QueryString['name']
				$file = Join-Path (Join-Path $root 'settings\clips') $name
				if ($name -match '^[\w\-. ]+\.(mp4|webm)$' -and $name -notmatch '\.\.' -and (Test-Path $file)) { Send-File $ctx $file (Get-FileType $name) }
				else { Send-Text $ctx 404 'text/plain' 'not found' }
			}
			'/api/settings' { Send-Json $ctx @{ values = (Get-AllSettings); settable = (Get-Settable) } }
			'/api/settings-backup' {
				$file = Join-Path $dataDir 'settings_backup.zip'
				if ($req.QueryString['info'] -eq '1') {
					if (Test-Path $file) { $fi = Get-Item $file; Send-Json $ctx @{ ready = $true; time = [DateTimeOffset]::new($fi.LastWriteTimeUtc).ToUnixTimeSeconds(); size = $fi.Length } }
					else { Send-Json $ctx @{ ready = $false } }
				}
				elseif (Test-Path $file) {
					$ctx.Response.Headers['Content-Disposition'] = 'attachment; filename="Natro Settings ' + (Get-Date -Format 'yyyy-MM-dd') + '.zip"'
					Send-File $ctx $file 'application/zip'
				} else { Send-Text $ctx 404 'text/plain' 'not ready' }
			}
			'/api/winsetup' {
				# Windows setup toggles (submacros\WinSetup.ps1): on while their saved settings exist
				$dir = Join-Path $root 'settings\winsetup'
				$out = @{}
				foreach ($t in @(@{ key = 'display'; file = 'display_saved.json' }, @{ key = 'lid'; file = 'power_saved.json' })) {
					$saved = $null
					try { $text = Read-Shared (Join-Path $dir $t.file); if ($text) { $saved = ConvertFrom-Json $text } } catch {}
					$entry = @{ on = ($null -ne $saved) }
					if ($saved) {
						$entry.since = [string]$saved.time
						if ($t.key -eq 'display') { $entry.saved = "$($saved.width)x$($saved.height), scale " + ((@($saved.scales) | ForEach-Object { "$($_.percent)%" }) -join ' / ') }
					}
					$out[$t.key] = $entry
				}
				Send-Json $ctx $out
			}
			'/api/presets' {
				$dir = Join-Path $root 'settings\presets'
				$list = @()
				if (Test-Path $dir) { $list = @(Get-ChildItem -Path $dir -Directory | Sort-Object Name | ForEach-Object { @{ name = $_.Name; time = [DateTimeOffset]::new($_.LastWriteTimeUtc).ToUnixTimeSeconds() } }) }
				Send-Json $ctx @{ presets = $list }
			}
			'/api/debuglog' {
				$text = Read-Shared (Join-Path $root 'settings\debug_log.txt')
				if ($null -eq $text) { $text = '' }
				$lines = $text -split "`n"
				$n = [Math]::Min($lines.Count, [Math]::Max(50, [Math]::Min(5000, (Get-QueryLong $req 'lines' 500))))
				Send-Text $ctx 200 'text/plain; charset=utf-8' (($lines | Select-Object -Last $n) -join "`n")
			}
			'/api/questlog-ocr' {
				$text = Read-Shared (Join-Path $dataDir 'questlog_ocr.txt')
				if ($null -eq $text) { $text = 'Natro has not read the quest log yet.' }
				Send-Text $ctx 200 'text/plain; charset=utf-8' $text
			}
			'/api/questloop' {
				$file = Join-Path $dataDir 'questloop.json'
				if (Test-Path $file) { Send-Text $ctx 200 'application/json; charset=utf-8' (Read-Shared $file) } else { Send-Json $ctx @{ quests = @() } }
			}
			'/api/helplog' {
				$text = Read-Shared (Join-Path $dataDir 'helplog.txt')
				if ($null -eq $text) { Send-Text $ctx 404 'text/plain' 'not ready' } else { Send-Text $ctx 200 'text/plain; charset=utf-8' $text }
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
			try { Step-CoolDown } catch { Write-Log "Cool down: $($_.Exception.Message)" }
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
