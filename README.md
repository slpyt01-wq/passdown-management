# Passdown Management System – PERSONAL & MCG Edition 2.8.2

A local FastAPI + SQLite passdown workspace for PERSONAL, MCG and AGENT departments.

## What changed in 2.8.2

- Replaced the large passdown record cards with a compact table: one record per line.
- Each row shows account/group, date, wallet, NORMAL/VIP type, status, remark preview and quick actions.
- Remarks and morning/afternoon/night updates open only when the row's Details control is selected; they can be hidden again.
- Category and status views both use the same line-by-line layout, with horizontal scrolling on narrow screens instead of expanding records into large cards.
- Carry Forward now copies wallet type and account type as well as the other record fields.
- Completed (`Done`) records are never carried forward.
- Carry Forward checks both source-linked copies and equivalent records already present on the target date. A database uniqueness constraint protects against repeated/concurrent copies.
- Excel import reports skipped row numbers and reasons, validates wallet/account/status values, rejects duplicate rows in one workbook, and avoids inserting records that already exist.
- Excel export retains Record ID, date, wallet type and account type, and writes user-entered strings as text to reduce spreadsheet formula-injection risk.
- Existing staff accounts, permissions, audit history, recycle-bin behavior and the included database are retained.
- Rebuilt the Passdown Records area as a control center with category and status-board views.
- Added status queues for All Records, Needs Attention, In Progress and Completed.
- Added per-category collapse/expand controls plus Collapse All and Expand All.
- Record cards now start in a compact view; staff can reveal remarks and shift updates on demand.
- Added quick Mark Done and Reopen actions using the existing permission-checked record API, preserving audit logging.
- Added clearer status, wallet and VIP/NORMAL indicators and responsive layouts for the new record views.
- Rebuilt the workspace presentation for clearer daily operations: stronger page hierarchy, compact department navigation, grouped date/search/action areas, clearer record cards, improved mobile layouts and redesigned staff directory styling.
- Preserved the existing front-end API hooks and record workflows while rebuilding the visual system.
- Consistent light/dark theme tokens, responsive controls and clearer focus states.
- Application version updated to 2.8.2.
- Added a visible Created Date column while keeping Passdown Date separate.
- Carry-forward copies retain the original creation timestamp and creator, while recording the current user as updater.
- Updated static asset versions to force browsers to load the corrected JavaScript and CSS.
- The distributable no longer contains a virtual environment or a live `.env` file. The signing secret is generated locally on first startup and stored in `.app_secret`.

## Included files

- `main.py` – application and API
- `static/` – browser interface
- `passdown.db` – original database preserved byte-for-byte from the supplied ZIP (1,230 records and 3 staff accounts)
- `requirements.txt` – Python dependencies
- `.env.example` – optional environment configuration template

## Requirements

- Windows 10/11
- Python 3.10 or newer

## Install and run (Windows)

1. Extract the ZIP to a folder, for example `C:\PassdownSystem`.
2. Open Command Prompt in that folder.
3. Create and activate a virtual environment, then install dependencies:

```bat
py -m venv venv
venv\Scripts\activate
py -m pip install -r requirements.txt
```

4. Start the application:

```bat
py -m uvicorn main:app --host 127.0.0.1 --port 8000
```

5. Open `http://127.0.0.1:8000` in your browser and sign in using an existing account from the included database.

For a new empty installation, copy `.env.example` to `.env`, edit `ADMIN_USERNAME` and `ADMIN_PASSWORD`, then start the application. The password must contain at least 10 characters. Existing administrator passwords are deliberately not overwritten on application restart.

Optional environment variables:
- `ADMIN_USERNAME` / `ADMIN_PASSWORD`: bootstrap credentials for a new database only.
- `APP_SECRET`: provide a long random signing secret for managed deployments. If omitted, a local `.app_secret` file is generated and reused.
- `COOKIE_SECURE=1`: enable the secure cookie flag when deployed behind HTTPS.

## Staff access on a trusted office network

For trusted LAN testing only:

```bat
py -m uvicorn main:app --host 0.0.0.0 --port 8000
```

Staff can then visit `http://YOUR-PC-LAN-IP:8000`. Configure Windows Firewall and use a private trusted network. For public internet use, deploy behind HTTPS and a production reverse proxy; do not expose the development server directly.

## Staff management and permissions

Sign in as an administrator and open **Manage Staff**. Admins can add, edit, disable/reactivate and reset staff passwords, and assign PERSONAL, MCG, AGENT or BOTH access. Only admins can manage staff, restore or permanently delete records, import Excel files and view activity history. Staff access is enforced by the API as well as the interface.

## Carry Forward rules

Choose a source date and a later target date. The system copies unresolved records only; records with status `Done` remain on the source date. Wallet Type and Account Type are preserved. Existing copies linked to the same source record and equivalent records already present on the target date are skipped. Original records are not modified.

## Excel import/export

Export produces `.xlsx` with these columns:

`Record ID | Date | Section | Account / Group | Wallet Type | Account Type | Remark / Information | Status | Good Morning Update | Good Afternoon Update | Good Night Update`

Import supports this format and the legacy seven-column layout. For an existing record, include its Record ID to update it. Blank cells are ignored so existing values are not erased. Rows without IDs are treated as new records, but duplicate records are skipped. The import response includes row numbers and reasons for skipped rows.

Always export a backup before bulk imports or edits. Review the import report before continuing.

## Database and backups

`passdown.db` contains the existing records and user accounts. Stop the server before making a file-copy backup. Keep backups in a secure location. Do not delete the database when upgrading; the application performs additive migrations.

The distributable intentionally excludes `.env`, `.app_secret`, Python virtual environments, caches and compiled files. Keep `.app_secret` private; it is generated on the machine where the application first starts.

## Important security guidance

Do not store wallet passwords, banking credentials, authentication codes or other secrets in passdown remarks. Restrict access to the database and backups. Change any credentials that may have been exposed in an earlier ZIP, and do not reuse a previously distributed application secret.


## Version 2.8.2 scope update
- AGENT Passdown is disabled; PERSONAL and MCG remain available.
- Wallet Type and Account Type are removed from PERSONAL/MCG entry, display, search, filtering, carry-forward matching, and Excel import/export.
- Legacy database columns are retained internally for compatibility; historical data is not deleted.


## Version 2.8.3 update

- Restored a branded SVG logo on the login page and application header.
- Header identifies the signed-in role with an ADMIN or STAFF mark.
- Excel exports now include the original creation timestamp and marked-Done timestamp.
- Excel imports update matching records, restore matching soft-deleted records, and recreate missing exported records instead of silently ignoring them. Invalid rows are reported with row numbers.
- Staff management includes permanent account deletion. Deleting a staff login preserves passdown records and audit history by clearing only the deleted user's references.
- Passdown records track `done_at`; existing databases receive this column through a non-destructive additive migration.
- Carry-forward records retain the original `created_at` while using the selected target date as `record_date`.

The existing `passdown.db` and transfer snapshot files are retained in this package. Back up your live database before replacing application files, as a standard precaution.
