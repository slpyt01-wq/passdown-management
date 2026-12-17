import os
import io
import sqlite3
import hashlib
import secrets
import json

from datetime import date, datetime
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Request, Form, HTTPException, Depends
from fastapi.responses import HTMLResponse, StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from itsdangerous import URLSafeSerializer, BadSignature
from openpyxl import Workbook, load_workbook
from dotenv import load_dotenv


# =========================================================
# CONFIGURATION
# =========================================================

ROOT = Path(__file__).parent
load_dotenv(ROOT / ".env")
DB_PATH = Path(
    os.getenv("DATABASE_PATH", str(ROOT / "passdown.db"))
)
DB_PATH.parent.mkdir(parents=True, exist_ok=True)

# Keep a stable signing key on this installation without shipping secrets
# inside the ZIP. Set APP_SECRET in the environment for managed deployments.
_secret_file = ROOT / ".app_secret"
SECRET = os.getenv("APP_SECRET", "").strip()
if not SECRET:
    if _secret_file.exists():
        SECRET = _secret_file.read_text(encoding="utf-8").strip()
    else:
        SECRET = secrets.token_urlsafe(48)
        _secret_file.write_text(SECRET, encoding="utf-8")
        try:
            _secret_file.chmod(0o600)
        except OSError:
            pass

COOKIE = "passdown_session"

serializer = URLSafeSerializer(SECRET, salt="passdown-auth")

app = FastAPI(
    title="Passdown Management System – Agent Edition",
    version="2.8.3"
)

app.mount(
    "/static",
    StaticFiles(directory=ROOT / "static"),
    name="static"
)


# =========================================================
# SECTIONS AND STATUSES
# =========================================================

PERSONAL_SECTIONS = [
    "Reminders for Personal",
    "Personal Account Issues",
    "Need to Re-login",
    "Final Balance",
    "Permanently Stopped",
    "Permanently Closed Accounts",
    "Deleted"
]

MCG_SECTIONS = [
    "Reminders for MCG",
    "MCG Wallet Issues"
]

AGENT_SECTIONS = [
    "Reminders for Agent",
    "Agent Account Issues",
    "Limit Increase / Reduce",
    "Working Hours Change",
    "Need to Re-login",
    "New Accounts",
    "Replacement",
    "Permanently Stopped",
    "Permanently Closed Accounts",
    "Deleted",
    "VIP Agents 0-Interval: Active Accounts",
    "Cloud / Kinton"
]

VALID_STATUSES = [
    "Info",
    "Pending",
    "In Progress",
    "Done",
    "Important Issue",
    "Follow Up",
    "Info Received",
    "Important"
]

CARRY_FORWARD_STATUSES = [
    "Info",
    "Pending",
    "In Progress",
    "Important Issue",
    "Follow Up",
    "Info Received",
    "Important"
]

SHIFTS = {
    "morning": ("morning_by", "morning_at"),
    "mid": ("mid_by", "mid_at"),
    "night": ("night_by", "night_at")
}

EDITABLE_RECORD_FIELDS = [
    "record_date",
    "section",
    "account",
    "wallet_type",
    "account_type",
    "remark",
    "status",
    "morning",
    "mid",
    "night"
]


# =========================================================
# TIME
# =========================================================

def now():
    return datetime.now().isoformat(timespec="seconds")


def today():
    return date.today().isoformat()


def validate_date(value, field_name="date"):
    try:
        date.fromisoformat(str(value))
    except (ValueError, TypeError):
        raise HTTPException(400, f"Invalid {field_name}")


# =========================================================
# DATABASE
# =========================================================

def db():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    return con


def hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(16)

    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode(),
        salt,
        310000
    )

    return salt.hex() + "$" + digest.hex()


def verify_password(password, stored):
    try:
        salt_hex, digest_hex = stored.split("$", 1)

        calculated = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode(),
            bytes.fromhex(salt_hex),
            310000
        ).hex()

        return secrets.compare_digest(calculated, digest_hex)

    except Exception:
        return False


def init_db():
    with db() as con:

        con.executescript("""
        CREATE TABLE IF NOT EXISTS users(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'staff',
            department TEXT NOT NULL DEFAULT 'BOTH',
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS records(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            department TEXT NOT NULL,
            record_date TEXT NOT NULL,
            section TEXT NOT NULL,
            account TEXT NOT NULL DEFAULT '',
            wallet_type TEXT NOT NULL DEFAULT '',
            account_type TEXT NOT NULL DEFAULT 'NORMAL',
            remark TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'Pending',
            morning TEXT NOT NULL DEFAULT '',
            mid TEXT NOT NULL DEFAULT '',
            night TEXT NOT NULL DEFAULT '',
            deleted INTEGER NOT NULL DEFAULT 0,
            created_by INTEGER,
            updated_by INTEGER,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            source_record_id INTEGER,
            FOREIGN KEY(created_by) REFERENCES users(id),
            FOREIGN KEY(updated_by) REFERENCES users(id)
        );

        CREATE TABLE IF NOT EXISTS audit(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            record_id INTEGER,
            action TEXT NOT NULL,
            details TEXT NOT NULL,
            user_id INTEGER,
            happened_at TEXT NOT NULL,
            FOREIGN KEY(user_id) REFERENCES users(id)
        );

        CREATE INDEX IF NOT EXISTS idx_records_date
        ON records(record_date);

        CREATE INDEX IF NOT EXISTS idx_records_dept
        ON records(department);

        CREATE INDEX IF NOT EXISTS idx_records_search
        ON records(account, remark, section);
        """)

        # A source record can only be carried to a given target date once.
        con.execute("""
            CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_carry_forward
            ON records(department, record_date, source_record_id)
            WHERE source_record_id IS NOT NULL AND deleted=0
        """)

        # Safe migrations: add missing columns only.
        columns = {
            row["name"]
            for row in con.execute(
                "PRAGMA table_info(records)"
            ).fetchall()
        }

        migrations = {
            "morning_by": "TEXT NOT NULL DEFAULT ''",
            "morning_at": "TEXT NOT NULL DEFAULT ''",
            "mid_by": "TEXT NOT NULL DEFAULT ''",
            "mid_at": "TEXT NOT NULL DEFAULT ''",
            "night_by": "TEXT NOT NULL DEFAULT ''",
            "night_at": "TEXT NOT NULL DEFAULT ''",
            "deleted_by": "INTEGER",
            "deleted_at": "TEXT NOT NULL DEFAULT ''",
            "done_at": "TEXT NOT NULL DEFAULT ''",
            "wallet_type": "TEXT NOT NULL DEFAULT ''",
            "account_type": "TEXT NOT NULL DEFAULT 'NORMAL'"
        }

        for column, definition in migrations.items():
            if column not in columns:
                con.execute(
                    f"ALTER TABLE records ADD COLUMN {column} {definition}"
                )

        audit_columns = {
            row["name"]
            for row in con.execute("PRAGMA table_info(audit)").fetchall()
        }
        for column in ("old_values", "new_values"):
            if column not in audit_columns:
                con.execute(
                    f"ALTER TABLE audit ADD COLUMN {column} TEXT NOT NULL DEFAULT ''"
                )

        username = os.getenv("ADMIN_USERNAME", "admin").strip()
        password = os.getenv("ADMIN_PASSWORD", "ChangeMe123!")

        if len(username) < 3 or len(password) < 10:
            raise RuntimeError(
                "Admin username must be 3+ characters and "
                "password must be 10+ characters."
            )

        existing = con.execute(
            "SELECT id FROM users WHERE username=?",
            (username,)
        ).fetchone()

        if existing:
            # Never overwrite an existing administrator password on startup.
            # Role/department/active state are also left intact intentionally.
            pass
        else:
            con.execute(
                """
                INSERT INTO users(
                    username, password_hash, role,
                    department, active, created_at
                )
                VALUES(?,?,?,?,?,?)
                """,
                (
                    username,
                    hash_password(password),
                    "admin",
                    "BOTH",
                    1,
                    now()
                )
            )


init_db()


# =========================================================
# AUTHENTICATION AND PERMISSIONS
# =========================================================

def current_user(request: Request):
    token = request.cookies.get(COOKIE)

    if not token:
        return None

    try:
        payload = serializer.loads(token)
    except BadSignature:
        return None

    with db() as con:
        user = con.execute(
            """
            SELECT id, username, role, department, active
            FROM users
            WHERE id=?
            """,
            (payload.get("uid"),)
        ).fetchone()

    return dict(user) if user and user["active"] else None


def require_user(request: Request):
    user = current_user(request)

    if not user:
        raise HTTPException(401, "Please log in")

    return user


def require_admin(user=Depends(require_user)):
    if user["role"] != "admin":
        raise HTTPException(403, "Admin permission required")

    return user


def can_access(user, department):
    return (
        user["role"] == "admin"
        or user["department"] in ("BOTH", department)
    )


def validate_department(department):
    department = str(department or "").upper()

    if department not in ("PERSONAL", "MCG"):
        raise HTTPException(400, "Invalid department")

    return department


def validate_section(department, section):
    allowed = {
        "PERSONAL": PERSONAL_SECTIONS,
        "MCG": MCG_SECTIONS
    }[department]

    if section not in allowed:
        raise HTTPException(400, "Invalid section")


# =========================================================
# AUDIT HISTORY
# =========================================================

def audit(con, record_id, action, details, user_id, old_values=None, new_values=None):
    con.execute(
        """
        INSERT INTO audit(
            record_id, action, details, user_id, happened_at,
            old_values, new_values
        )
        VALUES(?,?,?,?,?,?,?)
        """,
        (
            record_id, action, details, user_id, now(),
            json.dumps(old_values or {}, ensure_ascii=False),
            json.dumps(new_values or {}, ensure_ascii=False)
        )
    )


def record_changes(old, updates):
    changes = []

    for field, value in updates.items():
        if field in old.keys() and str(old[field] or "") != str(value or ""):
            changes.append(field)

    return changes


# =========================================================
# HOME
# =========================================================

@app.get("/", response_class=HTMLResponse)
def home():
    return (
        ROOT / "static" / "index.html"
    ).read_text(encoding="utf-8")


# =========================================================
# LOGIN / LOGOUT / CURRENT USER
# =========================================================

@app.post("/api/login")
def login(
    username: str = Form(...),
    password: str = Form(...)
):
    with db() as con:
        user = con.execute(
            """
            SELECT *
            FROM users
            WHERE username=? AND active=1
            """,
            (username.strip(),)
        ).fetchone()

    if not user or not verify_password(password, user["password_hash"]):
        raise HTTPException(401, "Incorrect username or password")

    response = JSONResponse({
        "ok": True,
        "username": user["username"],
        "role": user["role"],
        "department": user["department"]
    })

    response.set_cookie(
        COOKIE,
        serializer.dumps({"uid": user["id"]}),
        httponly=True,
        samesite="lax",
        secure=os.getenv("COOKIE_SECURE", "0") == "1",
        max_age=60 * 60 * 12
    )

    return response


@app.post("/api/logout")
def logout():
    response = JSONResponse({"ok": True})
    response.delete_cookie(COOKIE)
    return response


@app.get("/api/me")
def me(user=Depends(require_user)):
    return user


# =========================================================
# SECTIONS / STATUSES
# =========================================================

@app.get("/api/sections")
def sections(user=Depends(require_user)):
    return {
        "PERSONAL": PERSONAL_SECTIONS,
        "MCG": MCG_SECTIONS
    }


@app.get("/api/statuses")
def statuses(user=Depends(require_user)):
    return {
        "statuses": VALID_STATUSES,
        "carry_forward_statuses": CARRY_FORWARD_STATUSES
    }


# =========================================================
# LIST RECORDS
# =========================================================

@app.get("/api/records")
def list_records(
    department: str,
    record_date: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    q: str = "",
    section: str = "",
    status: str = "",
    wallet_type: str = "",
    account_type: str = "",
    include_deleted: bool = False,
    user=Depends(require_user)
):
    department = validate_department(department)

    if not can_access(user, department):
        raise HTTPException(403, "No access to this department")

    sql = """
        SELECT
            records.*,
            creator.username AS created_by_name,
            updater.username AS updated_by_name,
            deleter.username AS deleted_by_name
        FROM records
        LEFT JOIN users creator ON creator.id=records.created_by
        LEFT JOIN users updater ON updater.id=records.updated_by
        LEFT JOIN users deleter ON deleter.id=records.deleted_by
        WHERE records.department=?
    """

    args = [department]

    if record_date:
        validate_date(record_date)
        sql += " AND records.record_date=?"
        args.append(record_date)
    else:
        if from_date:
            validate_date(from_date, "start date")
            sql += " AND records.record_date>=?"
            args.append(from_date)

        if to_date:
            validate_date(to_date, "end date")
            sql += " AND records.record_date<=?"
            args.append(to_date)

        if from_date and to_date and from_date > to_date:
            raise HTTPException(
                400,
                "Start date cannot be after end date"
            )

    if q.strip():
        like = f"%{q.strip()}%"
        sql += """
            AND (
                records.account LIKE ?
                OR records.remark LIKE ?
                OR records.section LIKE ?
                OR records.morning LIKE ?
                OR records.mid LIKE ?
                OR records.night LIKE ?
            )
        """
        args.extend([like, like, like, like, like, like])

    if section:
        sql += " AND records.section=?"
        args.append(section)

    if status:
        sql += " AND records.status=?"
        args.append(status)

    if not (include_deleted and user["role"] == "admin"):
        sql += " AND records.deleted=0"

    sql += """
        ORDER BY
            records.record_date DESC,
            records.section,
            records.id DESC
    """

    with db() as con:
        results = []
        for row in con.execute(sql, args).fetchall():
            item = dict(row)
            item.pop("wallet_type", None)
            item.pop("account_type", None)
            results.append(item)
        return results


# =========================================================
# CREATE RECORD
# =========================================================

@app.post("/api/records")
async def create_record(
    request: Request,
    user=Depends(require_user)
):
    data = await request.json()

    department = validate_department(data.get("department"))

    if not can_access(user, department):
        raise HTTPException(403, "No access")

    section = str(data.get("section", "")).strip()
    validate_section(department, section)

    record_date = str(data.get("record_date") or today())
    validate_date(record_date)

    account = str(data.get("account", "")).strip()
    # Wallet Type and Account Type were removed from the PERSONAL/MCG workflow.
    # Keep legacy database columns at neutral defaults for backward compatibility.
    wallet_type, account_type = "", "NORMAL"
    remark = str(data.get("remark", "")).strip()
    status = str(data.get("status", "Pending")).strip()

    if status not in VALID_STATUSES:
        raise HTTPException(400, "Invalid status")

    if not (account or remark):
        raise HTTPException(400, "Account or remark is required")

    timestamp = now()

    with db() as con:
        cur = con.execute(
            """
            INSERT INTO records(
                department, record_date, section, account, wallet_type, account_type, remark,
                status, morning, mid, night,
                created_by, updated_by, created_at, updated_at, done_at
            )
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                department,
                record_date,
                section,
                account,
                wallet_type,
                account_type,
                remark,
                status,
                str(data.get("morning", "")).strip(),
                str(data.get("mid", "")).strip(),
                str(data.get("night", "")).strip(),
                user["id"],
                user["id"],
                timestamp,
                timestamp,
                timestamp if status == "Done" else ""
            )
        )

        record_id = cur.lastrowid

        audit(
            con,
            record_id,
            "CREATE",
            f"Created {department} / {section}",
            user["id"],
            {},
            {
                "record_date": record_date, "section": section,
                "account": account, "wallet_type": wallet_type,
                "account_type": account_type, "remark": remark, "status": status,
                "morning": str(data.get("morning", "")).strip(),
                "mid": str(data.get("mid", "")).strip(),
                "night": str(data.get("night", "")).strip()
            }
        )

    return {"ok": True, "id": record_id}


# =========================================================
# UPDATE RECORD
# =========================================================

@app.patch("/api/records/{record_id}")
async def update_record(
    record_id: int,
    request: Request,
    user=Depends(require_user)
):
    data = await request.json()

    with db() as con:
        row = con.execute(
            """
            SELECT *
            FROM records
            WHERE id=? AND deleted=0
            """,
            (record_id,)
        ).fetchone()

        if not row:
            raise HTTPException(404, "Record not found")

        if not can_access(user, row["department"]):
            raise HTTPException(403, "No access")

        updates = {
            key: str(data[key] or "").strip()
            for key in EDITABLE_RECORD_FIELDS
            if key in data and key not in ("wallet_type", "account_type")
        }

        if "record_date" in updates:
            validate_date(updates["record_date"])

        if "section" in updates:
            validate_section(row["department"], updates["section"])

        if row["department"] == "AGENT":
            if "wallet_type" in updates:
                updates["wallet_type"] = updates["wallet_type"].upper()
                if updates["wallet_type"] not in ("", "NAGAD", "ROCKET", "UPAY", "BKASH"):
                    raise HTTPException(400, "Invalid wallet type")
            if "account_type" in updates:
                updates["account_type"] = updates["account_type"].upper()
                if updates["account_type"] not in ("NORMAL", "VIP"):
                    raise HTTPException(400, "Invalid account type")

        if "status" in updates and updates["status"] not in VALID_STATUSES:
            raise HTTPException(400, "Invalid status")

        final_account = updates.get("account", row["account"])
        final_remark = updates.get("remark", row["remark"])

        if not (final_account or final_remark):
            raise HTTPException(400, "Account or remark is required")

        changed = record_changes(row, updates)

        if not changed:
            return {"ok": True, "changed": []}

        shift_changes = []

        for field, (by_column, at_column) in SHIFTS.items():
            if field in changed:
                updates[by_column] = user["username"]
                updates[at_column] = now()
                shift_changes.append(field)

        if "status" in changed:
            if updates["status"] == "Done" and row["status"] != "Done":
                updates["done_at"] = now()
            elif updates["status"] != "Done" and row["status"] == "Done":
                updates["done_at"] = ""

        assignments = ", ".join(f"{key}=?" for key in updates)

        con.execute(
            f"""
            UPDATE records
            SET {assignments},
                updated_by=?,
                updated_at=?
            WHERE id=?
            """,
            list(updates.values()) + [user["id"], now(), record_id]
        )

        tracked_fields = (
            "record_date", "section", "account", "wallet_type", "account_type", "remark", "status",
            "morning", "mid", "night"
        )
        old_snapshot = {key: row[key] for key in tracked_fields}
        new_snapshot = {
            key: updates.get(key, row[key])
            for key in tracked_fields
        }
        audit(
            con,
            record_id,
            "UPDATE",
            "Modified fields: " + ", ".join(changed),
            user["id"],
            old_snapshot,
            new_snapshot
        )

    return {"ok": True, "changed": changed}


# =========================================================
# SOFT DELETE RECORD
# =========================================================

@app.delete("/api/records/{record_id}")
def delete_record(
    record_id: int,
    user=Depends(require_user)
):
    with db() as con:
        row = con.execute(
            """
            SELECT *
            FROM records
            WHERE id=? AND deleted=0
            """,
            (record_id,)
        ).fetchone()

        if not row:
            raise HTTPException(404, "Record not found")

        if not can_access(user, row["department"]):
            raise HTTPException(403, "No access")

        timestamp = now()

        con.execute(
            """
            UPDATE records
            SET deleted=1,
                deleted_by=?,
                deleted_at=?,
                updated_by=?,
                updated_at=?
            WHERE id=?
            """,
            (
                user["id"],
                timestamp,
                user["id"],
                timestamp,
                record_id
            )
        )

        audit(
            con,
            record_id,
            "DELETE",
            (
                f"Deleted record from {row['department']} "
                f"dated {row['record_date']}"
            ),
            user["id"]
        )

    return {"ok": True}


# =========================================================
# DELETE ALL RECORDS FOR A SELECTED DATE
# Admin only. Defaults to today.
# Records are moved to the recycle bin, not erased.
# =========================================================

@app.post("/api/records/delete-date")
async def delete_date_records(
    request: Request,
    user=Depends(require_admin)
):
    data = await request.json()

    department = validate_department(data.get("department"))
    record_date = str(data.get("record_date") or today())
    validate_date(record_date)

    timestamp = now()

    with db() as con:
        rows = con.execute(
            """
            SELECT id
            FROM records
            WHERE department=?
              AND record_date=?
              AND deleted=0
            """,
            (department, record_date)
        ).fetchall()

        ids = [row["id"] for row in rows]

        if ids:
            con.execute(
                """
                UPDATE records
                SET deleted=1,
                    deleted_by=?,
                    deleted_at=?,
                    updated_by=?,
                    updated_at=?
                WHERE department=?
                  AND record_date=?
                  AND deleted=0
                """,
                (
                    user["id"],
                    timestamp,
                    user["id"],
                    timestamp,
                    department,
                    record_date
                )
            )

            for record_id in ids:
                audit(
                    con,
                    record_id,
                    "DELETE_DATE",
                    f"Bulk deleted by admin for {department} on {record_date}",
                    user["id"]
                )

    return {
        "ok": True,
        "deleted": len(ids),
        "department": department,
        "record_date": record_date
    }


# =========================================================
# RESTORE RECORD
# =========================================================

@app.post("/api/records/{record_id}/restore")
def restore_record(
    record_id: int,
    user=Depends(require_admin)
):
    with db() as con:
        row = con.execute(
            """
            SELECT *
            FROM records
            WHERE id=? AND deleted=1
            """,
            (record_id,)
        ).fetchone()

        if not row:
            raise HTTPException(404, "Deleted record not found")

        timestamp = now()

        con.execute(
            """
            UPDATE records
            SET deleted=0,
                deleted_by=NULL,
                deleted_at='',
                updated_by=?,
                updated_at=?
            WHERE id=?
            """,
            (user["id"], timestamp, record_id)
        )

        audit(
            con,
            record_id,
            "RESTORE",
            "Restored from recycle bin",
            user["id"]
        )

    return {"ok": True}


# =========================================================
# PERMANENTLY DELETE ONE RECYCLE-BIN RECORD
# =========================================================

@app.delete("/api/records/{record_id}/permanent")
def permanently_delete_record(
    record_id: int,
    user=Depends(require_admin)
):
    with db() as con:
        row = con.execute(
            """
            SELECT id, department, record_date, account
            FROM records
            WHERE id=? AND deleted=1
            """,
            (record_id,)
        ).fetchone()

        if not row:
            raise HTTPException(
                404,
                "Deleted record not found"
            )

        audit(
            con,
            record_id,
            "PERMANENT_DELETE",
            (
                f"Permanently deleted {row['department']} record "
                f"dated {row['record_date']}; account={row['account']}"
            ),
            user["id"]
        )

        con.execute(
            "DELETE FROM records WHERE id=? AND deleted=1",
            (record_id,)
        )

    return {"ok": True}


# =========================================================
# PERMANENTLY EMPTY RECYCLE BIN
# =========================================================

@app.delete("/api/recycle-bin")
def empty_recycle_bin(
    department: Optional[str] = None,
    user=Depends(require_admin)
):
    with db() as con:
        if department:
            department = validate_department(department)

            rows = con.execute(
                """
                SELECT id
                FROM records
                WHERE deleted=1 AND department=?
                """,
                (department,)
            ).fetchall()
        else:
            rows = con.execute(
                "SELECT id FROM records WHERE deleted=1"
            ).fetchall()

        ids = [row["id"] for row in rows]

        for record_id in ids:
            audit(
                con,
                record_id,
                "PERMANENT_DELETE",
                "Permanently deleted while emptying recycle bin",
                user["id"]
            )

        if department:
            con.execute(
                """
                DELETE FROM records
                WHERE deleted=1 AND department=?
                """,
                (department,)
            )
        else:
            con.execute("DELETE FROM records WHERE deleted=1")

    return {"ok": True, "deleted": len(ids)}


# =========================================================
# CARRY FORWARD
# =========================================================

@app.post("/api/carry-forward")
async def carry_forward(
    request: Request,
    user=Depends(require_user)
):
    data = await request.json()
    department = validate_department(data.get("department"))

    if not can_access(user, department):
        raise HTTPException(403, "No access")

    source = str(data.get("from_date", ""))
    target = str(data.get("to_date", ""))
    validate_date(source, "source date")
    validate_date(target, "target date")

    if source == target:
        raise HTTPException(400, "Choose a different target date")
    if target < source:
        raise HTTPException(400, "Target date must be after source date")

    copied = 0
    skipped = 0

    with db() as con:
        # Serialize the check-and-insert sequence. The partial unique index
        # below is the final protection against concurrent duplicate requests.
        con.execute("BEGIN IMMEDIATE")
        rows = con.execute(
            """
            SELECT * FROM records
            WHERE department=? AND record_date=? AND deleted=0 AND status!='Done'
            ORDER BY id
            """,
            (department, source)
        ).fetchall()

        for row in rows:
            # First detect a prior carry-forward of this exact source record.
            exists = con.execute(
                """
                SELECT id FROM records
                WHERE department=? AND record_date=? AND source_record_id=? AND deleted=0
                LIMIT 1
                """,
                (department, target, row["id"])
            ).fetchone()

            # Also protect against equivalent target-date rows created manually
            # or imported before source_record_id was populated.
            if not exists:
                exists = con.execute(
                    """
                    SELECT id FROM records
                    WHERE department=? AND record_date=? AND section=?
                      AND account=? AND remark=? AND deleted=0
                    LIMIT 1
                    """,
                    (
                        department, target, row["section"], row["account"], row["remark"]
                    )
                ).fetchone()

            if exists:
                skipped += 1
                continue

            timestamp = now()
            try:
                cur = con.execute(
                    """
                    INSERT INTO records(
                        department, record_date, section, account,
                        wallet_type, account_type, remark, status,
                        morning, mid, night,
                        created_by, updated_by, created_at, updated_at,
                        source_record_id, done_at
                    )
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                    """,
                    (
                        department, target, row["section"], row["account"],
                        "", "NORMAL", row["remark"], row["status"], "", "", "",
                        row["created_by"], user["id"], row["created_at"], timestamp, row["id"], ""
                    )
                )
            except sqlite3.IntegrityError:
                skipped += 1
                continue

            audit(
                con, cur.lastrowid, "CARRY_FORWARD",
                f"Copied from {source}, original record #{row['id']}",
                user["id"],
                {},
                {
                    "record_date": target, "section": row["section"],
                    "account": row["account"], "remark": row["remark"],
                    "status": row["status"]
                }
            )
            copied += 1

    return {
        "ok": True,
        "copied": copied,
        "skipped": skipped,
        "message": (
            f"{copied} unresolved records carried forward. "
            f"{skipped} existing or duplicate target records were skipped. "
            "Completed records were not copied."
        )
    }


# =========================================================
# STAFF LIST
# =========================================================

@app.get("/api/users")
def list_users(user=Depends(require_admin)):
    with db() as con:
        return [
            dict(row)
            for row in con.execute(
                """
                SELECT
                    id, username, role, department,
                    active, created_at
                FROM users
                ORDER BY username
                """
            ).fetchall()
        ]


# =========================================================
# CREATE STAFF
# =========================================================

@app.post("/api/users")
async def create_user(
    request: Request,
    user=Depends(require_admin)
):
    data = await request.json()

    if not isinstance(data, dict):
        raise HTTPException(400, "Invalid user information")

    username = str(data.get("username") or "").strip()
    password = str(data.get("password") or "")
    role = str(data.get("role") or "staff").strip().lower()
    department = str(data.get("department") or "").strip().upper()

    if len(username) < 3:
        raise HTTPException(400, "Username must contain at least 3 characters")

    if len(password) < 10:
        raise HTTPException(400, "Password must contain at least 10 characters")

    if role not in ("admin", "staff"):
        raise HTTPException(400, "Role must be admin or staff")

    if department not in ("PERSONAL", "MCG", "BOTH"):
        raise HTTPException(400, "Invalid department")

    try:
        with db() as con:
            # Usernames are treated as case-insensitive to prevent duplicates
            # such as "Agent01" and "agent01" on different PCs/forms.
            duplicate = con.execute(
                "SELECT id, username, active FROM users WHERE username = ? COLLATE NOCASE LIMIT 1",
                (username,)
            ).fetchone()

            if duplicate:
                state = "an active" if duplicate["active"] else "a disabled"
                raise HTTPException(
                    409,
                    f"Username '{duplicate['username']}' is already used by {state} staff account. "
                    "Choose a different username, or edit/reactivate the existing account."
                )

            cur = con.execute(
                """
                INSERT INTO users(
                    username, password_hash, role,
                    department, active, created_at
                )
                VALUES(?,?,?,?,?,?)
                """,
                (
                    username,
                    hash_password(password),
                    role,
                    department,
                    1,
                    now()
                )
            )

            new_id = cur.lastrowid

    except sqlite3.IntegrityError:
        raise HTTPException(
            409,
            f"Username '{username}' is already in use. Choose a different username."
        )

    return {
        "ok": True,
        "id": new_id,
        "message": f"User '{username}' created successfully"
    }


# =========================================================
# EDIT STAFF USERNAME / ROLE / DEPARTMENT / ACTIVE STATUS
# =========================================================

@app.patch("/api/users/{user_id}")
async def update_user(
    user_id: int,
    request: Request,
    user=Depends(require_admin)
):
    data = await request.json()
    updates = {}

    if "username" in data:
        username = str(data["username"] or "").strip()

        if len(username) < 3:
            raise HTTPException(
                400,
                "Username must contain at least 3 characters"
            )

        updates["username"] = username

    if "active" in data:
        updates["active"] = 1 if data["active"] else 0

    if "role" in data:
        role = str(data["role"]).strip().lower()

        if role not in ("admin", "staff"):
            raise HTTPException(400, "Invalid role")

        updates["role"] = role

    if "department" in data:
        department = str(data["department"]).strip().upper()

        if department not in ("PERSONAL", "MCG", "BOTH"):
            raise HTTPException(400, "Invalid department")

        updates["department"] = department

    if not updates:
        raise HTTPException(400, "No valid changes supplied")

    if user_id == user["id"] and updates.get("active") == 0:
        raise HTTPException(400, "You cannot deactivate your own account")

    with db() as con:
        existing = con.execute(
            "SELECT id FROM users WHERE id=?",
            (user_id,)
        ).fetchone()

        if not existing:
            raise HTTPException(404, "User not found")

        if "username" in updates:
            duplicate = con.execute(
                "SELECT id, username FROM users WHERE username = ? COLLATE NOCASE AND id <> ? LIMIT 1",
                (updates["username"], user_id)
            ).fetchone()
            if duplicate:
                raise HTTPException(
                    409,
                    f"Username '{duplicate['username']}' is already assigned to another staff account."
                )

        assignments = ", ".join(f"{key}=?" for key in updates)

        try:
            con.execute(
                f"UPDATE users SET {assignments} WHERE id=?",
                list(updates.values()) + [user_id]
            )
        except sqlite3.IntegrityError:
            raise HTTPException(409, f"Username '{updates.get('username', '')}' is already in use. Choose a different username.")

    return {"ok": True}


@app.delete("/api/users/{user_id}")
def permanently_delete_user(user_id: int, user=Depends(require_admin)):
    if user_id == user["id"]:
        raise HTTPException(400, "You cannot delete your own account.")
    with db() as con:
        target = con.execute("SELECT id, username, role FROM users WHERE id=?", (user_id,)).fetchone()
        if not target:
            raise HTTPException(404, "Staff account not found.")
        if target["role"] == "admin":
            admins = con.execute("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1").fetchone()["n"]
            if admins <= 1:
                raise HTTPException(400, "The last active administrator cannot be deleted.")
        # Keep all passdown records and audit entries; detach their user references.
        con.execute("UPDATE records SET created_by=NULL WHERE created_by=?", (user_id,))
        con.execute("UPDATE records SET updated_by=NULL WHERE updated_by=?", (user_id,))
        con.execute("UPDATE records SET deleted_by=NULL WHERE deleted_by=?", (user_id,))
        con.execute("UPDATE audit SET user_id=NULL WHERE user_id=?", (user_id,))
        con.execute("DELETE FROM users WHERE id=?", (user_id,))
    return {"ok": True, "deleted": user_id, "username": target["username"]}


# =========================================================
# RESET STAFF PASSWORD
# =========================================================

@app.post("/api/users/{user_id}/reset-password")
async def reset_user_password(
    user_id: int,
    request: Request,
    user=Depends(require_admin)
):
    data = await request.json()
    password = str(data.get("password") or "")

    if len(password) < 10:
        raise HTTPException(
            400,
            "Password must be at least 10 characters"
        )

    with db() as con:
        existing = con.execute(
            "SELECT id FROM users WHERE id=?",
            (user_id,)
        ).fetchone()

        if not existing:
            raise HTTPException(404, "User not found")

        con.execute(
            """
            UPDATE users
            SET password_hash=?
            WHERE id=?
            """,
            (hash_password(password), user_id)
        )

    return {"ok": True}


# =========================================================
# AUDIT LOG
# =========================================================

@app.get("/api/audit")
def get_audit(
    record_id: Optional[int] = None,
    user=Depends(require_admin)
):
    sql = """
        SELECT
            audit.*,
            users.username
        FROM audit
        LEFT JOIN users ON users.id=audit.user_id
    """

    args = []

    if record_id is not None:
        sql += " WHERE audit.record_id=?"
        args.append(record_id)

    sql += " ORDER BY audit.happened_at DESC LIMIT 1000"

    with db() as con:
        return [
            dict(row)
            for row in con.execute(sql, args).fetchall()
        ]


# =========================================================
# EXCEL EXPORT
# Record ID is included for safe matching on import.
# =========================================================

@app.get("/api/export")
def export_excel(
    department: str,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    user=Depends(require_user)
):
    department = validate_department(department)

    if not can_access(user, department):
        raise HTTPException(403, "No access")

    sql = """
        SELECT
            id,
            record_date,
            created_at,
            done_at,
            section,
            account,
            remark,
            status,
            morning,
            mid,
            night
        FROM records
        WHERE department=?
          AND deleted=0
    """

    args = [department]

    if from_date:
        validate_date(from_date, "start date")
        sql += " AND record_date>=?"
        args.append(from_date)

    if to_date:
        validate_date(to_date, "end date")
        sql += " AND record_date<=?"
        args.append(to_date)

    if from_date and to_date and from_date > to_date:
        raise HTTPException(400, "Start date cannot be after end date")

    sql += " ORDER BY record_date, section, id"

    with db() as con:
        rows = con.execute(sql, args).fetchall()

    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = department

    worksheet.append([
        "Record ID",
        "Date",
        "Original Creation Date",
        "Marked Done Date",
        "Section",
        "Account / Group",
        "Remark / Information",
        "Status",
        "Good Morning Update",
        "Good Afternoon Update",
        "Good Night Update"
    ])

    for row in rows:
        worksheet.append(list(row))
        # Prevent spreadsheet formula injection from user-entered text.
        for cell_obj in worksheet[worksheet.max_row]:
            if isinstance(cell_obj.value, str):
                cell_obj.data_type = "s"

    worksheet.freeze_panes = "A2"
    worksheet.auto_filter.ref = worksheet.dimensions

    for column in worksheet.columns:
        letter = column[0].column_letter
        width = max(
            14,
            min(
                max(len(str(cell.value or "")) for cell in column) + 2,
                55
            )
        )
        worksheet.column_dimensions[letter].width = width

    stream = io.BytesIO()
    workbook.save(stream)
    stream.seek(0)

    filename = f"{department.lower()}_passdown.xlsx"

    return StreamingResponse(
        stream,
        media_type=(
            "application/vnd.openxmlformats-officedocument."
            "spreadsheetml.sheet"
        ),
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"'
        }
    )


# =========================================================
# EXCEL IMPORT
#
# Updated format:
# Record ID, Date, Section, Account, Remark, Status,
# Good Morning Update, Good Afternoon Update, Good Night Update
#
# Existing IDs update only non-empty supplied cells.
# Blank cells are ignored to protect existing information.
# Rows without IDs are inserted as new records.
#
# Legacy format is still supported:
# Section, Account, Remark, Status, Morning, Mid, Night
# =========================================================

def normalize_header(value):
    return " ".join(
        str(value or "").strip().lower().replace("_", " ").split()
    )


@app.post("/api/import")
async def import_excel(request: Request, user=Depends(require_admin)):
    form = await request.form()
    upload = form.get("file")
    department = validate_department(form.get("department"))
    record_date = str(form.get("record_date") or today())
    validate_date(record_date)

    if not upload or not str(upload.filename or "").lower().endswith(".xlsx"):
        raise HTTPException(400, "Upload an .xlsx file")

    try:
        workbook = load_workbook(io.BytesIO(await upload.read()), data_only=True)
    except Exception:
        raise HTTPException(400, "Could not read Excel workbook")

    worksheet = workbook.active
    header_values = [normalize_header(cell) for cell in next(
        worksheet.iter_rows(min_row=1, max_row=1, values_only=True), ()
    )]
    is_new_format = "record id" in header_values
    header_map = ({header: index for index, header in enumerate(header_values) if header}
                  if is_new_format else {
                      "section": 0, "account / group": 1, "remark / information": 2,
                      "status": 3, "good morning update": 4,
                      "good afternoon update": 5, "good night update": 6
                  })
    allowed_sections = {"PERSONAL": PERSONAL_SECTIONS, "MCG": MCG_SECTIONS}[department]
    aliases = {
        "account / group": "account", "remark / information": "remark",
        "good morning update": "morning", "good afternoon update": "mid",
        "good night update": "night"
    }
    inserted = updated = unchanged = skipped = restored = 0
    errors, seen_record_ids, seen_keys = [], set(), set()

    with db() as con:
        for row_number, values in enumerate(worksheet.iter_rows(min_row=2, values_only=True), start=2):
            values = list(values or ())
            def cell(header):
                idx = header_map.get(header)
                return values[idx] if idx is not None and idx < len(values) else None
            def skip(reason):
                nonlocal skipped
                skipped += 1
                errors.append({"row": row_number, "reason": reason})

            section = str(cell("section") or "").strip()
            if section not in allowed_sections:
                skip(f"Unknown or missing section: {section or '(blank)'}")
                continue

            rid = cell("record id") if is_new_format else None
            try:
                rid = int(rid) if rid not in (None, "") else None
                if rid is not None and rid <= 0: raise ValueError()
            except (TypeError, ValueError):
                skip("Record ID must be a positive whole number")
                continue
            if rid is not None and rid in seen_record_ids:
                skip(f"Duplicate Record ID {rid} in this workbook")
                continue
            if rid is not None: seen_record_ids.add(rid)

            raw_date = cell("date") if is_new_format else None
            if isinstance(raw_date, (datetime, date)):
                row_date = raw_date.date().isoformat() if isinstance(raw_date, datetime) else raw_date.isoformat()
            else:
                row_date = str(raw_date).strip() if raw_date not in (None, "") else record_date
            try: validate_date(row_date)
            except HTTPException:
                skip(f"Invalid date: {row_date}")
                continue

            vals = {"record_date": row_date, "section": section}
            for header, field in aliases.items():
                raw = cell(header)
                if raw is not None and str(raw).strip() != "":
                    vals[field] = str(raw).strip()
            raw_status = cell("status")
            if raw_status not in (None, ""):
                status = str(raw_status).strip()
                if status not in VALID_STATUSES:
                    skip(f"Invalid status: {status}")
                    continue
                vals["status"] = status

            def timestamp_value(header):
                raw = cell(header)
                if raw in (None, ""): return None
                if isinstance(raw, datetime): return raw.isoformat(timespec="seconds")
                if isinstance(raw, date): return datetime.combine(raw, datetime.min.time()).isoformat(timespec="seconds")
                return str(raw).strip()

            imported_created = timestamp_value("original creation date")
            imported_done = timestamp_value("marked done date")
            account, remark = vals.get("account", ""), vals.get("remark", "")
            if not (account or remark):
                skip("Record requires an account or remark")
                continue

            key = (row_date, section, account, remark)
            if key in seen_keys:
                skip("Duplicate record in this workbook")
                continue
            seen_keys.add(key)

            existing = None
            if rid is not None:
                existing = con.execute("SELECT * FROM records WHERE id=? AND department=?", (rid, department)).fetchone()
            if existing is None:
                existing = con.execute(
                    """SELECT * FROM records WHERE department=? AND record_date=? AND section=?
                       AND account=? AND remark=? ORDER BY deleted ASC, id ASC LIMIT 1""",
                    (department, row_date, section, account, remark)
                ).fetchone()

            timestamp = now()
            if existing:
                was_deleted = bool(existing["deleted"])
                if was_deleted:
                    con.execute(
                        "UPDATE records SET deleted=0, deleted_by=NULL, deleted_at='', updated_by=?, updated_at=? WHERE id=?",
                        (user["id"], timestamp, existing["id"])
                    )
                changes = dict(vals)
                if imported_created: changes["created_at"] = imported_created
                if imported_done is not None: changes["done_at"] = imported_done
                elif changes.get("status", existing["status"]) == "Done":
                    changes["done_at"] = existing["done_at"] or timestamp
                elif changes.get("status", existing["status"]) != "Done":
                    changes["done_at"] = ""
                changed_fields = record_changes(existing, changes)
                if was_deleted and not changed_fields:
                    restored += 1
                    unchanged += 1
                    continue
                if not changed_fields:
                    unchanged += 1
                    continue
                assignments = ", ".join(f"{field}=?" for field in changed_fields)
                con.execute(
                    f"UPDATE records SET {assignments}, updated_by=?, updated_at=? WHERE id=?",
                    [changes[field] for field in changed_fields] + [user["id"], timestamp, existing["id"]]
                )
                audit(con, existing["id"], "EXCEL_UPDATE", "Excel restored/updated fields: " + ", ".join(changed_fields), user["id"])
                updated += 1
                if was_deleted: restored += 1
            else:
                status = vals.get("status", "Pending")
                creation_time = imported_created or timestamp
                done_time = imported_done if imported_done is not None else (timestamp if status == "Done" else "")
                # Preserve exported ID when available and not occupied by another record.
                occupied = con.execute("SELECT id FROM records WHERE id=?", (rid,)).fetchone() if rid is not None else None
                insert_id = rid if rid is not None and not occupied else None
                columns = "department, record_date, section, account, wallet_type, account_type, remark, status, morning, mid, night, created_by, updated_by, created_at, updated_at, done_at"
                params = [department, row_date, section, account, "", "NORMAL", remark, status,
                          vals.get("morning", ""), vals.get("mid", ""), vals.get("night", ""),
                          user["id"], user["id"], creation_time, timestamp, done_time]
                if insert_id is not None:
                    columns = "id, " + columns
                    params.insert(0, insert_id)
                placeholders = ",".join("?" for _ in params)
                cur = con.execute(f"INSERT INTO records({columns}) VALUES({placeholders})", params)
                new_id = cur.lastrowid
                audit(con, new_id, "IMPORT", f"Imported Excel record: {section}", user["id"])
                inserted += 1

    return {
        "ok": True, "inserted": inserted, "updated": updated,
        "unchanged": unchanged, "restored": restored, "skipped": skipped,
        "errors": errors, "imported": inserted + updated,
        "note": "Matching Record IDs and existing records are updated or restored. Missing records are recreated; see row errors for invalid rows."
    }


# =========================================================
# DASHBOARD SUMMARY
# =========================================================

@app.get("/api/summary")
def dashboard_summary(
    department: str,
    record_date: Optional[str] = None,
    from_date: Optional[str] = None,
    to_date: Optional[str] = None,
    user=Depends(require_user)
):
    department = validate_department(department)

    if not can_access(user, department):
        raise HTTPException(403, "No access")

    sql = """
        SELECT status, COUNT(*) AS total
        FROM records
        WHERE department=?
          AND deleted=0
    """

    args = [department]

    if record_date:
        validate_date(record_date)
        sql += " AND record_date=?"
        args.append(record_date)
    else:
        if from_date:
            validate_date(from_date)
            sql += " AND record_date>=?"
            args.append(from_date)

        if to_date:
            validate_date(to_date)
            sql += " AND record_date<=?"
            args.append(to_date)

        if from_date and to_date and from_date > to_date:
            raise HTTPException(
                400,
                "Start date cannot be after end date"
            )

    sql += " GROUP BY status"

    with db() as con:
        rows = con.execute(sql, args).fetchall()

    result = {status: 0 for status in VALID_STATUSES}

    for row in rows:
        result[row["status"]] = row["total"]

    total = sum(result.values())
    done = result.get("Done", 0)

    return {
        "department": department,
        "total": total,
        "done": done,
        "unresolved": total - done,
        "statuses": result
    }


# =========================================================
# HEALTH CHECK
# =========================================================

@app.get("/api/health")
def health():
    with db() as con:
        con.execute("SELECT 1").fetchone()

    return {
        "ok": True,
        "app": "PERSONAL & MCG Passdown Management",
        "version": "2.8.0",
        "database": "connected",
        "date": today(),
        "time": now()
    }
