/** One US Letter page with this JPEG over all of it, as a PDF: what a phone hands to a printer, or to someone with one. */
export async function letterPdf(jpeg: Blob, width: number, height: number): Promise<Blob> {
  const image = new Uint8Array(await jpeg.arrayBuffer());
  const text = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const starts: number[] = [];
  let at = 0;
  const add = (chunk: string | Uint8Array<ArrayBuffer>) => {
    const bytes = typeof chunk === 'string' ? text.encode(chunk) : chunk;
    parts.push(bytes);
    at += bytes.length;
  };
  const object = (body: string, stream?: string | Uint8Array<ArrayBuffer>) => {
    starts.push(at);
    add(`${starts.length} 0 obj\n${body}\n`);
    if (stream !== undefined) { add('stream\n'); add(stream); add('\nendstream\n'); }
    add('endobj\n');
  };
  const draw = 'q 612 0 0 792 0 0 cm /Card Do Q';
  add('%PDF-1.4\n');
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Card 5 0 R >> >> /Contents 4 0 R >>');
  object(`<< /Length ${draw.length} >>`, draw);
  object(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>`, image);
  const table = at;
  add(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<< /Size ${starts.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
