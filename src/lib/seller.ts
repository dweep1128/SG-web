// The business as printed on quotations and invoices, copied from BUSY's own quotation (No. 1176). Kept apart from
// SITE / CONTACT in site.ts: those are the website's name and contact details, these are the billing details.
export const SELLER = {
  name: "SK TRADERS",
  gstin: "06AERFS8611J1ZH",
  stateCode: "06", // Haryana. Buyers here pay CGST + SGST, everyone else IGST.
  address: ["BEGU ROAD GALI KARKHANE WALI NO. 4, GREWAL BASTI", "PIN CODE- 125055, SIRSA (HARYANA)"],
  phone: "7777077301",
  email: "sktraders10009@gmail.com",
} as const;
