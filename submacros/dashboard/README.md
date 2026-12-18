# Natro web dashboard

A local web page that shows what Natro Macro is doing and lets you control it from a browser.

* Turn it on or off in **Status tab > Web Dashboard** (on by default), then click **Open Dashboard**
  or use the tray menu item **Open Web Dashboard**. The address is `http://localhost:8070/`.
* Dashboard: Overview (live status, honey, planters, nectars, quests), Analytics, Hourly graphs and
  Hourly reports.
* Macro: Remote control (start, pause, stop, rejoin, Roblox actions, screenshot, update, alerts),
  Planters, Fields & settings (gather fields and every setting `?set` accepts) and Presets.
* Tools: Commands (run any bot command, the answer shows on the page), Clips, Logs (activity, debug
  log, Copy log for help) and Backup (download or load a settings zip).
* Commands from the page run like Discord commands, also without Discord. While one runs, the
  messages it would send are kept in `settings/dashboard/replies` (for a day) instead of sent.
* To open it from a phone on the same Wi-Fi, tick **Allow other devices on my network**, set an
  access key of at least 4 letters or digits, and accept the one-time admin prompt. Then open
  `http://<this PC's IP>:8070/?key=<your key>` once on the phone.

How it works:

* `submacros/Dashboard.ps1` is a small web server (PowerShell, no installs), started by `Status.ahk`.
* `Status.ahk` writes `settings/dashboard/live.json` and `settings/dashboard/events.tsv` and runs the
  commands the page sends (`settings/dashboard/commands`).
* `StatMonitor.ahk` writes one line per minute to `settings/dashboard/samples.csv` (honey from OCR,
  backpack and buffs). It now also runs when Discord reports are off, but then sends no reports.
* Server log: `settings/dashboard_log.txt`.
