# 註冊 Windows 定時任務「圍爐網站健康檢查」：每小時跑一次 tools/healthcheck.mjs --notify（唯讀），有警告／故障推到手機 ntfy（~/.ntfy_topic）。
# 不跳視窗：用 pythonw 啟動 tools/healthcheck_task.pyw，它再以 CREATE_NO_WINDOW 跑 node（同 competition-kb 的進度監看作法）。
# 本人自己執行（程式不會自己建排程）：
#   powershell -ExecutionPolicy Bypass -File "<repo>\tools\install_healthcheck.ps1"
# 移除：Unregister-ScheduledTask -TaskName "圍爐網站健康檢查" -Confirm:$false
# 紀錄：tools\_healthcheck.log（每次一行，有問題的項目縮排列在下面）
$python = (Get-Command pythonw -ErrorAction SilentlyContinue).Source
if (-not $python) {
  $plain = (Get-Command python).Source
  $beside = Join-Path (Split-Path $plain) "pythonw.exe"
  if (Test-Path $beside) { $python = $beside } else { $python = $plain; Write-Warning "找不到 pythonw.exe，背景執行時可能會閃黑窗" }
}
$script = Join-Path $PSScriptRoot "healthcheck_task.pyw"
$action = New-ScheduledTaskAction -Execute $python -Argument "`"$script`"" -WorkingDirectory (Split-Path $PSScriptRoot)
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName "圍爐網站健康檢查" -Action $action -Trigger $trigger -Settings $settings -Description "每小時檢查 succession-registrar.pages.dev（唯讀），有問題推手機" -Force | Out-Null
Write-Output "已註冊「圍爐網站健康檢查」（每小時）。紀錄在 tools\_healthcheck.log"
