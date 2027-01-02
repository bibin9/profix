# PROfixs Tally Connector. Reads Tally on this PC and sends what it reads to PROfixs. It never writes to Tally.
# Runs on the Windows PowerShell that comes with Windows 10 and 11. Needs no administrator rights.
param([switch]$Setup, [switch]$Once, [string]$Server, [string]$Code)
$ErrorActionPreference = 'Stop'
$version = '1'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$conf = Join-Path $dir 'settings.json'
$log = Join-Path $dir 'log.txt'
$win = $env:OS -eq 'Windows_NT'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
[Net.ServicePointManager]::Expect100Continue = $false

function Note([string]$text) {
  try {
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 500000) { Remove-Item $log }
    Add-Content -Path $log -Value ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $text)
  } catch { }
}

# One HTTP call. Returns the status and the bytes of the answer; throws only when nobody answered.
function Call([string]$url, [byte[]]$body, [string]$type, [string]$key, [int]$seconds, [bool]$direct) {
  $r = [Net.HttpWebRequest]::Create($url)
  $r.Method = 'POST'; $r.ContentType = $type; $r.Timeout = $seconds * 1000; $r.ReadWriteTimeout = $seconds * 1000
  if ($direct) { $r.Proxy = $null }
  if ($key) { $r.Headers.Add('Authorization', 'Bearer ' + $key) }
  $r.ContentLength = $body.Length
  $s = $r.GetRequestStream(); $s.Write($body, 0, $body.Length); $s.Close()
  $a = $null
  try { $a = $r.GetResponse() } catch {
    $e = $_.Exception
    while ($e -and -not ($e -is [Net.WebException])) { $e = $e.InnerException }
    if ($e -and $e.Response) { $a = $e.Response } else { throw }
  }
  $m = New-Object IO.MemoryStream
  $in = $a.GetResponseStream(); $in.CopyTo($m); $in.Close()
  $status = [int]$a.StatusCode; $a.Close()
  return @{ status = $status; bytes = $m.ToArray() }
}
function Json($answer) { return ([Text.Encoding]::UTF8.GetString($answer.bytes) | ConvertFrom-Json) }
function Utf8([string]$text) { return , ([Text.Encoding]::UTF8.GetBytes($text)) }

# Only exports are passed on to Tally: this PC's Tally is never written to, whatever it is asked.
function Ask-Tally([string]$xml, [int]$seconds) {
  if ($xml -notmatch '^<ENVELOPE><HEADER>(<VERSION>1</VERSION>)?<TALLYREQUEST>Export( Data)?</TALLYREQUEST>' -or ([regex]::Matches($xml, '(?i)TALLYREQUEST')).Count -ne 2) { throw 'Refused: this request does not only read.' }
  $a = Call ("http://localhost:9000/") (Utf8 $xml) 'text/xml; charset=utf-8' '' $seconds $true
  return , $a.bytes
}

function Remove-Self {
  Note 'Disconnected in PROfixs: the connector removes itself.'
  if ($win) { Remove-Item (Startup-Link) -ErrorAction SilentlyContinue }
  Remove-Item $conf -ErrorAction SilentlyContinue
}
function Startup-Link { return (Join-Path ([Environment]::GetFolderPath('Startup')) ('PROfixs Tally Connector ' + (Split-Path -Leaf $dir) + '.lnk')) }

if ($Setup) {
  $paired = $false
  try {
    Write-Host ''
    Write-Host '  PROfixs Tally Connector'
    Write-Host '  Connecting this PC to PROfixs...'
    $q = '?pc=' + [Uri]::EscapeDataString([Environment]::MachineName) + '&v=' + $version
    $a = Call ($Server + '/api/tally-link/agent/pair' + $q) (Utf8 $Code) 'text/plain' '' 60 $false
    $j = Json $a
    if ($a.status -ne 200) { Write-Host ''; Write-Host ('  ' + $j.message) -ForegroundColor Red; exit 1 }
    $paired = $true
    # the key is kept sealed for this Windows user
    $key = ConvertTo-SecureString $j.key -AsPlainText -Force | ConvertFrom-SecureString
    @{ server = $Server; key = $key } | ConvertTo-Json | Set-Content -Path $conf -Encoding UTF8
    $me = Join-Path $dir 'connector.ps1'
    if ($win) {
      $run = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $me + '"'
      $exe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
      $l = (New-Object -ComObject WScript.Shell).CreateShortcut((Startup-Link))
      $l.TargetPath = $exe; $l.Arguments = $run; $l.WindowStyle = 7; $l.Description = 'Sends new Tally records to PROfixs'; $l.Save()
      Start-Process -FilePath $exe -ArgumentList $run -WindowStyle Hidden
    }
    Write-Host ''
    Write-Host ('  Done. This PC is connected to ' + $j.company + '.') -ForegroundColor Green
    Write-Host '  Go back to PROfixs to choose the Tally company. You can close this window.'
    Write-Host '  The connector starts by itself with Windows. It works while Tally is open.'
    Note 'Connected.'
    exit 0
  } catch {
    Write-Host ''
    if ($paired) {
      Write-Host ('  Could not finish on this PC: ' + $_.Exception.Message) -ForegroundColor Red
      Write-Host '  Download the connector again in PROfixs and run the new file.'
    } else {
      Write-Host ('  Could not reach PROfixs: ' + $_.Exception.Message) -ForegroundColor Red
      Write-Host '  Check the internet connection of this PC and run the file again.'
    }
    Note ('Set-up failed: ' + $_.Exception.Message)
    exit 1
  }
}

if (-not (Test-Path $conf)) { exit 0 }
# one at a time for each link
$only = New-Object Threading.Mutex($false, ('PROfixsTally-' + (Split-Path -Leaf $dir)))
$mine = $false
try { $mine = $only.WaitOne(0) } catch { $mine = $true }
if (-not $mine) { exit 0 }

$ask = ''; $last = ''
while ($true) {
  $wait = 60
  try {
    $c = Get-Content -Raw -Path $conf | ConvertFrom-Json
    $sealed = ConvertTo-SecureString $c.key
    $key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sealed))
    $state = 'closed'; $open = New-Object byte[] 0
    if (-not $ask) { $state = 'start' } else {
      try { $open = Ask-Tally $ask 30; $state = 'open' } catch { $state = 'closed' }
    }
    $a = Call ($c.server + '/api/tally-link/agent/hello?state=' + $state + '&v=' + $version) $open 'application/octet-stream' $key 60 $false
    if ($a.status -eq 401 -and (Json $a).error -eq 'tally_link_gone') { Remove-Self; exit 0 }
    if ($a.status -ne 200) { throw ('PROfixs answered ' + $a.status) }
    $h = Json $a
    $ask = $h.ask; $wait = [int]$h.wait
    foreach ($job in @($h.jobs)) {
      if (-not $job) { continue }
      $id = [Uri]::EscapeDataString($job.id)
      try { $data = Ask-Tally $job.xml 600 } catch {
        [void](Call ($c.server + '/api/tally-link/agent/failed?job=' + $id) (Utf8 $_.Exception.Message) 'application/octet-stream' $key 60 $false)
        break
      }
      $a = Call ($c.server + '/api/tally-link/agent/result?job=' + $id) $data 'application/octet-stream' $key 600 $false
      if ($a.status -ne 200) { throw ('PROfixs answered ' + $a.status + ' to ' + $job.id) }
      if (-not (Json $a).ok) { break }
    }
    if ($last) { Note 'Working again.'; $last = '' }
  } catch {
    $m = $_.Exception.Message
    if ($m -ne $last) { Note $m; $last = $m }
    $wait = 60
  }
  if ($Once) { break }
  Start-Sleep -Seconds ([Math]::Max(1, $wait))
}
