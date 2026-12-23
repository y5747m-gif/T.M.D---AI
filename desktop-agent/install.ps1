# ASO AI Desktop - installer for Windows 10 and 11 (64-bit). Needs no administrator rights.
#
#   irm https://t-m-d-ai.vercel.app/desktop-agent/install.ps1 | iex
#
# It puts the program in %LOCALAPPDATA%\AsoAI\Desktop\app, in its own Python environment, and a shortcut on the desktop.
# To remove it: delete the shortcut and the folder %LOCALAPPDATA%\AsoAI.

& {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    $package = if ($env:ASO_DESKTOP_PACKAGE) { $env:ASO_DESKTOP_PACKAGE } else { 'https://t-m-d-ai.vercel.app/aso_desktop-1.0.0-py3-none-any.whl' }
    $home_ = Join-Path $env:LOCALAPPDATA 'AsoAI\Desktop'
    $app = Join-Path $home_ 'app'

    function Find-Python {
        # A 64-bit Python that has ready-made packages for everything the program needs.
        foreach ($command in @(@('py', '-3.13'), @('py', '-3.12'), @('py', '-3.11'), @('py', '-3.10'), @('py', '-3'), @('python'))) {
            if (-not (Get-Command $command[0] -ErrorAction SilentlyContinue)) { continue }
            $options = @($command | Select-Object -Skip 1)
            try {
                $found = & $command[0] @options -c "import sys; print(sys.executable if (3, 10) <= sys.version_info[:2] <= (3, 14) and sys.maxsize > 2**32 else '')" 2>$null
                if ($LASTEXITCODE -eq 0 -and $found) { return ($found | Select-Object -Last 1).Trim() }
            } catch { }
        }
    }

    $python = Find-Python
    if (-not $python) {
        if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
            throw 'Python is missing. Install Python 3.12 (64-bit) from https://www.python.org/downloads/ and run this again.'
        }
        Write-Host 'Installing Python 3.12 ...'
        winget install --id Python.Python.3.12 --scope user --silent --accept-package-agreements --accept-source-agreements | Out-Host
        $python = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'
        if (-not (Test-Path $python)) { $python = Find-Python }
        if (-not $python) { throw 'Python was installed, but it is not found yet. Open a new PowerShell window and run this again.' }
    }

    # An older copy that is still running keeps its files locked.
    Get-CimInstance Win32_Process -Filter "Name = 'pythonw.exe' OR Name = 'python.exe'" |
        Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($app, 'OrdinalIgnoreCase') } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

    Write-Host 'Installing ASO AI Desktop ...'
    & $python -m venv --clear $app
    if ($LASTEXITCODE -ne 0) { throw 'The Python environment could not be created.' }
    $python = Join-Path $app 'Scripts\python.exe'
    & $python -m pip install --quiet --disable-pip-version-check --no-warn-script-location $package
    if ($LASTEXITCODE -ne 0) { throw 'The packages could not be installed. Check the internet connection and run this again.' }
    & $python -m aso_desktop setup
    if ($LASTEXITCODE -ne 0) { throw 'The reading files could not be downloaded. Check the internet connection and run this again.' }

    $icon = & $python -c "import aso_desktop, pathlib; print(pathlib.Path(aso_desktop.__file__).parent / 'server' / 'static' / 'aso.ico')"
    $shell = New-Object -ComObject WScript.Shell
    foreach ($folder in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
        if (-not $folder) { continue }
        $shortcut = $shell.CreateShortcut((Join-Path $folder 'ASO AI Desktop.lnk'))
        $shortcut.TargetPath = Join-Path $app 'Scripts\pythonw.exe'
        $shortcut.Arguments = '-m aso_desktop'
        $shortcut.WorkingDirectory = $home_
        $shortcut.IconLocation = "$icon,0"
        $shortcut.Save()
    }
    Write-Host ''
    & $python -m aso_desktop doctor
    Write-Host ''
    Write-Host 'Ready. Open "ASO AI Desktop" from your desktop.'
    if (-not $env:ASO_DESKTOP_NO_START) { Start-Process (Join-Path $app 'Scripts\pythonw.exe') '-m aso_desktop' }
}
