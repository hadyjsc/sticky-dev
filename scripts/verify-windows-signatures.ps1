param(
  [string[]]$Paths = @()
)

$ErrorActionPreference = 'Stop'

if ($Paths.Count -eq 0) {
  $bundle = Join-Path $PSScriptRoot '..\src-tauri\target\release\bundle'
  $Paths = @(
    (Join-Path $bundle 'msi\*.msi'),
    (Join-Path $bundle 'nsis\*-setup.exe')
  )
}

$files = @()
$failed = $false
foreach ($pattern in $Paths) {
  $found = @(Get-ChildItem -Path $pattern -File -ErrorAction SilentlyContinue)
  if ($found.Count -eq 0) {
    Write-Host "No installer found for $pattern"
    $failed = $true
  } else {
    $files += $found
  }
}

$expectedThumbprint = $env:STICKYDEV_CERT_THUMBPRINT
if ($expectedThumbprint) {
  $expectedThumbprint = $expectedThumbprint.Trim().ToUpperInvariant()
}

foreach ($file in $files) {
  $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
  if ($signature.Status -ne 'Valid') {
    Write-Host "Invalid Authenticode signature: $($file.FullName)"
    Write-Host "  Status: $($signature.Status)"
    Write-Host "  Message: $($signature.StatusMessage)"
    $failed = $true
    continue
  }
  if (-not $signature.SignerCertificate) {
    Write-Host "Missing signer certificate: $($file.FullName)"
    $failed = $true
    continue
  }
  if (
    $expectedThumbprint -and
    $signature.SignerCertificate.Thumbprint.ToUpperInvariant() -ne $expectedThumbprint
  ) {
    Write-Host "Unexpected signer certificate for $($file.FullName)"
    Write-Host "  Expected: $expectedThumbprint"
    Write-Host "  Actual: $($signature.SignerCertificate.Thumbprint)"
    $failed = $true
    continue
  }
  if (-not $signature.TimeStamperCertificate) {
    Write-Host "Missing timestamp signature: $($file.FullName)"
    $failed = $true
    continue
  }
  Write-Host "Valid Authenticode signature: $($file.FullName)"
  Write-Host "  Signer: $($signature.SignerCertificate.Subject)"
  Write-Host "  Thumbprint: $($signature.SignerCertificate.Thumbprint)"
}

if ($failed) {
  exit 1
}
