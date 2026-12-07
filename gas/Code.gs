/**
 * Cloud BilingualReader — Google Apps Script Web App Bridge (`Code.gs`)
 *
 * Replaces GitHub Pages (`*.github.io`) with a Google-hosted Web App
 * (`https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec`) so corporate
 * firewalls blocking `*.github.io` can still open side-by-side PDF + Markdown
 * bilingual translations directly from private Google Drive — with ZERO
 * external CDNs and ZERO Google Cloud Console OAuth Client ID setup.
 *
 * Architecture:
 *   1. `doGet(e)` reads canonical `cloud_reader.html` from Google Drive
 *      (in-place updatable without redeploying GAS) and injects `?pdf_id`,
 *      `?md_id`, and `?title` safely into `<!--GAS_BOOT_PARAMS-->`.
 *   2. Client-side `cloud_reader.html` detects `google.script.run` and calls
 *      `gasGetMarkdown()` + chunked `gasGetPdfMeta()` / `gasGetPdfChunk()`.
 *   3. Only requires the single least-privilege scope: `drive.readonly`.
 *
 * Recommended Deployment Settings:
 *   - Execute as: Me
 *   - Who has access: Only myself (personal private library)
 */

var DEFAULT_READER_HTML_FILE_ID = "1z868qeIS9ZUL8IzULehMsap-mSL7DwAB";
var DEFAULT_DRIVE_FOLDER_ID = "1noQKi5ERV2jZg7XRkdzxtmc4nMmU9PKO";
var DEFAULT_READER_HTML_NAME = "cloud_reader.html";

var PDF_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB raw (~5.33 MiB base64 per RPC call)
var MAX_PDF_BYTES = 48 * 1024 * 1024;  // DriveApp Blob safety limit
var MAX_MD_BYTES = 15 * 1024 * 1024;
var FILE_ID_RE = /^[a-zA-Z0-9_-]{10,128}$/;

/**
 * Web App HTTP GET entrypoint.
 * Query params:
 *   - pdf_id: Google Drive file ID of the original academic PDF
 *   - md_id:  Google Drive file ID of the translated Markdown (.md)
 *   - title:  Optional paper title for browser tab & loading card
 */
function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var rawPdfId = String(params.pdf_id || "").trim();
  var rawMdId = String(params.md_id || "").trim();
  var title = String(params.title || "").trim().slice(0, 300);

  var pdfId = rawPdfId ? validateFileId_(rawPdfId, "pdf_id") : "";
  var mdId = rawMdId ? validateFileId_(rawMdId, "md_id") : "";

  var readerFile = resolveReaderHtmlFile_();
  var html = readerFile.getBlob().getDataAsString("UTF-8");

  var bootPayload = {
    pdfId: pdfId,
    mdId: mdId,
    title: title,
    mode: "gas"
  };
  var bootScript =
    '<script id="gas-boot-params" type="application/json">' +
    safeJsonForScript_(bootPayload) +
    "</script>";

  if (html.indexOf("<!--GAS_BOOT_PARAMS-->") !== -1) {
    html = html.replace("<!--GAS_BOOT_PARAMS-->", function () {
      return bootScript;
    });
  } else {
    var bodyCloseIdx = html.lastIndexOf("</body>");
    if (bodyCloseIdx !== -1) {
      html = html.slice(0, bodyCloseIdx) + "\n" + bootScript + "\n" + html.slice(bodyCloseIdx);
    } else {
      html += "\n" + bootScript;
    }
  }

  var pageTitle = title ? (title + " — Cloud BilingualReader") : "Cloud BilingualReader";
  return HtmlService.createHtmlOutput(html)
    .setTitle(pageTitle)
    .addMetaTag("viewport", "width=device-width, initial-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

/**
 * Read a translated Markdown file from Google Drive (UTF-8 text).
 * Exposed to client via `google.script.run.gasGetMarkdown(fileId)`.
 */
function gasGetMarkdown(fileId) {
  var cleanId = validateFileId_(fileId, "md_id");
  var file = DriveApp.getFileById(cleanId);
  if (file.isTrashed()) {
    throw new Error("指定的 Markdown 檔案已移至垃圾桶。");
  }
  var name = file.getName() || (cleanId + ".md");
  var mime = String(file.getMimeType() || "").toLowerCase();
  var isAllowedText =
    mime.indexOf("text/") === 0 ||
    mime === "application/octet-stream" ||
    /\.(md|markdown|txt)$/i.test(name);
  if (!isAllowedText) {
    throw new Error("不支援的譯文檔案格式：" + mime + "（僅允許 Markdown / 純文字檔）。");
  }
  var sizeBytes = file.getSize();
  if (sizeBytes > MAX_MD_BYTES) {
    throw new Error("Markdown 檔案超過 15 MB 上限，請改用本機拖曳開啟。");
  }
  return {
    id: file.getId(),
    name: name,
    text: file.getBlob().getDataAsString("UTF-8")
  };
}

/**
 * Inspect PDF metadata and compute chunking layout for `google.script.run`.
 * Exposed to client via `google.script.run.gasGetPdfMeta(fileId)`.
 */
function gasGetPdfMeta(fileId) {
  var cleanId = validateFileId_(fileId, "pdf_id");
  var file = getValidatedPdfFile_(cleanId);
  var sizeBytes = file.getSize();
  var totalChunks = Math.max(1, Math.ceil(sizeBytes / PDF_CHUNK_BYTES));
  return {
    id: file.getId(),
    name: file.getName() || (cleanId + ".pdf"),
    sizeBytes: sizeBytes,
    chunkSize: PDF_CHUNK_BYTES,
    totalChunks: totalChunks
  };
}

/**
 * Fetch a single Base64-encoded byte slice of a Google Drive PDF.
 * Exposed to client via `google.script.run.gasGetPdfChunk(fileId, chunkIndex, chunkSize)`.
 */
function gasGetPdfChunk(fileId, chunkIndex, chunkSize) {
  var cleanId = validateFileId_(fileId, "pdf_id");
  var idx = parseInt(chunkIndex, 10);
  if (isNaN(idx) || idx < 0) {
    throw new Error("無效的區塊索引 chunkIndex。");
  }
  var size = parseInt(chunkSize, 10);
  if (isNaN(size) || size < 65536) {
    size = PDF_CHUNK_BYTES;
  }
  size = Math.min(size, 6 * 1024 * 1024);

  var file = getValidatedPdfFile_(cleanId);
  var bytes = file.getBlob().getBytes();
  var totalLen = bytes.length;
  var start = idx * size;
  if (start >= totalLen && totalLen > 0) {
    return {
      chunkIndex: idx,
      start: start,
      length: 0,
      base64: ""
    };
  }
  var end = Math.min(totalLen, start + size);
  var sliceBytes = (start === 0 && end === totalLen) ? bytes : bytes.slice(start, end);
  return {
    chunkIndex: idx,
    start: start,
    length: sliceBytes.length,
    base64: Utilities.base64Encode(sliceBytes)
  };
}

/**
 * Optional one-click diagnostic in Apps Script Editor:
 * Run `gasHealthCheck` once to authorize `drive.readonly` and verify `cloud_reader.html`.
 */
function gasHealthCheck() {
  var file = resolveReaderHtmlFile_();
  var html = file.getBlob().getDataAsString("UTF-8");
  var hasBootMarker = html.indexOf("<!--GAS_BOOT_PARAMS-->") !== -1;
  var summary = {
    ok: hasBootMarker,
    fileId: file.getId(),
    fileName: file.getName(),
    sizeBytes: file.getSize(),
    hasGasBootMarker: hasBootMarker
  };
  Logger.log(JSON.stringify(summary, null, 2));
  if (!hasBootMarker) {
    throw new Error("cloud_reader.html 缺少 <!--GAS_BOOT_PARAMS--> 標記，請更新 Drive 上的新版 cloud_reader.html。");
  }
  return summary;
}

// =============================================================================
// Internal helpers (trailing underscore hides from client google.script.run)
// =============================================================================

function validateFileId_(rawId, label) {
  var id = String(rawId || "").trim();
  if (!FILE_ID_RE.test(id)) {
    throw new Error("無效的 Google Drive 檔案 ID（" + label + "）。");
  }
  return id;
}

function getValidatedPdfFile_(cleanId) {
  var file = DriveApp.getFileById(cleanId);
  if (file.isTrashed()) {
    throw new Error("指定的 PDF 檔案已移至垃圾桶。");
  }
  var name = file.getName() || "";
  var mime = String(file.getMimeType() || "").toLowerCase();
  if (mime !== "application/pdf" && !/\.pdf$/i.test(name)) {
    throw new Error("指定的檔案並非 PDF 格式：" + mime);
  }
  var sizeBytes = file.getSize();
  if (sizeBytes <= 0) {
    throw new Error("PDF 檔案為空（0 bytes）。");
  }
  if (sizeBytes > MAX_PDF_BYTES) {
    throw new Error(
      "PDF 檔案大小為 " + (sizeBytes / (1024 * 1024)).toFixed(1) +
      " MB，超過 Apps Script 48 MB 限制；請直接從 Drive 下載後拖曳至本機閱讀器。"
    );
  }
  return file;
}

function resolveReaderHtmlFile_() {
  var props = PropertiesService.getScriptProperties();
  var propId = String(props.getProperty("READER_HTML_FILE_ID") || "").trim();
  var candidateIds = [];
  if (propId && FILE_ID_RE.test(propId)) {
    candidateIds.push(propId);
  }
  if (DEFAULT_READER_HTML_FILE_ID && FILE_ID_RE.test(DEFAULT_READER_HTML_FILE_ID)) {
    candidateIds.push(DEFAULT_READER_HTML_FILE_ID);
  }

  for (var i = 0; i < candidateIds.length; i++) {
    try {
      var file = DriveApp.getFileById(candidateIds[i]);
      if (file && !file.isTrashed()) {
        return file;
      }
    } catch (err) {
      // Fall through to folder search
    }
  }

  if (DEFAULT_DRIVE_FOLDER_ID && FILE_ID_RE.test(DEFAULT_DRIVE_FOLDER_ID)) {
    var folder = DriveApp.getFolderById(DEFAULT_DRIVE_FOLDER_ID);
    var it = folder.getFilesByName(DEFAULT_READER_HTML_NAME);
    while (it.hasNext()) {
      var found = it.next();
      if (!found.isTrashed()) {
        return found;
      }
    }
  }

  throw new Error(
    "找不到 Google Drive 上的 cloud_reader.html。" +
    "請確認檔案存在於 Auto-lit-pipeline 資料夾，或在「專案設定 → 指令碼屬性」設定 READER_HTML_FILE_ID。"
  );
}

function safeJsonForScript_(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
