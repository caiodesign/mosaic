# Creates a "Mosaic" shortcut on the desktop (works with a OneDrive-redirected desktop too) and removes the old
# "RO Multi" one from before the rename.
$repo = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $repo 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path -LiteralPath $electron)) {
    Write-Error "Electron not found at $electron. Run npm install first."
    exit 1
}

$desktop = [Environment]::GetFolderPath('Desktop')
$link = Join-Path $desktop 'Mosaic.lnk'
$oldLink = Join-Path $desktop 'RO Multi.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($link)
$shortcut.TargetPath = $electron
$shortcut.Arguments = '"' + $repo + '"'
$shortcut.WorkingDirectory = $repo
$shortcut.IconLocation = (Join-Path $repo 'assets\icon.ico') + ',0'
$shortcut.Description = 'Several sites side by side, each with its own login'
$shortcut.Save()
if (Test-Path -LiteralPath $oldLink) { Remove-Item -LiteralPath $oldLink }
Write-Output "Shortcut created: $link"
