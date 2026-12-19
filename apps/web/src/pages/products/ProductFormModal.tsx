import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/Button'
import { Checkbox, Input, Select, Switch, Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'
import { useSession } from '@/context/AuthContext'
import { useAsync } from '@/hooks/useAsync'
import { useCanSeeCost } from '@/hooks/useCanSeeCost'
import { ApiError, errorMessage } from '@/lib/api'
import {
  BOTTLE_SIZES_ML,
  formatBottleSize,
  isProductBrand,
  PRODUCT_BRANDS,
  productDisplayName,
  productSkuFor,
} from '@/lib/productCatalog'
import { catalogService } from '@/services/catalog.service'
import type { Product, ProductDetail, ProductInput, ProductType } from '@/types/catalog'
import { PRODUCT_TYPES } from '@/types/catalog'

const emptyForm = (): ProductInput => ({
  name: '',
  brand: '',
  category_id: '',
  product_type: 'spirits',
  description: '',
  volume_ml: null,
  barcode: '',
  sku: '',
  cost_price: 0,
  selling_price: 0,
  mrp: null,
  tax_rate: 18,
  tax_inclusive: true,
  hsn_code: '',
  alcohol_percentage: null,
  country_of_origin: '',
  vintage_year: null,
  unit: 'bottle',
  is_active: true,
  parent_id: '',
  branch_ids: [],
  reorder_level: 0,
  opening_stock: 0,
})

function toForm(product: Product | ProductDetail | null): ProductInput {
  if (!product) return emptyForm()
  return {
    name: product.name,
    brand: product.brand ?? '',
    category_id: product.category_id ?? '',
    product_type: product.product_type,
    description: product.description ?? '',
    volume_ml: product.volume_ml,
    barcode: product.barcode ?? '',
    sku: product.sku,
    cost_price: product.cost_price ?? 0,
    selling_price: product.selling_price,
    mrp: product.mrp,
    tax_rate: product.tax_rate,
    tax_inclusive: product.tax_inclusive,
    hsn_code: product.hsn_code ?? '',
    alcohol_percentage: product.alcohol_percentage,
    country_of_origin: product.country_of_origin ?? '',
    vintage_year: product.vintage_year,
    unit: product.unit,
    is_active: product.is_active,
    parent_id: product.parent_id ?? '',
  }
}

function numOrNull(value: string) {
  if (value.trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

interface Props {
  open: boolean
  product: Product | ProductDetail | null
  defaultParentId?: string | null
  onClose: () => void
  onSaved: (product: ProductDetail, pendingImage?: File | null) => void
}

export function ProductFormModal({ open, product, defaultParentId, onClose, onSaved }: Props) {
  const session = useSession()
  const seeCost = useCanSeeCost()
  const [form, setForm] = useState<ProductInput>(emptyForm)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [pendingImage, setPendingImage] = useState<File | null>(null)
  const [autoName, setAutoName] = useState(true)
  const [autoSku, setAutoSku] = useState(true)
  const [customBrand, setCustomBrand] = useState(false)

  const categories = useAsync(() => catalogService.categoryOptions(), [], open)
  const parents = useAsync(
    () => catalogService.listProducts({ parents_only: 'true', pageSize: 200, status: 'active' }),
    [],
    open && !product,
  )

  useEffect(() => {
    if (!open) return
    const next = toForm(product)
    if (!product && defaultParentId) next.parent_id = defaultParentId
    if (!product && !session.isCompanyWide) {
      next.branch_ids = session.branches.filter((b) => b.status === 'active').map((b) => b.id)
    }
    setForm(next)
    setErrors({})
    setFormError(null)
    setPendingImage(null)
    setAutoName(!product)
    setAutoSku(!product)
    setCustomBrand(!!product?.brand && !isProductBrand(product.brand))
  }, [open, product, defaultParentId, session.isCompanyWide, session.branches])

  useEffect(() => {
    if (!open || product) return
    const brand = form.brand?.trim()
    const volume = form.volume_ml
    if (!brand || volume == null) return
    setForm((current) => ({
      ...current,
      name: autoName ? productDisplayName(brand, volume) : current.name,
      sku: autoSku ? productSkuFor(brand, volume) : current.sku,
      product_type: isProductBrand(brand) ? 'spirits' : current.product_type,
    }))
  }, [open, product, form.brand, form.volume_ml, autoName, autoSku])

  const set = <K extends keyof ProductInput>(key: K, value: ProductInput[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const parentOptions = useMemo(
    () => (parents.data?.data ?? []).filter((p) => p.id !== product?.id),
    [parents.data, product?.id],
  )

  const brandSelectValue = customBrand ? '__other__' : form.brand && isProductBrand(form.brand) ? form.brand : form.brand ? '__other__' : ''

  const toggleBranch = (id: string) => {
    setForm((current) => {
      const ids = new Set(current.branch_ids ?? [])
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
      return { ...current, branch_ids: [...ids] }
    })
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setFormError(null)
    setErrors({})
    const payload: ProductInput = {
      ...form,
      sku: form.sku.trim().toUpperCase(),
      brand: form.brand?.toString().trim() || null,
      barcode: form.barcode?.toString().trim() || null,
      description: form.description?.toString().trim() || null,
      hsn_code: form.hsn_code?.toString().trim() || null,
      country_of_origin: form.country_of_origin?.toString().trim() || null,
      category_id: form.category_id || null,
      parent_id: form.parent_id || null,
      opening_stock: Number(form.opening_stock) || 0,
      reorder_level: Number(form.reorder_level) || 0,
    }
    try {
      let saved: ProductDetail
      if (product) {
        const { branch_ids: _b, reorder_level: _r, parent_id: _p, opening_stock: _o, ...updateBody } = payload
        saved = await catalogService.updateProduct(product.id, updateBody)
      } else {
        saved = await catalogService.createProduct(payload)
      }
      onSaved(saved, product ? null : pendingImage)
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setErrors(error.fields)
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      locked={saving}
      size="xl"
      title={product ? `Edit ${product.name}` : 'Add product'}
      description={
        product
          ? `SKU ${product.sku}`
          : 'Choose a brand and bottle size, then set pricing, opening stock and minimum stock level.'
      }
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="product-form" loading={saving}>
            {product ? 'Save changes' : 'Create product'}
          </Button>
        </>
      }
    >
      <form id="product-form" onSubmit={submit} noValidate className="space-y-8">
        {formError && (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
            {formError}
          </div>
        )}

        <section className="space-y-4">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Brand & bottle size</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Brand name"
              required
              value={brandSelectValue}
              onChange={(e) => {
                const value = e.target.value
                if (value === '__other__') {
                  setCustomBrand(true)
                  set('brand', '')
                } else {
                  setCustomBrand(false)
                  set('brand', value)
                }
              }}
              error={errors.brand}
            >
              <option value="">Select brand</option>
              {PRODUCT_BRANDS.map((brand) => (
                <option key={brand} value={brand}>
                  {brand}
                </option>
              ))}
              <option value="__other__">Other brand…</option>
            </Select>
            <Select
              label="Bottle size"
              required={isProductBrand(form.brand)}
              value={form.volume_ml ?? ''}
              onChange={(e) => set('volume_ml', numOrNull(e.target.value))}
              error={errors.volume_ml}
            >
              <option value="">Select size</option>
              {BOTTLE_SIZES_ML.map((size) => (
                <option key={size} value={size}>
                  {formatBottleSize(size)}
                </option>
              ))}
            </Select>
            {customBrand && (
              <Input
                label="Custom brand"
                required
                value={form.brand ?? ''}
                onChange={(e) => set('brand', e.target.value)}
                error={errors.brand}
                wrapperClassName="sm:col-span-2"
              />
            )}
            <Input
              label="Product name"
              required
              value={form.name}
              onChange={(e) => {
                setAutoName(false)
                set('name', e.target.value)
              }}
              error={errors.name}
              hint={!product && autoName ? 'Auto-filled from brand and size' : undefined}
            />
            <Input
              label="Product code / SKU"
              required
              value={form.sku}
              onChange={(e) => {
                setAutoSku(false)
                set('sku', e.target.value.toUpperCase())
              }}
              error={errors.sku}
              placeholder="e.g. HBSW-750"
              disabled={!!product}
              hint={!product && autoSku ? 'Auto-filled from brand and size' : undefined}
            />
            <Input label="Barcode" value={form.barcode ?? ''} onChange={(e) => set('barcode', e.target.value)} error={errors.barcode} />
            <Select label="Category" value={form.category_id ?? ''} onChange={(e) => set('category_id', e.target.value)} error={errors.category_id}>
              <option value="">Uncategorised</option>
              {(categories.data ?? []).map((c) => (
                <option key={c.id} value={c.id} disabled={!c.is_active}>
                  {c.name}
                  {!c.is_active ? ' (inactive)' : ''}
                </option>
              ))}
            </Select>
            <Select
              label="Product type"
              value={form.product_type}
              onChange={(e) => set('product_type', e.target.value as ProductType)}
              error={errors.product_type}
            >
              {PRODUCT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type.replace(/_/g, ' ')}
                </option>
              ))}
            </Select>
            {!product && (
              <Select
                label="Parent product (variant)"
                value={form.parent_id ?? ''}
                onChange={(e) => set('parent_id', e.target.value)}
                error={errors.parent_id}
                hint="Leave blank unless this is a size variant of an existing family."
                wrapperClassName="sm:col-span-2"
              >
                <option value="">None — new product family</option>
                {parentOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku})
                  </option>
                ))}
              </Select>
            )}
          </div>
        </section>

        <section className="space-y-4">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Details</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Alcohol %"
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={form.alcohol_percentage ?? ''}
              onChange={(e) => set('alcohol_percentage', numOrNull(e.target.value))}
              error={errors.alcohol_percentage}
            />
            <Input label="Unit" value={form.unit} onChange={(e) => set('unit', e.target.value)} error={errors.unit} />
            <Input
              label="Country of origin"
              value={form.country_of_origin ?? ''}
              onChange={(e) => set('country_of_origin', e.target.value)}
              error={errors.country_of_origin}
            />
            <Input
              label="Vintage year"
              type="number"
              min={1800}
              max={2200}
              value={form.vintage_year ?? ''}
              onChange={(e) => set('vintage_year', numOrNull(e.target.value))}
              error={errors.vintage_year}
            />
            <Input label="HSN code" value={form.hsn_code ?? ''} onChange={(e) => set('hsn_code', e.target.value)} error={errors.hsn_code} />
          </div>
          <Textarea
            label="Description"
            value={form.description ?? ''}
            onChange={(e) => set('description', e.target.value)}
            error={errors.description}
            rows={3}
          />
        </section>

        <section className="space-y-4">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Pricing</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {seeCost && (
              <Input
                label="Purchase price"
                type="number"
                min={0}
                step="0.01"
                required
                value={form.cost_price}
                onChange={(e) => set('cost_price', Number(e.target.value) || 0)}
                error={errors.cost_price}
              />
            )}
            <Input
              label="Selling price"
              type="number"
              min={0}
              step="0.01"
              required
              value={form.selling_price}
              onChange={(e) => set('selling_price', Number(e.target.value) || 0)}
              error={errors.selling_price}
            />
            <Input
              label="MRP"
              type="number"
              min={0}
              step="0.01"
              value={form.mrp ?? ''}
              onChange={(e) => set('mrp', numOrNull(e.target.value))}
              error={errors.mrp}
            />
            <Input
              label="Tax rate %"
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={form.tax_rate}
              onChange={(e) => set('tax_rate', Number(e.target.value) || 0)}
              error={errors.tax_rate}
            />
            <div className="flex items-end pb-1">
              <Switch label="Tax inclusive" checked={form.tax_inclusive} onChange={(checked) => set('tax_inclusive', checked)} />
            </div>
            <div className="flex items-end pb-1">
              <Switch label="Active" checked={form.is_active} onChange={(checked) => set('is_active', checked)} />
            </div>
          </div>
        </section>

        {!product && (
          <section className="space-y-4">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Opening stock</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="Opening stock"
                type="number"
                min={0}
                value={form.opening_stock ?? 0}
                onChange={(e) => set('opening_stock', Number(e.target.value) || 0)}
                error={errors.opening_stock}
                hint="Applied to each selected branch as an opening movement."
              />
              <Input
                label="Minimum stock level"
                type="number"
                min={0}
                value={form.reorder_level ?? 0}
                onChange={(e) => set('reorder_level', Number(e.target.value) || 0)}
                error={errors.reorder_level}
                hint="Used for Low Stock alerts."
              />
            </div>
            {errors.branch_ids && <p className="text-xs font-medium text-red-600">{errors.branch_ids}</p>}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {session.branches.map((branch) => (
                <Checkbox
                  key={branch.id}
                  label={`${branch.name} (${branch.code})`}
                  checked={(form.branch_ids ?? []).includes(branch.id)}
                  onChange={(checked) => {
                    const has = (form.branch_ids ?? []).includes(branch.id)
                    if (checked !== has) toggleBranch(branch.id)
                  }}
                />
              ))}
            </div>
            {!session.isCompanyWide && (
              <p className="text-xs text-zinc-500">Select at least one of your branches to stock this product.</p>
            )}
          </section>
        )}

        {!product && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Product image</h3>
            <p className="text-xs text-zinc-500">Optional. Uploaded after the product is created.</p>
            <Input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={(e) => setPendingImage(e.target.files?.[0] ?? null)}
            />
            {pendingImage && <p className="text-xs text-zinc-600">{pendingImage.name}</p>}
          </section>
        )}
      </form>
    </Modal>
  )
}
