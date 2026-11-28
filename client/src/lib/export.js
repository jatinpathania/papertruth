// Downloads, written by hand because the alternative is a dependency for
// sixty lines. Everything here runs in the browser: nothing a student exports
// is sent anywhere, which is also why there is no server route for it.

// A cell that opens with one of these is a formula to Excel, Numbers and
// Sheets, not text. Exam titles and topics are typed by people, so a title
// beginning "=" would otherwise be evaluated on the machine that opens the
// file. Prefixing an apostrophe keeps it a string.
const FORMULA_LEAD = /^[=+\-@\t\r]/;

function cell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (FORMULA_LEAD.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows) {
  // CRLF, because that is what every spreadsheet agrees on.
  return rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

export function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking immediately can cancel the download in some browsers; a tick is
  // enough for the navigation to have been handed off.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadCsv(filename, rows) {
  // The byte-order mark is what makes Excel read the file as UTF-8 rather
  // than the system codepage — without it a "−" or a non-ASCII name arrives
  // as mojibake.
  download(filename, `\ufeff${toCsv(rows)}`, 'text/csv;charset=utf-8;');
}

// "CS304 — Data Structures" -> "CS304-Data-Structures", so the file lands with
// a name that survives Windows, email attachments and a shared drive.
export function fileSlug(...parts) {
  return (
    parts
      .filter(Boolean)
      .join('-')
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-{2,}/g, '-')
      .slice(0, 80) || 'papertruth'
  );
}

export const today = () => new Date().toISOString().slice(0, 10);
