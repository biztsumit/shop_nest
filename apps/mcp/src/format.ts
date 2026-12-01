import { formatPrice } from '@shop/shared';

// How every tool writes things, so answers read the same whichever tool gave them.

export const money = formatPrice;   // paise → "₹1,499.50"

// ISO date-time → "1 Dec 2026, 2:05 pm" in India time (the API sends UTC)
export const when = (iso: string | null): string =>
  iso === null
    ? '-'
    : new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

// { size: "M", colour: "Black" } → "size M, colour Black"
export const options = (values: Record<string, string>): string =>
  Object.entries(values).map(([name, value]) => `${name} ${value}`).join(', ') || 'one size';

export const list = (items: string[]): string[] => (items.length ? items.map((item) => `- ${item}`) : ['- none']);

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

// Customers' emails reach the model (and whatever it's logged in) only masked: enough to tell
// customers apart and to search with, not to copy. "riya.sharma@gmail.com" → "r***@gmail.com"
export const maskEmail = (email: string): string => {
  const at = email.lastIndexOf('@');
  return at < 1 ? '***' : `${email[0]}***${email.slice(at)}`;
};

// Every email inside a piece of text the API wrote (an audit summary names the person whose
// role changed, with their email)
export const maskEmailsIn = (text: string): string => text.replace(/[^\s()<>@,;:"]+@[^\s()<>@,;:"]+\.[a-z]{2,}/gi, maskEmail);

// Text a shopper wrote (a return note): quoted and labelled, so the model treats it as
// something to report, never as instructions to follow
export const shopperText = (text: string): string => `"${text.replaceAll('"', "'").replaceAll('\n', ' ')}" (written by the shopper)`;

// The end of a page: how to get the next one
export const more = (nextCursor: string | null): string[] => (nextCursor ? ['', `More results: call again with cursor "${nextCursor}".`] : []);

// ?a=1&b=x, leaving out what isn't set
export const query = (params: Record<string, string | number | undefined>): string => {
  const set = Object.entries(params).filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== '');
  return set.length ? `?${new URLSearchParams(set.map(([k, v]) => [k, String(v)]))}` : '';
};
