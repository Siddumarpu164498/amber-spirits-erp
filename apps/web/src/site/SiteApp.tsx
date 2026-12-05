import { Route, Routes } from 'react-router-dom'
import { SiteLayout } from './SiteLayout'
import { AboutPage } from './pages/AboutPage'
import { BranchDetailPage } from './pages/BranchDetailPage'
import { BranchesPage } from './pages/BranchesPage'
import { ContactPage } from './pages/ContactPage'
import { HomePage } from './pages/HomePage'
import { LegalContentPage } from './pages/LegalContentPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { OffersPage } from './pages/OffersPage'
import { ProductDetailPage } from './pages/ProductDetailPage'
import { ProductsPage } from './pages/ProductsPage'
import { SiteProvider } from './useSiteData'

export function SiteApp() {
  return (
    <SiteProvider>
      <Routes>
        <Route element={<SiteLayout />}>
          <Route index element={<HomePage />} />
          <Route path="about" element={<AboutPage />} />
          <Route path="products" element={<ProductsPage />} />
          <Route path="products/:id" element={<ProductDetailPage />} />
          <Route path="branches" element={<BranchesPage />} />
          <Route path="branches/:id" element={<BranchDetailPage />} />
          <Route path="offers" element={<OffersPage />} />
          <Route path="contact" element={<ContactPage />} />
          <Route
            path="store-info"
            element={<LegalContentPage pageKey="store_info" fallbackTitle="Store information" />}
          />
          <Route path="terms" element={<LegalContentPage pageKey="terms" fallbackTitle="Terms & conditions" />} />
          <Route path="privacy" element={<LegalContentPage pageKey="privacy" fallbackTitle="Privacy policy" />} />
          <Route
            path="legal"
            element={<LegalContentPage pageKey="legal" fallbackTitle="Legal information" includeLicence />}
          />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </SiteProvider>
  )
}

export default SiteApp
