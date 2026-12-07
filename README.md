# Cloud Bilingual Reader & Multi-Topic Research Hub (Google Apps Script Web App)

Unified, stateless, Zero-CDN Google Apps Script Web App (`https://script.google.com/macros/s/.../exec`) that bypasses corporate firewalls blocking `*.github.io` and serves **both**:

1. **Multi-Topic Research Hub** (`research_hub_all_topics.html`, Drive ID `1ulPLDzJr_3tLYWzVzVw0YJ6PfxpBvze_`):
   - Open your bare `/exec` URL (bookmark it once — press **F5** whenever the pipeline updates Drive, no manual downloads!)
   - Optional deep-link to a specific topic: `.../exec?topic=co2-capture-absorbents`
2. **Side-by-Side Cloud BilingualReader** (`cloud_reader.html`, Drive ID `1z868qeIS9ZUL8IzULehMsap-mSL7DwAB`):
   - Triggered automatically when clicking **`🌐 雲端雙欄對照`** inside the Hub (`.../exec?pdf_id=<ID>&md_id=<ID>&title=<TITLE>`), or manually via `.../exec?view=reader`
   - Streams private Google Drive PDFs (chunked 4 MiB) + Traditional Chinese translated Markdown via least-privilege `drive.readonly` — **zero OAuth Client ID setup**.

## One-Time Deployment (or In-Place Upgrade Without Changing URL)

### First-Time Setup
1. Open [script.new](https://script.new) with the Google account owning `Auto-lit-pipeline/`.
2. Replace `Code.gs` with [`gas/Code.gs`](./gas/Code.gs).
3. In **Project Settings (專案設定)**, enable **Show "appsscript.json" manifest file in editor**, and replace `appsscript.json` with [`gas/appsscript.json`](./gas/appsscript.json).
4. Select **`gasHealthCheck`** and click **Run (執行)** to authorize `drive.readonly` and verify both `reader` and `hub` files.
5. Click **Deploy (部署) → New deployment (新增部署)** → **Web app** → Execute as **Me**, Who has access **Only myself**.

### Updating an Existing Deployment (Keeps the Exact Same `/exec` URL)
1. Paste the updated [`gas/Code.gs`](./gas/Code.gs) into the Apps Script editor and press `Ctrl+S` to save.
2. Click **Deploy (部署) → Manage deployments (管理部署作業)**.
3. Click the **Edit (✏️)** icon on your active Web App deployment, change **Version** to **New version (新版本)**, and click **Deploy (部署)**.
4. Your existing `/exec` URL remains unchanged — bookmark it to open the live Multi-Topic Research Hub!

### Optional: Hide the Top Google Apps Script Banner (Google Sites Embed)
`gas/Code.gs` sets `HtmlService.XFrameOptionsMode.ALLOWALL` (safe when Web App access is locked to **Only myself**). To open the Hub without Google's top Apps Script info banner:
1. Create a private page on [sites.google.com](https://sites.google.com) (shared only with yourself).
2. Click **Insert (插入) → Embed (嵌入) → By URL (透過網址)**, paste your `/exec` URL, select **Whole page (整個網頁)**, resize to full width/height, and publish privately.
3. Bookmark the published Google Sites URL — pressing **F5** always loads the latest `research_hub_all_topics.html` with no warning banner.

## Rebuilding `cloud_reader.html`

```bash
cd ../paper-bilingual-translator
python3 scripts/build_readers.py --cloud-out ../cloud-bilingual-reader/cloud_reader.html
python3 scripts/build_readers.py --cloud-out ../cloud-bilingual-reader/cloud_reader.html --check
```

Then update `Auto-lit-pipeline/cloud_reader.html` in-place on Google Drive (`1z868qeIS9ZUL8IzULehMsap-mSL7DwAB`).
