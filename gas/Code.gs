/**
 * Auto-Lit-Pipeline Unified Web App — Research Hub + Cloud BilingualReader (`Code.gs`)
 *
 * Replaces GitHub Pages (`*.github.io`) with a single Google-hosted Web App
 * (`https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec`) so corporate
 * firewalls blocking `*.github.io` can bookmark and refresh BOTH:
 *   1. Multi-Topic Research Hub (`research_hub_all_topics.html`)
 *      - Default route: `.../exec` or `.../exec?view=hub` or `.../exec?topic=co2-capture-absorbents`
 *      - Bookmark once, press F5 after any pipeline run to see latest updates immediately!
 *   2. Cloud BilingualReader (`cloud_reader.html`)
 *      - Reader route: `.../exec?pdf_id=<ID>&md_id=<ID>&title=<TITLE>` or `.../exec?view=reader`
 *      - Streams private Google Drive PDF (chunked 4 MiB) + Markdown directly via `drive.readonly`.
 *
 * Updating existing deployment WITHOUT changing URL:
 *   Deploy (部署) -> Manage deployments (管理部署作業) -> Edit (鉛筆) ->
 *   Version: New version (新版本) -> Deploy (部署).
 */

var DEFAULT_READER_HTML_FILE_ID = "1z868qeIS9ZUL8IzULehMsap-mSL7DwAB";
var DEFAULT_HUB_HTML_FILE_ID = "1ulPLDzJr_3tLYWzVzVw0YJ6PfxpBvze_";
var DEFAULT_DRIVE_FOLDER_ID = "1noQKi5ERV2jZg7XRkdzxtmc4nMmU9PKO";

var DEFAULT_READER_HTML_NAME = "cloud_reader.html";
var DEFAULT_HUB_HTML_NAME = "research_hub_all_topics.html";

var PDF_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MiB raw (~5.33 MiB base64 per RPC call)
var MAX_PDF_BYTES = 48 * 1024 * 1024;  // DriveApp Blob safety limit
var MAX_MD_BYTES = 15 * 1024 * 1024;
var FILE_ID_RE = /^[a-zA-Z0-9_-]{10,128}$/;
var TOPIC_SLUG_RE = /^[a-z0-9_-]{1,80}$/;

/**
 * Unified Web App HTTP GET entrypoint.
 *
 * Routing:
 *   - Has `pdf_id` or `md_id`, or `view=reader` -> serves `cloud_reader.html`
 *   - Otherwise (bare `/exec`, `view=hub`, or `topic=<slug>`) -> serves `research_hub_all_topics.html`
 */
function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};
  var view = String(params.view || "").trim().toLowerCase();
  var rawPdfId = String(params.pdf_id || "").trim();
  var rawMdId = String(params.md_id || "").trim();

  var isReaderRoute = Boolean(rawPdfId || rawMdId || view === "reader");
  if (isReaderRoute) {
    return serveCloudReader_(params);
  }
  return serveResearchHub_(params);
}

function serveResearchHub_(params) {
  var topicSlug = String((params && params.topic) || "").trim().toLowerCase();
  if (topicSlug && !TOPIC_SLUG_RE.test(topicSlug)) {
    topicSlug = "";
  }

  var hubFile = resolveDriveHtmlFile_(
    "HUB_HTML_FILE_ID",
    DEFAULT_HUB_HTML_FILE_ID,
    DEFAULT_HUB_HTML_NAME
  );
  var html = hubFile.getBlob().getDataAsString("UTF-8");

  if (topicSlug) {
    html = html.replace(
      /(<script\s+id="hub-topics-data"\s+type="application\/json"\s+data-default-slug=")[^"]*(")/i,
      function (_match, prefix, suffix) {
        return prefix + topicSlug + suffix;
      }
    );
  }

  var pageTitle = topicSlug
    ? ("Auto-Lit Research Hub (" + topicSlug + ")")
    : "Auto-Lit Multi-Topic Research Hub";

  return HtmlService.createHtmlOutput(html)
    .setTitle(pageTitle)
    .addMetaTag("viewport", "width=device-width, initial-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function serveCloudReader_(params) {
  var rawPdfId = String(params.pdf_id || "").trim();
  var rawMdId = String(params.md_id || "").trim();
  var title = String(params.title || "").trim().slice(0, 300);

  var pdfId = rawPdfId ? validateFileId_(rawPdfId, "pdf_id") : "";
  var mdId = rawMdId ? validateFileId_(rawMdId, "md_id") : "";

  var readerFile = resolveDriveHtmlFile_(
    "READER_HTML_FILE_ID",
    DEFAULT_READER_HTML_FILE_ID,
    DEFAULT_READER_HTML_NAME
  );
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
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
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
 * One-click diagnostic in Apps Script Editor:
 * Run `gasHealthCheck` to verify `drive.readonly` access to BOTH
 * `cloud_reader.html` and `research_hub_all_topics.html`.
 */
function gasHealthCheck() {
  var readerFile = resolveDriveHtmlFile_(
    "READER_HTML_FILE_ID",
    DEFAULT_READER_HTML_FILE_ID,
    DEFAULT_READER_HTML_NAME
  );
  var readerHtml = readerFile.getBlob().getDataAsString("UTF-8");
  var hasBootMarker = readerHtml.indexOf("<!--GAS_BOOT_PARAMS-->") !== -1;

  var hubFile = resolveDriveHtmlFile_(
    "HUB_HTML_FILE_ID",
    DEFAULT_HUB_HTML_FILE_ID,
    DEFAULT_HUB_HTML_NAME
  );
  var hubHtml = hubFile.getBlob().getDataAsString("UTF-8");
  var hasHubData = hubHtml.indexOf('id="hub-topics-data"') !== -1;

  var summary = {
    ok: hasBootMarker && hasHubData,
    reader: {
      fileId: readerFile.getId(),
      fileName: readerFile.getName(),
      sizeBytes: readerFile.getSize(),
      hasGasBootMarker: hasBootMarker
    },
    hub: {
      fileId: hubFile.getId(),
      fileName: hubFile.getName(),
      sizeBytes: hubFile.getSize(),
      hasHubData: hasHubData
    }
  };
  Logger.log(JSON.stringify(summary, null, 2));
  if (!hasBootMarker) {
    throw new Error("cloud_reader.html 缺少 <!--GAS_BOOT_PARAMS--> 標記，請更新 Drive 上的新版 cloud_reader.html。");
  }
  if (!hasHubData) {
    throw new Error("research_hub_all_topics.html 缺少 hub-topics-data，請確認 Drive 檔案是否正確。");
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

function resolveDriveHtmlFile_(propKey, defaultFileId, fallbackName) {
  var props = PropertiesService.getScriptProperties();
  var propId = String(props.getProperty(propKey) || "").trim();
  var candidateIds = [];
  if (propId && FILE_ID_RE.test(propId)) {
    candidateIds.push(propId);
  }
  if (defaultFileId && FILE_ID_RE.test(defaultFileId)) {
    candidateIds.push(defaultFileId);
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
    var it = folder.getFilesByName(fallbackName);
    while (it.hasNext()) {
      var found = it.next();
      if (!found.isTrashed()) {
        return found;
      }
    }
  }

  throw new Error(
    "找不到 Google Drive 上的 " + fallbackName + "。" +
    "請確認檔案存在於 Auto-lit-pipeline 資料夾，或在「專案設定 → 指令碼屬性」設定 " + propKey + "。"
  );
}

function safeJsonForScript_(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/`/g, "\\u0060")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
