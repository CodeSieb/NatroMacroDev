/*
Token Chase for Natro Macro (GPL-3.0, same as Natro).
While gathering, look for wanted tokens (Royal Jelly, boost tokens, ...) on screen,
walk to the nearest one, walk back to where the pattern was, and let the pattern go on.

Token pictures are PNG files in settings\tokens. Make them with Misc > Token Chase... > Add token picture
(hover the token in Roblox, press F8). A file named "Royal Jelly.png" or "Royal Jelly-2.png" is the token
"Royal Jelly", so you can give one token several pictures (it spins, so 2-3 angles find it more often).
TokenChaseList is a comma separated list of token names to chase. Blank = every picture in the folder.
*/

nm_TokenNames() {
	names := Map(), names.CaseSense := 0
	loop files A_WorkingDir "\settings\tokens\*.png"
		names[RegExReplace(SubStr(A_LoopFileName, 1, -4), "-\d+$")] := 1
	out := []
	for n in names
		out.Push(n)
	return out
}

nm_TokenChase() {
	global TokenChase, TokenChaseList, TokenChaseWalk, TokenChaseVariation, MoveSpeedNum
		, FieldName, FwdKey, BackKey, LeftKey, RightKey, currentWalk, windowX, windowY, windowWidth, windowHeight
	static tokens := [], loadedList := "-", lastLoad := 0, lastChase := 0, chases := 0
	if !TokenChase || (nowUnix() - lastChase < 3)
		return 0

	; (re)load the pictures when the list changes or every minute (new pictures)
	if (loadedList != TokenChaseList) || (nowUnix() - lastLoad > 60) {
		for t in tokens
			Gdip_DisposeImage(t.bm)
		tokens := [], loadedList := TokenChaseList, lastLoad := nowUnix()
		want := Map(), want.CaseSense := 0
		for n in StrSplit(TokenChaseList, ",", " `t")
			if (n != "")
				want[n] := 1
		loop files A_WorkingDir "\settings\tokens\*.png" {
			name := RegExReplace(SubStr(A_LoopFileName, 1, -4), "-\d+$")
			if (want.Count = 0) || want.Has(name)
				if (bm := Gdip_CreateBitmapFromFile(A_LoopFileFullPath))
					tokens.Push({name: name, bm: bm, w: Gdip_GetImageWidth(bm), h: Gdip_GetImageHeight(bm)})
		}
	}
	if !tokens.Length
		return 0

	hwnd := GetRobloxHWND()
	if !hwnd
		return 0
	offsetY := GetYOffset(hwnd)
	GetRobloxClientPos(hwnd)
	; play area around the player: leave out the top bar, buffs, hotbar and side menus
	rx := windowWidth // 8, ry := offsetY + windowHeight // 8
	rw := windowWidth * 3 // 4, rh := windowHeight * 3 // 4 - offsetY
	if (rw < 100 || rh < 100)
		return 0
	; the player stands about in the middle of the screen, a bit below the centre
	px := windowWidth // 2 - rx, py := windowHeight * 55 // 100 - ry

	pBM := Gdip_BitmapFromScreen(windowX + rx "|" windowY + ry "|" rw "|" rh)
	best := 0, bestD := 0
	for t in tokens {
		if (Gdip_ImageSearch(pBM, t.bm, &list, , , , , TokenChaseVariation, , 1, 5) < 1)
			continue
		for line in StrSplit(list, "`n") {
			xy := StrSplit(line, ",")
			if (xy.Length < 2)
				continue
			dx := xy[1] + t.w // 2 - px, dy := xy[2] + t.h // 2 - py
			d := dx * dx + dy * dy
			if (!best || d < bestD)
				best := {name: t.name, dx: dx, dy: dy}, bestD := d
		}
	}
	Gdip_DisposeImage(pBM)
	if !best
		return 0
	; right under the player = already being picked up
	if (bestD < (windowHeight // 30) ** 2)
		return 0

	; pixels -> key hold time. 100% walk = about 1.4 ms per pixel at 1080p and 28 move speed;
	; things further up the screen are further away (camera tilt), so up/down counts 1.5x
	speed := (MoveSpeedNum > 0) ? MoveSpeedNum : 28
	k := 1.4 * (1080 / windowHeight) * (TokenChaseWalk / 100) * (28 / speed)
	tx := Min(Round(Abs(best.dx) * k), 2500), ty := Min(Round(Abs(best.dy) * k * 1.5), 2500)
	kx := (best.dx > 0) ? RightKey : LeftKey, kx2 := (best.dx > 0) ? LeftKey : RightKey
	ky := (best.dy > 0) ? BackKey : FwdKey, ky2 := (best.dy > 0) ? FwdKey : BackKey

	; pause the pattern walk (F16 lets go of its keys and puts them back when it goes on)
	DetectHiddenWindows 1
	paused := 0
	if (currentWalk.pid && WinExist("ahk_class AutoHotkey ahk_pid " currentWalk.pid) && GetKeyState("F14")) {
		Send "{F16}"
		paused := 1
		Sleep 80
	}

	chases++, lastChase := nowUnix()
	nm_setStatus("Chasing", best.name " token")
	nm_TokenHold(kx, tx), nm_TokenHold(ky, ty)
	Sleep 250 ; let the token be picked up
	nm_TokenHold(ky2, ty), nm_TokenHold(kx2, tx)

	if paused
		Send "{F16}"
	nm_setStatus("Gathering", FieldName)
	nm_TokenLog(best.name)
	return 1
}

nm_TokenHold(key, ms) {
	if (ms < 30)
		return
	Send "{" key " down}"
	Sleep ms
	Send "{" key " up}"
}

; count per token for the dashboard: settings\dashboard\tokens.json {"total":n,"tokens":{"Royal Jelly":n},"last":"name","time":unix}
nm_TokenLog(name) {
	static path := A_WorkingDir "\settings\dashboard\tokens.json"
	try obj := JSON.parse(FileRead(path, "UTF-8"))
	if !IsSet(obj) || !(obj is Map)
		obj := Map()
	if !obj.Has("tokens") || !(obj["tokens"] is Map)
		obj["tokens"] := Map()
	obj["tokens"][name] := (obj["tokens"].Has(name) ? obj["tokens"][name] : 0) + 1
	obj["total"] := (obj.Has("total") ? obj["total"] : 0) + 1
	obj["last"] := name, obj["time"] := nowUnix()
	try {
		DirCreate A_WorkingDir "\settings\dashboard"
		f := FileOpen(path, "w", "UTF-8-RAW"), f.Write(JSON.stringify(obj)), f.Close()
	}
}

; Misc > Token Chase...
nm_TokenChaseGui(*) {
	global TokenChaseGui, TokenChase, TokenChaseList, TokenChaseWalk, TokenChaseVariation, MainGui
	try TokenChaseGui.Destroy()
	TokenChaseGui := Gui("+AlwaysOnTop -MinimizeBox +Owner" MainGui.Hwnd, "Token Chase")
	TokenChaseGui.OnEvent("Close", (*) => TokenChaseGui.Destroy())
	TokenChaseGui.SetFont("s8 cDefault Norm", "Tahoma")
	TokenChaseGui.Add("Text", "x10 y8 w300 h42", "While gathering, Natro looks for these tokens on screen, walks to the nearest one and back, then goes on with the pattern. Ticked = chased. None ticked = all.")
	TokenChaseGui.Add("CheckBox", "x10 y54 vTokenChase Checked" TokenChase, "Chase tokens while gathering").OnEvent("Click", nm_TokenChaseSave)
	lv := TokenChaseGui.Add("ListView", "x10 y76 w300 h130 Checked -Hdr vTokenChaseLV", ["Token"])
	lv.OnEvent("ItemCheck", nm_TokenChaseSave)
	TokenChaseGui.Add("Text", "x10 y214", "Walk distance %:")
	TokenChaseGui.Add("Edit", "x100 y211 w40 h18 Number vTokenChaseWalk", TokenChaseWalk).OnEvent("Change", nm_TokenChaseSave)
	TokenChaseGui.Add("Text", "x160 y214", "Match tolerance:")
	TokenChaseGui.Add("Edit", "x250 y211 w40 h18 Number vTokenChaseVariation", TokenChaseVariation).OnEvent("Change", nm_TokenChaseSave)
	TokenChaseGui.Add("Button", "x10 y236 w145 h22", "Add token picture (F8)").OnEvent("Click", nm_TokenCapture)
	TokenChaseGui.Add("Button", "x165 y236 w145 h22", "Open pictures folder").OnEvent("Click", (*) => (DirCreate(A_WorkingDir "\settings\tokens"), Run('explorer.exe "' A_WorkingDir '\settings\tokens"')))
	nm_TokenChaseFill()
	TokenChaseGui.Show("w320 h266")
}

nm_TokenChaseFill() {
	global TokenChaseGui, TokenChaseList, TokenChaseFilling := 1
	lv := TokenChaseGui["TokenChaseLV"]
	lv.Delete()
	want := Map(), want.CaseSense := 0
	for n in StrSplit(TokenChaseList, ",", " `t")
		if (n != "")
			want[n] := 1
	names := nm_TokenNames()
	for n in names
		lv.Add(want.Has(n) ? "Check" : "", n)
	if !names.Length
		lv.Add("", "(no pictures yet: press Add token picture)")
	TokenChaseFilling := 0
}

nm_TokenChaseSave(*) {
	global TokenChaseGui, TokenChase, TokenChaseList, TokenChaseWalk, TokenChaseVariation, TokenChaseFilling
	if (IsSet(TokenChaseFilling) && TokenChaseFilling)
		return
	TokenChase := TokenChaseGui["TokenChase"].Value
	lv := TokenChaseGui["TokenChaseLV"], list := "", row := 0
	while (row := lv.GetNext(row, "Checked"))
		if !InStr(t := lv.GetText(row), "(no pictures")
			list .= (list ? "," : "") t
	TokenChaseList := list
	w := TokenChaseGui["TokenChaseWalk"].Value, v := TokenChaseGui["TokenChaseVariation"].Value
	if IsInteger(w) && (w >= 10) && (w <= 400)
		TokenChaseWalk := Integer(w)
	if IsInteger(v) && (v >= 0) && (v <= 120)
		TokenChaseVariation := Integer(v)
	IniWrite TokenChase, "settings\nm_config.ini", "Gather", "TokenChase"
	IniWrite TokenChaseList, "settings\nm_config.ini", "Gather", "TokenChaseList"
	IniWrite TokenChaseWalk, "settings\nm_config.ini", "Gather", "TokenChaseWalk"
	IniWrite TokenChaseVariation, "settings\nm_config.ini", "Gather", "TokenChaseVariation"
}

; hover a token in Roblox and press F8: saves a 40x40 picture around the mouse
nm_TokenCapture(*) {
	global TokenChaseGui
	ToolTip "Hover the middle of a token in Roblox and press F8 (Esc = cancel)"
	ih := InputHook("L0 T20", "{F8}{Esc}")
	ih.Start(), ih.Wait()
	ToolTip
	if (ih.EndKey != "F8")
		return
	CoordMode "Mouse", "Screen"
	MouseGetPos &mx, &my
	pBM := Gdip_BitmapFromScreen(mx - 20 "|" my - 20 "|40|40")
	ib := InputBox("Name of this token (e.g. Royal Jelly). Use the same name again for another angle.", "Token Chase", "w300 h130")
	if (ib.Result != "OK") || !(name := Trim(RegExReplace(ib.Value, "[^A-Za-z0-9 ]")))
		return Gdip_DisposeImage(pBM)
	DirCreate A_WorkingDir "\settings\tokens"
	file := A_WorkingDir "\settings\tokens\" name ".png", i := 1
	while FileExist(file)
		file := A_WorkingDir "\settings\tokens\" name "-" (++i) ".png"
	Gdip_SaveBitmapToFile(pBM, file)
	Gdip_DisposeImage(pBM)
	try nm_TokenChaseFill()
}
