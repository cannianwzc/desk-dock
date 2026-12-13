use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ClipboardCapturedPayload {
    Text {
        text: String,
        #[serde(rename = "capturedAt")]
        captured_at: u64,
    },
    Image {
        #[serde(rename = "imagePath")]
        image_path: String,
        width: u32,
        height: u32,
        #[serde(rename = "imageHash")]
        image_hash: String,
        #[serde(rename = "previewDataUrl")]
        preview_data_url: String,
        #[serde(rename = "capturedAt")]
        captured_at: u64,
    },
}

#[derive(Debug, Clone)]
pub struct SavedClipboardImage {
    pub image_path: String,
    pub width: u32,
    pub height: u32,
    pub hash: String,
    pub preview_data_url: String,
}
