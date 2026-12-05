import { FolderTree, MoreVertical, Pencil, Plus, Power, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { SearchInput } from '@/components/data/Filters'
import { Button } from '@/components/ui/Button'
import { Card, PageHeader } from '@/components/ui/Card'
import { Input, Select, Switch, Textarea } from '@/components/ui/Field'
import { Badge, EmptyState, ErrorState, Skeleton, statusTone } from '@/components/ui/Feedback'
import { Dropdown, MenuItem } from '@/components/ui/Misc'
import { Modal } from '@/components/ui/Modal'
import { useAuth } from '@/context/AuthContext'
import { useConfirm } from '@/context/ConfirmContext'
import { useToast } from '@/context/ToastContext'
import { useAsync } from '@/hooks/useAsync'
import { useDebounce } from '@/hooks/useDebounce'
import { ApiError, errorMessage } from '@/lib/api'
import { cn, formatNumber } from '@/lib/format'
import { catalogService } from '@/services/catalog.service'
import type { Category, CategoryInput } from '@/types/catalog'

interface TreeNode extends Category {
  children: TreeNode[]
}

function buildTree(rows: Category[]): TreeNode[] {
  const map = new Map<string, TreeNode>()
  for (const row of rows) map.set(row.id, { ...row, children: [] })
  const roots: TreeNode[] = []
  for (const node of map.values()) {
    if (node.parent_id && map.has(node.parent_id)) map.get(node.parent_id)!.children.push(node)
    else roots.push(node)
  }
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name))
    nodes.forEach((n) => sortNodes(n.children))
  }
  sortNodes(roots)
  return roots
}

const emptyForm = (): CategoryInput => ({
  name: '',
  description: '',
  parent_id: '',
  is_active: true,
})

export function CategoriesPage() {
  const { can } = useAuth()
  const toast = useToast()
  const confirm = useConfirm()
  const [search, setSearch] = useState('')
  const [activeFilter, setActiveFilter] = useState<'' | 'true' | 'false'>('')
  const debounced = useDebounce(search.trim())

  const list = useAsync(
    () => catalogService.listCategories({ search: debounced || undefined, active: activeFilter || undefined }),
    [debounced, activeFilter],
  )

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Category | null>(null)
  const [defaultParentId, setDefaultParentId] = useState<string | null>(null)
  const [form, setForm] = useState<CategoryInput>(emptyForm)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const canCreate = can('categories.create')
  const canUpdate = can('categories.update')
  const canDelete = can('categories.delete')

  const tree = useMemo(() => buildTree(list.data ?? []), [list.data])

  useEffect(() => {
    if (!formOpen) return
    setForm(
      editing
        ? {
            name: editing.name,
            description: editing.description ?? '',
            parent_id: editing.parent_id ?? '',
            is_active: editing.is_active,
          }
        : { ...emptyForm(), parent_id: defaultParentId ?? '' },
    )
    setErrors({})
    setFormError(null)
  }, [formOpen, editing, defaultParentId])

  const parentChoices = useMemo(
    () => (list.data ?? []).filter((c) => c.id !== editing?.id),
    [list.data, editing?.id],
  )

  const openCreate = (parentId?: string) => {
    setEditing(null)
    setDefaultParentId(parentId ?? null)
    setFormOpen(true)
  }

  const openEdit = (category: Category) => {
    setEditing(category)
    setDefaultParentId(null)
    setFormOpen(true)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setErrors({})
    setFormError(null)
    const payload: CategoryInput = {
      name: form.name.trim(),
      description: form.description?.toString().trim() || null,
      parent_id: form.parent_id || null,
      is_active: form.is_active,
    }
    try {
      if (editing) await catalogService.updateCategory(editing.id, payload)
      else await catalogService.createCategory(payload)
      toast.success(editing ? 'Category updated' : 'Category created')
      setFormOpen(false)
      await list.reload()
    } catch (error) {
      if (error instanceof ApiError && Object.keys(error.fields).length) setErrors(error.fields)
      setFormError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const toggleActive = async (category: Category) => {
    const next = !category.is_active
    const ok = await confirm({
      title: `${next ? 'Activate' : 'Deactivate'} ${category.name}?`,
      message: next
        ? 'Products in this category will be easier to find in filters again.'
        : 'Existing products keep the category. It will be hidden from new assignments when inactive.',
      confirmLabel: next ? 'Activate' : 'Deactivate',
      danger: !next,
    })
    if (!ok) return
    try {
      await catalogService.updateCategory(category.id, {
        name: category.name,
        description: category.description,
        parent_id: category.parent_id,
        is_active: next,
      })
      toast.success(`${category.name} is now ${next ? 'active' : 'inactive'}`)
      await list.reload()
    } catch (err) {
      toast.error('Could not update category', errorMessage(err))
    }
  }

  const remove = async (category: Category) => {
    const ok = await confirm({
      title: `Delete ${category.name}?`,
      message: 'Categories that still have products cannot be deleted — reassign products or deactivate instead.',
      confirmLabel: 'Delete category',
      danger: true,
    })
    if (!ok) return
    try {
      await catalogService.deleteCategory(category.id)
      toast.success('Category deleted')
      await list.reload()
    } catch (err) {
      toast.error('Could not delete category', errorMessage(err))
    }
  }

  const renderNode = (node: TreeNode, depth = 0) => (
    <li key={node.id}>
      <div
        className={cn(
          'flex items-center gap-3 border-b border-zinc-100 px-4 py-3 dark:border-white/5',
          !node.is_active && 'opacity-75',
        )}
        style={{ paddingLeft: `${16 + depth * 20}px` }}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium text-zinc-900 dark:text-white">{node.name}</p>
            <Badge tone={statusTone(node.is_active ? 'active' : 'inactive')} dot>
              {node.is_active ? 'Active' : 'Inactive'}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-zinc-500">
            {node.parent_name ? `Under ${node.parent_name} · ` : ''}
            {formatNumber(node.product_count)} products ({formatNumber(node.active_product_count)} active)
            {node.description ? ` · ${node.description}` : ''}
          </p>
        </div>
        {(canCreate || canUpdate || canDelete) && (
          <Dropdown
            className="w-52"
            trigger={({ toggle }) => (
              <button type="button" onClick={toggle} className="rounded-lg p-2 text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5" aria-label="Category actions">
                <MoreVertical className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <div className="py-1.5">
                {canCreate && (
                  <MenuItem
                    icon={<Plus />}
                    onClick={() => {
                      close()
                      openCreate(node.id)
                    }}
                  >
                    Add child
                  </MenuItem>
                )}
                {canUpdate && (
                  <MenuItem
                    icon={<Pencil />}
                    onClick={() => {
                      close()
                      openEdit(node)
                    }}
                  >
                    Edit
                  </MenuItem>
                )}
                {canUpdate && (
                  <MenuItem
                    icon={<Power />}
                    onClick={() => {
                      close()
                      void toggleActive(node)
                    }}
                  >
                    {node.is_active ? 'Deactivate' : 'Activate'}
                  </MenuItem>
                )}
                {canDelete && (
                  <>
                    <div className="my-1 h-px bg-zinc-100 dark:bg-white/5" />
                    <MenuItem
                      icon={<Trash2 />}
                      danger
                      onClick={() => {
                        close()
                        void remove(node)
                      }}
                    >
                      Delete
                    </MenuItem>
                  </>
                )}
              </div>
            )}
          </Dropdown>
        )}
      </div>
      {node.children.length > 0 && <ul>{node.children.map((child) => renderNode(child, depth + 1))}</ul>}
    </li>
  )

  return (
    <>
      <PageHeader
        title="Categories"
        description="Organise the product catalogue into a tree for filters, reports and POS browsing."
        actions={
          canCreate && (
            <Button icon={<Plus className="size-4" />} onClick={() => openCreate()}>
              Add category
            </Button>
          )
        }
      />

      <div className="mb-5 flex flex-col gap-3 sm:flex-row">
        <SearchInput value={search} onChange={setSearch} placeholder="Search categories" />
        <Select
          aria-label="Filter by status"
          value={activeFilter}
          onChange={(e) => setActiveFilter(e.target.value as '' | 'true' | 'false')}
          wrapperClassName="sm:w-44"
        >
          <option value="">All statuses</option>
          <option value="true">Active</option>
          <option value="false">Inactive</option>
        </Select>
      </div>

      <Card>
        {list.error ? (
          <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <div className="space-y-3 p-5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : !list.data?.length ? (
          <EmptyState
            icon={<FolderTree />}
            title={debounced || activeFilter ? 'No categories match' : 'No categories yet'}
            description={canCreate ? 'Create a top-level category such as Red Wine or Spirits.' : undefined}
            action={canCreate && !debounced && !activeFilter && (
              <Button icon={<Plus className="size-4" />} onClick={() => openCreate()}>
                Add category
              </Button>
            )}
          />
        ) : (
          <ul>{tree.map((node) => renderNode(node))}</ul>
        )}
      </Card>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        locked={saving}
        title={editing ? `Edit ${editing.name}` : 'Add category'}
        description="Categories can nest under a parent for a simple tree."
        footer={
          <>
            <Button variant="outline" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" form="category-form" loading={saving}>
              {editing ? 'Save changes' : 'Create category'}
            </Button>
          </>
        }
      >
        <form id="category-form" onSubmit={submit} noValidate className="space-y-4">
          {formError && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
              {formError}
            </div>
          )}
          <Input label="Name" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} error={errors.name} />
          <Select
            label="Parent category"
            value={form.parent_id ?? ''}
            onChange={(e) => setForm((f) => ({ ...f, parent_id: e.target.value }))}
            error={errors.parent_id}
          >
            <option value="">None (top level)</option>
            {parentChoices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Textarea
            label="Description"
            value={form.description ?? ''}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            error={errors.description}
            rows={3}
          />
          <Switch label="Active" checked={form.is_active} onChange={(checked) => setForm((f) => ({ ...f, is_active: checked }))} />
        </form>
      </Modal>
    </>
  )
}
