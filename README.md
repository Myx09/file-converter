# file-converter

A free file converter that runs entirely in the browser. No server, no uploads.

## Put it on GitHub Pages
1. Create a new public repository on GitHub, e.g. `file-converter`.
2. Upload all files from this folder (`index.html`, `style.css`, `app.js`, `.nojekyll`).
3. Go to **Settings → Pages**, set *Source* to "Deploy from a branch", pick `main` and `/ (root)`, then save.
4. After a minute your converter is live at `https://<your-username>.github.io/file-converter/`.

## Supported conversions
- Images: PNG→JPG, WEBP→PNG, SVG→PNG (plus any image to JPG/PNG/WEBP)
- Documents: DOCX→PDF, PDF→DOCX, TXT→PDF, EPUB→PDF, PDF→TXT
- Audio: WAV/FLAC/OGG/OPUS→MP3, any audio→WAV
- Data: XLSX→CSV, CSV→XLSX, JSON→CSV, XML→JSON, SQL→CSV, plus XLSX/CSV→JSON, JSON→XLSX
- 3D: FBX→OBJ, GLB→GLTF, STL→OBJ, GLB→OBJ (BLEND is not possible in a browser – export from Blender)

Libraries (lamejs, pdf.js, jsPDF, mammoth, SheetJS, JSZip, three.js) load from free public CDNs on demand.

HEIC, video (MP4 etc.), M4A/AAC and WMA are left out on purpose because they rely on patent-encumbered codecs.
