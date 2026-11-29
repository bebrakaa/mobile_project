param(
    [Parameter(Mandatory = $true)][guid]$ExpoProjectId,
    [Parameter(Mandatory = $true)][string]$GoogleServicesFile,
    [switch]$CheckConfig
)

$ErrorActionPreference = 'Stop'
$package = 'ru.bebrakaa.roadmonitor'
$servicesPath = (Resolve-Path -LiteralPath $GoogleServicesFile).Path
$services = Get-Content -Encoding UTF8 -LiteralPath $servicesPath -Raw | ConvertFrom-Json
if (-not ($services.client | Where-Object { $_.client_info.android_client_info.package_name -ceq $package })) {
    throw "Укажите google-services.json для Android-пакета $package."
}

$variables = @{
    EXPO_PUBLIC_EAS_PROJECT_ID = $ExpoProjectId.ToString()
    ROAD_MONITOR_GOOGLE_SERVICES_FILE = $servicesPath
    EXPO_PUBLIC_API_URL = 'http://127.0.0.1:4000'
    ROAD_MONITOR_LOCAL_BUILD = '1'
    JAVA_TOOL_OPTIONS = "$env:JAVA_TOOL_OPTIONS -Dfile.encoding=UTF-8".Trim()
}
$previous = @{}
foreach ($name in $variables.Keys) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $variables[$name], 'Process')
}

Push-Location (Join-Path (Split-Path -Parent $PSScriptRoot) 'app')
try {
    if ($CheckConfig) {
        $json = & npx.cmd --no-install expo config --type prebuild --json
        if ($LASTEXITCODE) { throw 'Не удалось проверить конфигурацию Expo.' }
        $config = ($json -join "`n") | ConvertFrom-Json
        if ($config.android.package -cne $package -or $config.android.googleServicesFile -ne $servicesPath -or $config.extra.eas.projectId -ne $ExpoProjectId.ToString()) {
            throw 'Expo не применил путь Firebase или идентификатор проекта.'
        }
        Write-Output 'Конфигурация Expo и пакета Android проверена.'
        return
    }
    & npm.cmd ci --no-audit --no-fund
    if ($LASTEXITCODE) { throw 'Не удалось установить зависимости Android-клиента.' }
    & npx.cmd --no-install expo prebuild --platform android --no-install
    if ($LASTEXITCODE) { throw 'Не удалось подготовить Android-проект.' }
    Push-Location android
    try {
        & .\gradlew.bat ':app:assembleRelease' '-PreactNativeArchitectures=arm64-v8a,x86_64' '--console=plain'
        if ($LASTEXITCODE) { throw 'Gradle не собрал испытательный APK.' }
        Get-Item -LiteralPath '.\app\build\outputs\apk\release\app-release.apk' | Select-Object -ExpandProperty FullName
    } finally { Pop-Location }
} finally {
    Pop-Location
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
