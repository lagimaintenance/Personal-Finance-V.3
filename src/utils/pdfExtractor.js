function ensurePdfWorker() {
  if (!window.pdfjsLib) {
    throw new Error("Library PDF.js belum termuat. Periksa koneksi internet lalu refresh halaman.");
  }
  if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  }
}

export async function extractTextFromPdfFile(file, onProgress) {
  ensurePdfWorker();
  const buf = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
  const pageTexts = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    if (onProgress) onProgress(`Membaca halaman ${p}/${pdf.numPages}...`);
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();

    const rows = [];
    for (const item of content.items) {
      const str = (item.str || "").trim();
      if (!str) continue;

      // Skip 90-degree vertical margin numeric watermarks (e.g. BCA CC customer ID "0021999349")
      if (item.transform && item.transform.length >= 4) {
        const isVertical = Math.abs(item.transform[1]) > Math.abs(item.transform[0]) * 1.5;
        if (isVertical && /^\d{1,12}$/.test(str)) continue;
      }

      const x = item.transform ? item.transform[4] : 0;
      const y = item.transform ? item.transform[5] : 0;

      // 2.5pt tolerance preserves tight BCA / Bibit / Stockbit table rows cleanly
      let targetRow = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (!targetRow) {
        targetRow = { y, items: [] };
        rows.push(targetRow);
      }
      targetRow.items.push({ x, str });
    }

    rows.sort((a, b) => b.y - a.y);
    const lines = rows.map((row) => {
      row.items.sort((a, b) => a.x - b.x);
      return row.items.map((it) => it.str).join("  ");
    });

    pageTexts.push(`--- HALAMAN ${p} ---\n${lines.join("\n")}`);
  }

  return {
    numPages: pdf.numPages,
    text: pageTexts.join("\n\n")
  };
}

export async function extractTextFromUploadedFile(file, onProgress) {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".pdf")) {
    return await extractTextFromPdfFile(file, onProgress);
  }
  const text = await file.text();
  return { numPages: 1, text };
}
