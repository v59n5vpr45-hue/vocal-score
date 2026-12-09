$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $root 'site.log'
$nodeCandidates = @(
  (Get-Command node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue),
  'C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
)
$node = $nodeCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (-not $node) {
  "[$(Get-Date -Format o)] Node.js runtime not found." | Out-File -FilePath $log -Append -Encoding utf8
  exit 1
}

if (Test-Path -LiteralPath $log) {
  $size = (Get-Item -LiteralPath $log).Length
  if ($size -gt 1MB) {
    Move-Item -LiteralPath $log -Destination "$log.old" -Force
  }
}

Set-Location -LiteralPath $root
"[$(Get-Date -Format o)] starting with $node" | Out-File -FilePath $log -Append -Encoding utf8
& $node (Join-Path $root 'server.mjs') *>> $log
exit $LASTEXITCODE
