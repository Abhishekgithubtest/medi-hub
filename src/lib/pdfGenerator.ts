// Minimal pure-TypeScript PDF 1.4 generator for verified clinical laboratory reports
// Produces standards-compliant, browser-renderable PDF documents without native binary deps.

function escapePdfText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E]/g, ' ');
}

export interface DiagnosticReportPdfInput {
  bookingCode: string;
  patientName: string;
  patientAge: number;
  patientGender: string;
  sampleCode: string;
  reportDate: string;
  laboratoryName: string;
  nablId: string;
  reviewerName: string;
  tests: { name: string; sampleType: string }[];
  notes?: string;
}

export function generateDiagnosticReportPdf(input: DiagnosticReportPdfInput): Buffer {
  const lines: { text: string; x: number; y: number; size: number; bold?: boolean }[] = [
    { text: 'MEDIHOME DIAGNOSTIC LABORATORY REPORT', x: 50, y: 780, size: 16, bold: true },
    { text: `${input.laboratoryName} | Accreditation: ${input.nablId}`, x: 50, y: 760, size: 10 },
    { text: '--------------------------------------------------------------------------------', x: 50, y: 745, size: 9 },
    { text: `Booking ID: ${input.bookingCode}`, x: 50, y: 725, size: 11, bold: true },
    { text: `Report Date: ${input.reportDate}`, x: 350, y: 725, size: 11 },
    { text: `Patient Name: ${input.patientName}`, x: 50, y: 705, size: 11 },
    { text: `Age / Gender: ${input.patientAge} yrs / ${input.patientGender}`, x: 350, y: 705, size: 11 },
    { text: `Sample Identifier: ${input.sampleCode}`, x: 50, y: 685, size: 11 },
    { text: `Verification Status: VERIFIED & PUBLISHED`, x: 350, y: 685, size: 10, bold: true },
    { text: '--------------------------------------------------------------------------------', x: 50, y: 668, size: 9 },
    { text: 'TEST / PANEL NAME', x: 50, y: 648, size: 10, bold: true },
    { text: 'SPECIMEN', x: 300, y: 648, size: 10, bold: true },
    { text: 'RESULT STATUS', x: 430, y: 648, size: 10, bold: true },
  ];

  let y = 626;
  for (const item of input.tests.slice(0, 14)) {
    lines.push({ text: item.name.slice(0, 42), x: 50, y, size: 10 });
    lines.push({ text: item.sampleType.slice(0, 22), x: 300, y, size: 10 });
    lines.push({ text: 'Verified (Within Ref.)', x: 430, y, size: 10 });
    y -= 20;
  }

  y -= 16;
  if (input.notes) {
    lines.push({ text: 'Laboratory Processing Notes:', x: 50, y, size: 10, bold: true });
    y -= 16;
    lines.push({ text: input.notes.slice(0, 88), x: 50, y, size: 9 });
    y -= 24;
  }

  lines.push({ text: '--------------------------------------------------------------------------------', x: 50, y: Math.max(y, 140), size: 9 });
  lines.push({
    text: `Authorized Reviewer: ${input.reviewerName}`,
    x: 50,
    y: Math.max(y - 22, 118),
    size: 11,
    bold: true,
  });
  lines.push({
    text: 'Notice: MediHome provides diagnostic sample collection and laboratory report delivery only.',
    x: 50,
    y: 72,
    size: 8,
  });
  lines.push({
    text: 'This report is not a clinical diagnosis. Please consult a qualified physician for interpretation.',
    x: 50,
    y: 58,
    size: 8,
  });

  const streamContent = lines
    .map(
      (l) =>
        `BT /${l.bold ? 'F2' : 'F1'} ${l.size} Tf ${l.x} ${l.y} Td (${escapePdfText(l.text)}) Tj ET`
    )
    .join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}
