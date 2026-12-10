export function formatByteSize(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num < 0) return '0 B';
  if (num < 1024) return `${Math.round(num)} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(num < 10 * 1024 ? 1 : 0)} KB`;
  return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}

export function parseArchiveFilename(contentDisposition, fallback = 'openchesscoach-codebase.zip') {
  const raw = String(contentDisposition || '');
  const match = raw.match(/filename="?([^";\r\n]+)"?/i);
  if (!match?.[1]) return fallback;
  const cleaned = match[1].trim().replace(/[\\/\0\r\n]/g, '');
  return cleaned.endsWith('.zip') ? cleaned : fallback;
}

export async function fetchCodebaseExportInfo(signal) {
  const response = await fetch('/api/export/codebase/info', {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal
  });
  if (!response.ok) {
    let message = 'Could not read workspace export details.';
    try {
      const data = await response.json();
      if (data?.error) message = data.error;
    } catch (_error) { /* Ignore non-JSON error body. */ }
    throw new Error(message);
  }
  return response.json();
}

export async function downloadCodebaseZip() {
  const response = await fetch('/api/export/codebase.zip', {
    method: 'GET',
    cache: 'no-store'
  });

  if (!response.ok) {
    let message = 'Could not build the codebase ZIP archive.';
    try {
      const data = await response.json();
      if (data?.error) message = data.error;
    } catch (_error) { /* Ignore non-JSON error body. */ }
    throw new Error(message);
  }

  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new Error('The exported ZIP archive was empty.');
  }

  const filename = parseArchiveFilename(response.headers.get('Content-Disposition'));
  const fileCount = Number(response.headers.get('X-Export-File-Count')) || null;
  const uncompressedBytes = Number(response.headers.get('X-Export-Uncompressed-Bytes')) || null;

  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return {
    filename,
    zipBytes: blob.size,
    fileCount,
    uncompressedBytes
  };
}
