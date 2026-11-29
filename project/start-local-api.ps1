param([Parameter(Mandatory = $true)][string]$PostgresBin, [switch]$EnablePush)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$state = Join-Path $repo $(if ($EnablePush) { '.local/push-api' } else { '.local/manual-api' })
$data = Join-Path $state 'postgres'
$dbPort = if ($EnablePush) { 55442 } else { 55441 }
$pgCtl = Join-Path $PostgresBin 'pg_ctl.exe'
$initDb = Join-Path $PostgresBin 'initdb.exe'
if (!(Test-Path -LiteralPath $pgCtl) -or !(Test-Path -LiteralPath $initDb)) {
    throw 'Укажите каталог bin установленного PostgreSQL с pg_ctl.exe и initdb.exe.'
}

function Confirm-ExitCode {
    param([int]$Code, [string]$Action)
    if ($Code -ne 0) { throw "$Action (код $Code)." }
}

New-Item -ItemType Directory -Force $state | Out-Null
$secretsPath = Join-Path $state 'credentials.json'
if (!(Test-Path -LiteralPath $secretsPath)) {
    $random = node -p "JSON.stringify(Array.from({length:2},()=>require('node:crypto').randomBytes(32).toString('hex')))"
    Confirm-ExitCode $LASTEXITCODE 'Не удалось создать секреты'
    [IO.File]::WriteAllText($secretsPath, $random)
}
$secrets = Get-Content -LiteralPath $secretsPath -Raw | ConvertFrom-Json
if (!(Test-Path -LiteralPath (Join-Path $data 'PG_VERSION'))) {
    $passwordFile = Join-Path $state 'initdb-password'
    try {
        [IO.File]::WriteAllText($passwordFile, $secrets[0] + "`n")
        & $initDb -D $data -U road_local -A scram-sha-256 -E UTF8 --no-locale "--pwfile=$passwordFile"
        Confirm-ExitCode $LASTEXITCODE 'Не удалось создать локальную базу'
    } finally {
        if (Test-Path -LiteralPath $passwordFile) { Remove-Item -LiteralPath $passwordFile }
    }
}

$started = $false
Push-Location (Join-Path $repo 'server')
try {
    & $pgCtl status -D $data | Out-Null
    if ($LASTEXITCODE -ne 0) {
        & $pgCtl -D $data -l (Join-Path $state 'postgres.log') -o "-h 127.0.0.1 -p $dbPort" -w start
        Confirm-ExitCode $LASTEXITCODE 'Не удалось запустить PostgreSQL'
        $started = $true
    }

    $env:DATABASE_URL = "postgresql://road_local:$($secrets[0])@127.0.0.1:${dbPort}/postgres"
    $env:JWT_SECRET = $secrets[1]
    $env:HOST = '127.0.0.1'
    $env:PORT = '4000'
    $env:PUSH_ENABLED = if ($EnablePush) { '1' } else { '0' }
    npm.cmd ci --no-audit --no-fund
    Confirm-ExitCode $LASTEXITCODE 'Не удалось установить зависимости'
    npm.cmd run generate
    Confirm-ExitCode $LASTEXITCODE 'Не удалось сгенерировать Prisma Client'
    npm.cmd run migrate
    Confirm-ExitCode $LASTEXITCODE 'Не удалось применить миграции'
    $env:INSPECTOR_EMAIL = 'inspector@example.test'
    $env:INSPECTOR_PASSWORD = 'RoadTestInspector2026'
    npm.cmd run seed
    Confirm-ExitCode $LASTEXITCODE 'Не удалось заполнить справочники'
    $env:INSPECTOR_EMAIL = 'inspector2@example.test'
    $env:INSPECTOR_PASSWORD = 'RoadTestInspector2026'
    $env:INSPECTOR_NAME = 'Инспектор 2'
    $env:CONTRACTOR_EMAIL = 'contractor@example.test'
    $env:CONTRACTOR_PASSWORD = 'RoadTestContractor2026'
    $env:GIS_EMAIL = 'gis@example.test'
    $env:GIS_PASSWORD = 'RoadTestGis2026'
    $env:ADMIN_EMAIL = 'admin@example.test'
    $env:ADMIN_PASSWORD = 'RoadTestAdmin2026'
    $env:MODERATOR_EMAIL = 'moderator@example.test'
    $env:MODERATOR_PASSWORD = 'RoadTestModerator2026'
    $env:ENGINEER_EMAIL = 'engineer@example.test'
    $env:ENGINEER_PASSWORD = 'RoadTestEngineer2026'
    $env:ANALYST_EMAIL = 'analyst@example.test'
    $env:ANALYST_PASSWORD = 'RoadTestAnalyst2026'
    npm.cmd run seed
    Confirm-ExitCode $LASTEXITCODE 'Не удалось создать тестовые служебные аккаунты'
    npm.cmd start
    Confirm-ExitCode $LASTEXITCODE 'Сервер завершился с ошибкой'
} finally {
    Pop-Location
    if ($started) { & $pgCtl -D $data -m fast -w stop }
}
