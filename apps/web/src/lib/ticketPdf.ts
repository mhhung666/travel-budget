// Keep PDF.js out of the main bundle. Only this versioned, same-origin static
// asset is reused across views. Never pass a signed URL to the PDF renderer.
let engine: Promise<typeof import('pdfjs-dist')> | undefined;
async function initialize() {
  const worker = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url);
  const [pdf, response] = await Promise.all([
    import('pdfjs-dist'),
    fetch(worker, { cache: 'force-cache', credentials: 'omit', redirect: 'error' }),
  ]);
  if (!response.ok || !response.headers.get('content-type')?.includes('javascript'))
    throw new Error('PDF_WORKER');
  const source = await response.blob();
  pdf.GlobalWorkerOptions.workerSrc = URL.createObjectURL(source);
  return pdf;
}
export function ticketPdf() {
  return (engine ??= initialize().catch((error) => {
    engine = undefined;
    throw error;
  }));
}
export async function openTicketPdf(bytes: Uint8Array) {
  const pdf = await ticketPdf();
  return pdf.getDocument({
    data: bytes.slice(),
    useWorkerFetch: false,
    useWasm: false,
    maxImageSize: 24_000_000,
    stopAtErrors: true,
  });
}
