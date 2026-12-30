// Website orders (public.web_orders, see supabase/web-orders.sql): types + pure helpers shared by the cart, the PDF
// and the Orders dashboard. The database does the pricing; nothing here decides an amount that gets saved.

export type OrderStatus = "new" | "paid" | "invoiced" | "cancelled";
export const STATUS_LABEL: Record<OrderStatus, string> = { new: "New", paid: "Paid", invoiced: "Invoiced", cancelled: "Cancelled" };
export type BusyStatus = "none" | "pending" | "posting" | "posted" | "failed" | "manual";

export type OrderLine = {
  sku: string;
  name: string;
  hsn: string | null;
  unit: string;
  qty: number;
  price: number | null; // excl. GST; null = price on request, staff fill it in
  gst: number | null; // percent
  // Set by the database once price and GST are known.
  taxable?: number;
  tax?: number;
  amount?: number;
};

/** What get_web_quote() returns: everything the PDF prints. No phone, notes or payment details. */
export type PublicOrder = {
  quote_no: string;
  status: OrderStatus;
  party_name: string;
  party_address: string | null;
  party_state: string | null;
  party_gstin: string | null;
  lines: OrderLine[];
  freight: number | null;
  total: number;
  unpriced: number;
  invoice_no: string | null;
  invoice_date: string | null; // yyyy-mm-dd
  created_at: string;
};

/** A full row, as staff see it. source/key/busy_name identify the item for BUSY and never leave the portal. */
export type WebOrder = Omit<PublicOrder, "lines"> & {
  id: number;
  token: string;
  phone: string; // 91XXXXXXXXXX
  notes: string | null;
  lines: (OrderLine & { source: "busy" | "manual"; key: string; busy_name: string | null })[];
  paid_amount: number | null;
  pay_mode: string | null;
  pay_ref: string | null;
  paid_at: string | null;
  busy_status: BusyStatus;
  busy_error: string | null;
  busy_bill_no: string | null; // given when the order first goes into the Excel file for BUSY
  history: { at: string; by: string; what: string }[];
  updated_at: string;
};

export type DocKind = "quotation" | "invoice";
export const docPath = (token: string, kind: DocKind) => `/q/${token}/${kind}`;

export const PAY_MODES = ["UPI", "Bank transfer", "Cash", "Cheque", "Other"];

const money = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 1298 → "1,298.00", 123456.5 → "1,23,456.50" */
export const amount = (n: number) => money.format(n);

/** 919812012345 → "98120 12345" */
export const showPhone = (p: string) => p.replace(/^91(\d{5})(\d{5})$/, "$1 $2");
export const customerWhatsapp = (phone: string, message: string) => `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;

// GST state codes (first two digits of a GSTIN).
export const GST_STATES: Record<string, string> = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana",
  "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh",
  "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep",
  "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman & Nicobar", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};
export const STATE_OPTIONS = Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1]));

const paise = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Same rounding as the database (per line, 2 decimals). For the live total while staff edit; the saved one is the database's. */
export function previewTotal(lines: Pick<OrderLine, "qty" | "price" | "gst">[], freight: number | null): number {
  return paise(lines.reduce((sum, l) => {
    if (l.price == null || l.gst == null) return sum;
    const taxable = paise(l.qty * l.price);
    return sum + taxable + paise((taxable * l.gst) / 100);
  }, freight ?? 0));
}

/** The "Tax Rate" box: one row per GST %, highest first. */
export function taxSummary(lines: OrderLine[]): { rate: number; taxable: number; tax: number }[] {
  const byRate = new Map<number, { rate: number; taxable: number; tax: number }>();
  for (const l of lines) {
    if (l.gst == null || l.taxable == null || l.tax == null) continue;
    const row = byRate.get(l.gst) ?? { rate: l.gst, taxable: 0, tax: 0 };
    byRate.set(l.gst, { rate: l.gst, taxable: paise(row.taxable + l.taxable), tax: paise(row.tax + l.tax) });
  }
  return [...byRate.values()].sort((a, b) => b.rate - a.rate);
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function words(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]} ${ONES[n % 10]}`.trim();
  for (const [size, label] of [[10_000_000, "Crore"], [100_000, "Lakh"], [1000, "Thousand"], [100, "Hundred"]] as const) {
    if (n >= size) return `${words(Math.floor(n / size))} ${label} ${words(n % size)}`.trim();
  }
  return "";
}

/** 8836 → "Rupees Eight Thousand Eight Hundred Thirty Six Only" */
export function amountInWords(total: number): string {
  const p = Math.round(total * 100);
  const rupees = Math.floor(p / 100);
  const rest = p % 100;
  return `Rupees ${rupees ? words(rupees) : "Zero"}${rest ? ` and ${words(rest)} Paise` : ""} Only`;
}
