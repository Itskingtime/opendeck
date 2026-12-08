param([string]$Dir = '.', [string]$KeyFile = '.env', [string]$GitDir = '.')
# PRIVACY-SCAN (OD §9.2). Prints file paths and counts only, never what matched. Pass = KEY, KEY-SHAPED and PERSONAL all 0.
$skip = '\\(node_modules|\.git|out|release|data|test-results)\\'
$files = @(Get-ChildItem -Recurse -File -Force -Path $Dir | Where-Object { $_.FullName -notmatch $skip -and $_.Extension -notmatch '^\.(png|ico|jpg|jpeg|gif|woff2?|exe|zip|pdf|docx|xlsx)$' })
$hits = New-Object System.Collections.Generic.List[string]
# 1. The real keys (read from .env here, never printed)
$keys = @(foreach ($n in 'OPENROUTER_API_KEY', 'DEEPSEEK_API_KEY') { $l = @(Get-Content $KeyFile -ErrorAction SilentlyContinue | Where-Object { $_ -match "^\s*$n\s*=" })[0]; if ($l) { ($l -replace "^\s*$n\s*=", '').Trim().Trim('"', "'") } }) | Where-Object { $_ }
foreach ($k in $keys) { $files | Select-String -SimpleMatch -Pattern $k -List | ForEach-Object { $hits.Add("KEY        $($_.Path)") } }
# 2. Anything shaped like a real key
$files | Select-String -Pattern 'sk-or-v1-[0-9a-f]{40,}|\bsk-[0-9a-f]{32,}\b' -List | ForEach-Object { $hits.Add("KEY-SHAPED $($_.Path)") }
# 3. Personal details: the Windows user name and the git name and email of the private repo (whole words only)
$me = @($env:USERNAME, (git -C $GitDir config user.email), (git -C $GitDir config user.name)) | Where-Object { $_ -and $_.Trim().Length -ge 3 } | Select-Object -Unique
foreach ($p in $me) { $rx = '(?<![\w@.])' + [regex]::Escape($p.Trim()) + '(?![\w@])'; $files | Select-String -Pattern $rx -List | ForEach-Object { $hits.Add("PERSONAL   $($_.Path)") } }
# 4. User-folder paths (review each one: a made-up example like C:\Users\me is fine)
$files | Select-String -Pattern '[A-Za-z]:\\{1,2}Users\\{1,2}' -List | ForEach-Object { $hits.Add("PATH       $($_.Path)") }
$hits | Sort-Object -Unique
foreach ($kind in 'KEY', 'KEY-SHAPED', 'PERSONAL', 'PATH') { '{0,-10} {1}' -f $kind, @($hits | Where-Object { $_ -match "^$kind\s" } | Sort-Object -Unique).Count }
"files scanned: $($files.Count)"
exit 0   # git config exits 1 when no name is set; the counts above are the result
