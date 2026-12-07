# Cloud Bilingual Reader (Google Apps Script Web App Edition)

Stateless, Zero-CDN side-by-side Google Drive PDF & Traditional Chinese translated Markdown reader, deployed via **Google Apps Script Web App** (`https://script.google.com/macros/s/.../exec`) so corporate firewalls blocking `*.github.io` work seamlessly — with **zero Google Cloud Console OAuth Client ID setup**.

## Architecture

1. **Single Source of Truth**: `cloud_reader.html` is compiled deterministically from `AbyssRay/paper-bilingual-translator` (`BilingualReader.html` + `templates/cloud_overlay.html`) via `scripts/build_readers.py` and synced in-place to Google Drive (`Auto-lit-pipeline/cloud_reader.html`, File ID `1z868qeIS9ZUL8IzULehMsap-mSL7DwAB`).
2. **Thin GAS Web App Bridge** (`gas/Code.gs` + `gas/appsscript.json`):
   - `doGet(e)` reads `cloud_reader.html` from Google Drive and injects `?pdf_id`, `?md_id`, and `?title` safely into `<!--GAS_BOOT_PARAMS-->`.
   - Client-side `cloud_reader.html` detects `google.script.run` and fetches Markdown (`gasGetMarkdown`) + chunked PDF slices (`gasGetPdfMeta` / `gasGetPdfChunk`, 4 MiB chunks) directly using least-privilege `https://www.googleapis.com/auth/drive.readonly`.
   - Future reader upgrades only need an in-place Drive update of `cloud_reader.html` — **no need to re-paste HTML or redeploy Apps Script**.

## One-Time Deployment (2 Minutes)

1. Open [script.new](https://script.new) (logged into the Google account owning `Auto-lit-pipeline/`).
2. Rename the project to `Cloud BilingualReader`.
3. Replace the default `Code.gs` with the full contents of [`gas/Code.gs`](./gas/Code.gs).
4. *(Optional but recommended)* In **Project Settings (專案設定)**, enable **Show "appsscript.json" manifest file in editor**, then replace `appsscript.json` with [`gas/appsscript.json`](./gas/appsscript.json) to lock permissions strictly to `drive.readonly`.
5. In the editor toolbar, select **`gasHealthCheck`** and click **Run (執行)** once to authorize Google Drive read-only access and verify `ok: true` in the Execution Log.
6. Click **Deploy (部署) → New deployment (新增部署)**:
   - Type: **Web app (網頁應用程式)**
   - Execute as (執行身分): **Me (我)**
   - Who has access (誰可以存取): **Only myself (只有我自己)**
7. Copy the generated Web App URL (`https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec`) and configure it in your `auto-lit-pipeline` dashboard (`⚙️ 閱讀器網址` button or `config/cloud_reader.json`).

## Rebuilding `cloud_reader.html`

```bash
cd ../paper-bilingual-translator
python3 scripts/build_readers.py --cloud-out ../cloud-bilingual-reader/cloud_reader.html
python3 scripts/build_readers.py --cloud-out ../cloud-bilingual-reader/cloud_reader.html --check
```

Then update `Auto-lit-pipeline/cloud_reader.html` in-place on Google Drive (`1z868qeIS9ZUL8IzULehMsap-mSL7DwAB`).
