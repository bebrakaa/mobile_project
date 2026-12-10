param(
    [string]$ApiUrl = 'https://road-monitor-api.onrender.com',
    [string]$BundlePath,
    [PSCredential]$Administrator,
    [switch]$ShowAccounts
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
if (-not $BundlePath) { $BundlePath = Join-Path $repo '.local/rustore-accounts.dpapi' }
$BundlePath = [IO.Path]::GetFullPath($BundlePath)
$backupDir = [IO.Path]::GetFullPath((Join-Path $repo '.local')) + [IO.Path]::DirectorySeparatorChar
if (-not $BundlePath.StartsWith($backupDir, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Keep the private account bundle under the ignored .local directory.'
}
$endpoint = [Uri]$ApiUrl
if ($endpoint.Scheme -ne 'https' -and -not ($endpoint.IsLoopback -and $endpoint.Scheme -eq 'http')) {
    throw 'Use an HTTPS API, or HTTP on a local test loopback only.'
}
$ApiUrl = $ApiUrl.TrimEnd('/')

function Invoke-RoadApi($route, $method, $token, $fields) {
    $options = @{ Uri = "$ApiUrl/api$route"; Method = $method; TimeoutSec = 90 }
    if ($token) { $options.Headers = @{ Authorization = "Bearer $token" } }
    if ($null -ne $fields) {
        $options.ContentType = 'application/json; charset=utf-8'
        $options.Body = $fields | ConvertTo-Json -Depth 8 -Compress
    }
    Invoke-RestMethod @options
}

if (Test-Path -LiteralPath $BundlePath) {
    $protected = (Get-Content -LiteralPath $BundlePath -Raw).Trim() | ConvertTo-SecureString
    $bundle = [Net.NetworkCredential]::new('', $protected).Password | ConvertFrom-Json
    if ($bundle.apiUrl -cne $ApiUrl) { throw 'The saved bundle was generated for a different API.' }
} elseif ($ShowAccounts) {
    throw 'Run account preparation first.'
} else {
    $suffix = [guid]::NewGuid().ToString('N').Substring(0,8)
    $displayNames = @{ RESIDENT = 'Алексей Соколов'; MODERATOR = 'Мария Кузнецова'; INSPECTOR = 'Дмитрий Волков' }
    $accounts = foreach ($role in 'RESIDENT', 'MODERATOR', 'INSPECTOR') {
        $label = @{ RESIDENT = 'r'; MODERATOR = 'm'; INSPECTOR = 'i' }[$role]
        [ordered]@{ role = $role; email = "$label$suffix@example.test"
            name = $displayNames[$role]; password = [guid]::NewGuid().ToString('N').Substring(0,16) }
    }
    $bundle = [pscustomobject]@{ apiUrl = $ApiUrl; requestKey = [guid]::NewGuid().ToString(); accounts = $accounts }
    New-Item -ItemType Directory -Path (Split-Path -Parent $BundlePath) -Force | Out-Null
    $bundle | ConvertTo-Json -Depth 5 -Compress | ConvertTo-SecureString -AsPlainText -Force |
        ConvertFrom-SecureString | Set-Content -LiteralPath $BundlePath -Encoding Ascii
}

if ($ShowAccounts) {
    $bundle.accounts | Select-Object role,email,password | Format-List
    return
}

if (-not $Administrator) { $Administrator = Get-Credential -Message 'Enter the demo API administrator email and password' }
if (-not $Administrator) { throw 'Administrator sign-in was cancelled.' }
try {
    $admin = Invoke-RoadApi '/auth/login' POST $null @{ email = $Administrator.UserName.Trim(); password = $Administrator.GetNetworkCredential().Password }
} catch {
    if ([int]$_.Exception.Response.StatusCode -eq 401) {
        throw 'Administrator sign-in rejected by the API (401). Use the application administrator email and password for this server.'
    }
    throw
}
if ($admin.user.role -ne 'ADMIN') { throw 'This account does not have the ADMIN role.' }
$tokens = @{}
foreach ($account in $bundle.accounts) {
    try {
        Invoke-RoadApi '/admin/accounts' POST $admin.token $account | Out-Null
    } catch {
        if ([int]$_.Exception.Response.StatusCode -eq 401) {
            throw "The API rejected the administrator session while creating the $($account.role) account (401)."
        }
        if ([int]$_.Exception.Response.StatusCode -ne 409) { throw }
    }
    try {
        $session = Invoke-RoadApi '/auth/login' POST $null @{ email = $account.email; password = $account.password }
    } catch {
        if ([int]$_.Exception.Response.StatusCode -eq 401) {
            throw "The API rejected sign-in for the $($account.role) test account (401)."
        }
        throw
    }
    if ($session.user.role -cne $account.role) { throw "Unexpected role for $($account.email)." }
    $tokens[$account.role] = $session
}

$catalog = Invoke-RoadApi '/catalog' GET $tokens.RESIDENT.token
if (-not ($catalog.types | Where-Object id -eq 'pothole')) { throw 'The demo defect catalog needs the pothole category.' }
Add-Type -AssemblyName System.Drawing
$image = [Drawing.Bitmap]::new(640,360)
$graphics = [Drawing.Graphics]::FromImage($image)
$stream = [IO.MemoryStream]::new()
try {
    $graphics.Clear([Drawing.Color]::FromArgb(77,77,73))
    $graphics.SmoothingMode = 'AntiAlias'
    $graphics.FillEllipse([Drawing.Brushes]::DimGray,176,112,290,140)
    $graphics.FillEllipse([Drawing.Brushes]::Black,200,125,251,114)
    $graphics.DrawArc([Drawing.Pens]::Gray,177,114,288,135,26,150)
    $image.Save($stream,[Drawing.Imaging.ImageFormat]::Jpeg)
    $photo = [Convert]::ToBase64String($stream.ToArray())
} finally { $graphics.Dispose(); $image.Dispose(); $stream.Dispose() }
$report = Invoke-RoadApi '/reports' POST $tokens.RESIDENT.token @{
    requestKey = $bundle.requestKey; typeId = 'pothole'; latitude = 56.129; longitude = 40.407
    address = 'Владимир, проезд у жилого квартала'
    description = 'На проезжей части образовалась выбоина. В дождь она заполняется водой, и водителям трудно заметить её заранее.'
    photo = $photo
}
if ($report.status -eq 'PENDING') {
    Invoke-RoadApi "/reports/$($report.id)/status" PATCH $tokens.MODERATOR.token @{
        status = 'ACCEPTED'; version = $report.version; inspectorId = $tokens.INSPECTOR.user.id; publish = $true
    } | Out-Null
}
$inspectorReport = Invoke-RoadApi "/reports/$($report.id)" GET $tokens.INSPECTOR.token
if ($inspectorReport.id -ne $report.id) { throw 'The reviewer inspector cannot open the demo report.' }
Write-Output "Demo accounts are ready. Shared sample report: #$($report.id)"
Write-Output "Encrypted bundle: $BundlePath"
