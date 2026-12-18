# Natro web dashboard

A local web page that shows what Natro Macro is doing and lets you control it from a browser.

* Turn it on or off in **Status tab > Web Dashboard** (on by default), then click **Open Dashboard**
  or use the tray menu item **Open Web Dashboard**. The address is `http://localhost:8070/`.
* Pages: Overview (live status, honey, planters, nectars), Analytics (honey per hour, where the time
  went, gather time per field, planter harvests, events), Hourly graphs (honey per hour, honey,
  backpack, buffs), Remote control (start, pause, stop, rejoin, screenshot) and the Activity log.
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
