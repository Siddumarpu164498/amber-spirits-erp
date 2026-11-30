from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Float, Text, Date
from sqlalchemy.orm import relationship
from app.core.database import Base

class InventoryTransaction(Base):
    __tablename__ = "inventory_transactions"
    
    id = Column(Integer, primary_key=True, index=True)
    facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="RESTRICT"), nullable=False)
    transaction_type = Column(String(50), nullable=False) 
    # GRN_RECEIPT, PROD_ISSUE, PROD_RETURN, PROD_RECEIPT, TRANSFER_OUT, TRANSFER_IN, ADJUSTMENT, WASTAGE
    reference_doc_type = Column(String(50), nullable=False) # GRN, PROD_ORDER, TRANSFER, EXCEL_IMPORT
    reference_doc_id = Column(String(100), nullable=False)
    item_type = Column(String(20), default="RAW_MATERIAL", nullable=False) # RAW_MATERIAL, FINISHED_GOODS
    item_id = Column(Integer, nullable=False) # raw_material_id or product_id
    batch_number = Column(String(100), nullable=True)
    quantity = Column(Float, nullable=False) # positive for inbound, negative for outbound
    uom = Column(String(20), default="PCS", nullable=False)
    source_location = Column(String(100), nullable=True)
    destination_location = Column(String(100), nullable=True)
    performed_by_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    timestamp = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)

    facility = relationship("Facility")
    performed_by = relationship("User")

class DailyPETStockReport(Base):
    """
    Reference B: PET Material Stock Report
    Captures the exact operational spreadsheet columns:
    Date, Product/Brand, Bottle Size, Material Name, Opening Balance (OB), Receipts, 
    Total, Utilised, Wastage, Wastage %, Closing Balance (CB), Stock in Cases
    """
    __tablename__ = "daily_pet_stock_reports"
    
    id = Column(Integer, primary_key=True, index=True)
    report_date = Column(Date, nullable=False, index=True)
    facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="RESTRICT"), nullable=False)
    brand_id = Column(Integer, ForeignKey("brands.id", ondelete="RESTRICT"), nullable=False)
    bottle_size_ml = Column(Integer, nullable=False) # 750, 375, 180, 90
    raw_material_id = Column(Integer, ForeignKey("raw_materials.id", ondelete="RESTRICT"), nullable=False)
    
    opening_balance = Column(Float, default=0.0, nullable=False)
    receipts = Column(Float, default=0.0, nullable=False)
    total_available = Column(Float, default=0.0, nullable=False) # OB + Receipts
    utilised = Column(Float, default=0.0, nullable=False)
    wastage = Column(Float, default=0.0, nullable=False)
    wastage_percentage = Column(Float, default=0.0, nullable=False) # (Wastage / Utilised) * 100 or configured formula
    closing_balance = Column(Float, default=0.0, nullable=False) # Total - Utilised - Wastage
    stock_in_cases = Column(Float, default=0.0, nullable=False) # closing_balance / bottles_per_case
    
    status = Column(String(50), default="VERIFIED", nullable=False) # DRAFT, VERIFIED, APPROVED
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    facility = relationship("Facility")
    brand = relationship("Brand")
    raw_material = relationship("RawMaterial")

class StockBalance(Base):
    """Real-time current stock projection per location"""
    __tablename__ = "stock_balances"
    
    id = Column(Integer, primary_key=True, index=True)
    facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="RESTRICT"), nullable=False)
    item_type = Column(String(20), default="RAW_MATERIAL", nullable=False)
    item_id = Column(Integer, nullable=False)
    current_quantity = Column(Float, default=0.0, nullable=False)
    reserved_quantity = Column(Float, default=0.0, nullable=False)
    uom = Column(String(20), default="PCS", nullable=False)
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    facility = relationship("Facility")

