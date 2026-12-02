export async function downloadInvoicePdf(root, filename, paper) {
  await loadScript('/vendor/html2canvas.min.js');
  await loadScript('/vendor/jspdf.umd.min.js');
  const html2canvas = window.html2canvas;
  const { jsPDF } = window.jspdf;
  if (!html2canvas || !jsPDF) {
    throw new Error('PDF tools are not available. Use Print and choose Save as PDF.');
  }
  const pages = [...root.querySelectorAll('.inv-sheet')];
  if (!pages.length) throw new Error('Nothing to download');
  const format = paper === 'voucher' ? [180, 260] : 'a4';
  const pdf = new jsPDF({ unit: 'mm', format, compress: true });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();

  for (let index = 0; index < pages.length; index += 1) {
    const canvas = await html2canvas(pages[index], {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: true,
    });
    const img = canvas.toDataURL('image/jpeg', 0.95);
    if (index > 0) pdf.addPage(format);
    const imgWidthFull = pageWidth;
    let renderWidth = imgWidthFull;
    let renderHeight = (canvas.height * renderWidth) / canvas.width;
    if (renderHeight > pageHeight) {
      renderHeight = pageHeight;
      renderWidth = (canvas.width * renderHeight) / canvas.height;
    }
    const x = (pageWidth - renderWidth) / 2;
    pdf.addImage(img, 'JPEG', x, 0, renderWidth, renderHeight);
  }
  pdf.save(filename);
}

export async function downloadReportPdf(report) {
  await loadScript('/vendor/jspdf.umd.min.js');
  const { jsPDF } = window.jspdf;
  if (!jsPDF) throw new Error('PDF tools are not available');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const rows = report.rows || [];
  let y = 14;
  pdf.setFontSize(14);
  pdf.text('HAFISCO CROSSLINK — Sales report', 10, y);
  y += 8;
  pdf.setFontSize(9);
  rows.forEach((row) => {
    const line = `${row.sold_at}  ${row.invoice_number}  ${row.customer_name}  Qty ${row.quantity}  Rev ${row.revenue}  Profit ${row.gross_profit}  ${row.payment_status}`;
    const wrapped = pdf.splitTextToSize(line, 190);
    if (y + wrapped.length * 5 > 285) {
      pdf.addPage();
      y = 14;
    }
    pdf.text(wrapped, 10, y);
    y += wrapped.length * 5;
  });
  if (!rows.length) pdf.text('No sales in this period.', 10, y);
  pdf.save('hafisco-sales-report.pdf');
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') resolve();
      else existing.addEventListener('load', () => resolve(), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.dataset.src = src;
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => reject(new Error('Could not load PDF tools'));
    document.body.appendChild(script);
  });
}
