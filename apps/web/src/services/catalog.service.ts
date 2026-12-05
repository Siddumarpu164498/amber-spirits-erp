import { get, getPage, send, sendForm } from '@/lib/api'
import type {
  BranchAssignmentUpdate,
  Category,
  CategoryInput,
  CategoryOption,
  Product,
  ProductDetail,
  ProductInput,
  ProductListParams,
  ProductSummary,
} from '@/types/catalog'

export const catalogService = {
  listProducts: (params: ProductListParams = {}) => getPage<Product>('/products', params),

  productSummary: (params: { branch_id?: string; brand?: string } = {}) =>
    get<ProductSummary>('/products/summary', params),

  productBrands: () =>
    get<{ brands: string[]; bottle_sizes_ml: number[] }>('/products/brands'),

  getProduct: (id: string) => get<ProductDetail>(`/products/${id}`),

  createProduct: (body: ProductInput) => send<ProductDetail>('post', '/products', body),

  updateProduct: (id: string, body: Omit<ProductInput, 'branch_ids' | 'reorder_level' | 'parent_id' | 'opening_stock'>) =>
    send<ProductDetail>('put', `/products/${id}`, body),

  setProductStatus: (id: string, is_active: boolean) =>
    send<{ id: string; is_active: boolean }>('patch', `/products/${id}/status`, { is_active }),

  deleteProduct: (id: string) => send<{ id: string }>('delete', `/products/${id}`),

  updateProductBranches: (id: string, assignments: BranchAssignmentUpdate[]) =>
    send<ProductDetail>('put', `/products/${id}/branches`, { assignments }),

  uploadProductImage: (id: string, file: File) =>
    sendForm<{ image_url: string }>(`/products/${id}/image`, 'image', file),

  removeProductImage: (id: string) => send<{ image_url: null }>('delete', `/products/${id}/image`),

  listCategories: (params: { search?: string; active?: 'true' | 'false' } = {}) =>
    get<Category[]>('/categories', params),

  categoryOptions: () => get<CategoryOption[]>('/categories/options'),

  createCategory: (body: CategoryInput) => send<Category>('post', '/categories', body),

  updateCategory: (id: string, body: CategoryInput) => send<Category>('put', `/categories/${id}`, body),

  deleteCategory: (id: string) => send<{ id: string }>('delete', `/categories/${id}`),
}
