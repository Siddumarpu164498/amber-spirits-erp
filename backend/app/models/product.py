from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Float, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

class Brand(Base):
    __tablename__ = "brands"
    
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), unique=True, index=True, nullable=False)
    code = Column(String(50), unique=True, nullable=False)
    excise_category = Column(String(100), default="IMFL", nullable=False) # Indian Made Foreign Liquor
    is_active = Column(Boolean, default=True)

    products = relationship("Product", back_populates="brand")

class Product(Base):
    __tablename__ = "products"
    
    id = Column(Integer, primary_key=True, index=True)
    brand_id = Column(Integer, ForeignKey("brands.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(255), nullable=False)
    sku_code = Column(String(100), unique=True, index=True, nullable=False)
    bottle_size_ml = Column(Integer, nullable=False) # 750, 375, 180, 90
    bottles_per_case = Column(Integer, default=12, nullable=False) # 750ml=12, 375ml=24, 180ml=48, 90ml=96
    hsn_code = Column(String(20), default="2208", nullable=False) # Alcoholic beverages
    standard_price = Column(Float, default=0.0)
    is_active = Column(Boolean, default=True)

    brand = relationship("Brand", back_populates="products")
    boms = relationship("BillOfMaterial", back_populates="product")

class RawMaterial(Base):
    __tablename__ = "raw_materials"
    
    id = Column(Integer, primary_key=True, index=True)
    category = Column(String(50), nullable=False) # BOTTLE, CAP, FRONT_LABEL, BACK_LABEL, MONOCARTON, OUTER_BOX, BOPP_TAPE, SPIRIT
    item_code = Column(String(100), unique=True, index=True, nullable=False)
    name = Column(String(255), nullable=False)
    uom = Column(String(20), default="PCS", nullable=False) # PCS, KG, LTR, ROLL
    hsn_code = Column(String(20), nullable=True)
    reorder_level = Column(Float, default=5000.0)
    standard_rate = Column(Float, default=0.0)
    is_active = Column(Boolean, default=True)

class BillOfMaterial(Base):
    __tablename__ = "bill_of_materials"
    
    id = Column(Integer, primary_key=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    version = Column(String(20), default="v1.0", nullable=False)
    effective_from = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    is_active = Column(Boolean, default=True)
    notes = Column(Text, nullable=True)

    product = relationship("Product", back_populates="boms")
    items = relationship("BOMItem", back_populates="bom", cascade="all, delete-orphan")

class BOMItem(Base):
    __tablename__ = "bom_items"
    
    id = Column(Integer, primary_key=True, index=True)
    bom_id = Column(Integer, ForeignKey("bill_of_materials.id", ondelete="CASCADE"), nullable=False)
    raw_material_id = Column(Integer, ForeignKey("raw_materials.id", ondelete="RESTRICT"), nullable=False)
    qty_per_case = Column(Float, nullable=False) # e.g., 12 bottles, 12 front labels, 1 outer box
    allowable_wastage_percent = Column(Float, default=0.5) # 0.5% standard tolerance

    bom = relationship("BillOfMaterial", back_populates="items")
    raw_material = relationship("RawMaterial")

