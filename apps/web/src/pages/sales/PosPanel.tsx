import { Minus, Plus, ScanBarcode, Search, ShoppingCart, Trash2, UserPlus, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input, Select, Textarea } from '@/components/ui/Field'
import { Badge, EmptyState, Skeleton } from '@/components/ui/Feedback'
import { Modal } from '@/components/ui/Modal'
import { ALL_BRANCHES, useBranch } from '@/context/BranchContext'
import { useToast } from '@/context/ToastContext'
import { useDebounce } from '@/hooks/useDebounce'
import { ApiError, errorMessage } from '@/lib/api'
import { cn, formatCurrency, formatNumber, todayIso } from '@/lib/format'
import { customerService } from '@/services/customer.service'
import { paymentMethods, salesService } from '@/services/sales.service'
import type { Customer } from '@/types/customers'
import type {
  BusinessSettings,
  ChequeInput,
  CreateSaleResult,
  DiscountType,
  ProductLookup,
  SaleDetail,
  SalePaymentMethod,
  SaleTotals,
} from '@/types/sales'
import { calculateSale, resolveDiscountAmount } from './calc'
import { printSaleReceipt } from './receipt'

/** Random v4-style id; `crypto.randomUUID` is unavailable outside secure contexts (e.g. a LAN IP). */
function newRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

interface CartLine {
  product: ProductLookup
  quantity: number
}

interface PosPanelProps {
  settings: BusinessSettings | null
  canCreate: boolean
  canCreateCustomer: boolean
}

export function PosPanel({ settings, canCreate, canCreateCustomer }: PosPanelProps) {
  const toast = useToast()
  const { selectedBranchId, branches, selectBranch } = useBranch()
  const [branchId, setBranchId] = useState('')
  const [cart, setCart] = useState<CartLine[]>([])
  const [query, setQuery] = useState('')
  const [barcode, setBarcode] = useState('')
  const [results, setResults] = useState<ProductLookup[]>([])
  const [searching, setSearching] = useState(false)
  const [discountType, setDiscountType] = useState<DiscountType>('none')
  const [discountValue, setDiscountValue] = useState(0)
  const [paymentMethod, setPaymentMethod] = useState<SalePaymentMethod>('cash')
  const [paymentReference, setPaymentReference] = useState('')
  const [amountTendered, setAmountTendered] = useState('')
  const [notes, setNotes] = useState('')
  const [cheque, setCheque] = useState<ChequeInput>({
    cheque_number: '',
    bank_name: '',
    cheque_date: todayIso(),
    party_name: '',
    account_last4: '',
    ifsc_code: '',
  })
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [advance, setAdvance] = useState<{ customerId: string; amount: number } | null>(null)
  const [customerQ, setCustomerQ] = useState('')
  const [customerHits, setCustomerHits] = useState<Customer[]>([])
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [quickName, setQuickName] = useState('')
  const [quickPhone, setQuickPhone] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [receipt, setReceipt] = useState<{ result: CreateSaleResult; detail: SaleDetail } | null>(null)
  const [serverTotals, setServerTotals] = useState<SaleTotals | null>(null)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const barcodeRef = useRef<HTMLInputElement>(null)
  // Guards against a double tap firing two submits before React re-renders the disabled button,
  // and identifies this cart so a retried submit can never bill twice.
  const submittingRef = useRef(false)
  const cartRequestId = useRef(newRequestId())
  const debouncedQ = useDebounce(query.trim(), 250)
  const debouncedCustomer = useDebounce(customerQ.trim(), 250)
  const maxDiscount = settings?.rules.max_discount_percent ?? 0

  useEffect(() => {
    if (selectedBranchId !== ALL_BRANCHES) setBranchId(selectedBranchId)
    else if (!branchId && branches.length === 1) setBranchId(branches[0].id)
  }, [selectedBranchId, branches, branchId])

  useEffect(() => {
    setCart([])
    setResults([])
    setCustomer(null)
    setServerTotals(null)
  }, [branchId])

  useEffect(() => {
    if (!branchId || !debouncedQ) {
      setResults([])
      return
    }
    let cancelled = false
    setSearching(true)
    void salesService
      .lookupProducts(branchId, debouncedQ)
      .then((rows) => {
        if (!cancelled) setResults(rows)
      })
      .catch((err) => {
        if (!cancelled) toast.error('Product search failed', errorMessage(err))
      })
      .finally(() => {
        if (!cancelled) setSearching(false)
      })
    return () => {
      cancelled = true
    }
  }, [branchId, debouncedQ, toast])

  useEffect(() => {
    if (!customer) return
    let cancelled = false
    void salesService
      .customerAdvance(customer.id)
      .then((row) => {
        if (!cancelled) setAdvance({ customerId: row.customer_id, amount: row.advance })
      })
      .catch(() => {
        if (!cancelled) setAdvance(null)
      })
    return () => {
      cancelled = true
    }
  }, [customer])

  useEffect(() => {
    if (!branchId || !debouncedCustomer) {
      setCustomerHits([])
      return
    }
    let cancelled = false
    void customerService
      .list({ branch_id: branchId, search: debouncedCustomer, pageSize: 10, status: 'active' })
      .then((page) => {
        if (!cancelled) setCustomerHits(page.data)
      })
      .catch(() => {
        if (!cancelled) setCustomerHits([])
      })
    return () => {
      cancelled = true
    }
  }, [branchId, debouncedCustomer])

  const productMap = useMemo(() => {
    const map = new Map<string, ProductLookup>()
    for (const line of cart) map.set(line.product.id, line.product)
    return map
  }, [cart])

  const discountResolved = useMemo(() => {
    const base = cart.length
      ? calculateSale(
          cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
          productMap,
          0,
        )
      : null
    const subtotal = base?.subtotal ?? 0
    return resolveDiscountAmount(discountType, discountValue, subtotal, maxDiscount)
  }, [cart, productMap, discountType, discountValue, maxDiscount])

  const localTotals = useMemo(() => {
    if (!cart.length) return null
    return calculateSale(
      cart.map((c) => ({ productId: c.product.id, quantity: c.quantity })),
      productMap,
      discountResolved.amount,
    )
  }, [cart, productMap, discountResolved.amount])

  useEffect(() => {
    if (!branchId || !cart.length || discountResolved.error) {
      setServerTotals(null)
      setQuoteError(null)
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void salesService
        .quote({
          branch_id: branchId,
          items: cart.map((c) => ({ product_id: c.product.id, quantity: c.quantity })),
          discount_type: discountType,
          discount_value: discountType === 'none' ? 0 : discountValue,
        })
        .then((totals) => {
          if (cancelled) return
          setServerTotals(totals)
          setQuoteError(null)
        })
        .catch((err) => {
          if (cancelled) return
          setServerTotals(null)
          // Business-rule problems (e.g. a price above MRP) are shown before the cashier tries to bill.
          setQuoteError(err instanceof ApiError && err.status === 409 ? errorMessage(err) : null)
        })
    }, 300)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [branchId, cart, discountType, discountValue, discountResolved.error])

  const totals = serverTotals ?? localTotals
  const customerOutstanding = customer?.outstanding ?? 0
  const customerAdvance = customer && advance?.customerId === customer.id ? advance.amount : 0
  // An advance the customer already paid is applied to a credit sale before any credit is used.
  const availableCredit = customer ? Math.max(customer.credit_limit - customerOutstanding, 0) + customerAdvance : 0
  const needsReference = paymentMethod === 'card' || paymentMethod === 'upi' || paymentMethod === 'bank_transfer'

  const addProduct = (product: ProductLookup, qty = 1) => {
    if (product.stock_quantity <= 0) {
      toast.warning('Out of stock', `${product.name} has no stock at this branch`)
      return
    }
    setCart((current) => {
      const existing = current.find((line) => line.product.id === product.id)
      if (existing) {
        const nextQty = existing.quantity + qty
        if (nextQty > product.stock_quantity) {
          toast.warning('Insufficient stock', `Only ${product.stock_quantity} available`)
          return current
        }
        return current.map((line) => (line.product.id === product.id ? { ...line, quantity: nextQty, product } : line))
      }
      if (qty > product.stock_quantity) {
        toast.warning('Insufficient stock', `Only ${product.stock_quantity} available`)
        return current
      }
      return [...current, { product, quantity: qty }]
    })
    setQuery('')
    setResults([])
  }

  const setQty = (productId: string, quantity: number) => {
    setCart((current) =>
      current
        .map((line) => {
          if (line.product.id !== productId) return line
          if (quantity > line.product.stock_quantity) {
            toast.warning('Insufficient stock', `Only ${line.product.stock_quantity} available`)
            return line
          }
          return { ...line, quantity: Math.max(0, quantity) }
        })
        .filter((line) => line.quantity > 0),
    )
  }

  const onBarcodeKey = async (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    const code = barcode.trim()
    if (!code || !branchId) return
    setBarcode('')
    try {
      const rows = await salesService.lookupProducts(branchId, code)
      const exact = rows.find((row) => row.barcode === code || row.sku.toUpperCase() === code.toUpperCase()) ?? rows[0]
      if (!exact) {
        toast.error('Not found', `No product matches barcode/SKU “${code}”`)
        return
      }
      addProduct(exact, 1)
      barcodeRef.current?.focus()
    } catch (err) {
      toast.error('Lookup failed', errorMessage(err))
    }
  }

  const resetSale = () => {
    cartRequestId.current = newRequestId()
    setCart([])
    setDiscountType('none')
    setDiscountValue(0)
    setPaymentMethod('cash')
    setPaymentReference('')
    setAmountTendered('')
    setNotes('')
    setCustomer(null)
    setCustomerQ('')
    setFieldErrors({})
    setServerTotals(null)
    setQuoteError(null)
    setCheque({
      cheque_number: '',
      bank_name: '',
      cheque_date: todayIso(),
      party_name: '',
      account_last4: '',
      ifsc_code: '',
    })
    barcodeRef.current?.focus()
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!canCreate) return
    const errors: Record<string, string> = {}
    if (!branchId) errors.branch_id = 'Select a branch'
    if (!cart.length) errors.items = 'Add at least one product'
    if (discountResolved.error) errors.discount_value = discountResolved.error
    if (needsReference && !paymentReference.trim()) errors.payment_reference = 'Required for card, UPI and bank transfers'
    if (paymentMethod === 'credit' && !customer) errors.customer_id = 'Required for credit sales'
    if (paymentMethod === 'credit' && customer && totals && totals.total > availableCredit) {
      errors.customer_id = `Available credit is ${formatCurrency(availableCredit)}`
    }
    if (paymentMethod === 'cheque') {
      if (!/^[0-9]{6,12}$/.test(cheque.cheque_number.trim())) errors.cheque_number = 'Cheque numbers have 6-12 digits'
      if (cheque.bank_name.trim().length < 2) errors.bank_name = 'Bank name is required'
      if (!cheque.cheque_date) errors.cheque_date = 'Enter the cheque date'
    }
    if (paymentMethod === 'cash' && amountTendered !== '' && totals && Number(amountTendered) < totals.total) {
      errors.amount_tendered = 'Less than the amount due'
    }
    setFieldErrors(errors)
    if (Object.keys(errors).length || submittingRef.current) return

    submittingRef.current = true
    setSubmitting(true)
    try {
      const result = await salesService.create({
        branch_id: branchId,
        customer_id: customer?.id ?? null,
        items: cart.map((line) => ({ product_id: line.product.id, quantity: line.quantity })),
        discount_type: discountType,
        discount_value: discountType === 'none' ? 0 : discountValue,
        payment_method: paymentMethod,
        payment_reference: paymentReference.trim() || null,
        amount_tendered: paymentMethod === 'cash' && amountTendered !== '' ? Number(amountTendered) : undefined,
        cheque:
          paymentMethod === 'cheque'
            ? {
                cheque_number: cheque.cheque_number.trim(),
                bank_name: cheque.bank_name.trim(),
                cheque_date: cheque.cheque_date,
                party_name: cheque.party_name?.trim() || customer?.full_name || null,
                account_last4: cheque.account_last4?.trim() || null,
                ifsc_code: cheque.ifsc_code?.trim().toUpperCase() || null,
              }
            : null,
        notes: notes.trim() || null,
        client_request_id: cartRequestId.current,
      })
      const detail = await salesService.get(result.id)
      setReceipt({ result, detail })
      if (result.replayed) toast.info('Sale already recorded', `${result.invoice_number} was saved on the first attempt`)
      else toast.success('Sale recorded', result.invoice_number)
      resetSale()
    } catch (err) {
      if (err instanceof ApiError && err.fields) setFieldErrors(err.fields)
      toast.error('Could not complete sale', errorMessage(err))
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const createQuickCustomer = async (event: FormEvent) => {
    event.preventDefault()
    if (!branchId || quickName.trim().length < 2) return
    try {
      const created = await customerService.create({
        branch_id: branchId,
        full_name: quickName.trim(),
        phone: quickPhone.trim() || null,
        status: 'active',
      })
      setCustomer(created)
      setQuickAddOpen(false)
      setQuickName('')
      setQuickPhone('')
      toast.success('Customer added', created.full_name)
    } catch (err) {
      toast.error('Could not add customer', errorMessage(err))
    }
  }

  if (!canCreate) {
    return (
      <Card>
        <EmptyState icon={<ShoppingCart />} title="No permission to create sales" description="Ask an administrator for the sales.create permission." />
      </Card>
    )
  }

  if (!branchId) {
    return (
      <Card className="p-6">
        <h3 className="text-base font-semibold text-zinc-900 dark:text-white">Select a branch for this sale</h3>
        <p className="mt-1 text-sm text-zinc-500">POS requires a specific branch. The header is set to all branches.</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {branches.map((branch) => (
            <button
              key={branch.id}
              type="button"
              onClick={() => {
                setBranchId(branch.id)
                selectBranch(branch.id)
              }}
              className="surface rounded-xl px-4 py-3 text-left transition hover:ring-2 hover:ring-wine-500"
            >
              <p className="font-medium text-zinc-900 dark:text-white">{branch.name}</p>
              <p className="text-xs text-zinc-500">{branch.code}</p>
            </button>
          ))}
        </div>
      </Card>
    )
  }

  return (
    <>
      <form onSubmit={submit} className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          <Card className="space-y-3 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <Select
                label="Branch"
                value={branchId}
                onChange={(e) => {
                  setBranchId(e.target.value)
                  selectBranch(e.target.value)
                }}
                error={fieldErrors.branch_id}
                wrapperClassName="sm:w-64"
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
              <Input
                ref={barcodeRef}
                label="Barcode scanner"
                icon={<ScanBarcode />}
                placeholder="Scan or type barcode + Enter"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                onKeyDown={onBarcodeKey}
                wrapperClassName="flex-1"
                autoComplete="off"
              />
            </div>
            <div className="relative">
              <Input
                icon={<Search />}
                label="Search products"
                placeholder="Name, brand or SKU"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                trailing={searching ? <span className="pr-2 text-xs text-zinc-400">…</span> : undefined}
              />
              {results.length > 0 && (
                <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-zinc-200 bg-white shadow-xl dark:border-white/10 dark:bg-zinc-900">
                  {results.map((product) => (
                    <li key={product.id}>
                      <button
                        type="button"
                        onClick={() => addProduct(product)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-zinc-50 dark:hover:bg-white/5"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-zinc-900 dark:text-white">{product.name}</span>
                          <span className="text-xs text-zinc-500">
                            {product.sku}
                            {product.volume_ml ? ` · ${product.volume_ml}ml` : ''} · stock {product.stock_quantity}
                          </span>
                        </span>
                        <span className="shrink-0 font-semibold">{formatCurrency(product.selling_price)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {fieldErrors.items && <p className="text-xs font-medium text-red-600">{fieldErrors.items}</p>}
          </Card>

          <Card className="overflow-hidden">
            {!cart.length ? (
              <EmptyState icon={<ScanBarcode />} title="Cart is empty" description="Search or scan a product to start the sale." />
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-white/5">
                {cart.map((line) => {
                  const low = line.quantity >= line.product.stock_quantity
                  return (
                    <li key={line.product.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-900 dark:text-white">{line.product.name}</p>
                        <p className="text-xs text-zinc-500">
                          {line.product.sku} · {formatCurrency(line.product.selling_price)}
                          {line.product.tax_inclusive ? ' incl. tax' : ` + ${line.product.tax_rate}% tax`}
                          {' · '}stock {line.product.stock_quantity}
                        </p>
                        {low && <Badge tone="warning" className="mt-1">Near stock limit</Badge>}
                      </div>
                      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
                        <button type="button" className="rounded-lg border border-zinc-200 p-2 dark:border-white/10" aria-label="Decrease quantity" onClick={() => setQty(line.product.id, line.quantity - 1)}>
                          <Minus className="size-4" />
                        </button>
                        <QuantityInput
                          value={line.quantity}
                          max={line.product.stock_quantity}
                          label={`Quantity for ${line.product.name}`}
                          onChange={(quantity) => setQty(line.product.id, quantity)}
                        />
                        <button type="button" className="rounded-lg border border-zinc-200 p-2 dark:border-white/10" aria-label="Increase quantity" onClick={() => setQty(line.product.id, line.quantity + 1)}>
                          <Plus className="size-4" />
                        </button>
                        <p className="min-w-0 flex-1 text-right text-sm font-semibold sm:flex-none sm:w-24">
                          {formatCurrency((totals?.lines.find((l) => l.productId === line.product.id)?.lineTotal) ?? line.product.selling_price * line.quantity)}
                        </p>
                        <button type="button" className="rounded-lg p-2 text-zinc-400 hover:text-red-600" aria-label="Remove line" onClick={() => setQty(line.product.id, 0)}>
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Customer</h3>
              {canCreateCustomer && (
                <Button type="button" size="sm" variant="ghost" icon={<UserPlus className="size-4" />} onClick={() => setQuickAddOpen(true)}>
                  Quick add
                </Button>
              )}
            </div>
            {customer ? (
              <div className="flex items-start justify-between gap-2 rounded-xl bg-zinc-50 px-3 py-2 dark:bg-white/5">
                <div>
                  <p className="font-medium text-zinc-900 dark:text-white">{customer.full_name}</p>
                  <p className="text-xs text-zinc-500">{customer.phone ?? 'No phone'}{customer.credit_limit > 0 ? ` · credit ${formatCurrency(customer.credit_limit)}` : ''}</p>
                  {(customerOutstanding > 0 || customer.credit_limit > 0) && (
                    <p className="text-xs text-zinc-500">
                      Outstanding {formatCurrency(customerOutstanding)}
                      {customer.credit_limit > 0 ? ` · available ${formatCurrency(availableCredit)}` : ''}
                    </p>
                  )}
                  {customerAdvance > 0 && (
                    <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      Advance available: {formatCurrency(customerAdvance)}
                      {paymentMethod === 'credit' ? ' · applied to this credit sale' : ' · used on credit sales'}
                    </p>
                  )}
                </div>
                <button type="button" aria-label="Clear customer" onClick={() => setCustomer(null)} className="rounded-lg p-1 text-zinc-400 hover:text-zinc-700">
                  <X className="size-4" />
                </button>
              </div>
            ) : (
              <div className="relative">
                <Input
                  placeholder="Search customer by name or phone"
                  value={customerQ}
                  onChange={(e) => setCustomerQ(e.target.value)}
                  error={fieldErrors.customer_id}
                />
                {customerHits.length > 0 && (
                  <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-white/10 dark:bg-zinc-900">
                    {customerHits.map((hit) => (
                      <li key={hit.id}>
                        <button
                          type="button"
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-zinc-50 dark:hover:bg-white/5"
                          onClick={() => {
                            setCustomer(hit)
                            setCustomerQ('')
                            setCustomerHits([])
                          }}
                        >
                          <span className="font-medium">{hit.full_name}</span>
                          <span className="block text-xs text-zinc-500">{hit.phone ?? 'No phone'}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Card>

          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Discount</h3>
            {maxDiscount <= 0 ? (
              <p className="text-xs text-zinc-500">Discounts are disabled in business rules.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Select label="Type" value={discountType} onChange={(e) => setDiscountType(e.target.value as DiscountType)}>
                  <option value="none">None</option>
                  <option value="percent">Percent</option>
                  <option value="amount">Amount</option>
                </Select>
                <Input
                  label={discountType === 'percent' ? `Value (max ${maxDiscount}%)` : 'Value'}
                  type="number"
                  min={0}
                  step="0.01"
                  disabled={discountType === 'none'}
                  value={discountType === 'none' ? 0 : discountValue}
                  onChange={(e) => setDiscountValue(Number(e.target.value) || 0)}
                  error={fieldErrors.discount_value ?? discountResolved.error ?? undefined}
                />
              </div>
            )}
          </Card>

          <Card className="space-y-3 p-4">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Payment</h3>
            <Select label="Method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as SalePaymentMethod)}>
              {paymentMethods.map((method) => (
                <option key={method.value} value={method.value}>
                  {method.label}
                </option>
              ))}
            </Select>
            {needsReference && (
              <Input
                label="Reference"
                required
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                error={fieldErrors.payment_reference}
                placeholder="UTR / approval code"
              />
            )}
            {paymentMethod === 'cash' && (
              <Input
                label="Amount tendered"
                type="number"
                min={0}
                step="0.01"
                value={amountTendered}
                onChange={(e) => setAmountTendered(e.target.value)}
                error={fieldErrors.amount_tendered}
                hint={totals && amountTendered !== '' && Number(amountTendered) >= totals.total ? `Change: ${formatCurrency(Number(amountTendered) - totals.total)}` : undefined}
              />
            )}
            {paymentMethod === 'cheque' && (
              <div className="grid gap-2 sm:grid-cols-2">
                <Input label="Cheque number" kind="number" inputMode="numeric" maxLength={12} value={cheque.cheque_number} onChange={(e) => setCheque((c) => ({ ...c, cheque_number: e.target.value }))} error={fieldErrors.cheque_number} required />
                <Input label="Bank name" value={cheque.bank_name} onChange={(e) => setCheque((c) => ({ ...c, bank_name: e.target.value }))} error={fieldErrors.bank_name} required />
                <Input label="Cheque date" type="date" value={cheque.cheque_date} onChange={(e) => setCheque((c) => ({ ...c, cheque_date: e.target.value }))} error={fieldErrors.cheque_date} required />
                <Input label="Party name" value={cheque.party_name ?? ''} onChange={(e) => setCheque((c) => ({ ...c, party_name: e.target.value }))} />
                <Input label="Account last 4" kind="number" inputMode="numeric" value={cheque.account_last4 ?? ''} onChange={(e) => setCheque((c) => ({ ...c, account_last4: e.target.value }))} maxLength={4} />
                <Input label="IFSC" value={cheque.ifsc_code ?? ''} onChange={(e) => setCheque((c) => ({ ...c, ifsc_code: e.target.value.toUpperCase() }))} />
              </div>
            )}
            {paymentMethod === 'credit' && (
              <p className="text-xs text-zinc-500">Sale stays unpaid until a payment is recorded. Customer must have a credit limit.</p>
            )}
            {paymentMethod === 'cheque' && (
              <p className="text-xs text-zinc-500">Cheque sales stay unpaid until the cheque is cleared in Cheques.</p>
            )}
            <Textarea label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </Card>

          <Card className="space-y-2 p-4">
            {!totals ? (
              <Skeleton className="h-24 w-full" />
            ) : (
              <>
                <Row label="Subtotal" value={formatCurrency(totals.subtotal)} />
                {totals.discount > 0 && <Row label="Discount" value={`-${formatCurrency(totals.discount)}`} />}
                <Row label="Tax" value={formatCurrency(totals.tax)} />
                <Row label="Total" value={formatCurrency(totals.total)} bold />
                <p className="text-[11px] text-zinc-500">{serverTotals ? 'Confirmed totals' : 'Estimated totals'} · {formatNumber(cart.reduce((n, l) => n + l.quantity, 0))} items</p>
              </>
            )}
            {quoteError && <p role="alert" className="text-xs font-medium text-red-600">{quoteError}</p>}
            <Button type="submit" className="mt-2 w-full" loading={submitting} disabled={!cart.length || !!discountResolved.error || !!quoteError}>
              Complete sale
            </Button>
          </Card>
        </div>
      </form>

      <Modal open={quickAddOpen} onClose={() => setQuickAddOpen(false)} title="Quick add customer" size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setQuickAddOpen(false)}>Cancel</Button>
            <Button form="quick-customer" type="submit">Save</Button>
          </div>
        }
      >
        <form id="quick-customer" onSubmit={createQuickCustomer} className="space-y-3">
          <Input label="Full name" required value={quickName} onChange={(e) => setQuickName(e.target.value)} />
          <Input label="Phone" value={quickPhone} onChange={(e) => setQuickPhone(e.target.value)} />
        </form>
      </Modal>

      <Modal
        open={!!receipt}
        onClose={() => setReceipt(null)}
        title={receipt ? `Sale ${receipt.result.invoice_number}` : 'Sale'}
        description={receipt ? `Total ${formatCurrency(receipt.result.total)}` : undefined}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => {
                if (receipt) printSaleReceipt(receipt.detail, settings?.rules.receipt_footer)
              }}
            >
              Print receipt
            </Button>
            <Button
              onClick={() => {
                setReceipt(null)
                resetSale()
              }}
            >
              New sale
            </Button>
          </div>
        }
      >
        {receipt && (
          <div className="space-y-2 text-sm">
            <p>Invoice <strong>{receipt.result.invoice_number}</strong> recorded successfully.</p>
            {receipt.result.receipt_number && <p className="text-zinc-500">Receipt {receipt.result.receipt_number}</p>}
            <ul className="rounded-xl bg-zinc-50 p-3 dark:bg-white/5">
              {receipt.result.lines.map((line) => (
                <li key={line.productId} className="flex justify-between gap-2 py-1">
                  <span>{line.name} × {line.quantity}</span>
                  <span>{formatCurrency(line.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <div className={cn('flex justify-between font-semibold')}>
              <span>Total</span>
              <span>{formatCurrency(receipt.result.total)}</span>
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}

/**
 * Cart quantity field. Keeps the typed text locally so the cashier can clear it and type a new number;
 * the cart only changes on a valid whole number (≥ 1). Removing a line is done with the bin button.
 */
function QuantityInput({ value, max, label, onChange }: { value: number; max: number; label: string; onChange: (quantity: number) => void }) {
  const [text, setText] = useState(String(value))
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    // The cart changed this line (+/- buttons): show the new quantity.
    setShown(value)
    setText(String(value))
  }
  return (
    <Input
      type="number"
      min={1}
      max={max}
      inputMode="numeric"
      value={text}
      onChange={(e) => {
        setText(e.target.value)
        const typed = Number.parseInt(e.target.value, 10)
        if (Number.isFinite(typed) && typed >= 1) onChange(typed)
      }}
      onBlur={() => setText(String(value))}
      className="w-14 text-center sm:w-16"
      aria-label={label}
    />
  )
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={cn('flex items-center justify-between text-sm', bold && 'text-base font-bold text-zinc-900 dark:text-white')}>
      <span className="text-zinc-500">{label}</span>
      <span>{value}</span>
    </div>
  )
}
