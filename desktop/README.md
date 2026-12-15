# Al-Dawa Medicos — Native Windows Desktop Test Build

This branch builds a native JavaFX desktop window. It does not start Express, Vite, a localhost web server, or a browser.

## Test package
The GitHub Actions workflow creates a portable ZIP containing the desktop JAR and a Java 8 + JavaFX runtime. Extract the ZIP, open the `Al-Dawa-Medicos` folder, and double-click `start_desktop.bat`. No internet connection is needed to launch the extracted package.

## Target
- Windows 7 SP1 64-bit
- Single PC, offline operation
- Local SQLite database at `%APPDATA%\AlDawaMedicos\al_dawa_medicos.db`
- 1280 × 800 desktop layout
- Java 8 / JavaFX 8 runtime bundled in the Windows test package

## Current implemented areas
- Sign-in for Administrator and Cashier accounts; passwords are upgraded to SHA-256 hashes on sign-in and can be changed in settings
- Medicine master with tablet, strip, and box prices and conversion quantities
- POS sale flow, percentage discount cap, customer selection, paid amount and change
- Stock deduction on sale and stock addition on purchase
- Customer and supplier master records
- Purchase entry
- Customer receipts and supplier payments, including account transaction history
- Sales and purchase return entry against original invoice / purchase reference
- Expenses and cashbook
- Basic sales, purchase, expense and low-stock reports
- Medicine CSV import and export
- Manual backup, automatic backup after key transactions, configurable backup folder, and database restore
- Compact receipt print action and shop address setting

## Known limitations — test before real use
This is a test build, not yet a fully validated production ERP. In particular:
- Cashier/admin screen permissions are not yet fully enforced.
- Batch-level inventory, batch expiry allocation, and expiry alerts are not implemented.
- Medicine editing/deletion and barcode workflow need further work.
- Profit reporting needs purchase-cost allocation and return-aware net sales calculations.
- Customer and supplier ledgers are basic; opening balances and transaction history should be reconciled during testing.
- The app has been compiled on a Windows build runner, but has not yet been physically tested on your Windows 7 SP1 computer or with your printer.

## First login
- Administrator: `admin` / `admin123`
- Cashier: `cashier` / `cashier123`

Immediately sign in, open **Users & Settings**, and change the password for the account you use. The database is created locally on first launch. Start with test records and take a backup before testing returns or restore.

## Build (developer PC)
Use a Windows 7-compatible Java 8 distribution with JavaFX 8 and Maven 3.6.x, then run:
```bat
cd desktop
mvn clean package
```
