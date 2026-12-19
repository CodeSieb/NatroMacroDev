# Discord slash commands for Natro Macro (Bot mode).
#
# Started by Status.ahk. Connects to the Discord gateway, registers the slash commands in the
# server of the main command channel, and turns each slash command into the matching text
# command (e.g. /pause -> "pause"). The text command is written as a JSON file into
# settings\slash_queue, where Status.ahk picks it up and runs it like a normal ? command,
# so permissions, replies and behaviour stay the same as the text commands.
#
# Settings come from environment variables set by Status.ahk:
#   NATRO_BOT_TOKEN, NATRO_CHANNEL_ID, NATRO_DIR, NATRO_STATUS_PID

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$token = $env:NATRO_BOT_TOKEN
$channelId = $env:NATRO_CHANNEL_ID
$root = $env:NATRO_DIR
$parentPid = [int]$env:NATRO_STATUS_PID
Remove-Item Env:NATRO_BOT_TOKEN -ErrorAction SilentlyContinue

$queueDir = Join-Path $root 'settings\slash_queue'
$logFile = Join-Path $root 'settings\slash_commands_log.txt'
$api = 'https://discord.com/api/v10'
$headers = @{ 'Authorization' = "Bot $token"; 'User-Agent' = 'DiscordBot (https://github.com/NatroTeam/NatroMacro, 1.0)' }

function Write-Log([string]$text) {
	try {
		if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 1MB)) { Remove-Item $logFile }
		Add-Content -Path $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text)
	} catch {}
}

function Test-ParentAlive {
	return [bool](Get-Process -Id $parentPid -ErrorAction SilentlyContinue)
}

function Invoke-Discord([string]$method, [string]$path, $body = $null) {
	$params = @{ Method = $method; Uri = "$api$path"; Headers = $headers; ContentType = 'application/json' }
	if ($null -ne $body) {
		$params.Body = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $body -Depth 10 -Compress))
	}
	return Invoke-RestMethod @params
}

# ---------- command definitions ----------

$fieldChoices = @('Bamboo', 'Blue Flower', 'Cactus', 'Clover', 'Coconut', 'Dandelion', 'Mountain Top', 'Mushroom', 'Pepper',
	'Pine Tree', 'Pineapple', 'Pumpkin', 'Rose', 'Spider', 'Strawberry', 'Stump', 'Sunflower') | ForEach-Object { @{ name = $_; value = $_ } }

function New-SlotOption {
	return @{ type = 4; name = 'slot'; description = 'Planter slot (1-3)'; required = $true; min_value = 1; max_value = 3 }
}

function New-PlanterSub([string]$name, [string]$description, [array]$extra = @()) {
	$options = @(New-SlotOption) + $extra
	return @{ type = 1; name = $name; description = $description; options = $options }
}

$timeOption = @{ type = 3; name = 'time'; description = 'Time in h:m:s, e.g. 0:30:00'; required = $true }

$commands = @(
	@{ name = 'start'; description = 'Start the macro' },
	@{ name = 'stop'; description = 'Stop the macro' },
	@{ name = 'pause'; description = 'Pause or unpause the macro' },
	@{ name = 'restart'; description = 'Stop the macro and start it again' },
	@{ name = 'screenshot'; description = 'Take a screenshot' },
	@{ name = 'clip'; description = 'Record a 5-120 second clip of the Roblox window'; options = @(
		@{ type = 4; name = 'seconds'; description = 'Length in seconds (default 30)'; min_value = 5; max_value = 120 }) },
	@{ name = 'closeroblox'; description = 'Close the Roblox window' },
	@{ name = 'logs'; description = 'Upload the current debug log file' },
	@{ name = 'timers'; description = 'Show the collect timers' },
	@{ name = 'quests'; description = 'Show your active quests and their progress' },
	@{ name = 'goto'; description = 'Go now: a field, a bear to hand in at (polar, black...), quests (check now) or cancel'; options = @(@{ type = 3; name = 'where'; description = 'e.g. pine tree, polar, quests, cancel'; required = $true }) },
	@{ name = 'questloop'; description = 'Turn the auto quest loop on or off'; options = @(@{ type = 3; name = 'state'; description = 'on or off'; required = $true; choices = @(@{ name = 'on'; value = '1' }, @{ name = 'off'; value = '0' }) }) },
	@{ name = 'questfields'; description = 'Screenshot your quests and set the gather fields they need (stop the macro first)' },
	@{ name = 'report'; description = 'Show a report of this session' },
	@{ name = 'reset'; description = 'Reset your character (pause or stop the macro first)' },
	@{ name = 'preset'; description = 'List, save, load or delete settings presets'; options = @(
		@{ type = 1; name = 'list'; description = 'List your presets' },
		@{ type = 1; name = 'save'; description = 'Save your current settings as a preset'; options = @(@{ type = 3; name = 'name'; description = 'Preset name'; required = $true }) },
		@{ type = 1; name = 'load'; description = 'Switch to a preset (Natro restarts)'; options = @(@{ type = 3; name = 'name'; description = 'Preset name'; required = $true }) },
		@{ type = 1; name = 'delete'; description = 'Delete a preset'; options = @(@{ type = 3; name = 'name'; description = 'Preset name'; required = $true }) }) },
	@{ name = 'pcsetup'; description = 'Macro-ready display or keep awake with lid closed (off puts your settings back)'; options = @(
		@{ type = 3; name = 'setting'; description = 'Which one (leave empty to see both)'; choices = @(@{ name = 'macro-ready display (100% scale, 1920x1080)'; value = 'display' }, @{ name = 'keep awake with lid closed'; value = 'lid' }) },
		@{ type = 3; name = 'state'; description = 'On or off (default: switch)'; choices = @(@{ name = 'on'; value = 'on' }, @{ name = 'off'; value = 'off' }) }) },
	@{ name = 'help'; description = 'Show the macro command help' },
	@{ name = 'ping'; description = 'Check that the macro bot is online' },
	@{ name = 'shift'; description = 'Turn shift lock on or off'; options = @(
		@{ type = 3; name = 'state'; description = 'On or off'; required = $true; choices = @(@{ name = 'on'; value = 'on' }, @{ name = 'off'; value = 'off' }) }) },
	@{ name = 'rejoin'; description = 'Rejoin the game'; options = @(
		@{ type = 4; name = 'delay'; description = 'Seconds to wait before rejoining (0-600)'; min_value = 0; max_value = 600 }) },
	@{ name = 'gather'; description = 'Change the gathering field'; options = @(
		@{ type = 3; name = 'field'; description = 'Field to gather in'; required = $true; choices = $fieldChoices },
		@{ type = 4; name = 'slot'; description = 'Field rotation slot to change (default 1)'; min_value = 1; max_value = 7 }) },
	@{ name = 'config'; description = 'Read a setting, or change it when a value is given'; options = @(
		@{ type = 3; name = 'setting'; description = 'Setting name, e.g. FieldUntilMins1'; required = $true },
		@{ type = 3; name = 'value'; description = 'New value (leave empty to read the current value)' }) },
	@{ name = 'planter'; description = 'Planter commands'; options = @(
		@{ type = 1; name = 'status'; description = 'Show the current planters' },
		(New-PlanterSub 'harvest' 'Harvest the planter in a slot'),
		(New-PlanterSub 'clear' 'Clear the planter in a slot'),
		(New-PlanterSub 'screenshot' 'Go to the planter in a slot and post a picture of it'),
		(New-PlanterSub 'smoke' 'Mark a held planter as smoking'),
		(New-PlanterSub 'unsmoke' 'Remove the smoking mark from a planter (manual planters)'),
		(New-PlanterSub 'hold' 'Keep the planter in the field instead of harvesting it (manual planters)'),
		(New-PlanterSub 'unhold' 'Let the macro harvest a held planter again (manual planters)'),
		(New-PlanterSub 'add' 'Add time to a planter' @($timeOption)),
		(New-PlanterSub 'subtract' 'Subtract time from a planter' @($timeOption))) }
)

# ---------- interaction handling ----------

function Get-Option($options, [string]$name) {
	foreach ($o in @($options)) { if ($o -and $o.name -eq $name) { return $o.value } }
	return $null
}

# returns a list of @{ text; delay } entries (text command without prefix), or a string to reply with directly
function Convert-Interaction($data) {
	$opts = $data.options
	switch ($data.name) {
		'start' { return @(@{ text = 'start' }) }
		'stop' { return @(@{ text = 'stop' }) }
		'pause' { return @(@{ text = 'pause' }) }
		'restart' { return @(@{ text = 'stop' }, @{ text = 'start'; delay = 20 }) }
		'screenshot' { return @(@{ text = 'ss' }) }
		'clip' {
			$seconds = Get-Option $opts 'seconds'
			if ($null -eq $seconds) { $seconds = 30 }
			return @(@{ text = "clip $seconds" })
		}
		'closeroblox' { return @(@{ text = 'close Roblox ahk_exe RobloxPlayerBeta.exe' }) }
		'logs' { return @(@{ text = 'log' }) }
		'timers' { return @(@{ text = 'timers' }) }
		'quests' { return @(@{ text = 'quests' }) }
		'goto' { return @(@{ text = 'goto ' + (Get-Option $opts 'where') }) }
		'questloop' { return @(@{ text = 'set AutoQuestLoop ' + (Get-Option $opts 'state') }) }
		'questfields' { return @(@{ text = 'questfields' }) }
		'report' { return @(@{ text = 'report' }) }
		'reset' { return @(@{ text = 'reset' }) }
		'preset' {
			$sub = @($opts)[0]
			if ($sub.name -eq 'list') { return @(@{ text = 'preset' }) }
			return @(@{ text = ('preset ' + $sub.name + ' ' + (Get-Option $sub.options 'name')).Trim() })
		}
		'pcsetup' { return @(@{ text = ('pcsetup ' + (Get-Option $opts 'setting') + ' ' + (Get-Option $opts 'state')).Trim() }) }
		'help' { return @(@{ text = 'help' }) }
		'shift' { return @(@{ text = 'shiftlock ' + (Get-Option $opts 'state') }) }
		'rejoin' {
			$delay = Get-Option $opts 'delay'
			return @(@{ text = ('rejoin ' + $(if ($null -ne $delay) { $delay } else { '' })).Trim() })
		}
		'gather' {
			$slot = Get-Option $opts 'slot'
			if ($null -eq $slot) { $slot = 1 }
			return @(@{ text = "set FieldName$slot " + (Get-Option $opts 'field') })
		}
		'config' {
			$setting = Get-Option $opts 'setting'
			$value = Get-Option $opts 'value'
			if ($null -ne $value -and $value -ne '') { return @(@{ text = "set $setting $value" }) }
			return @(@{ text = "get $setting" })
		}
		'planter' {
			$sub = @($opts)[0]
			$slot = Get-Option $sub.options 'slot'
			$time = Get-Option $sub.options 'time'
			switch ($sub.name) {
				'status' { return @(@{ text = 'planter' }) }
				'harvest' { return @(@{ text = "planter harvest $slot" }) }
				'clear' { return @(@{ text = "planter clear $slot" }) }
				'screenshot' { return @(@{ text = "planter screenshot $slot" }) }
				'smoke' { return @(@{ text = "planter smoking $slot" }) }
				'unsmoke' { return @(@{ text = "set MPlanterSmoking$slot 0" }) }
				'hold' { return @(@{ text = "set MPlanterHold$slot 1" }) }
				'unhold' { return @(@{ text = "set MPlanterHold$slot 0" }) }
				'add' { return @(@{ text = "planter add $time $slot" }) }
				'subtract' { return @(@{ text = "planter sub $time $slot" }) }
			}
		}
	}
	return $null
}

function Send-InteractionReply($interaction, [string]$content, [bool]$ephemeral = $false) {
	$data = @{ content = $content; allowed_mentions = @{ parse = @() } }
	if ($ephemeral) { $data.flags = 64 }
	Invoke-Discord 'POST' "/interactions/$($interaction.id)/$($interaction.token)/callback" @{ type = 4; data = $data } | Out-Null
}

function Write-QueueItem([string]$text, [string]$messageId, [string]$userId, [int]$delay) {
	$notBefore = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() + $delay
	$item = @{ content = $text; id = $messageId; user_id = $userId; notBefore = $notBefore }
	$name = '{0}_{1}' -f [DateTime]::UtcNow.ToString('yyyyMMddHHmmssfff'), ([guid]::NewGuid().ToString('N').Substring(0, 8))
	$tmp = Join-Path $queueDir "$name.tmp"
	[IO.File]::WriteAllText($tmp, (ConvertTo-Json -InputObject $item -Compress), (New-Object Text.UTF8Encoding($false)))
	Move-Item -Path $tmp -Destination (Join-Path $queueDir "$name.json")
}

function Invoke-Interaction($interaction) {
	if ($interaction.type -ne 2) { return } # only application commands
	if ($interaction.channel_id -ne $channelId) {
		Send-InteractionReply $interaction 'Use macro commands in the channel set as the Main Channel in Natro Macro.' $true
		return
	}
	if ($interaction.data.name -eq 'ping') {
		$latency = if ($script:latencyMs -ge 0) { "$($script:latencyMs) ms" } else { 'not measured yet' }
		Send-InteractionReply $interaction "Pong! Macro is online. Gateway latency: $latency"
		return
	}
	$items = Convert-Interaction $interaction.data
	if (-not $items) {
		Send-InteractionReply $interaction 'Unknown command.' $true
		return
	}
	$shown = ($items | ForEach-Object { '`' + $_.text + '`' }) -join ', then '
	Send-InteractionReply $interaction "Running $shown"
	$messageId = ''
	try { $messageId = (Invoke-Discord 'GET' "/webhooks/$($script:appId)/$($interaction.token)/messages/@original").id } catch {}
	$userId = if ($interaction.member) { $interaction.member.user.id } else { $interaction.user.id }
	foreach ($i in $items) {
		$delay = if ($i.delay) { [int]$i.delay } else { 0 }
		Write-QueueItem $i.text $messageId $userId $delay
	}
}

# ---------- gateway ----------

function Send-Gateway($payload) {
	$bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $payload -Depth 10 -Compress))
	$segment = New-Object 'ArraySegment[byte]' -ArgumentList (, $bytes)
	$script:ws.SendAsync($segment, [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).Wait()
}

function Send-Heartbeat {
	Send-Gateway @{ op = 1; d = $script:seq }
	$script:beatSent = [DateTime]::UtcNow
	$script:nextBeat = [DateTime]::UtcNow.AddMilliseconds($script:interval)
	$script:awaitingAck = $true
}

# waits for the next gateway message while keeping the heartbeat going; returns $null when the connection ends
function Receive-Gateway {
	$buffer = New-Object byte[] 65536
	$stream = New-Object IO.MemoryStream
	do {
		$segment = New-Object 'ArraySegment[byte]' -ArgumentList (, $buffer)
		$task = $script:ws.ReceiveAsync($segment, [Threading.CancellationToken]::None)
		while (-not $task.Wait(250)) {
			if (-not (Test-ParentAlive)) { exit }
			if ([DateTime]::UtcNow -ge $script:nextBeat) {
				if ($script:awaitingAck) { Write-Log 'No heartbeat ACK, reconnecting'; return $null } # zombie connection
				Send-Heartbeat
			}
		}
		$result = $task.Result
		if ($result.MessageType -eq [Net.WebSockets.WebSocketMessageType]::Close) {
			Write-Log ("Gateway closed: {0} {1}" -f $result.CloseStatus, $result.CloseStatusDescription)
			return $null
		}
		$stream.Write($buffer, 0, $result.Count)
	} until ($result.EndOfMessage)
	return [Text.Encoding]::UTF8.GetString($stream.ToArray())
}

function Start-Gateway {
	$script:ws = New-Object Net.WebSockets.ClientWebSocket
	$script:ws.ConnectAsync([Uri]'wss://gateway.discord.gg/?v=10&encoding=json', [Threading.CancellationToken]::None).Wait()
	$script:seq = $null
	$script:interval = 41250
	$script:nextBeat = [DateTime]::UtcNow.AddSeconds(60)
	$script:awaitingAck = $false

	while ($script:ws.State -eq [Net.WebSockets.WebSocketState]::Open) {
		$raw = Receive-Gateway
		if ($null -eq $raw) { break }
		$payload = $raw | ConvertFrom-Json
		if ($null -ne $payload.s) { $script:seq = $payload.s }
		switch ($payload.op) {
			10 { # hello
				$script:interval = [int]$payload.d.heartbeat_interval
				$script:nextBeat = [DateTime]::UtcNow.AddMilliseconds($script:interval * (Get-Random -Minimum 0.1 -Maximum 1.0))
				Send-Gateway @{ op = 2; d = @{ token = $token; intents = 0; properties = @{ os = 'windows'; browser = 'natro-macro'; device = 'natro-macro' } } }
			}
			11 { # heartbeat ACK
				$script:awaitingAck = $false
				$script:latencyMs = [int]([DateTime]::UtcNow - $script:beatSent).TotalMilliseconds
			}
			1 { Send-Heartbeat }
			7 { Write-Log 'Gateway asked to reconnect'; return }
			9 { Write-Log 'Gateway session invalid'; Start-Sleep -Seconds (Get-Random -Minimum 2 -Maximum 6); return }
			0 {
				if ($payload.t -eq 'READY') { Write-Log 'Connected to Discord gateway' }
				elseif ($payload.t -eq 'INTERACTION_CREATE') {
					try { Invoke-Interaction $payload.d } catch { Write-Log "Interaction failed: $($_.Exception.Message)" }
				}
			}
		}
	}
}

# ---------- main ----------

# only one helper per Natro folder; a new one waits until the old one has exited
$mutex = [Threading.Mutex]::new($false, 'NatroMacroSlashCommands_' + ($root -replace '[\\/:]', '_'))
try { $null = $mutex.WaitOne() } catch [Threading.AbandonedMutexException] {}

if (-not (Test-Path $queueDir)) { New-Item -ItemType Directory -Path $queueDir | Out-Null }
$script:latencyMs = -1

try {
	$script:appId = (Invoke-Discord 'GET' '/oauth2/applications/@me').id
	$guildId = (Invoke-Discord 'GET' "/channels/$channelId").guild_id
	if (-not $guildId) { Write-Log 'The Main Channel is not in a server, slash commands need a server channel'; exit }
	Invoke-Discord 'PUT' "/applications/$($script:appId)/guilds/$guildId/commands" $commands | Out-Null
	Write-Log "Registered $($commands.Count) slash commands"
} catch {
	Write-Log "Setup failed: $($_.Exception.Message)"
	exit
}

$wait = 5
while (Test-ParentAlive) {
	try {
		Start-Gateway
		$wait = 5
	} catch {
		Write-Log "Gateway error: $($_.Exception.Message)"
		$wait = [Math]::Min($wait * 2, 300)
	} finally {
		if ($script:ws) { $script:ws.Dispose() }
	}
	Start-Sleep -Seconds $wait
}
