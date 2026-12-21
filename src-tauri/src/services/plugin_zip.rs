use std::io::Read;

use flate2::read::DeflateDecoder;

use crate::error::{AppError, AppResult};

const MAX_ZIP_FILES: usize = 200;
const MAX_UNZIPPED_TOTAL_BYTES: usize = 20 * 1024 * 1024;
const EOCD_SIGNATURE: u32 = 0x0605_4b50;
const CENTRAL_DIR_SIGNATURE: u32 = 0x0201_4b50;
const LOCAL_HEADER_SIGNATURE: u32 = 0x0403_4b50;

const FORBIDDEN_EXTENSIONS: &[&str] = &[
    ".exe", ".dll", ".bat", ".cmd", ".ps1", ".sh", ".msi", ".vbs", ".scr", ".com", ".pif", ".reg",
];

#[derive(Debug, Clone)]
pub struct ExtractedPluginFile {
    pub relative_path: String,
    pub bytes: Vec<u8>,
}

fn read_u16_le(buf: &[u8], offset: usize) -> AppResult<u16> {
    let slice = buf
        .get(offset..offset + 2)
        .ok_or_else(|| AppError::Validation("ZIP 包结构截断".to_string()))?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32_le(buf: &[u8], offset: usize) -> AppResult<u32> {
    let slice = buf
        .get(offset..offset + 4)
        .ok_or_else(|| AppError::Validation("ZIP 包结构截断".to_string()))?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

pub fn sanitize_plugin_relative_path(raw: &str) -> AppResult<Option<String>> {
    let normalized = raw.replace('\\', "/");
    let trimmed = normalized.trim_start_matches("./");
    if trimmed.is_empty() || trimmed.ends_with('/') {
        return Ok(None);
    }
    if trimmed.contains('\0')
        || trimmed.starts_with('/')
        || (trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':')
    {
        return Err(AppError::SecurityViolation(format!(
            "插件包包含非法绝对路径: {raw}"
        )));
    }

    let mut segments = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(AppError::SecurityViolation(format!(
                "插件包包含路径穿越条目: {raw}"
            )));
        }
        segments.push(seg);
    }
    if segments.is_empty() {
        return Ok(None);
    }
    if segments[0] == "__MACOSX" || segments.last().is_some_and(|s| *s == ".DS_Store") {
        return Ok(None);
    }

    let clean = segments.join("/");
    let lower = clean.to_ascii_lowercase();
    if FORBIDDEN_EXTENSIONS.iter().any(|ext| lower.ends_with(ext)) {
        return Err(AppError::SecurityViolation(format!(
            "插件包禁止包含可执行文件: {clean}"
        )));
    }

    Ok(Some(clean))
}

fn decompress_entry(
    zip_bytes: &[u8],
    local_header_offset: usize,
    compressed_size: usize,
    method: u16,
    expected_crc: u32,
    remaining_budget: usize,
    clean_path: &str,
) -> AppResult<Vec<u8>> {
    if read_u32_le(zip_bytes, local_header_offset)? != LOCAL_HEADER_SIGNATURE {
        return Err(AppError::Validation(format!(
            "插件 ZIP 本地头损坏: {clean_path}"
        )));
    }
    let local_name_len = usize::from(read_u16_le(zip_bytes, local_header_offset + 26)?);
    let local_extra_len = usize::from(read_u16_le(zip_bytes, local_header_offset + 28)?);
    let data_start = local_header_offset
        .saturating_add(30)
        .saturating_add(local_name_len)
        .saturating_add(local_extra_len);
    let data_end = data_start.saturating_add(compressed_size);
    let compressed_data = zip_bytes
        .get(data_start..data_end)
        .ok_or_else(|| AppError::Validation(format!("插件 ZIP 数据截断: {clean_path}")))?;

    let bytes = match method {
        0 => {
            if compressed_data.len() > remaining_budget {
                return Err(AppError::PayloadTooLarge(
                    "插件包解压后总体积超过 20MB 安全上限".to_string(),
                ));
            }
            compressed_data.to_vec()
        }
        8 => {
            let mut decoder = DeflateDecoder::new(compressed_data)
                .take(remaining_budget.saturating_add(1) as u64);
            let mut out = Vec::new();
            decoder.read_to_end(&mut out)?;
            if out.len() > remaining_budget {
                return Err(AppError::PayloadTooLarge(
                    "插件包解压后总体积超过 20MB 安全上限".to_string(),
                ));
            }
            out
        }
        _ => {
            return Err(AppError::Validation(format!(
                "不支持的 ZIP 压缩方式 ({method})"
            )));
        }
    };

    if crc32fast::hash(&bytes) != expected_crc {
        return Err(AppError::SecurityViolation(format!(
            "插件包文件 CRC32 校验失败: {clean_path}"
        )));
    }
    Ok(bytes)
}

fn strip_common_root_dir(files: &mut [ExtractedPluginFile]) {
    if files.iter().any(|f| f.relative_path == "manifest.json") {
        return;
    }
    let Some(prefix) = files
        .first()
        .and_then(|f| f.relative_path.split('/').next())
    else {
        return;
    };
    if prefix.is_empty() {
        return;
    }
    let prefix_slash = format!("{prefix}/");
    if files
        .iter()
        .all(|f| f.relative_path.starts_with(&prefix_slash))
    {
        for file in files {
            file.relative_path = file.relative_path[prefix_slash.len()..].to_string();
        }
    }
}

/// Extracts a standard `.zip` plugin bundle (Store/Deflate) with strict anti-zip-bomb,
/// `CRC32`, path-traversal, and extension checks.
pub fn extract_plugin_zip(zip_bytes: &[u8]) -> AppResult<Vec<ExtractedPluginFile>> {
    if zip_bytes.len() < 22 {
        return Err(AppError::Validation("无效的插件 ZIP 压缩包".to_string()));
    }

    let min_offset = zip_bytes.len().saturating_sub(65_557);
    let mut eocd_offset = None;
    for pos in (min_offset..=zip_bytes.len() - 22).rev() {
        if read_u32_le(zip_bytes, pos)? == EOCD_SIGNATURE {
            eocd_offset = Some(pos);
            break;
        }
    }
    let Some(eocd_pos) = eocd_offset else {
        return Err(AppError::Validation(
            "无法识别 ZIP 目录尾，文件格式不受支持".to_string(),
        ));
    };

    let total_entries = usize::from(read_u16_le(zip_bytes, eocd_pos + 10)?);
    let cd_size = read_u32_le(zip_bytes, eocd_pos + 12)? as usize;
    let cd_offset = read_u32_le(zip_bytes, eocd_pos + 16)? as usize;

    if total_entries == 0 {
        return Err(AppError::Validation("插件 ZIP 压缩包为空".to_string()));
    }
    if cd_offset.saturating_add(cd_size) > eocd_pos {
        return Err(AppError::Validation("插件 ZIP 中央目录损坏".to_string()));
    }

    let mut cursor = cd_offset;
    let mut total_uncompressed: usize = 0;
    let mut raw_files = Vec::new();

    for _ in 0..total_entries {
        if read_u32_le(zip_bytes, cursor)? != CENTRAL_DIR_SIGNATURE {
            return Err(AppError::Validation("插件 ZIP 目录条目损坏".to_string()));
        }
        let flags = read_u16_le(zip_bytes, cursor + 8)?;
        let method = read_u16_le(zip_bytes, cursor + 10)?;
        let expected_crc = read_u32_le(zip_bytes, cursor + 16)?;
        let compressed_size = read_u32_le(zip_bytes, cursor + 20)? as usize;
        let uncompressed_size = read_u32_le(zip_bytes, cursor + 24)? as usize;
        let name_len = usize::from(read_u16_le(zip_bytes, cursor + 28)?);
        let extra_len = usize::from(read_u16_le(zip_bytes, cursor + 30)?);
        let comment_len = usize::from(read_u16_le(zip_bytes, cursor + 32)?);
        let local_header_offset = read_u32_le(zip_bytes, cursor + 42)? as usize;

        let name_slice = zip_bytes
            .get(cursor + 46..cursor + 46 + name_len)
            .ok_or_else(|| AppError::Validation("插件 ZIP 文件名截断".to_string()))?;
        let raw_name = String::from_utf8_lossy(name_slice).into_owned();
        cursor = cursor
            .saturating_add(46)
            .saturating_add(name_len)
            .saturating_add(extra_len)
            .saturating_add(comment_len);

        if flags & 0x0001 != 0 {
            return Err(AppError::SecurityViolation(
                "不支持加密的插件 ZIP 压缩包".to_string(),
            ));
        }

        let Some(clean_path) = sanitize_plugin_relative_path(&raw_name)? else {
            continue;
        };
        if raw_files.len() >= MAX_ZIP_FILES {
            return Err(AppError::PayloadTooLarge(format!(
                "插件包文件数量超出安全上限（最多 {MAX_ZIP_FILES} 个）"
            )));
        }
        if uncompressed_size > MAX_UNZIPPED_TOTAL_BYTES {
            return Err(AppError::PayloadTooLarge(format!(
                "插件包文件过大: {clean_path}"
            )));
        }

        let remaining = MAX_UNZIPPED_TOTAL_BYTES.saturating_sub(total_uncompressed);
        let bytes = decompress_entry(
            zip_bytes,
            local_header_offset,
            compressed_size,
            method,
            expected_crc,
            remaining,
            &clean_path,
        )?;
        total_uncompressed = total_uncompressed.saturating_add(bytes.len());
        raw_files.push(ExtractedPluginFile {
            relative_path: clean_path,
            bytes,
        });
    }

    if raw_files.is_empty() {
        return Err(AppError::Validation(
            "插件 ZIP 压缩包内没有有效文件".to_string(),
        ));
    }
    strip_common_root_dir(&mut raw_files);
    Ok(raw_files)
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use flate2::write::DeflateEncoder;
    use flate2::Compression;

    use super::{extract_plugin_zip, sanitize_plugin_relative_path};

    fn make_test_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut local = Vec::new();
        let mut central = Vec::new();
        let mut offset: u32 = 0;

        for (name, data) in entries {
            let crc = crc32fast::hash(data);
            let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
            enc.write_all(data).unwrap();
            let comp = enc.finish().unwrap();

            local.extend_from_slice(&0x0403_4b50_u32.to_le_bytes());
            local.extend_from_slice(&20_u16.to_le_bytes());
            local.extend_from_slice(&0x0800_u16.to_le_bytes());
            local.extend_from_slice(&8_u16.to_le_bytes());
            local.extend_from_slice(&0_u16.to_le_bytes());
            local.extend_from_slice(&0_u16.to_le_bytes());
            local.extend_from_slice(&crc.to_le_bytes());
            local.extend_from_slice(&(comp.len() as u32).to_le_bytes());
            local.extend_from_slice(&(data.len() as u32).to_le_bytes());
            local.extend_from_slice(&(name.len() as u16).to_le_bytes());
            local.extend_from_slice(&0_u16.to_le_bytes());
            local.extend_from_slice(name.as_bytes());
            local.extend_from_slice(&comp);

            central.extend_from_slice(&0x0201_4b50_u32.to_le_bytes());
            central.extend_from_slice(&20_u16.to_le_bytes());
            central.extend_from_slice(&20_u16.to_le_bytes());
            central.extend_from_slice(&0x0800_u16.to_le_bytes());
            central.extend_from_slice(&8_u16.to_le_bytes());
            central.extend_from_slice(&0_u16.to_le_bytes());
            central.extend_from_slice(&0_u16.to_le_bytes());
            central.extend_from_slice(&crc.to_le_bytes());
            central.extend_from_slice(&(comp.len() as u32).to_le_bytes());
            central.extend_from_slice(&(data.len() as u32).to_le_bytes());
            central.extend_from_slice(&(name.len() as u16).to_le_bytes());
            central.extend_from_slice(&0_u16.to_le_bytes());
            central.extend_from_slice(&0_u16.to_le_bytes());
            central.extend_from_slice(&0_u16.to_le_bytes());
            central.extend_from_slice(&0_u16.to_le_bytes());
            central.extend_from_slice(&0_u32.to_le_bytes());
            central.extend_from_slice(&offset.to_le_bytes());
            central.extend_from_slice(name.as_bytes());

            offset += 30 + name.len() as u32 + comp.len() as u32;
        }

        let cd_size = central.len() as u32;
        let mut out = Vec::new();
        out.extend_from_slice(&local);
        out.extend_from_slice(&central);
        out.extend_from_slice(&0x0605_4b50_u32.to_le_bytes());
        out.extend_from_slice(&0_u16.to_le_bytes());
        out.extend_from_slice(&0_u16.to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&cd_size.to_le_bytes());
        out.extend_from_slice(&offset.to_le_bytes());
        out.extend_from_slice(&0_u16.to_le_bytes());
        out
    }

    #[test]
    fn extracts_multifile_zip_and_strips_common_wrapper_dir() {
        let zip = make_test_zip(&[
            ("my-plugin/manifest.json", br#"{"id":"demo"}"#),
            ("my-plugin/index.html", b"<html>ok</html>"),
            ("my-plugin/assets/app.js", b"console.log('hi')"),
        ]);
        let files = extract_plugin_zip(&zip).unwrap();
        assert_eq!(files.len(), 3);
        assert_eq!(files[0].relative_path, "manifest.json");
        assert_eq!(files[2].relative_path, "assets/app.js");
        assert_eq!(files[2].bytes, b"console.log('hi')");
    }

    #[test]
    fn rejects_traversal_and_executables() {
        assert!(sanitize_plugin_relative_path("../evil.js").is_err());
        assert!(sanitize_plugin_relative_path("C:/Windows/win.ini").is_err());
        assert!(sanitize_plugin_relative_path("bin/helper.exe").is_err());
        assert!(sanitize_plugin_relative_path("__MACOSX/foo")
            .unwrap()
            .is_none());
        assert_eq!(
            sanitize_plugin_relative_path("./assets/logo.svg")
                .unwrap()
                .as_deref(),
            Some("assets/logo.svg")
        );
    }
}
