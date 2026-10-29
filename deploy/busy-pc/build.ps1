# Builds deploy\busy-pc\dist\sk-busy-sync.zip: only what the sync needs on the BUSY PC. No website code, no .env.
#   powershell -ExecutionPolicy Bypass -File deploy\busy-pc\build.ps1
# Needs internet once (npm writes the lockfile that pins every dependency for `npm ci` on the BUSY PC).
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$dist = Join-Path $PSScriptRoot "dist"
$stage = Join-Path $dist "sk-busy-sync"
$zip = Join-Path $dist "sk-busy-sync.zip"

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force "$stage\scripts\busy-sync" | Out-Null

Copy-Item "$repo\scripts\busy-query.mjs" "$stage\scripts\" # assertReadOnly, imported by sql.mjs
foreach ($f in "busy.mjs", "check.mjs", "index.mjs", "mapping.mjs", "server.mjs", "sql.mjs", "store.mjs", "busy-schema-baseline.json", "catalog-exclusions.json") {
  Copy-Item "$repo\scripts\busy-sync\$f" "$stage\scripts\busy-sync\"
}
Copy-Item "$PSScriptRoot\.env.example", "$PSScriptRoot\register-tasks.ps1", "$PSScriptRoot\README.md" $stage

# The two runtime dependencies, at the website repo's pinned versions.
$deps = (Get-Content "$repo\package.json" -Raw | ConvertFrom-Json).dependencies
$pkg = [ordered]@{
  name = "sk-busy-sync"
  private = $true
  scripts = [ordered]@{
    check = "node scripts/busy-sync/check.mjs"
    "dry-run" = "node scripts/busy-sync/index.mjs full --dry-run"
    full = "node scripts/busy-sync/index.mjs full --live"
  }
  dependencies = [ordered]@{ "@supabase/supabase-js" = $deps."@supabase/supabase-js"; mssql = $deps.mssql }
}
# No BOM: npm can't parse a package.json that starts with one (Windows PowerShell's utf8 adds it).
[IO.File]::WriteAllText("$stage\package.json", ($pkg | ConvertTo-Json -Depth 3), [Text.UTF8Encoding]::new($false))

Push-Location $stage
try { npm install --package-lock-only --ignore-scripts --no-audit --no-fund | Out-Null; if ($LASTEXITCODE) { throw "npm failed" } }
finally { Pop-Location }

if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path "$stage\*" -DestinationPath $zip
Get-ChildItem $stage -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($stage.Length + 1) }
"built $zip ($([math]::Round((Get-Item $zip).Length / 1KB)) KB)"
