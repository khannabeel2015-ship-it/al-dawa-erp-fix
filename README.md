# Al-Dawa Medicos Pharmacy ERP

This repository's current desktop target is the **native Windows Electron application** built by the **Original UI Windows Desktop** GitHub Actions workflow on the `original-ui-windows-desktop` branch.

## Install and launch

1. Download the latest successful artifact named **Al-Dawa-Medicos-Original-UI-Windows-Desktop** from the Original UI Windows Desktop workflow.
2. Extract the ZIP completely to a permanent folder.
3. Double-click **Al-Dawa Medicos.exe**.
4. Sign in with your account.

The desktop package includes its own Electron runtime and local database service. You do not need to install Node.js, npm, Chrome, or another browser to run this desktop build. After the package is downloaded, normal use is offline.

## Database and backups

The native desktop app stores its writable database and backups in the current Windows user's application-data folder, not inside the extracted program folder:

- Database: `%APPDATA%\Al-Dawa Medicos\data\al_dawa_medicos.db`
- Backups: `%APPDATA%\Al-Dawa Medicos\backups\`

Keep this folder safe. Do not delete it when updating or reinstalling the program. Make a separate copy of your backups before major updates.

## First sign-in

A fresh database is initialized with:

- Administrator: `admin` / `admin123`
- Cashier: `cashier` / `cashier123`

Change these default passwords before entering real pharmacy records.

## Development and legacy files

- `npm run dev` is for development only.
- `start_aldawa.bat` and `install_windows.bat` belong to the older browser-based launcher package; they are not the launch method for the current native Electron ZIP.
- The `build-windows.yml` workflow is a legacy browser-package workflow. Use **Original UI Windows Desktop** for the native desktop application.

Automated Windows CI checks database tests, type-checking, packaging, and a local-service startup smoke test. This does not replace testing the final application on the actual Windows 7 SP1 computer before using live business data.
