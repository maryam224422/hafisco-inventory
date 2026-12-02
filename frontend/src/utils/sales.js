export function paymentLabel(status, recordStatus) {
  if (recordStatus === 'reversed') return 'Reversed';
  if (status === 'paid') return 'Paid';
  if (status === 'partial') return 'Partially Paid';
  return 'Unpaid/Credit';
}

export function paymentBadge(status, recordStatus) {
  if (recordStatus === 'reversed') return 'badge-neutral';
  if (status === 'paid') return 'badge-ok';
  if (status === 'partial') return 'badge-warn';
  return 'badge-danger';
}

export function ordinal(day) {
  const n = Number(day);
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function lagosDateParts(value) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatToParts(new Date(value));
  const pick = (type) => parts.find((part) => part.type === type)?.value || '';
  return {
    day: ordinal(pick('day')),
    month: pick('month'),
    year: pick('year'),
  };
}

export function splitNairaKobo(value) {
  const koboTotal = Math.round(Number(value || 0) * 100);
  const naira = Math.trunc(koboTotal / 100);
  return {
    naira: naira.toLocaleString('en-NG'),
    kobo: String(Math.abs(koboTotal % 100)).padStart(2, '0'),
  };
}
