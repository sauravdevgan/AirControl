// Synthetic test document only. No fixture is shipped in the reader UI.
function makePdf(pageCount = 7) {
  const fontId = 3 + pageCount * 2;
  const outlineId = fontId + 1;
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /Outlines ${outlineId} 0 R >>`,
    `<< /Type /Pages /Kids [${Array.from({ length: pageCount }, (_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pageCount} >>`,
  ];
  for (let page = 1; page <= pageCount; page++) {
    const contentId = 4 + (page - 1) * 2;
    const lines = [
      `BT /F1 28 Tf 65 700 Td (AirControl reading fixture) Tj ET`,
      `BT /F1 18 Tf 65 650 Td (Chapter ${page}) Tj ET`,
      `BT /F1 12 Tf 65 600 Td (This is real PDF text on page ${page}.) Tj ET`,
      `BT /F1 12 Tf 65 575 Td (${page === 1 || page === 5 ? 'The constellations shine over the reading room.' : 'A quiet page for a quiet afternoon.'}) Tj ET`,
      '0.45 0.4 0.8 rg 65 480 480 4 re f',
    ].join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(lines)} >>\nstream\n${lines}\nendstream`);
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  objects.push(`<< /Type /Outlines /First ${outlineId + 1} 0 R /Last ${outlineId + 2} 0 R /Count 2 >>`);
  objects.push(`<< /Title (Beginning) /Parent ${outlineId} 0 R /Dest [3 0 R /Fit] /Next ${outlineId + 2} 0 R >>`);
  objects.push(`<< /Title (Fifth chapter) /Parent ${outlineId} 0 R /Dest [11 0 R /Fit] /Prev ${outlineId + 1} 0 R >>`);
  let text = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) { offsets.push(Buffer.byteLength(text)); text += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(text);
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(text);
}

module.exports = { makePdf };
