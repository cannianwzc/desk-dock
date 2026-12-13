use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use crate::infra::sync::lock_unpoisoned;

const MAX_ICON_CACHE_ENTRIES: usize = 512;
const MAX_ICON_BATCH: usize = 256;
#[cfg(windows)]
const MAX_ICON_DIMENSION: u32 = 1024;

struct LruNode {
    key: String,
    value: Arc<str>,
    prev: Option<usize>,
    next: Option<usize>,
}

/// O(1) slot-indexed doubly-linked LRU cache with bounded capacity and shared `Arc<str>` values.
struct LruIconMap {
    capacity: usize,
    index: HashMap<String, usize>,
    nodes: Vec<LruNode>,
    head: Option<usize>,
    tail: Option<usize>,
}

impl Default for LruIconMap {
    fn default() -> Self {
        Self::with_capacity(MAX_ICON_CACHE_ENTRIES)
    }
}

impl LruIconMap {
    fn with_capacity(capacity: usize) -> Self {
        Self {
            capacity: capacity.max(1),
            index: HashMap::new(),
            nodes: Vec::new(),
            head: None,
            tail: None,
        }
    }

    fn move_to_tail(&mut self, idx: usize) {
        if self.tail == Some(idx) {
            return;
        }
        let prev = self.nodes[idx].prev;
        let next = self.nodes[idx].next;

        if let Some(p) = prev {
            self.nodes[p].next = next;
        } else {
            self.head = next;
        }
        if let Some(n) = next {
            self.nodes[n].prev = prev;
        }

        let old_tail = self.tail;
        self.nodes[idx].prev = old_tail;
        self.nodes[idx].next = None;
        if let Some(t) = old_tail {
            self.nodes[t].next = Some(idx);
        } else {
            self.head = Some(idx);
        }
        self.tail = Some(idx);
    }

    fn get(&mut self, key: &str) -> Option<Arc<str>> {
        let idx = *self.index.get(key)?;
        self.move_to_tail(idx);
        Some(Arc::clone(&self.nodes[idx].value))
    }

    fn insert(&mut self, key: String, value: Arc<str>) {
        if let Some(&idx) = self.index.get(&key) {
            self.nodes[idx].value = value;
            self.move_to_tail(idx);
            return;
        }

        if self.nodes.len() < self.capacity {
            let idx = self.nodes.len();
            let old_tail = self.tail;
            self.nodes.push(LruNode {
                key: key.clone(),
                value,
                prev: old_tail,
                next: None,
            });
            if let Some(t) = old_tail {
                self.nodes[t].next = Some(idx);
            } else {
                self.head = Some(idx);
            }
            self.tail = Some(idx);
            self.index.insert(key, idx);
            return;
        }

        // Reuse the least-recently-used head slot in-place (zero slot fragmentation).
        if let Some(evict_idx) = self.head {
            let old_key = std::mem::replace(&mut self.nodes[evict_idx].key, key.clone());
            self.index.remove(&old_key);
            self.nodes[evict_idx].value = value;
            self.index.insert(key, evict_idx);
            self.move_to_tail(evict_idx);
        }
    }
}

#[derive(Clone, Default)]
pub struct IconCache {
    entries: Arc<Mutex<LruIconMap>>,
}

impl IconCache {
    pub fn get_icons(&self, paths: &[String]) -> HashMap<String, String> {
        let capped = &paths[..paths.len().min(MAX_ICON_BATCH)];
        let mut result = HashMap::with_capacity(capped.len());
        let mut misses: Vec<(String, String)> = Vec::new();

        // Phase 1: single lock acquisition to resolve all cache hits.
        {
            let mut guard = lock_unpoisoned(&self.entries, "icon_cache_lookup");
            for raw in capped {
                let trimmed = raw.trim();
                if trimmed.is_empty() || trimmed.contains('\0') {
                    continue;
                }
                let cache_key = trimmed.to_lowercase();
                if let Some(data_url) = guard.get(&cache_key) {
                    result.insert(trimmed.to_string(), data_url.as_ref().to_string());
                } else {
                    misses.push((trimmed.to_string(), cache_key));
                }
            }
        }

        if misses.is_empty() {
            return result;
        }

        // Phase 2: extract all missed icons outside the mutex, reusing one COM STA + one GDI DC.
        let extracted = extract_icon_batch(&misses);

        // Phase 3: single lock acquisition to populate the cache.
        if !extracted.is_empty() {
            let mut guard = lock_unpoisoned(&self.entries, "icon_cache_insert");
            for (trimmed, cache_key, data_url) in extracted {
                let shared: Arc<str> = Arc::from(data_url.as_str());
                guard.insert(cache_key, shared);
                result.insert(trimmed, data_url);
            }
        }

        result
    }
}

#[cfg(windows)]
fn extract_icon_batch(misses: &[(String, String)]) -> Vec<(String, String, String)> {
    use windows_sys::Win32::Graphics::Gdi::CreateCompatibleDC;

    let _com_guard = crate::platform::ComGuard::init_sta();
    let dc = DcGuard(unsafe { CreateCompatibleDC(std::ptr::null_mut()) });
    if dc.0.is_null() {
        return Vec::new();
    }

    let mut extracted = Vec::with_capacity(misses.len());
    for (trimmed, cache_key) in misses {
        if let Some(data_url) = extract_icon_data_url_with_dc(trimmed, dc.0) {
            extracted.push((trimmed.clone(), cache_key.clone(), data_url));
        }
    }
    extracted
}

#[cfg(not(windows))]
fn extract_icon_batch(_misses: &[(String, String)]) -> Vec<(String, String, String)> {
    Vec::new()
}

#[cfg(windows)]
struct IconGuard(windows_sys::Win32::UI::WindowsAndMessaging::HICON);

#[cfg(windows)]
impl Drop for IconGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::DestroyIcon(self.0);
            }
        }
    }
}

#[cfg(windows)]
struct GdiObjGuard(windows_sys::Win32::Graphics::Gdi::HGDIOBJ);

#[cfg(windows)]
impl Drop for GdiObjGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                windows_sys::Win32::Graphics::Gdi::DeleteObject(self.0);
            }
        }
    }
}

#[cfg(windows)]
struct DcGuard(windows_sys::Win32::Graphics::Gdi::HDC);

#[cfg(windows)]
impl Drop for DcGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                windows_sys::Win32::Graphics::Gdi::DeleteDC(self.0);
            }
        }
    }
}

#[cfg(windows)]
fn extract_icon_data_url_with_dc(
    path: &str,
    dc: windows_sys::Win32::Graphics::Gdi::HDC,
) -> Option<String> {
    use std::mem::size_of;
    use std::path::Path;

    use windows_sys::Win32::Storage::FileSystem::{
        FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_NORMAL,
    };
    use windows_sys::Win32::UI::Shell::{
        SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_USEFILEATTRIBUTES,
    };

    let target = Path::new(path);
    let wide = crate::platform::to_wide_null(path);

    let mut shfi: SHFILEINFOW = unsafe { std::mem::zeroed() };
    let (attrs, flags) = if target.exists() {
        (0, SHGFI_ICON | SHGFI_LARGEICON)
    } else {
        let attr = if target.extension().is_none() {
            FILE_ATTRIBUTE_DIRECTORY
        } else {
            FILE_ATTRIBUTE_NORMAL
        };
        (attr, SHGFI_ICON | SHGFI_LARGEICON | SHGFI_USEFILEATTRIBUTES)
    };

    let res = unsafe {
        SHGetFileInfoW(
            wide.as_ptr(),
            attrs,
            &raw mut shfi,
            u32::try_from(size_of::<SHFILEINFOW>()).ok()?,
            flags,
        )
    };

    if res == 0 || shfi.hIcon.is_null() {
        tracing::debug!(path, "SHGetFileInfoW returned no icon");
        return None;
    }

    let _icon_guard = IconGuard(shfi.hIcon);
    let (width, height, pixels) = hicon_to_rgba(shfi.hIcon, dc)?;
    encode_png_data_url(width, height, &pixels)
}

#[cfg(windows)]
fn hicon_to_rgba(
    hicon: windows_sys::Win32::UI::WindowsAndMessaging::HICON,
    dc: windows_sys::Win32::Graphics::Gdi::HDC,
) -> Option<(u32, u32, Vec<u8>)> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetIconInfo, ICONINFO};

    unsafe {
        let mut icon_info: ICONINFO = std::mem::zeroed();
        if GetIconInfo(hicon, &raw mut icon_info) == 0 {
            return None;
        }

        let _color_guard = GdiObjGuard(icon_info.hbmColor);
        let _mask_guard = GdiObjGuard(icon_info.hbmMask);

        read_color_bitmap(&icon_info, dc)
    }
}

#[cfg(windows)]
fn make_top_down_bmi(
    width: u32,
    height: u32,
) -> Option<windows_sys::Win32::Graphics::Gdi::BITMAPINFO> {
    use std::mem::size_of;
    use windows_sys::Win32::Graphics::Gdi::{BITMAPINFO, BITMAPINFOHEADER, BI_RGB};

    let bi_width = i32::try_from(width).ok()?;
    let bi_height = i32::try_from(height).ok()?.checked_neg()?;

    Some(BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: u32::try_from(size_of::<BITMAPINFOHEADER>()).ok()?,
            biWidth: bi_width,
            biHeight: bi_height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            biSizeImage: 0,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
        },
        bmiColors: [unsafe { std::mem::zeroed() }],
    })
}

#[cfg(windows)]
unsafe fn read_color_bitmap(
    icon_info: &windows_sys::Win32::UI::WindowsAndMessaging::ICONINFO,
    dc: windows_sys::Win32::Graphics::Gdi::HDC,
) -> Option<(u32, u32, Vec<u8>)> {
    use std::mem::size_of;

    use windows_sys::Win32::Graphics::Gdi::{GetDIBits, GetObjectW, BITMAP, DIB_RGB_COLORS};

    if icon_info.hbmColor.is_null() {
        return None;
    }

    let mut bmp: BITMAP = std::mem::zeroed();
    if GetObjectW(
        icon_info.hbmColor,
        i32::try_from(size_of::<BITMAP>()).ok()?,
        (&raw mut bmp).cast(),
    ) == 0
    {
        return None;
    }

    if bmp.bmWidth <= 0 {
        return None;
    }
    let width = u32::try_from(bmp.bmWidth).ok()?;
    let height = bmp.bmHeight.unsigned_abs();
    if width == 0 || height == 0 || width > MAX_ICON_DIMENSION || height > MAX_ICON_DIMENSION {
        return None;
    }

    let pixel_count = (width as usize).checked_mul(height as usize)?;
    let byte_len = pixel_count.checked_mul(4)?;

    let mut bmi = make_top_down_bmi(width, height)?;
    let mut bgra = vec![0u8; byte_len];
    let lines = GetDIBits(
        dc,
        icon_info.hbmColor,
        0,
        height,
        bgra.as_mut_ptr().cast(),
        &raw mut bmi,
        DIB_RGB_COLORS,
    );

    if lines <= 0 {
        return None;
    }

    let has_alpha = bgra.chunks_exact(4).any(|px| px[3] != 0);
    if !has_alpha && !icon_info.hbmMask.is_null() {
        let mut mask_bmp: BITMAP = std::mem::zeroed();
        let mask_ok = GetObjectW(
            icon_info.hbmMask,
            i32::try_from(size_of::<BITMAP>()).ok()?,
            (&raw mut mask_bmp).cast(),
        ) != 0
            && u32::try_from(mask_bmp.bmWidth).ok() == Some(width)
            && mask_bmp.bmHeight.unsigned_abs() == height;

        if mask_ok {
            let mut mask_dib_info = make_top_down_bmi(width, height)?;
            let mut mask = vec![0u8; byte_len];
            let mask_lines = GetDIBits(
                dc,
                icon_info.hbmMask,
                0,
                height,
                mask.as_mut_ptr().cast(),
                &raw mut mask_dib_info,
                DIB_RGB_COLORS,
            );
            if mask_lines > 0 {
                for (px, mask_px) in bgra.chunks_exact_mut(4).zip(mask.chunks_exact(4)) {
                    px[3] = if mask_px[0] > 127 { 0 } else { 255 };
                }
            }
        }
    }

    for px in bgra.chunks_exact_mut(4) {
        px.swap(0, 2);
    }

    Some((width, height, bgra))
}

#[cfg(windows)]
fn encode_png_data_url(width: u32, height: u32, rgba: &[u8]) -> Option<String> {
    use base64::Engine;

    const PREFIX: &str = "data:image/png;base64,";
    let mut png_bytes = Vec::with_capacity(2048);
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        let mut writer = encoder.write_header().ok()?;
        writer.write_image_data(rgba).ok()?;
    }

    let mut out = String::with_capacity(PREFIX.len() + png_bytes.len().div_ceil(3) * 4);
    out.push_str(PREFIX);
    base64::engine::general_purpose::STANDARD.encode_string(&png_bytes, &mut out);
    Some(out)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::LruIconMap;

    #[test]
    fn lru_cache_promotes_and_evicts_oldest_in_o1() {
        let mut lru = LruIconMap::with_capacity(2);
        lru.insert("a".to_string(), Arc::from("1"));
        lru.insert("b".to_string(), Arc::from("2"));
        // Touch "a" so "b" becomes least recently used.
        assert_eq!(lru.get("a").as_deref(), Some("1"));
        assert_eq!(lru.tail.map(|idx| lru.nodes[idx].key.as_str()), Some("a"));

        // Inserting "c" should evict "b", keeping "a" and "c".
        lru.insert("c".to_string(), Arc::from("3"));
        assert!(lru.get("b").is_none());
        assert_eq!(lru.get("a").as_deref(), Some("1"));
        assert_eq!(lru.get("c").as_deref(), Some("3"));
    }
}
