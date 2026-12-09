$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $env:LOCALAPPDATA 'VocalScore\cloudflared.exe'
$urlFile = Join-Path $root 'public-url.txt'
$mainLog = Join-Path $root 'cloudflared.log'
$stdoutLog = Join-Path $root 'cloudflared.stdout.log'
$stderrLog = Join-Path $root 'cloudflared.stderr.log'

function Write-Log([string]$message) {
  "[$(Get-Date -Format o)] $message" | Out-File -FilePath $mainLog -Append -Encoding utf8
}

if (-not (Test-Path -LiteralPath $exe)) {
  Write-Log "cloudflared not found at $exe"
  exit 1
}

Set-Location -LiteralPath $root
Write-Log 'public tunnel starter starting'

# Wait for the local site to be available (the local server task may start at the same time).
for ($i = 0; $i -lt 30; $i++) {
  try {
    $health = Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:5180/health' -TimeoutSec 2
    if ($health.StatusCode -eq 200) { break }
  } catch {
    Start-Sleep -Seconds 1
  }
}

# Remove a stale child from a previous task instance, but leave unrelated tunnels alone.
Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like '*127.0.0.1:5180*' } |
  ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }

while ($true) {
  if ((Test-Path -LiteralPath $mainLog) -and (Get-Item -LiteralPath $mainLog).Length -gt 1MB) {
    Move-Item -LiteralPath $mainLog -Destination "$mainLog.old" -Force
  }
  Remove-Item -LiteralPath $stdoutLog, $stderrLog -Force -ErrorAction SilentlyContinue

  Write-Log 'launching cloudflared quick tunnel'
  $arguments = @(
    'tunnel',
    '--protocol', 'http2',
    '--no-autoupdate',
    '--url', 'http://127.0.0.1:5180'
  )
  $process = Start-Process -FilePath $exe -ArgumentList $arguments -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog -PassThru

  $url = $null
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path -LiteralPath $stderrLog) {
      $text = Get-Content -LiteralPath $stderrLog -Raw -ErrorAction SilentlyContinue
      if ($text -match 'https://[a-z0-9-]+\.trycloudflare\.com') {
        $url = $Matches[0]
        Set-Content -LiteralPath $urlFile -Value $url -Encoding utf8 -NoNewline
        Write-Log "public URL $url"
        break
      }
    }
    if ($process.HasExited) { break }
  }

  if (-not $url) {
    Write-Log 'tunnel started but no public URL was reported yet'
  }

  try { $process.WaitForExit() } catch {}
  Write-Log "cloudflared exited with code $($process.ExitCode); restarting in 5 seconds"
  Start-Sleep -Seconds 5
}
