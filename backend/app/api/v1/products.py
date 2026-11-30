from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.models.product import Brand, Product, RawMaterial, BillOfMaterial, BOMItem
from app.schemas.product import BrandOut, ProductOut, RawMaterialOut, BOMOut

router = APIRouter(prefix="/products", tags=["Products & Master Data"])

@router.get("/brands", response_model=List[BrandOut])
def get_brands(db: Session = Depends(get_db)):
    return db.query(Brand).all()

@router.get("/products", response_model=List[ProductOut])
def get_products(brand_id: Optional[int] = None, db: Session = Depends(get_db)):
    query = db.query(Product)
    if brand_id:
        query = query.filter(Product.brand_id == brand_id)
    return query.all()

@router.get("/raw-materials", response_model=List[RawMaterialOut])
def get_raw_materials(category: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(RawMaterial)
    if category:
        query = query.filter(RawMaterial.category == category)
    return query.all()

@router.get("/boms", response_model=List[BOMOut])
def get_boms(product_id: Optional[int] = None, db: Session = Depends(get_db)):
    query = db.query(BillOfMaterial)
    if product_id:
        query = query.filter(BillOfMaterial.product_id == product_id)
    return query.all()

