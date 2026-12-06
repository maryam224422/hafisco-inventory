import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import api from '../api/client';
import HafiscoInvoice from '../components/HafiscoInvoice';
import { downloadInvoicePdf } from '../utils/downloadPdf';
import '../styles/invoice.css';

export default function InvoicePage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const [sale, setSale] = useState(null);
  const [error, setError] = useState('');
  const [paper, setPaper] = useState(params.get('paper') === 'voucher' ? 'voucher' : 'a4');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    api.get(`/sales/${id}`).then((res) => setSale(res.data)).catch((err) => setError(err.message));
  }, [id]);

  useEffect(() => {
    if (!sale) return undefined;
    if (params.get('autoprint') === '1') {
      const timer = setTimeout(() => window.print(), 400);
      return () => clearTimeout(timer);
    }
    if (params.get('download') === '1') {
      const timer = setTimeout(() => {
        download();
      }, 400);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [sale]);

  async function download() {
    setDownloading(true);
    setError('');
    try {
      const root = document.getElementById('invoice-print-root');
      await downloadInvoicePdf(root, `hafisco-invoice-${sale.invoice_number}.pdf`, paper);
    } catch (err) {
      setError(err.message);
    } finally {
      setDownloading(false);
    }
  }

  if (error && !sale) return <div className="invoice-screen"><div className="alert alert-error">{error}</div></div>;
  if (!sale) return <div className="invoice-screen"><p>Loading invoice…</p></div>;

  return (
    <div className="invoice-screen">
      <style>{`@page { size: ${paper === 'voucher' ? '148mm 210mm' : 'A4'}; margin: 6mm; }`}</style>
      <div className="invoice-toolbar no-print">
        <Link className="btn btn-secondary" to={`/sales/${sale.id}`}>Back to transaction</Link>
        <button type="button" className="btn" onClick={() => window.print()}>Print invoice</button>
        <button type="button" className="btn btn-secondary" onClick={download} disabled={downloading}>
          {downloading ? 'Preparing PDF…' : 'Download PDF'}
        </button>
        <button type="button" className={`btn btn-secondary ${paper === 'a4' ? 'active' : ''}`} onClick={() => setPaper('a4')}>A4</button>
        <button type="button" className={`btn btn-secondary ${paper === 'voucher' ? 'active' : ''}`} onClick={() => setPaper('voucher')}>Voucher size</button>
        <span className="spacer" />
        <span>Reprint does not change stock. Cashier: {sale.cashier_name}</span>
      </div>
      {error ? <div className="alert alert-error no-print">{error}</div> : null}
      <HafiscoInvoice sale={sale} paper={paper} />
    </div>
  );
}
