import pytest

from cryptography.fernet import Fernet
from arena.app import backup_service as backup


def configure_backup(tmp_path, monkeypatch):
    monkeypatch.setenv(
        "BACKUP_ENCRYPTION_KEY",
        Fernet.generate_key().decode(),
    )

    source = tmp_path / "load-tests" / "reports"
    source.mkdir(parents=True)

    (source / "sample-report.json").write_text(
        '{"status":"completed","requests":30}',
        encoding="utf-8",
    )

    monkeypatch.setattr(backup, "PROJECT_ROOT", tmp_path)
    monkeypatch.setattr(backup, "BACKUP_DIR", tmp_path / "backups")
    monkeypatch.setattr(
        backup,
        "INCLUDE_PATHS",
        ("load-tests/reports",),
    )


def test_encrypted_backup_verification_and_restore(tmp_path, monkeypatch):
    configure_backup(tmp_path, monkeypatch)

    path = backup._create_backup()

    assert path.exists()
    assert path.suffix == ".wgbackup"

    verification = backup.verify_backup_file(path)

    assert verification["status"] == "passed"
    assert verification["file_count"] == 1
    assert verification["integrity"] == "SHA-256 verified"

    restore = backup.restore_check_file(path)

    assert restore["status"] == "passed"
    assert restore["restored_files"] == 1
    assert restore["live_data_overwritten"] is False


def test_tampered_backup_is_rejected(tmp_path, monkeypatch):
    configure_backup(tmp_path, monkeypatch)

    path = backup._create_backup()
    content = bytearray(path.read_bytes())
    content[-1] ^= 1
    path.write_bytes(content)

    with pytest.raises(ValueError):
        backup.verify_backup_file(path)


def test_backup_retention_keeps_seven(tmp_path, monkeypatch):
    configure_backup(tmp_path, monkeypatch)

    for _ in range(9):
        backup._create_backup()

    assert len(backup._list_backups()) == 7


def test_missing_encryption_key_is_rejected(tmp_path, monkeypatch):
    configure_backup(tmp_path, monkeypatch)
    monkeypatch.delenv("BACKUP_ENCRYPTION_KEY", raising=False)

    with pytest.raises(RuntimeError):
        backup._create_backup()

def test_mysql_dump_is_included_in_backup(tmp_path, monkeypatch):
    configure_backup(tmp_path, monkeypatch)
    backend = tmp_path / "backend"
    backend.mkdir()
    (backend / ".env").write_text(
        "DB_CONNECTION=mysql\nDB_DATABASE=wolfgladius\nDB_USERNAME=wg\nDB_PASSWORD=secret\nDB_HOST=127.0.0.1\nDB_PORT=3306\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("BACKUP_MYSQL_REQUIRED", "true")
    monkeypatch.setenv("MYSQLDUMP_PATH", "/usr/bin/mysqldump")

    class Result:
        stdout = b"-- SQL dump\\nCREATE TABLE demo(id INT);\\n"
        stderr = b""

    def fake_run(command, **kwargs):
        assert command[-1] == "wolfgladius"
        assert kwargs["env"]["MYSQL_PWD"] == "secret"
        return Result()

    monkeypatch.setattr(backup.subprocess, "run", fake_run)
    path = backup._create_backup()
    manifest, restored = backup._decode_backup(path)

    assert manifest["includes_database"] is True
    assert ("database/wolfgladius.sql", Result.stdout) in restored


def test_required_mysql_backup_fails_when_backend_env_missing(tmp_path, monkeypatch):
    configure_backup(tmp_path, monkeypatch)
    (tmp_path / "backend").mkdir()
    monkeypatch.setenv("BACKUP_MYSQL_REQUIRED", "true")

    with pytest.raises(RuntimeError, match="MySQL backup is required"):
        backup._create_backup()
