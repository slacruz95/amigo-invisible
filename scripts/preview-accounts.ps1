$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$env:JAVA_HOME = 'C:\Development\java\jdk-21'
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
$localConfiguration = Join-Path $projectRoot 'functions\.env.local'
if (-not (Test-Path -LiteralPath $localConfiguration)) {
    Set-Content -LiteralPath $localConfiguration -Value @('INVITATION_EMAIL_ENABLED=false', 'REQUIRE_VERIFIED_EMAIL=false')
}
Set-Location -LiteralPath $projectRoot
firebase emulators:start --project demo-amigo-invisible --only auth,firestore,functions,hosting --non-interactive
