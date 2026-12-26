import type { FieldType, StockWorkingSlug } from '@/types/stock-working'

/** Mirrors the server definitions in apps/api/src/modules/finance/stock-working/stock-working.reports.ts. */
export interface GridColumn {
  key: string
  label: string
  type: FieldType
  required?: boolean
  /** Decimal places shown and kept. */
  scale?: number
  /** Column width in pixels. */
  width: number
  /** Filled from the sheet name / statement date on import; never mandatory. */
  fromSheet?: boolean
}

export interface ReportConfig {
  slug: StockWorkingSlug
  title: string
  description: string
  columns: GridColumn[]
  dateField: string
  valueField: string
  partyField: string | null
  brandField: string | null
  sheetField: string | null
  qtyField: string | null
  rateField: string | null
}

const REGISTER_COLUMNS: GridColumn[] = [
  { key: 's_no', label: 'S.No', type: 'integer', width: 80 },
  { key: 'entry_date', label: 'DATE', type: 'date', required: true, width: 108 },
  { key: 'invoice_no', label: 'inv.no', type: 'text', width: 96 },
  { key: 'party_name', label: 'PARTY NAME', type: 'text', required: true, width: 160 },
  { key: 'brand', label: 'Brand', type: 'text', width: 140 },
  { key: 'qty', label: 'Qty', type: 'number', scale: 3, width: 88 },
  { key: 'rate', label: 'Rate', type: 'number', scale: 4, width: 88 },
  { key: 'value', label: 'Value', type: 'number', scale: 2, width: 112 },
  { key: 'transporter', label: 'Transporter', type: 'text', width: 140 },
]

const amount = (key: string, label: string, width: number, scale = 3): GridColumn => ({ key, label, type: 'number', scale, width })

const STATEMENT_COLUMNS: GridColumn[] = [
  { key: 's_no', label: 'S.No', type: 'integer', width: 80 },
  { key: 'sheet_name', label: 'Statement', type: 'text', width: 130, fromSheet: true },
  { key: 'statement_date', label: 'Statement Date', type: 'date', width: 140, fromSheet: true },
  { key: 'brand', label: 'Brand', type: 'text', width: 180 },
  { key: 'size', label: 'Size', type: 'text', width: 84 },
  { key: 'item_description', label: 'Item Description', type: 'text', required: true, width: 250 },
  { key: 'uom', label: 'UOM', type: 'text', width: 76 },
  amount('opening_balance', 'Opening Balance', 146),
  amount('receipts', 'Receipts', 116),
  amount('total_qty', 'Total', 126),
  amount('production_cases', 'Production in cases', 164),
  amount('consumption', 'Consumption', 126),
  amount('b_transfer', 'B Transfer', 112),
  amount('wastage', 'Wastage', 102),
  amount('wastage_pct', 'Wastage %', 110, 4),
  amount('closing_stock', 'Closing Stock', 130),
  amount('rate', 'Rate', 90, 4),
  amount('stock_value', 'Stock Value', 150, 2),
  amount('basic_rate', 'Basic', 90, 4),
  amount('gst_rate', 'GST', 90, 4),
  amount('freight_rate', 'Freight', 90, 4),
  amount('gross_rate', 'G.Total', 96, 4),
]

export const STOCK_WORKING_REPORTS: Record<StockWorkingSlug, ReportConfig> = {
  conti: {
    slug: 'conti',
    title: 'Raw & Packing Material Report (Conti)',
    description: 'Raw and packing material receipts for Conti — upload the register from Excel or enter rows directly.',
    columns: REGISTER_COLUMNS,
    dateField: 'entry_date',
    valueField: 'value',
    partyField: 'party_name',
    brandField: 'brand',
    sheetField: null,
    qtyField: 'qty',
    rateField: 'rate',
  },
  sspl: {
    slug: 'sspl',
    title: 'Raw & Packing Material Report (SSPL)',
    description: 'Raw and packing material receipts for SSPL — upload the register from Excel or enter rows directly.',
    columns: REGISTER_COLUMNS,
    dateField: 'entry_date',
    valueField: 'value',
    partyField: 'party_name',
    brandField: 'brand',
    sheetField: null,
    qtyField: 'qty',
    rateField: 'rate',
  },
  'ap-stock-working': {
    slug: 'ap-stock-working',
    title: 'AP STOCK WORKING',
    description: 'Monthly stock statements per unit — upload the stock working workbook or enter rows directly.',
    columns: STATEMENT_COLUMNS,
    dateField: 'statement_date',
    valueField: 'stock_value',
    partyField: null,
    brandField: 'brand',
    sheetField: 'sheet_name',
    qtyField: 'closing_stock',
    rateField: 'rate',
  },
}
