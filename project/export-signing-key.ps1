param(
    [Parameter(Mandatory = $true)][string]$Destination,
    [Security.SecureString]$NewPassword
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$source = Join-Path $repo '.local/release-signing/road-monitor.p12'
$passwordFile = Join-Path $repo '.local/release-signing/password.dpapi'
$target = [IO.Path]::GetFullPath($Destination)
if (Test-Path -LiteralPath $target) { throw 'Файл назначения уже существует. Выберите новый путь.' }
if (-not $NewPassword) { $NewPassword = Read-Host 'Новый пароль резервной копии ключа' -AsSecureString }
$password = [Net.NetworkCredential]::new('', $NewPassword).Password
if ($password.Length -lt 12) { throw 'Используйте пароль длиной от 12 символов.' }
$previousSource = $env:ROAD_SOURCE_PASSWORD
$previousTarget = $env:ROAD_BACKUP_PASSWORD
try {
    $secure = (Get-Content -LiteralPath $passwordFile -Raw).Trim() | ConvertTo-SecureString
    $env:ROAD_SOURCE_PASSWORD = [Net.NetworkCredential]::new('', $secure).Password
    $env:ROAD_BACKUP_PASSWORD = $password
    & keytool.exe -importkeystore -srckeystore $source -srcstoretype PKCS12 -srcstorepass:env ROAD_SOURCE_PASSWORD -srcalias road-monitor -destkeystore $target -deststoretype PKCS12 -deststorepass:env ROAD_BACKUP_PASSWORD -noprompt
    if ($LASTEXITCODE) { throw 'Не удалось экспортировать ключ подписи.' }
    $original = & keytool.exe -exportcert -rfc -keystore $source -alias road-monitor -storepass:env ROAD_SOURCE_PASSWORD
    if ($LASTEXITCODE) { throw 'Не удалось прочитать исходный сертификат.' }
    $backup = & keytool.exe -exportcert -rfc -keystore $target -alias road-monitor -storepass:env ROAD_BACKUP_PASSWORD
    if ($LASTEXITCODE -or ($original -join '') -cne ($backup -join '')) {
        throw 'Сертификат резервной копии не совпадает с исходным.'
    }
    Write-Output "Ключ экспортирован и сертификат проверен. Файл: $target"
} finally {
    $env:ROAD_SOURCE_PASSWORD = $previousSource
    $env:ROAD_BACKUP_PASSWORD = $previousTarget
    Remove-Variable password -ErrorAction SilentlyContinue
}
