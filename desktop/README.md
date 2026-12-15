# Al-Dawa Medicos — Native Windows Desktop Edition

This is the **desktop conversion track**. It is a JavaFX application: it opens a real Windows desktop window and does not start Express, Vite, a localhost web server, or a browser.

## Target environment
- Windows 7 SP1 64-bit, single PC, fully offline
- Java 8 + JavaFX 8 runtime (JavaFX is included in Oracle JDK/JRE 8 distributions)
- SQLite database stored locally under the user's application data directory
- Keyboard-first navigation and 1280×800 layout

## Build (developer PC)
Install JDK 8 and Maven 3.6.x, then run:
```bat
cd desktop
mvn clean package
```
The shaded JAR is written under `desktop/target/`.

## Run
The Windows test package includes a Java 8 + JavaFX runtime. Extract the ZIP and double-click `start_desktop.bat`. If you build manually, Java 8 with JavaFX is required:
```bat
java -jar target/al-dawa-desktop-1.0.0.jar
```
On Windows 7, use a Java 8 distribution that still supports Windows 7 and includes JavaFX 8. Do not use modern JavaFX releases that require newer Windows versions.

## Migration status
The JavaFX shell and local SQLite foundation are being introduced alongside the existing web code so the current branch and existing database are not destroyed. This is **not yet a feature-complete replacement**: POS transactions, medicine/batch stock, purchases, customer/supplier ledgers, returns, reports, receipt printing, backup/restore, and password-compatible login must be ported and tested before real pharmacy use.

The existing web app and its data are deliberately left untouched. The desktop edition currently uses a separate local database file until a verified migration/import routine is implemented.