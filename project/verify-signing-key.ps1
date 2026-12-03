param(
    [Parameter(Mandatory = $true)][string]$Backup,
    [ValidatePattern('^[0-9a-fA-F]{64}$')]
    [string]$ExpectedCertificateSha256 = 'eafd768d459e03b44ac9f312963830a7a61b7304e7682962315a476b054163f8',
    [Security.SecureString]$Password
)

$ErrorActionPreference = 'Stop'
$path = (Resolve-Path -LiteralPath $Backup).Path
if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Select the PKCS12 backup file.' }
if (-not $Password) { $Password = Read-Host 'Enter the backup password' -AsSecureString }
$previous = $env:ROAD_BACKUP_PASSWORD
try {
    $env:ROAD_BACKUP_PASSWORD = [Net.NetworkCredential]::new('', $Password).Password
    $pem = & keytool.exe -exportcert -rfc -keystore $path -storetype PKCS12 -alias road-monitor -storepass:env ROAD_BACKUP_PASSWORD
    if ($LASTEXITCODE) { throw 'Could not open the backup or read its certificate.' }
    $certificate = [Convert]::FromBase64String((($pem -join '') -replace '-----BEGIN CERTIFICATE-----|-----END CERTIFICATE-----|\s+', ''))
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $digest = [BitConverter]::ToString($sha.ComputeHash($certificate)).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
    if ($digest -ne $ExpectedCertificateSha256) { throw "Certificate does not match the APK signing certificate. Found: $digest" }

    # keytool must unlock and use the private key to sign this request.
    & keytool.exe -certreq -keystore $path -storetype PKCS12 -alias road-monitor -storepass:env ROAD_BACKUP_PASSWORD -keypass:env ROAD_BACKUP_PASSWORD | Out-Null
    if ($LASTEXITCODE) { throw 'The certificate matches, but the private key could not sign a request.' }
    Write-Output "Backup verified. Private key usable. Certificate SHA-256: $digest"
} finally {
    $env:ROAD_BACKUP_PASSWORD = $previous
}
