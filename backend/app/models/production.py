from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Float, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

class ProductionOrder(Base):
    __tablename__ = "production_orders"
    
    id = Column(Integer, primary_key=True, index=True)
    order_number = Column(String(100), unique=True, index=True, nullable=False)
    facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="RESTRICT"), nullable=False)
    production_line_id = Column(Integer, ForeignKey("production_lines.id", ondelete="RESTRICT"), nullable=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False)
    bom_id = Column(Integer, ForeignKey("bill_of_materials.id", ondelete="RESTRICT"), nullable=False)
    
    planned_cases = Column(Integer, nullable=False)
    planned_bottles = Column(Integer, nullable=False)
    scheduled_start = Column(DateTime, nullable=True)
    scheduled_end = Column(DateTime, nullable=True)
    
    # Lifecycle: PLANNED -> APPROVED -> MATERIALS_RESERVED -> IN_PROGRESS -> COMPLETED -> QC_PENDING -> RELEASED / REJECTED
    status = Column(String(50), default="PLANNED", nullable=False)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    facility = relationship("Facility")
    production_line = relationship("ProductionLine")
    product = relationship("Product")
    bom = relationship("BillOfMaterial")
    batches = relationship("ProductionBatch", back_populates="production_order")
    consumptions = relationship("ProductionMaterialConsumption", back_populates="production_order")

class ProductionBatch(Base):
    __tablename__ = "production_batches"
    
    id = Column(Integer, primary_key=True, index=True)
    batch_number = Column(String(100), unique=True, index=True, nullable=False)
    production_order_id = Column(Integer, ForeignKey("production_orders.id", ondelete="CASCADE"), nullable=False)
    mfg_date = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
    
    actual_cases = Column(Integer, default=0, nullable=False)
    actual_bottles = Column(Integer, default=0, nullable=False)
    line_wastage_units = Column(Integer, default=0, nullable=False)
    line_wastage_percent = Column(Float, default=0.0)
    
    # QC Status: PENDING, PASSED, REJECTED
    qc_status = Column(String(50), default="PENDING", nullable=False)
    released_to_saleable_fg = Column(Boolean, default=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    production_order = relationship("ProductionOrder", back_populates="batches")

class ProductionMaterialConsumption(Base):
    __tablename__ = "production_material_consumptions"
    
    id = Column(Integer, primary_key=True, index=True)
    production_order_id = Column(Integer, ForeignKey("production_orders.id", ondelete="CASCADE"), nullable=False)
    raw_material_id = Column(Integer, ForeignKey("raw_materials.id", ondelete="RESTRICT"), nullable=False)
    
    issued_qty = Column(Float, default=0.0, nullable=False)
    consumed_qty = Column(Float, default=0.0, nullable=False)
    wastage_qty = Column(Float, default=0.0, nullable=False)
    returned_qty = Column(Float, default=0.0, nullable=False)
    variance_qty = Column(Float, default=0.0, nullable=False) # consumed + wastage + returned - issued

    production_order = relationship("ProductionOrder", back_populates="consumptions")
    raw_material = relationship("RawMaterial")

