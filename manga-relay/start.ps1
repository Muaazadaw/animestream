# Starts the MangaFire image relay (server.mjs) and a Cloudflare tunnel to it.
# Leave the window open while mayoi.co should be able to read MangaFire chapters.
#
#   powershell -ExecutionPolicy Bypass -File .\manga-relay\start.ps1

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$store = Join-Path $env:USERPROFILE ".mayoi-relay"
$cloudflared = Join-Path $store "cloudflared.exe"
$keyFile = Join-Path $store "key.txt"
$urlFile = Join-Path $store "url.txt"
$relayLog = Join-Path $store "relay.log"
$relayErrLog = Join-Path $store "relay.err.log"
$tunnelLog = Join-Path $store "tunnel.log"

New-Item -ItemType Directory -Force -Path $store | Out-Null

if (-not (Test-Path $keyFile)) {
  ([guid]::NewGuid().ToString("N")) | Set-Content -NoNewline $keyFile
  Write-Host "Created a new key at $keyFile"
}
$key = (Get-Content $keyFile -Raw).Trim()

if (-not (Test-Path $cloudflared)) {
  Write-Host "Downloading cloudflared…"
  curl.exe -sSL --max-time 180 -o $cloudflared "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
  if (-not (Test-Path $cloudflared)) { throw "Could not download cloudflared.exe into $store" }
}

$env:MANGA_IMAGE_KEY = $key
Remove-Item $relayLog, $relayErrLog, $tunnelLog -ErrorAction SilentlyContinue

Write-Host "Starting the relay on http://127.0.0.1:8787…"
$node = Start-Process -FilePath "node" -ArgumentList "`"$(Join-Path $root 'server.mjs')`"" `
  -RedirectStandardOutput $relayLog -RedirectStandardError $relayErrLog -PassThru -WindowStyle Hidden

try {
  Start-Sleep -Seconds 1
  Write-Host "Opening a Cloudflare tunnel…"
  $tunnel = Start-Process -FilePath $cloudflared `
    -ArgumentList "tunnel", "--url", "http://127.0.0.1:8787", "--no-autoupdate" `
    -RedirectStandardOutput $tunnelLog -RedirectStandardError (Join-Path $store "tunnel.err.log") `
    -PassThru -WindowStyle Hidden

  $url = $null
  for ($i = 0; $i -lt 60 -and -not $url; $i++) {
    Start-Sleep -Milliseconds 500
    $text = Get-Content $tunnelLog -Raw -ErrorAction SilentlyContinue
    if ($text -and $text -match "https://[a-z0-9-]+\.trycloudflare\.com") { $url = $Matches[0] }
  }
  if (-not $url) { throw "The tunnel didn't report an address; see $tunnelLog" }

  $url | Set-Content -NoNewline $urlFile

  Write-Host ""
  Write-Host "Relay address : $url"
  Write-Host "Relay key     : $key"
  Write-Host ""
  Write-Host "If the address is new, update the Worker's secrets:"
  Write-Host "  npx wrangler secret put MANGA_IMAGE_RELAY   # paste the address above"
  Write-Host "  npx wrangler secret put MANGA_IMAGE_KEY     # paste the key above"
  Write-Host ""
  Write-Host "Leave this window open. Press Ctrl+C to stop."

  Wait-Process -Id $tunnel.Id
} finally {
  if ($node -and -not $node.HasExited) { Stop-Process -Id $node.Id -Force -ErrorAction SilentlyContinue }
}
