export type ReportKey = 'conti' | 'sspl' | 'ap';
export type FieldType = 'text' | 'number' | 'integer' | 'date';

export interface ReportField {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  /** Excel header spellings recognised by the auto-mapper (compared after normalisation). */
  aliases: string[];
  /** Decimal places kept when storing numbers. */
  scale?: number;
  /** Text columns searched by the free-text search box. */
  searchable?: boolean;
  /** Blank cells take the value above them (Excel groups that leave repeated values blank). */
  fillDown?: boolean;
  /** Filled from the sheet itself (sheet name / statement date) when no column is mapped. */
  sheetDefault?: 'sheet_name' | 'sheet_date';
  /** Side columns where statements put notes: text is kept with the record instead of rejecting the row. */
  lenient?: boolean;
}

export interface ReportDefinition {
  key: ReportKey;
  /** URL segment: /finance/stock-working/:slug */
  slug: string;
  title: string;
  table: string;
  fields: ReportField[];
  dateField: string;
  valueField: string;
  partyField: string | null;
  brandField: string | null;
  sheetField: string | null;
  qtyField: string | null;
  rateField: string | null;
  /** Fields identifying "the same record" when the user chooses to update existing rows. */
  businessKey: string[];
  /** Parts of the business key that may be blank; a blank in any other part means the row never matches. */
  optionalKeyFields?: string[];
  /** Cells whose text marks a subtotal/summary line rather than a record. */
  summaryPattern: RegExp;
  /**
   * Register continuation lines: when every one of these is blank but the row has other data,
   * the row belongs to the invoice above and inherits them.
   */
  continuationFields: string[];
  /** AP statements: a single-text row inside the data is a brand section heading. */
  sectionHeadings: boolean;
  /** AP statements: the statement date is read from the sheet title ("… To 31.10.2025"). */
  sheetDateFromTitle: boolean;
  /** Leave a blank Value blank on import, so totals agree with the uploaded workbook. */
  keepBlankValueOnImport?: boolean;
}

const SUMMARY = /^\s*(grand\s*)?tot(a|oa)l\b|^\s*sub\s*-?\s*total\b/i;

const REGISTER_FIELDS: ReportField[] = [
  { key: 's_no', label: 'S.No', type: 'integer', aliases: ['sno', 'slno', 'serialno', 'srno', 'sn', 'serial', 'no', 'snumber'] },
  {
    key: 'entry_date', label: 'DATE', type: 'date', required: true,
    aliases: ['date', 'invdate', 'invoicedate', 'billdate', 'dated', 'receiptdate', 'grndate', 'dateofinvoice', 'dateofreceipt'],
  },
  {
    key: 'invoice_no', label: 'inv.no', type: 'text', searchable: true,
    aliases: ['invno', 'invoiceno', 'invoicenumber', 'invnumber', 'inv', 'invoice', 'billno', 'billnumber', 'invoicenum', 'dcno'],
  },
  {
    key: 'party_name', label: 'PARTY NAME', type: 'text', required: true, searchable: true,
    aliases: ['partyname', 'party', 'suppliername', 'supplier', 'vendor', 'vendorname', 'nameofparty', 'nameofsupplier', 'partyaccount'],
  },
  {
    key: 'brand', label: 'Brand', type: 'text', searchable: true,
    aliases: ['brand', 'brandname', 'item', 'itemname', 'product', 'productname', 'material', 'materialname', 'itemdescription', 'description', 'particulars'],
  },
  { key: 'qty', label: 'Qty', type: 'number', scale: 3, aliases: ['qty', 'quantity', 'qtynos', 'qtyinnos', 'quantitynos', 'nos', 'noofunits'] },
  { key: 'rate', label: 'Rate', type: 'number', scale: 4, aliases: ['rate', 'unitrate', 'rateperunit', 'price', 'unitprice', 'rateper'] },
  {
    key: 'value', label: 'Value', type: 'number', scale: 2,
    aliases: ['value', 'amount', 'total', 'totalvalue', 'totalamount', 'invoicevalue', 'invoiceamount', 'netamount', 'netvalue', 'amt', 'amountrs'],
  },
  {
    key: 'transporter', label: 'Transporter', type: 'text', searchable: true,
    aliases: ['transporter', 'transportname', 'transport', 'transportername', 'transporters', 'nameoftransporter', 'lorryname'],
  },
];

const quantity = (key: string, label: string, aliases: string[], options: Partial<ReportField> = {}): ReportField =>
  ({ key, label, type: 'number', scale: 3, aliases, ...options });

/** Monthly stock statements: one sheet per unit and month, brands as section headings, sizes under "S.N". */
const STATEMENT_FIELDS: ReportField[] = [
  { key: 's_no', label: 'S.No', type: 'integer', aliases: ['slno', 'serialno', 'srno'], lenient: true },
  { key: 'sheet_name', label: 'Statement', type: 'text', aliases: ['sheetname', 'sheet'], searchable: true, sheetDefault: 'sheet_name' },
  { key: 'statement_date', label: 'Statement Date', type: 'date', aliases: ['date', 'ason', 'asondate'], sheetDefault: 'sheet_date' },
  { key: 'brand', label: 'Brand', type: 'text', aliases: ['brandname'], searchable: true, fillDown: true },
  { key: 'size', label: 'Size', type: 'text', aliases: ['sn', 'packsize', 'bottlesize'], searchable: true, fillDown: true },
  {
    key: 'item_description', label: 'Item Description', type: 'text', required: true, searchable: true,
    aliases: ['item', 'itemname', 'description', 'material', 'materialname', 'particulars'],
  },
  { key: 'uom', label: 'UOM', type: 'text', aliases: ['unit', 'units', 'unitofmeasure'] },
  quantity('opening_balance', 'Opening Balance', ['ob', 'opbal', 'opening', 'openingstock', 'opstock']),
  quantity('receipts', 'Receipts', ['receipt', 'received', 'inward']),
  quantity('total_qty', 'Total', ['totalqty', 'totalquantity', 'totalstock']),
  quantity('production_cases', 'Production in cases', ['production', 'productioncases', 'productionincasses'], { lenient: true }),
  quantity('consumption', 'Consumption', ['consumed', 'usage']),
  quantity('b_transfer', 'B Transfer', ['btransfer', 'branchtransfer', 'transfer'], { lenient: true }),
  quantity('wastage', 'Wastage', ['wast', 'waste'], { lenient: true }),
  quantity('wastage_pct', 'Wastage %', ['wastpct', 'wastepct'], { scale: 4, lenient: true }),
  quantity('closing_stock', 'Closing Stock', ['closingstockason', 'closingbalance', 'closing', 'cb']),
  quantity('rate', 'Rate', ['unitrate', 'price'], { scale: 4, lenient: true }),
  quantity('stock_value', 'Stock Value', ['value', 'amount', 'totalvalue'], { scale: 2, lenient: true }),
  quantity('basic_rate', 'Basic', ['basicrate'], { scale: 4, lenient: true }),
  quantity('gst_rate', 'GST', ['gstrate'], { scale: 4, lenient: true }),
  quantity('freight_rate', 'Freight', ['freightrate'], { scale: 4, lenient: true }),
  quantity('gross_rate', 'G.Total', ['gtotal', 'grossrate', 'grandtotal'], { scale: 4, lenient: true }),
];

export const REPORTS: Record<ReportKey, ReportDefinition> = {
  conti: {
    key: 'conti',
    slug: 'conti',
    title: 'Raw & Packing Material Report (Conti)',
    table: 'finance_rpm_conti_records',
    fields: REGISTER_FIELDS,
    dateField: 'entry_date',
    valueField: 'value',
    partyField: 'party_name',
    brandField: 'brand',
    sheetField: null,
    qtyField: 'qty',
    rateField: 'rate',
    businessKey: ['entry_date', 'invoice_no', 'party_name', 'brand'],
    summaryPattern: SUMMARY,
    continuationFields: ['entry_date', 'invoice_no', 'party_name'],
    sectionHeadings: false,
    sheetDateFromTitle: false,
  },
  sspl: {
    key: 'sspl',
    slug: 'sspl',
    title: 'Raw & Packing Material Report (SSPL)',
    table: 'finance_rpm_sspl_records',
    fields: REGISTER_FIELDS,
    dateField: 'entry_date',
    valueField: 'value',
    partyField: 'party_name',
    brandField: 'brand',
    sheetField: null,
    qtyField: 'qty',
    rateField: 'rate',
    businessKey: ['entry_date', 'invoice_no', 'party_name', 'brand'],
    summaryPattern: SUMMARY,
    continuationFields: ['entry_date', 'invoice_no', 'party_name'],
    sectionHeadings: false,
    sheetDateFromTitle: false,
  },
  ap: {
    key: 'ap',
    slug: 'ap-stock-working',
    title: 'AP STOCK WORKING',
    table: 'finance_ap_stock_working_records',
    fields: STATEMENT_FIELDS,
    dateField: 'statement_date',
    valueField: 'stock_value',
    partyField: null,
    brandField: 'brand',
    sheetField: 'sheet_name',
    qtyField: 'closing_stock',
    rateField: 'rate',
    businessKey: ['sheet_name', 'brand', 'size', 'item_description'],
    optionalKeyFields: ['brand', 'size'],
    summaryPattern: SUMMARY,
    continuationFields: [],
    sectionHeadings: true,
    sheetDateFromTitle: true,
    keepBlankValueOnImport: true,
  },
};

export function reportBySlug(slug: string): ReportDefinition | null {
  return Object.values(REPORTS).find((report) => report.slug === slug) ?? null;
}

export function fieldOf(report: ReportDefinition, key: string) {
  return report.fields.find((field) => field.key === key);
}
