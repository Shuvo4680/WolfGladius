from __future__ import annotations

import asyncio
import hashlib
import io
import json
import logging
import os
import re
import tempfile
import subprocess
import shutil
import uuid
import zipfile

from datetime import datetime, timedelta, timezone
from pathlib import Path, PurePosixPath

from cryptography.fernet import Fernet, InvalidToken
from dotenv import load_dotenv
from fastapi import APIRouter, Header, HTTPException


PROJECT_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(PROJECT_ROOT / ".env")

BACKUP_DIR = PROJECT_ROOT / "backups"

INCLUDE_PATHS = (
    "backend/storage/app/private/keys",
    "arena/data",
    "arena/storage",
    "arena/uploads",
    "arena/reports",
    "load-tests/reports",
    "runner/artifacts",
    "runner/test-results",
)

RETENTION_COUNT = 7
MAX_BACKUP_BYTES = int(os.getenv("MAX_BACKUP_BYTES", "104857600"))

BD_TZ = timezone(timedelta(hours=6), name="Asia/Dhaka")

BACKUP_PATTERN = re.compile(
    r"^wolfgladius-\d{8}T\d{6}Z-[0-9a-f]{8}\.wgbackup$"
)

router = APIRouter(tags=["Backup"])

_scheduler_task: asyncio.Task | None = None


def _cipher() -> Fernet:
    key = os.getenv("BACKUP_ENCRYPTION_KEY", "").strip()

    if not key:
        raise RuntimeError("BACKUP_ENCRYPTION_KEY is not configured")

    try:
        return Fernet(key.encode("ascii"))
    except Exception as exc:
        raise RuntimeError("Invalid backup encryption key") from exc


def _authorize(client: str | None) -> None:
    if client != "wolfgladius-gateway":
        raise HTTPException(
            status_code=403,
            detail="Gateway authentication required",
        )



def _collect_mysql_dump() -> tuple[str, bytes] | None:
    """Create a consistent logical MySQL dump for disaster recovery.

    The backend/.env file is the source of Laravel DB credentials. The dump is
    captured in memory and then encrypted together with the file archive.
    """
    backend_dir = PROJECT_ROOT / "backend"
    backend_env = backend_dir / ".env"

    # Unit tests and non-Laravel utility deployments may not have a backend.
    if not backend_dir.exists() and not backend_env.exists():
        return None

    from dotenv import dotenv_values

    config = dotenv_values(backend_env) if backend_env.is_file() else {}
    required = os.getenv("BACKUP_MYSQL_REQUIRED", "true").strip().lower() in {
        "1", "true", "yes", "on"
    }

    connection = (config.get("DB_CONNECTION") or "").strip().lower()
    database = (config.get("DB_DATABASE") or "").strip()
    username = (config.get("DB_USERNAME") or "").strip()
    password = config.get("DB_PASSWORD") or ""
    host = (config.get("DB_HOST") or "127.0.0.1").strip()
    port = str(config.get("DB_PORT") or "3306").strip()
    socket = (config.get("DB_SOCKET") or "").strip()

    if connection != "mysql" or not database or not username:
        if required:
            raise RuntimeError(
                "MySQL backup is required but backend/.env has incomplete DB_CONNECTION/DB_DATABASE/DB_USERNAME settings"
            )
        return None

    dump_binary = os.getenv("MYSQLDUMP_PATH") or shutil.which("mysqldump")
    if not dump_binary:
        raise RuntimeError("mysqldump is not installed or MYSQLDUMP_PATH is invalid")

    command = [
        dump_binary,
        "--single-transaction",
        "--quick",
        "--routines",
        "--triggers",
        "--events",
        "--hex-blob",
        "--default-character-set=utf8mb4",
        "--no-tablespaces",
        "--host", host,
        "--port", port,
        "--user", username,
        database,
    ]
    if socket:
        command[1:1] = ["--socket", socket]

    child_env = os.environ.copy()
    child_env["MYSQL_PWD"] = str(password)

    try:
        result = subprocess.run(
            command,
            check=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=child_env,
            timeout=int(os.getenv("MYSQLDUMP_TIMEOUT_SECONDS", "300")),
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("MySQL backup timed out") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or b"").decode("utf-8", errors="replace")[-1000:]
        raise RuntimeError(f"MySQL backup failed: {detail}") from exc
    except OSError as exc:
        raise RuntimeError(f"Unable to execute mysqldump: {exc}") from exc

    dump = result.stdout
    if not dump:
        raise RuntimeError("mysqldump returned an empty database dump")
    return f"database/{database}.sql", dump


def _collect_files() -> list[tuple[str, bytes]]:
    collected = []
    total_size = 0

    for relative_path in INCLUDE_PATHS:
        source = PROJECT_ROOT / relative_path

        if not source.exists():
            continue

        candidates = [source] if source.is_file() else sorted(source.rglob("*"))

        for file_path in candidates:
            if not file_path.is_file() or file_path.is_symlink():
                continue

            if any(
                part in {".git", ".venv", "node_modules", "__pycache__"}
                for part in file_path.parts
            ):
                continue

            resolved = file_path.resolve()

            if not resolved.is_relative_to(PROJECT_ROOT.resolve()):
                raise ValueError("Backup source escaped project directory")

            size = resolved.stat().st_size
            total_size += size

            if total_size > MAX_BACKUP_BYTES:
                raise ValueError("Backup data exceeds configured size limit")

            archive_name = resolved.relative_to(
                PROJECT_ROOT.resolve()
            ).as_posix()

            collected.append((archive_name, resolved.read_bytes()))

    database_dump = _collect_mysql_dump()
    if database_dump is not None:
        name, data = database_dump
        total_size += len(data)
        if total_size > MAX_BACKUP_BYTES:
            raise ValueError("Backup data including MySQL dump exceeds configured size limit")
        collected.append((name, data))

    return collected


def _create_backup() -> Path:
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)

    files = _collect_files()

    manifest = {
        "schema_version": 2,
        "source": "wolfgladius-arena",
        "includes_database": any(name.startswith("database/") for name, _ in files),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "file_count": len(files),
        "files": [
            {
                "path": name,
                "size": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            }
            for name, data in files
        ],
    }

    buffer = io.BytesIO()

    with zipfile.ZipFile(
        buffer,
        "w",
        compression=zipfile.ZIP_DEFLATED,
        compresslevel=6,
    ) as archive:
        for name, data in files:
            archive.writestr(name, data)

        archive.writestr(
            "__manifest__.json",
            json.dumps(manifest, indent=2),
        )

    encrypted = _cipher().encrypt(buffer.getvalue())

    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup_id = f"wolfgladius-{timestamp}-{uuid.uuid4().hex[:8]}.wgbackup"

    target = BACKUP_DIR / backup_id
    temporary = BACKUP_DIR / (backup_id + ".tmp")

    temporary.write_bytes(encrypted)
    temporary.replace(target)

    _prune_backups()

    return target


def _list_backups() -> list[Path]:
    if not BACKUP_DIR.exists():
        return []

    return sorted(
        [
            path for path in BACKUP_DIR.iterdir()
            if path.is_file() and BACKUP_PATTERN.fullmatch(path.name)
        ],
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )


def _prune_backups() -> None:
    backups = _list_backups()

    for old_backup in backups[RETENTION_COUNT:]:
        old_backup.unlink(missing_ok=True)


def _resolve_backup(backup_id: str) -> Path:
    if not BACKUP_PATTERN.fullmatch(backup_id):
        raise HTTPException(400, "Invalid backup identifier")

    path = BACKUP_DIR / backup_id

    if not path.is_file():
        raise HTTPException(404, "Backup not found")

    return path


def _decode_backup(path: Path):
    try:
        encrypted = path.read_bytes()
        decrypted = _cipher().decrypt(encrypted)
    except InvalidToken as exc:
        raise ValueError("Backup authentication failed or file was modified") from exc
    except OSError as exc:
        raise ValueError("Unable to read backup") from exc

    if len(decrypted) > MAX_BACKUP_BYTES * 2:
        raise ValueError("Decrypted archive exceeds safety limit")

    try:
        with zipfile.ZipFile(io.BytesIO(decrypted), "r") as archive:
            if archive.testzip() is not None:
                raise ValueError("ZIP integrity check failed")

            names = set(archive.namelist())

            if "__manifest__.json" not in names:
                raise ValueError("Backup manifest is missing")

            manifest = json.loads(archive.read("__manifest__.json"))

            if manifest.get("schema_version") not in {1, 2}:
                raise ValueError("Unsupported backup schema")

            entries = manifest.get("files")

            if not isinstance(entries, list):
                raise ValueError("Invalid backup manifest")

            expected_names = {"__manifest__.json"}
            restored_files = []
            total_size = 0

            for entry in entries:
                name = entry["path"]
                relative = PurePosixPath(name)

                if (
                    not name
                    or relative.is_absolute()
                    or ".." in relative.parts
                    or "\\" in name
                ):
                    raise ValueError("Unsafe archive path")

                if name in expected_names or name not in names:
                    raise ValueError("Invalid or duplicate archive entry")

                expected_names.add(name)

                info = archive.getinfo(name)
                total_size += info.file_size

                if total_size > MAX_BACKUP_BYTES:
                    raise ValueError("Archive exceeds safety limit")

                data = archive.read(name)

                if len(data) != entry["size"]:
                    raise ValueError(f"File size mismatch: {name}")

                digest = hashlib.sha256(data).hexdigest()

                if digest != entry["sha256"]:
                    raise ValueError(f"SHA-256 verification failed: {name}")

                restored_files.append((name, data))

            if names != expected_names:
                raise ValueError("Unexpected archive entries detected")

            if manifest.get("file_count") != len(restored_files):
                raise ValueError("Backup file count mismatch")

            return manifest, restored_files

    except (zipfile.BadZipFile, KeyError, TypeError, json.JSONDecodeError) as exc:
        raise ValueError("Backup archive is invalid") from exc


def verify_backup_file(path: Path) -> dict:
    manifest, files = _decode_backup(path)

    return {
        "status": "passed",
        "backup_id": path.name,
        "file_count": len(files),
        "manifest_created_at": manifest["created_at"],
        "encryption": "Fernet",
        "integrity": "SHA-256 verified",
        "includes_database": bool(manifest.get("includes_database", False)),
    }


def restore_check_file(path: Path) -> dict:
    manifest, files = _decode_backup(path)

    restored_count = 0

    with tempfile.TemporaryDirectory(prefix="wolfgladius-restore-") as temp:
        restore_root = Path(temp).resolve()

        for name, data in files:
            relative = PurePosixPath(name)
            destination = restore_root.joinpath(*relative.parts).resolve()

            if not destination.is_relative_to(restore_root):
                raise ValueError("Unsafe restore destination")

            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)

            restored = destination.read_bytes()

            if hashlib.sha256(restored).hexdigest() != hashlib.sha256(data).hexdigest():
                raise ValueError(f"Restore verification failed: {name}")

            restored_count += 1

    return {
        "status": "passed",
        "backup_id": path.name,
        "restored_files": restored_count,
        "restore_location": "temporary isolated directory",
        "live_data_overwritten": False,
        "includes_database": bool(manifest.get("includes_database", False)),
        "database_import_performed": False,
        "manifest_created_at": manifest["created_at"],
    }


def _has_backup_today() -> bool:
    today = datetime.now(BD_TZ).date()

    for path in _list_backups():
        backup_date = datetime.fromtimestamp(
            path.stat().st_mtime,
            BD_TZ,
        ).date()

        if backup_date == today:
            return True

    return False


async def _daily_backup_loop():
    if not _has_backup_today():
        try:
            await asyncio.to_thread(_create_backup)
        except Exception:
            logging.exception("Initial daily backup failed")

    while True:
        now = datetime.now(BD_TZ)

        next_run = now.replace(
            hour=2,
            minute=0,
            second=0,
            microsecond=0,
        )

        if next_run <= now:
            next_run += timedelta(days=1)

        await asyncio.sleep((next_run - now).total_seconds())

        try:
            await asyncio.to_thread(_create_backup)
            logging.info("Daily encrypted backup completed")
        except Exception:
            logging.exception("Daily backup failed")


@router.on_event("startup")
async def start_backup_scheduler():
    global _scheduler_task

    if _scheduler_task is None or _scheduler_task.done():
        _scheduler_task = asyncio.create_task(_daily_backup_loop())


@router.on_event("shutdown")
async def stop_backup_scheduler():
    global _scheduler_task

    if _scheduler_task is not None:
        _scheduler_task.cancel()
        _scheduler_task = None


@router.get("/api/arena/backups/status")
async def backup_status(
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)

    backups = _list_backups()

    return {
        "source": "arena-api",
        "encryption_configured": bool(
            os.getenv("BACKUP_ENCRYPTION_KEY")
        ),
        "schedule": "Daily at 02:00 Asia/Dhaka",
        "retention_limit": RETENTION_COUNT,
        "stored_backups": len(backups),
        "last_backup": (
            {
                "backup_id": backups[0].name,
                "size_bytes": backups[0].stat().st_size,
                "modified_at": datetime.fromtimestamp(
                    backups[0].stat().st_mtime,
                    timezone.utc,
                ).isoformat(),
            }
            if backups else None
        ),
        "backups": [
            {
                "backup_id": path.name,
                "size_bytes": path.stat().st_size,
                "modified_at": datetime.fromtimestamp(
                    path.stat().st_mtime,
                    timezone.utc,
                ).isoformat(),
            }
            for path in backups
        ],
    }


@router.post("/api/arena/backups/create")
async def create_backup_endpoint(
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)

    try:
        path = await asyncio.to_thread(_create_backup)

        return {
            "status": "completed",
            "backup_id": path.name,
            "size_bytes": path.stat().st_size,
            "retention_limit": RETENTION_COUNT,
        }
    except (RuntimeError, ValueError, OSError) as exc:
        raise HTTPException(503, str(exc)) from exc


@router.post("/api/arena/backups/{backup_id}/verify")
async def verify_backup_endpoint(
    backup_id: str,
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    path = _resolve_backup(backup_id)

    try:
        return verify_backup_file(path)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/api/arena/backups/{backup_id}/restore-check")
async def restore_check_endpoint(
    backup_id: str,
    x_authenticated_client: str | None = Header(default=None),
):
    _authorize(x_authenticated_client)
    path = _resolve_backup(backup_id)

    try:
        return restore_check_file(path)
    except (ValueError, RuntimeError, OSError) as exc:
        raise HTTPException(422, str(exc)) from exc