use std::borrow::Cow;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};

use base64::Engine;

use crate::error::{AppError, AppResult};
use crate::infra::fs_atomic::{
    atomic_rename_with_retry, confine_file_in_canonical_dir, unique_temp_path, write_bytes_atomic,
    WriteDurability,
};
use crate::models::clipboard::SavedClipboardImage;

const MAX_IMAGE_PIXELS: usize = 16_000_000;
const MAX_IMAGE_DIMENSION: u32 = 16_384;
const MAX_PNG_DECODE_BYTES: usize = 64 * 1024 * 1024;
const MAX_THUMB_FILE_BYTES: u64 = 2 * 1024 * 1024;
const PREVIEW_MAX_WIDTH: u32 = 380;
const PREVIEW_MAX_HEIGHT: u32 = 240;

/// Deterministic 64-bit word-chunked FNV-1a hash covering every pixel byte (zero blind spots).
pub fn hash_rgba(width: u32, height: u32, rgba: &[u8]) -> String {
    const FNV_PRIME: u64 = 0x0100_0000_01b3;
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    hash ^= (u64::from(width) << 32) | u64::from(height);
    hash = hash.wrapping_mul(FNV_PRIME);

    let mut chunks = rgba.chunks_exact(8);
    for chunk in &mut chunks {
        let word = u64::from_le_bytes([
            chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
        ]);
        hash ^= word;
        hash = hash.wrapping_mul(FNV_PRIME);
    }
    for &byte in chunks.remainder() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(FNV_PRIME);
    }
    format!("{hash:016x}")
}

fn extract_channel(pixel: u32, mask: u32) -> u8 {
    if mask == 0 {
        return 0;
    }
    let shift = mask.trailing_zeros();
    let max_val = mask >> shift;
    if max_val == 0 {
        return 0;
    }
    let val = (pixel & mask) >> shift;
    if max_val == 255 {
        val as u8
    } else {
        ((u64::from(val) * 255 + u64::from(max_val) / 2) / u64::from(max_val)) as u8
    }
}

fn parse_bitfield_masks(dib: &[u8], header_size: usize) -> Option<(u32, u32, u32, u32)> {
    if dib.len() < 52 {
        return None;
    }
    let r = u32::from_le_bytes([dib[40], dib[41], dib[42], dib[43]]);
    let g = u32::from_le_bytes([dib[44], dib[45], dib[46], dib[47]]);
    let b = u32::from_le_bytes([dib[48], dib[49], dib[50], dib[51]]);
    let a = if header_size >= 56 && dib.len() >= 56 {
        u32::from_le_bytes([dib[52], dib[53], dib[54], dib[55]])
    } else {
        !(r | g | b)
    };
    Some((r, g, b, a))
}

fn decode_dib_32(
    src: &[u8],
    width: u32,
    height: u32,
    top_down: bool,
    masks: Option<(u32, u32, u32, u32)>,
    pixel_count: usize,
) -> Option<Vec<u8>> {
    let row_bytes = (width as usize).checked_mul(4)?;
    let required = row_bytes.checked_mul(height as usize)?;
    if src.len() < required {
        return None;
    }

    let mut rgba = vec![0u8; pixel_count.checked_mul(4)?];
    let mut alpha_or = 0u8;

    for y in 0..(height as usize) {
        let src_y = if top_down {
            y
        } else {
            (height as usize) - 1 - y
        };
        let src_row = &src[src_y * row_bytes..(src_y + 1) * row_bytes];
        let dst_row = &mut rgba[y * row_bytes..(y + 1) * row_bytes];
        if let Some((r_mask, g_mask, b_mask, a_mask)) = masks {
            for (s, d) in src_row.chunks_exact(4).zip(dst_row.chunks_exact_mut(4)) {
                let px = u32::from_le_bytes([s[0], s[1], s[2], s[3]]);
                d[0] = extract_channel(px, r_mask);
                d[1] = extract_channel(px, g_mask);
                d[2] = extract_channel(px, b_mask);
                let a = if a_mask != 0 {
                    extract_channel(px, a_mask)
                } else {
                    255
                };
                d[3] = a;
                alpha_or |= a;
            }
        } else {
            for (s, d) in src_row.chunks_exact(4).zip(dst_row.chunks_exact_mut(4)) {
                d[0] = s[2];
                d[1] = s[1];
                d[2] = s[0];
                d[3] = s[3];
                alpha_or |= s[3];
            }
        }
    }

    if alpha_or == 0 {
        for px in rgba.chunks_exact_mut(4) {
            px[3] = 255;
        }
    }
    Some(rgba)
}

fn decode_dib_24(
    src: &[u8],
    width: u32,
    height: u32,
    top_down: bool,
    pixel_count: usize,
) -> Option<Vec<u8>> {
    let row_payload = (width as usize).checked_mul(3)?;
    let src_stride = row_payload.checked_add(3)? & !3;
    let required = src_stride.checked_mul(height as usize)?;
    if src.len() < required {
        return None;
    }
    let dst_stride = (width as usize).checked_mul(4)?;
    let mut rgba = vec![0u8; pixel_count.checked_mul(4)?];
    for y in 0..(height as usize) {
        let src_y = if top_down {
            y
        } else {
            (height as usize) - 1 - y
        };
        let src_row = &src[src_y * src_stride..src_y * src_stride + row_payload];
        let dst_row = &mut rgba[y * dst_stride..(y + 1) * dst_stride];
        for (s, d) in src_row.chunks_exact(3).zip(dst_row.chunks_exact_mut(4)) {
            d[0] = s[2];
            d[1] = s[1];
            d[2] = s[0];
            d[3] = 255;
        }
    }
    Some(rgba)
}

/// Decodes a Windows `CF_DIB` buffer (24-bit or 32-bit `BI_RGB` / `BI_BITFIELDS`) into top-down RGBA.
pub fn decode_dib_to_rgba(dib: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    if dib.len() < 40 {
        return None;
    }

    let header_size = u32::from_le_bytes([dib[0], dib[1], dib[2], dib[3]]) as usize;
    let width_raw = i32::from_le_bytes([dib[4], dib[5], dib[6], dib[7]]);
    let height_raw = i32::from_le_bytes([dib[8], dib[9], dib[10], dib[11]]);
    let bit_count = u16::from_le_bytes([dib[14], dib[15]]);
    let compression = u32::from_le_bytes([dib[16], dib[17], dib[18], dib[19]]);
    let clr_used = u32::from_le_bytes([dib[32], dib[33], dib[34], dib[35]]) as usize;

    if header_size < 40 || header_size > dib.len() || width_raw <= 0 || height_raw == 0 {
        return None;
    }

    let valid_format = matches!((bit_count, compression), (32, 0 | 3) | (24, 0));
    if !valid_format {
        return None;
    }

    let width = u32::try_from(width_raw).ok()?;
    let height = height_raw.unsigned_abs();
    if width == 0 || height == 0 || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION {
        return None;
    }
    let top_down = height_raw < 0;

    let pixel_count = (width as usize).checked_mul(height as usize)?;
    if pixel_count == 0 || pixel_count > MAX_IMAGE_PIXELS {
        return None;
    }

    let mask_bytes = if compression == 3 && header_size == 40 {
        12
    } else {
        0
    };
    let palette_bytes = if clr_used <= 256 {
        clr_used.checked_mul(4)?
    } else {
        return None;
    };
    let data_offset = header_size
        .checked_add(mask_bytes)?
        .checked_add(palette_bytes)?;
    if data_offset >= dib.len() {
        return None;
    }
    let src = &dib[data_offset..];

    let rgba = match bit_count {
        32 => {
            let masks = if compression == 3 {
                Some(parse_bitfield_masks(dib, header_size)?)
            } else {
                None
            };
            decode_dib_32(src, width, height, top_down, masks, pixel_count)?
        }
        24 => decode_dib_24(src, width, height, top_down, pixel_count)?,
        _ => return None,
    };

    Some((width, height, rgba))
}

/// Encodes top-down RGBA pixels into a standard bottom-up 32-bit `CF_DIB` (`BI_RGB`) buffer
/// compatible with `WeChat`, `Word`, `PowerPoint`, browsers, and `Windows` apps.
pub fn encode_rgba_to_dib(width: u32, height: u32, rgba: &[u8]) -> AppResult<Vec<u8>> {
    if width == 0 || height == 0 || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION {
        return Err(AppError::Validation("图片尺寸超出支持范围".to_string()));
    }
    let row_bytes = (width as usize)
        .checked_mul(4)
        .ok_or_else(|| AppError::Validation("图片尺寸计算溢出".to_string()))?;
    let image_size = row_bytes
        .checked_mul(height as usize)
        .ok_or_else(|| AppError::Validation("图片字节大小计算溢出".to_string()))?;
    if rgba.len() != image_size {
        return Err(AppError::Validation("图片像素缓冲区大小不匹配".to_string()));
    }

    let bi_width = i32::try_from(width)
        .map_err(|_| AppError::Validation("图片宽度超出 DIB 限制".to_string()))?;
    let bi_height = i32::try_from(height)
        .map_err(|_| AppError::Validation("图片高度超出 DIB 限制".to_string()))?;
    let bi_size_image = u32::try_from(image_size)
        .map_err(|_| AppError::PayloadTooLarge("图片体积超出 DIB 限制".to_string()))?;

    let mut out = vec![0u8; 40 + image_size];
    out[0..4].copy_from_slice(&40u32.to_le_bytes());
    out[4..8].copy_from_slice(&bi_width.to_le_bytes());
    out[8..12].copy_from_slice(&bi_height.to_le_bytes());
    out[12..14].copy_from_slice(&1u16.to_le_bytes());
    out[14..16].copy_from_slice(&32u16.to_le_bytes());
    out[20..24].copy_from_slice(&bi_size_image.to_le_bytes());

    let pixel_dst = &mut out[40..];
    for (dst_y, src_y) in (0..(height as usize)).rev().enumerate() {
        let src_row = &rgba[src_y * row_bytes..(src_y + 1) * row_bytes];
        let dst_row = &mut pixel_dst[dst_y * row_bytes..(dst_y + 1) * row_bytes];
        for (s, d) in src_row.chunks_exact(4).zip(dst_row.chunks_exact_mut(4)) {
            d[0] = s[2];
            d[1] = s[1];
            d[2] = s[0];
            d[3] = s[3];
        }
    }

    Ok(out)
}

fn companion_thumb_path(image_path: &Path) -> Option<PathBuf> {
    let name = image_path.file_name()?.to_str()?;
    let stem = name.strip_prefix("img_")?.strip_suffix(".png")?;
    Some(image_path.with_file_name(format!("thumb_{stem}.png")))
}

pub fn save_clipboard_image(
    images_dir: &Path,
    width: u32,
    height: u32,
    rgba: &[u8],
) -> AppResult<SavedClipboardImage> {
    if !images_dir.exists() {
        fs::create_dir_all(images_dir)?;
    }
    let hash = hash_rgba(width, height, rgba);
    let file_path = images_dir.join(format!("img_{hash}.png"));
    let thumb_path = images_dir.join(format!("thumb_{hash}.png"));

    if !file_path.exists() {
        write_png_file_streaming(&file_path, width, height, rgba)?;
    }

    let preview_png = encode_preview_png(width, height, rgba)
        .ok_or_else(|| AppError::Message("生成图片预览失败".to_string()))?;

    if !thumb_path.exists() {
        if let Err(err) = write_bytes_atomic(&thumb_path, &preview_png, WriteDurability::Normal) {
            tracing::debug!(error = %err, "Failed to persist clipboard thumbnail cache");
        }
    }

    let preview_data_url = png_bytes_to_data_url(&preview_png);

    Ok(SavedClipboardImage {
        image_path: file_path.to_string_lossy().to_string(),
        width,
        height,
        hash,
        preview_data_url,
    })
}

pub fn confine_image_path(canon_images_dir: &Path, raw_path: &str) -> AppResult<PathBuf> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return Err(AppError::PathNotFound(raw_path.to_string()));
    }
    if let Some(canon) = confine_file_in_canonical_dir(canon_images_dir, trimmed) {
        return Ok(canon);
    }
    if Path::new(trimmed).exists() {
        return Err(AppError::SecurityViolation(
            "拒绝访问剪贴板缓存目录之外的图片".to_string(),
        ));
    }
    Err(AppError::PathNotFound(raw_path.to_string()))
}

pub fn load_png_rgba_in_dir(
    canon_images_dir: &Path,
    raw_path: &str,
) -> AppResult<(u32, u32, Vec<u8>)> {
    let canon_target = confine_image_path(canon_images_dir, raw_path)?;
    load_png_rgba(&canon_target)
}

fn load_png_rgba(path: &Path) -> AppResult<(u32, u32, Vec<u8>)> {
    let file = File::open(path)?;
    let limits = png::Limits {
        bytes: MAX_PNG_DECODE_BYTES,
    };
    let mut decoder = png::Decoder::new_with_limits(BufReader::new(file), limits);
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder
        .read_info()
        .map_err(|e| AppError::Validation(format!("读取剪贴板图片失败: {e}")))?;

    let header = reader.info();
    let pixels = (header.width as usize)
        .checked_mul(header.height as usize)
        .ok_or_else(|| AppError::PayloadTooLarge("图片尺寸溢出".to_string()))?;
    if pixels == 0
        || pixels > MAX_IMAGE_PIXELS
        || header.width > MAX_IMAGE_DIMENSION
        || header.height > MAX_IMAGE_DIMENSION
    {
        return Err(AppError::PayloadTooLarge(
            "剪贴板图片分辨率超出安全限制".to_string(),
        ));
    }

    let buf_size = reader
        .output_buffer_size()
        .ok_or_else(|| AppError::Validation("图片缓冲区大小异常".to_string()))?;
    if buf_size > MAX_PNG_DECODE_BYTES {
        return Err(AppError::PayloadTooLarge(
            "剪贴板图片体积超出安全限制".to_string(),
        ));
    }

    let mut buf = vec![0u8; buf_size];
    let info = reader
        .next_frame(&mut buf)
        .map_err(|e| AppError::Validation(format!("解码剪贴板图片失败: {e}")))?;
    let frame_len = info.buffer_size();

    let rgba = match info.color_type {
        png::ColorType::Rgba => {
            buf.truncate(frame_len);
            buf
        }
        png::ColorType::Rgb => {
            let out_len = (info.width as usize)
                .checked_mul(info.height as usize)
                .and_then(|n| n.checked_mul(4))
                .ok_or_else(|| AppError::PayloadTooLarge("图片缓冲区大小溢出".to_string()))?;
            let mut out = Vec::with_capacity(out_len);
            for px in buf[..frame_len].chunks_exact(3) {
                out.extend_from_slice(&[px[0], px[1], px[2], 255]);
            }
            out
        }
        _ => {
            return Err(AppError::Validation(
                "不支持的剪贴板图片色彩格式".to_string(),
            ));
        }
    };

    Ok((info.width, info.height, rgba))
}

pub fn load_preview_data_url_in_dir(canon_images_dir: &Path, raw_path: &str) -> Option<String> {
    let canon_target = match confine_image_path(canon_images_dir, raw_path) {
        Ok(path) => path,
        Err(err) => {
            tracing::debug!(path = raw_path, error = %err, "Skipped unavailable clipboard image preview");
            return None;
        }
    };

    // Fast path: read the pre-generated ~15KB thumbnail directly without decoding full-res PNG.
    if let Some(thumb_path) = companion_thumb_path(&canon_target) {
        if let Ok(meta) = fs::metadata(&thumb_path) {
            if meta.is_file() && meta.len() > 0 && meta.len() <= MAX_THUMB_FILE_BYTES {
                if let Ok(bytes) = fs::read(&thumb_path) {
                    return Some(png_bytes_to_data_url(&bytes));
                }
            }
        }
    }

    // Legacy fallback: decode full PNG once and backfill its companion thumbnail for future loads.
    match load_png_rgba(&canon_target) {
        Ok((w, h, rgba)) => {
            let preview_png = encode_preview_png(w, h, &rgba)?;
            if let Some(thumb_path) = companion_thumb_path(&canon_target) {
                let _ = write_bytes_atomic(&thumb_path, &preview_png, WriteDurability::Normal);
            }
            Some(png_bytes_to_data_url(&preview_png))
        }
        Err(err) => {
            tracing::debug!(path = raw_path, error = %err, "Skipped unavailable clipboard image preview");
            None
        }
    }
}

pub fn delete_cached_image(canon_images_dir: &Path, target_path: &str) {
    if let Ok(canon_target) = confine_image_path(canon_images_dir, target_path) {
        if let Some(thumb) = companion_thumb_path(&canon_target) {
            let _ = fs::remove_file(&thumb);
        }
        if let Err(err) = fs::remove_file(&canon_target) {
            tracing::warn!(path = %canon_target.display(), error = %err, "Failed to delete cached clipboard image");
        }
    }
}

pub fn prune_orphaned_images(canon_images_dir: &Path, referenced_paths: &[String]) {
    let mut keep_files: HashSet<PathBuf> = HashSet::with_capacity(referenced_paths.len() * 2);
    for p in referenced_paths {
        if let Ok(canon) = confine_image_path(canon_images_dir, p) {
            if let Some(thumb) = companion_thumb_path(&canon) {
                if let Ok(canon_thumb) = fs::canonicalize(&thumb) {
                    keep_files.insert(canon_thumb);
                }
            }
            keep_files.insert(canon);
        }
    }

    let Ok(read_dir) = fs::read_dir(canon_images_dir) else {
        return;
    };
    let mut removed = 0usize;
    for entry in read_dir.flatten() {
        let path = entry.path();
        let Ok(canon) = fs::canonicalize(&path) else {
            continue;
        };
        if !canon.starts_with(canon_images_dir) || !canon.is_file() {
            continue;
        }
        let is_tmp = canon
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("tmp"));
        if (is_tmp || !keep_files.contains(&canon)) && fs::remove_file(&canon).is_ok() {
            removed += 1;
        }
    }
    if removed > 0 {
        tracing::info!(removed, "Pruned orphaned clipboard image cache files");
    }
}

fn write_png_file_streaming(path: &Path, width: u32, height: u32, rgba: &[u8]) -> AppResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::Validation("无效的图片缓存路径".to_string()))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("clipboard.png");
    let temp = unique_temp_path(parent, name);

    let encode_res = (|| -> AppResult<()> {
        let file = File::create(&temp)?;
        let mut writer = BufWriter::with_capacity(64 * 1024, file);
        {
            let mut encoder = png::Encoder::new(&mut writer, width, height);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.set_compression(png::Compression::Fast);
            let mut png_writer = encoder
                .write_header()
                .map_err(|e| AppError::Message(format!("编码 PNG 头失败: {e}")))?;
            png_writer
                .write_image_data(rgba)
                .map_err(|e| AppError::Message(format!("写入 PNG 数据失败: {e}")))?;
        }
        writer.flush()?;
        Ok(())
    })();

    if let Err(err) = encode_res {
        let _ = fs::remove_file(&temp);
        return Err(err);
    }

    atomic_rename_with_retry(&temp, path)
}

fn encode_preview_png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let (pw, ph, pixels) = downscale_if_needed(width, height, rgba);
    let mut png_bytes = Vec::with_capacity(8192);
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, pw, ph);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(&pixels).ok()?;
    }
    Some(png_bytes)
}

fn png_bytes_to_data_url(png_bytes: &[u8]) -> String {
    const PREFIX: &str = "data:image/png;base64,";
    let mut out = String::with_capacity(PREFIX.len() + png_bytes.len().div_ceil(3) * 4);
    out.push_str(PREFIX);
    base64::engine::general_purpose::STANDARD.encode_string(png_bytes, &mut out);
    out
}

fn downscale_if_needed(width: u32, height: u32, rgba: &[u8]) -> (u32, u32, Cow<'_, [u8]>) {
    if width <= PREVIEW_MAX_WIDTH && height <= PREVIEW_MAX_HEIGHT {
        return (width, height, Cow::Borrowed(rgba));
    }

    let scale = (f64::from(PREVIEW_MAX_WIDTH) / f64::from(width))
        .min(f64::from(PREVIEW_MAX_HEIGHT) / f64::from(height));
    let dst_w = ((f64::from(width) * scale).round() as u32).max(1);
    let dst_h = ((f64::from(height) * scale).round() as u32).max(1);

    let mut out = vec![0u8; (dst_w as usize) * (dst_h as usize) * 4];
    for dy in 0..dst_h {
        let sy = ((u64::from(dy) * u64::from(height)) / u64::from(dst_h)) as usize;
        for dx in 0..dst_w {
            let sx = ((u64::from(dx) * u64::from(width)) / u64::from(dst_w)) as usize;
            let src_idx = (sy * (width as usize) + sx) * 4;
            let dst_idx = ((dy as usize) * (dst_w as usize) + (dx as usize)) * 4;
            out[dst_idx..dst_idx + 4].copy_from_slice(&rgba[src_idx..src_idx + 4]);
        }
    }
    (dst_w, dst_h, Cow::Owned(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_32bit_dib_rgba() {
        let rgba = vec![
            255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255,
        ];
        let dib = encode_rgba_to_dib(2, 2, &rgba).expect("encode should succeed");
        let (w, h, decoded) = decode_dib_to_rgba(&dib).expect("dib should decode");
        assert_eq!((w, h), (2, 2));
        assert_eq!(decoded, rgba);
    }

    #[test]
    fn decodes_24bit_dib_with_row_padding() {
        let mut dib = Vec::new();
        dib.extend_from_slice(&40u32.to_le_bytes());
        dib.extend_from_slice(&1i32.to_le_bytes());
        dib.extend_from_slice(&1i32.to_le_bytes());
        dib.extend_from_slice(&1u16.to_le_bytes());
        dib.extend_from_slice(&24u16.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes());
        dib.extend_from_slice(&4u32.to_le_bytes());
        dib.extend_from_slice(&[0u8; 16]);
        dib.extend_from_slice(&[10, 20, 30, 0]);

        let (w, h, rgba) = decode_dib_to_rgba(&dib).expect("24-bit dib should decode");
        assert_eq!((w, h), (1, 1));
        assert_eq!(rgba, vec![30, 20, 10, 255]);
    }

    #[test]
    fn decodes_32bit_bitfields_rgba_masks() {
        let mut dib = Vec::new();
        dib.extend_from_slice(&40u32.to_le_bytes());
        dib.extend_from_slice(&1i32.to_le_bytes());
        dib.extend_from_slice(&(-1i32).to_le_bytes());
        dib.extend_from_slice(&1u16.to_le_bytes());
        dib.extend_from_slice(&32u16.to_le_bytes());
        dib.extend_from_slice(&3u32.to_le_bytes());
        dib.extend_from_slice(&4u32.to_le_bytes());
        dib.extend_from_slice(&[0u8; 16]);
        dib.extend_from_slice(&0x0000_00FFu32.to_le_bytes());
        dib.extend_from_slice(&0x0000_FF00u32.to_le_bytes());
        dib.extend_from_slice(&0x00FF_0000u32.to_le_bytes());
        dib.extend_from_slice(&[12, 34, 56, 255]);

        let (w, h, rgba) = decode_dib_to_rgba(&dib).expect("bitfields dib should decode");
        assert_eq!((w, h), (1, 1));
        assert_eq!(rgba, vec![12, 34, 56, 255]);
    }

    #[test]
    fn rejects_truncated_oversized_dib_without_allocating() {
        let mut dib = vec![0u8; 40];
        dib[0..4].copy_from_slice(&40u32.to_le_bytes());
        dib[4..8].copy_from_slice(&4000i32.to_le_bytes());
        dib[8..12].copy_from_slice(&4000i32.to_le_bytes());
        dib[14..16].copy_from_slice(&32u16.to_le_bytes());
        assert!(decode_dib_to_rgba(&dib).is_none());
    }

    #[test]
    fn full_hash_detects_single_pixel_diff() {
        let a = vec![0u8; 4096];
        let mut b = a.clone();
        b[2051] = 1;
        assert_ne!(hash_rgba(32, 32, &a), hash_rgba(32, 32, &b));
    }

    #[test]
    fn saves_companion_thumb_and_prunes_orphans() {
        let dir = std::env::temp_dir().join(format!("deskdock-thumb-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        let canon = fs::canonicalize(&dir).expect("canonicalize temp dir");

        let rgba = vec![200u8; 16 * 16 * 4];
        let saved = save_clipboard_image(&canon, 16, 16, &rgba).expect("save image");
        let thumb = companion_thumb_path(Path::new(&saved.image_path)).expect("thumb path");
        assert!(thumb.exists(), "companion thumbnail should be persisted");

        let loaded = load_preview_data_url_in_dir(&canon, &saved.image_path).expect("load thumb");
        assert!(loaded.starts_with("data:image/png;base64,"));

        // Create an orphan file and prune while referencing saved image.
        let orphan = canon.join("img_deadbeef.png");
        fs::write(&orphan, b"orphan").expect("write orphan");
        prune_orphaned_images(&canon, std::slice::from_ref(&saved.image_path));
        assert!(!orphan.exists(), "orphan should be pruned");
        assert!(Path::new(&saved.image_path).exists());
        assert!(
            thumb.exists(),
            "referenced companion thumbnail should remain"
        );

        delete_cached_image(&canon, &saved.image_path);
        assert!(!Path::new(&saved.image_path).exists());
        assert!(!thumb.exists(), "delete should remove companion thumbnail");

        let _ = fs::remove_dir_all(&dir);
    }
}
