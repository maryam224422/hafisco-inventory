import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import api from '../api/client';
import { formatNaira } from '../utils/currency';
import { paymentLabel } from '../utils/sales';
import '../styles/invoice.css';

export default function ReceiptPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const [sale, setSale] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get(`/sales/${id}`).then((res) => setSale(res.data)).catch((err) => setError(err.message));
  }, [id]);

  if (error) return <div className="invoice-screen"><div className="alert alert-error">{error}</div></div>;
  if (!sale) return <div className="invoice-screen"><p>Loading receipt…</p></div>;

  const paymentId = params.get('payment');
  const payments = paymentId
    ? sale.payments.filter((payment) => String(payment.id) === paymentId)
    : sale.payments;

  return (
    <div className="invoice-screen">
      <div className="invoice-toolbar no-print">
        <Link className="btn btn-secondary" to={`/sales/${sale.id}`}>Back</Link>
        <button type="button" className="btn" onClick={() => window.print()}>Print receipt</button>
      </div>
      <article className="receipt-sheet">
        <h1>HAFISCO CROSSLINK</h1>
        <h2>Payment receipt</h2>
        <p>Invoice {sale.invoice_number}</p>
        <p>Customer: {sale.customer_name}</p>
        <p>Invoice total: {formatNaira(sale.grand_total)}</p>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Method</th>
              <th>Amount</th>
              <th>Reference</th>
              <th>Received by</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((payment) => (
              <tr key={payment.id}>
                <td>{new Date(payment.payment_date).toLocaleString()}</td>
                <td>{payment.payment_method}</td>
                <td>{formatNaira(payment.amount)}</td>
                <td>{payment.payment_reference || '—'}</td>
                <td>{payment.received_by_name || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Outstanding balance: {formatNaira(sale.outstanding_balance)}</p>
        <p>Status: {paymentLabel(sale.payment_status, sale.record_status)}</p>
        <p>Thanks for your patronage</p>
      </article>
    </div>
  );
}
