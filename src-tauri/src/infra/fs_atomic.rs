use std::fs::{self, File};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::error::{AppError, AppResult};

static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteDurability {
    /// Atomic temp write + rename (process-crash safe, avoids 2–15ms `NVMe` `FlushFileBuffers` barrier).
    Normal,
    /// Atomic temp write + `sync_all()` + rename (power-loss durable for critical commits).
    Sync,
}

pub fn unique_temp_path(dir: &Path, stem: &str) -> PathBuf {
    let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    dir.join(format!("{stem}.{pid}.{seq}.tmp"))
}

/// Atomically replaces `target` with `temp` using bounded retry on Windows sharing violations.
pub fn atomic_rename_with_retry(temp: &Path, target: &Path) -> AppResult<()> {
    let mut last_err = None;
    for attempt in 0..4u32 {
        match fs::rename(temp, target) {
            Ok(()) => return Ok(()),
            Err(err) if is_retryable_rename_err(&err) && attempt < 3 => {
                tracing::warn!(
                    attempt,
                    target = %target.display(),
                    error = %err,
                    "Atomic rename encountered transient lock, retrying"
                );
                last_err = Some(err);
                thread::sleep(Duration::from_millis(15 * u64::from(attempt + 1)));
            }
            Err(err) => {
                last_err = Some(err);
                break;
            }
        }
    }

    let _ = fs::remove_file(temp);
    Err(last_err.map_or_else(
        || AppError::Message("原子落盘失败".to_string()),
        AppError::from,
    ))
}

/// Atomically writes `bytes` to `target` using a unique temporary file and optional `sync_all()`.
pub fn write_bytes_atomic(
    target: &Path,
    bytes: &[u8],
    durability: WriteDurability,
) -> AppResult<()> {
    let parent = target
        .parent()
        .ok_or_else(|| AppError::Validation("无效的存储路径".to_string()))?;
    if !parent.exists() {
        fs::create_dir_all(parent)?;
    }

    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.bin");
    let temp = unique_temp_path(parent, name);

    let write_res = (|| -> std::io::Result<()> {
        let mut file = File::create(&temp)?;
        file.write_all(bytes)?;
        if durability == WriteDurability::Sync {
            file.sync_all()?;
        }
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&temp);
        return Err(err.into());
    }

    atomic_rename_with_retry(&temp, target)
}

fn is_retryable_rename_err(err: &std::io::Error) -> bool {
    err.kind() == ErrorKind::PermissionDenied || matches!(err.raw_os_error(), Some(5 | 32 | 33))
}

/// Verifies that `raw_path` exists as a regular file strictly inside an already-canonicalized `canon_dir`.
pub fn confine_file_in_canonical_dir(canon_dir: &Path, raw_path: &str) -> Option<PathBuf> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return None;
    }
    let canon_target = fs::canonicalize(Path::new(trimmed)).ok()?;
    if canon_target.starts_with(canon_dir) && canon_target.is_file() {
        Some(canon_target)
    } else {
        None
    }
}

/// Creates a timestamped backup copy of a corrupted JSON file so repeated corruptions never
/// overwrite an earlier backup.
pub fn backup_corrupt_file(target: &Path) -> Option<String> {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .map_or(0, |d| d.as_millis());
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let backup_path = target.with_file_name(format!("{file_name}.corrupt.{ts}.bak"));
    match fs::copy(target, &backup_path) {
        Ok(_) => {
            tracing::error!(
                source = %target.display(),
                backup = %backup_path.display(),
                "Backed up corrupted data file"
            );
            Some(backup_path.to_string_lossy().to_string())
        }
        Err(err) => {
            tracing::error!(
                source = %target.display(),
                error = %err,
                "Failed to back up corrupted data file"
            );
            None
        }
    }
}
