param(
    [string]$GameUrl = 'https://camera-br.camera-br.workers.dev/'
)

$ErrorActionPreference = 'Stop'
$target = $null
if (![Uri]::TryCreate($GameUrl, [UriKind]::Absolute, [ref]$target) -or
    $target.Scheme -ne 'https' -or $target.UserInfo -or
    $target.AbsolutePath -ne '/' -or $target.Query -or $target.Fragment) {
    throw 'Supply the HTTPS URL of the hosted game, without a path or query.'
}

$origin = $target.GetLeftPart([UriPartial]::Authority)
Write-Host "Hosted game: $origin"
Write-Host 'This permanently deletes the hosted match, teams, players, sessions, photos and archives.'
if ((Read-Host 'Type WIPE to confirm') -cne 'WIPE') {
    Write-Host 'Cancelled. No data was deleted.'
    exit 0
}

$secret = Read-Host 'GAME_WIPE_SECRET' -AsSecureString
$secretBuffer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
try {
    $authorization = 'Bearer ' + [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretBuffer)
    $request = @{
        Uri = "$origin/api/wipe-game"
        Method = 'Post'
        Headers = @{ Authorization = $authorization }
        MaximumRedirection = 0
        TimeoutSec = 30
    }
    $result = Invoke-RestMethod @request
    if ($result.wiped -ne $true) {
        throw 'The Worker did not confirm that the game was wiped.'
    }
    Write-Host 'Hosted game wiped. The local game was not changed.'
} finally {
    $authorization = $null
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretBuffer)
    $secret.Dispose()
}
