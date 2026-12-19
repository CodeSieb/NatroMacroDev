; Windows settings toggles, done by submacros\WinSetup.ps1 (used by natro_macro.ahk and Status.ahk):
;   "display": macro-ready display settings (100% scale on every screen, 1920x1080 on the main screen)
;   "lid":     keep awake with the lid closed (lid does nothing, no sleep, hibernate or screen off)
; Turning one on saves the old settings in settings\winsetup, turning it off puts them back.

; action: "display-on", "display-off", "lid-on" or "lid-off"; returns {ok: 1 or 0, text: message lines}
nm_WinSetup(action) {
	result := A_WorkingDir "\settings\winsetup\result.txt"
	try FileDelete result
	try RunWait 'powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' A_ScriptDir '\WinSetup.ps1" -Action ' action ' -Dir "' A_WorkingDir '"', A_WorkingDir, "Hide"
	catch as e
		return {ok: 0, text: "Could not start PowerShell: " e.Message}
	try text := FileRead(result, "UTF-8")
	catch
		return {ok: 0, text: "The settings script gave no answer. See settings\winsetup\log.txt."}
	lines := StrSplit(Trim(text, "`r`n `t"), "`n", "`r")
	ok := (lines.Length > 0 && lines[1] = "ok") ? 1 : 0
	out := ""
	for i, line in lines
		if (i > 1)
			out .= ((out = "") ? "" : "`n") line
	return {ok: ok, text: out}
}

; which: "display" or "lid"; 1 while the toggle is on (its old settings are saved)
nm_WinSetupIsOn(which) => FileExist(A_WorkingDir "\settings\winsetup\" ((which = "lid") ? "power" : "display") "_saved.json") ? 1 : 0
