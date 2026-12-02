const SMALL = [
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
  'Eighteen', 'Nineteen',
];

const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

const SCALES = [
  { value: 1_000_000_000_000, name: 'Trillion' },
  { value: 1_000_000_000, name: 'Billion' },
  { value: 1_000_000, name: 'Million' },
  { value: 1_000, name: 'Thousand' },
];

function chunkToWords(n) {
  if (n === 0) return '';
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  const parts = [];
  if (hundreds) parts.push(`${SMALL[hundreds]} Hundred`);
  if (rest) {
    let restWords;
    if (rest < 20) restWords = SMALL[rest];
    else {
      const ten = Math.floor(rest / 10);
      const one = rest % 10;
      restWords = one ? `${TENS[ten]}-${SMALL[one]}` : TENS[ten];
    }
    parts.push(hundreds ? `and ${restWords}` : restWords);
  }
  return parts.join(' ');
}

function integerToWords(value) {
  const n = Math.trunc(Math.abs(Number(value)));
  if (!Number.isSafeInteger(n)) {
    throw new Error('Amount is too large to convert to words');
  }
  if (n === 0) return 'Zero';

  let remaining = n;
  const groups = [];
  for (const scale of SCALES) {
    const count = Math.floor(remaining / scale.value);
    if (count) {
      groups.push(`${chunkToWords(count)} ${scale.name}`);
      remaining %= scale.value;
    }
  }
  if (remaining) groups.push(chunkToWords(remaining));
  if (groups.length === 1) return groups[0];

  const last = groups[groups.length - 1];
  const head = groups.slice(0, -1).join(', ');
  const lastValue = remaining;
  if (lastValue > 0 && lastValue < 100) return `${head} and ${last}`;
  return `${head}, ${last}`;
}

function splitNairaKobo(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error('Amount must be a non-negative number');
  }
  const koboTotal = Math.round(n * 100);
  return {
    naira: Math.trunc(koboTotal / 100),
    kobo: koboTotal % 100,
  };
}

/**
 * Convert a naira amount into the Hafisco voucher wording.
 * 563400 -> "Five Hundred and Sixty-Three Thousand, Four Hundred Naira Only."
 */
function nairaToWords(amount) {
  const { naira, kobo } = splitNairaKobo(amount);
  const nairaWords = integerToWords(naira);
  const koboWords = kobo === 0 ? 'Only' : integerToWords(kobo);

  let sentence;
  if (naira === 0 && kobo === 0) sentence = 'Zero Naira Only.';
  else if (naira === 0) sentence = `${koboWords} Kobo Only.`;
  else if (kobo === 0) sentence = `${nairaWords} Naira Only.`;
  else sentence = `${nairaWords} Naira and ${koboWords} Kobo.`;

  return { naira, kobo, nairaWords, koboWords, sentence };
}

module.exports = { nairaToWords, integerToWords, splitNairaKobo };
