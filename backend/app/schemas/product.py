from typing import Optional, List
from pydantic import BaseModel
from datetime import datetime

class BrandBase(BaseModel):
    name: str
    code: str
    excise_category: str = "IMFL"
    is_active: bool = True

class BrandOut(BrandBase):
    id: int

    class Config:
        from_attributes = True

class ProductBase(BaseModel):
    brand_id: int
    name: str
    sku_code: str
    bottle_size_ml: int
    bottles_per_case: int
    hsn_code: str = "2208"
    standard_price: float = 0.0
    is_active: bool = True

class ProductCreate(ProductBase):
    pass

class ProductOut(ProductBase):
    id: int
    brand: Optional[BrandOut] = None

    class Config:
        from_attributes = True

class RawMaterialBase(BaseModel):
    category: str
    item_code: str
    name: str
    uom: str = "PCS"
    hsn_code: Optional[str] = None
    reorder_level: float = 5000.0
    standard_rate: float = 0.0
    is_active: bool = True

class RawMaterialCreate(RawMaterialBase):
    pass

class RawMaterialOut(RawMaterialBase):
    id: int

    class Config:
        from_attributes = True

class BOMItemBase(BaseModel):
    raw_material_id: int
    qty_per_case: float
    allowable_wastage_percent: float = 0.5

class BOMItemOut(BOMItemBase):
    id: int
    raw_material: Optional[RawMaterialOut] = None

    class Config:
        from_attributes = True

class BOMOut(BaseModel):
    id: int
    product_id: int
    version: str
    effective_from: datetime
    is_active: bool
    notes: Optional[str] = None
    items: List[BOMItemOut] = []

    class Config:
        from_attributes = True

