# Creates a "RO Multi" shortcut on the desktop (works with a OneDrive-redirected desktop too).
$repo = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $repo 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path -LiteralPath $electron)) {
    Write-Error "Electron not found at $electron. Run npm install first."
    exit 1
}

$desktop = [Environment]::GetFolderPath('Desktop')
$link = Join-Path $desktop 'RO Multi.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = $electron
$shortcut.Arguments = '"' + $repo + '"'
$shortcut.WorkingDirectory = $repo
$shortcut.Description = 'Play several Ragnarok accounts side by side'
$shortcut.Save()
Write-Output "Shortcut created: $link"
