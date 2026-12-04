# Copy GEMINI_API_KEY from worker/.env into the Cloudflare Worker secret (the key is never printed).
# ASCII only: Windows PowerShell 5.1 misreads UTF-8 files without BOM.
$envFile = Join-Path $PSScriptRoot "..\worker\.env"
$line = Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -match '^\s*GEMINI_API_KEY\s*=' } | Select-Object -First 1
if (-not $line) { Write-Host "GEMINI_API_KEY not found in worker/.env"; exit 1 }
$key = ($line -split '=', 2)[1].Trim().Trim('"').Trim("'")
if (-not $key) { Write-Host "GEMINI_API_KEY is empty in worker/.env"; exit 1 }
Push-Location $PSScriptRoot
try { $key | npx wrangler secret put GEMINI_API_KEY } finally { Pop-Location }
