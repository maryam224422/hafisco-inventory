import { formatNaira } from '../utils/currency';
import { lagosDateParts, paymentLabel, splitNairaKobo } from '../utils/sales';

function snapshotOf(sale) {
  const raw = sale?.header_snapshot;
  const base = {
    company_name: 'HAFISCO CROSSLINK',
    tagline: 'PHONE SPARE PARTS',
    phone_primary: '08065012829, 08122705404',
    phone_secondary: '07026060376, 09134702195, 08063550903, 09045114873',
    selected_code: '',
    branches: [],
  };
  if (!raw) return base;
  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
  return { ...base, ...parsed };
}

function HafiscoLogo() {
  return (
    <svg className="inv-logo" viewBox="0 0 80 80" aria-hidden="true">
      <path fill="#d0121a" d="M18 14h18l14 18-14 8-18-8z" />
      <path fill="#a30d16" d="M36 32l14-8 14 10v16L50 60 36 48z" />
      <path fill="#e23a3a" d="M18 30l18 8v18l-18 8-8-10V40z" />
      <path fill="#fff" d="M30 28h6v24h-6zm14 6h6v18h-6z" opacity="0.9" />
    </svg>
  );
}

function tableRows(lines, rowCount) {
  const rows = lines.slice();
  while (rows.length < rowCount) rows.push(null);
  return rows;
}

export default function HafiscoInvoice({ sale, paper = 'a4' }) {
  const header = snapshotOf(sale);
  const date = lagosDateParts(sale.sale_date);
  const words = sale.amount_words || {};
  const rowCount = paper === 'voucher' ? 10 : 12;
  const lines = (sale.items || []).map((item) => ({
    qty: item.quantity,
    description: item.product_code
      ? `${item.product_name_snapshot} (${item.product_code})`
      : item.product_name_snapshot,
    unit: item.selling_price_snapshot,
    amount: item.line_amount,
  }));
  if (Number(sale.discount) > 0) {
    lines.push({
      qty: '',
      description: 'Discount',
      unit: null,
      amount: -Number(sale.discount),
    });
  }
  const pageCount = Math.max(1, Math.ceil(lines.length / rowCount));
  const pages = Array.from({ length: pageCount }, (_, index) =>
    tableRows(lines.slice(index * rowCount, (index + 1) * rowCount), rowCount)
  );
  const totals = sale.payment_totals || {};
  const cashOn = Number(totals.cash) > 0;
  const transferOn = Number(totals.transfer) > 0;
  const status = paymentLabel(sale.payment_status, sale.record_status);

  return (
    <div className={`invoice-root paper-${paper}`} id="invoice-print-root">
      {pages.map((rows, pageIndex) => (
        <article className="inv-sheet" key={pageIndex}>
          <header className="inv-brand">
            <HafiscoLogo />
            <div>
              <h1 className="inv-company">{header.company_name}</h1>
              <div className="inv-tagline">{header.tagline}</div>
            </div>
            <div className="inv-phones">
              <div>{header.phone_primary}</div>
              {header.phone_secondary ? <div>{header.phone_secondary}</div> : null}
            </div>
          </header>

          <div className="inv-shops">
            {(header.branches || []).map((branch) => (
              <div
                key={branch.code}
                className={branch.code === header.selected_code ? 'inv-shop active' : 'inv-shop'}
              >
                <strong>{branch.shop_label}</strong>
                {branch.address}
              </div>
            ))}
          </div>

          <div className="inv-banner-row">
            <div className="inv-banner">CASH/CREDIT SALES INVOICE</div>
          </div>

          <section className="inv-meta">
            <div className="inv-customer">
              <div>
                <span className="label">Name:</span>
                <span className="value">{sale.customer_name || 'Walk-in Customer'}</span>
              </div>
              <div>
                <span className="label">Address:</span>
                <span className="value">{sale.customer_address || ''}</span>
              </div>
            </div>
            <div className="inv-dategrid">
              <div className="inv-no">
                <span>No.</span>
                <strong>{sale.invoice_number}</strong>
              </div>
              <div className="inv-datecell">
                <span className="cap">DATE</span>
                <div className="inv-datecells">
                  <div>
                    <i>DAY</i>
                    <b>{date.day}</b>
                  </div>
                  <div>
                    <i>MONTH</i>
                    <b>{date.month}</b>
                  </div>
                  <div>
                    <i>YEAR</i>
                    <b>{date.year}</b>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <table className="inv-table">
            <colgroup>
              <col className="qty" />
              <col className="desc" />
              <col className="unit" />
              <col className="naira" />
              <col className="kobo" />
            </colgroup>
            <thead>
              <tr>
                <th rowSpan={2}>Qty.</th>
                <th rowSpan={2}>Description of goods</th>
                <th rowSpan={2}>Unit price</th>
                <th colSpan={2}>Amount</th>
              </tr>
              <tr>
                <th>₦</th>
                <th>K</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const parts = row ? splitNairaKobo(Math.abs(row.amount)) : null;
                const negative = row && Number(row.amount) < 0;
                return (
                  <tr key={`${pageIndex}-${index}`}>
                    <td className="qty">{row ? row.qty : ''}</td>
                    <td className="desc">{row ? row.description : ''}</td>
                    <td className="money">{row && row.unit != null ? formatNaira(row.unit) : ''}</td>
                    <td className="money">{parts ? `${negative ? '-' : ''}${parts.naira}` : ''}</td>
                    <td className="kobo">{parts ? parts.kobo : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {pageIndex === pages.length - 1 ? (
            <>
              <div className="inv-bottom">
                <div className="inv-legal">
                  <p>Received the above Goods in good condition</p>
                  <p>No refund of money after payment</p>
                </div>
                <div className="inv-pay">
                  <div className={cashOn ? 'on' : ''}>CASH</div>
                  <div className={transferOn ? 'on' : ''}>TRANSFER</div>
                </div>
                <div className="inv-total">
                  <span className="cap">TOTAL ₦</span>
                  <strong>{formatNaira(sale.grand_total)}</strong>
                </div>
              </div>

              <div className="inv-credit">
                <span>
                  Amount paid: <b>{formatNaira(sale.net_paid ?? sale.amount_paid)}</b>
                </span>
                <span>
                  Outstanding balance: <b>{formatNaira(sale.outstanding_balance)}</b>
                </span>
                <span>
                  Status: <b>{status}</b>
                </span>
                {Number(totals.pos) > 0 ? (
                  <span>
                    POS: <b>{formatNaira(totals.pos)}</b>
                  </span>
                ) : null}
                {Number(totals.cash) > 0 ? (
                  <span>
                    Cash applied: <b>{formatNaira(totals.cash)}</b>
                  </span>
                ) : null}
                {Number(totals.transfer) > 0 ? (
                  <span>
                    Transfer: <b>{formatNaira(totals.transfer)}</b>
                  </span>
                ) : null}
                {Number(totals.change) > 0 ? (
                  <span>
                    Change: <b>{formatNaira(totals.change)}</b>
                  </span>
                ) : null}
                {sale.payment_mode === 'split' ? <span>Split payment</span> : null}
                {sale.payments?.filter((payment) => payment.payment_reference).map((payment) => (
                  <span key={payment.id}>
                    {payment.payment_method} ref: <b>{payment.payment_reference}</b>
                  </span>
                ))}
              </div>

              <div className="inv-words">
                <span>Amount in words:</span>
                <span className="line">{words.nairaWords || sale.amount_in_words}</span>
                <span>Naira</span>
                <span className="line short">{words.koboWords || 'Only'}</span>
                <span>Kobo</span>
              </div>

              <div className="inv-signs">
                <div className="inv-sign">
                  <span />
                  Customer's Sign
                </div>
                <div className="inv-thanks">Thanks for your patronage</div>
                <div className="inv-sign">
                  <span />
                  Manager's Sign
                </div>
              </div>
            </>
          ) : null}

          {pageCount > 1 ? (
            <div className="inv-page-no">
              Page {pageIndex + 1} of {pageCount}
            </div>
          ) : null}
        </article>
      ))}
    </div>
  );
}
