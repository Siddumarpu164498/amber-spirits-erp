from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Float, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

class Supplier(Base):
    __tablename__ = "suppliers"
    
    id = Column(Integer, primary_key=True, index=True)
    legal_name = Column(String(255), nullable=False) # e.g. Silver Prints Pvt Ltd
    trade_name = Column(String(255), nullable=True)
    gstin = Column(String(20), unique=True, index=True, nullable=False)
    pan = Column(String(20), nullable=True)
    contact_person = Column(String(100), nullable=True)
    phone = Column(String(50), nullable=True)
    email = Column(String(100), nullable=True)
    address = Column(Text, nullable=True)
    payment_terms_days = Column(Integer, default=30)
    is_active = Column(Boolean, default=True)

    purchase_orders = relationship("PurchaseOrder", back_populates="supplier")

class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"
    
    id = Column(Integer, primary_key=True, index=True)
    po_number = Column(String(100), unique=True, index=True, nullable=False)
    supplier_id = Column(Integer, ForeignKey("suppliers.id", ondelete="RESTRICT"), nullable=False)
    facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="RESTRICT"), nullable=False)
    po_date = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
    delivery_deadline = Column(DateTime, nullable=True)
    status = Column(String(50), default="DRAFT", nullable=False) 
    # DRAFT, SUBMITTED, APPROVED, ISSUED, PARTIALLY_RECEIVED, FULLY_RECEIVED, CLOSED, CANCELLED
    taxable_value = Column(Float, default=0.0)
    gst_rate = Column(Float, default=18.0)
    gst_amount = Column(Float, default=0.0)
    net_total = Column(Float, default=0.0)
    transport_method = Column(String(100), default="By Road")
    payment_terms = Column(String(255), default="30 Days after receipt of materials")
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    supplier = relationship("Supplier", back_populates="purchase_orders")
    facility = relationship("Facility")
    items = relationship("PurchaseOrderItem", back_populates="purchase_order", cascade="all, delete-orphan")
    grns = relationship("GoodsReceiptNote", back_populates="purchase_order")

class PurchaseOrderItem(Base):
    __tablename__ = "purchase_order_items"
    
    id = Column(Integer, primary_key=True, index=True)
    po_id = Column(Integer, ForeignKey("purchase_orders.id", ondelete="CASCADE"), nullable=False)
    raw_material_id = Column(Integer, ForeignKey("raw_materials.id", ondelete="RESTRICT"), nullable=False)
    description = Column(String(255), nullable=True)
    hsn_code = Column(String(20), default="4821", nullable=False) # e.g. Paper labels
    ordered_qty = Column(Float, nullable=False)
    unit_rate = Column(Float, nullable=False) # e.g. 0.570 or 0.200
    line_total = Column(Float, nullable=False)
    received_qty = Column(Float, default=0.0)

    purchase_order = relationship("PurchaseOrder", back_populates="items")
    raw_material = relationship("RawMaterial")

class GoodsReceiptNote(Base):
    __tablename__ = "goods_receipt_notes"
    
    id = Column(Integer, primary_key=True, index=True)
    grn_number = Column(String(100), unique=True, index=True, nullable=False)
    po_id = Column(Integer, ForeignKey("purchase_orders.id", ondelete="RESTRICT"), nullable=False)
    facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="RESTRICT"), nullable=False)
    receipt_date = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
    delivery_challan_no = Column(String(100), nullable=True)
    supplier_invoice_no = Column(String(100), nullable=True)
    vehicle_no = Column(String(50), nullable=True)
    status = Column(String(50), default="PENDING_QC", nullable=False) # PENDING_QC, ACCEPTED, REJECTED, POSTED
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    purchase_order = relationship("PurchaseOrder", back_populates="grns")
    facility = relationship("Facility")
    items = relationship("GRNItem", back_populates="grn", cascade="all, delete-orphan")

class GRNItem(Base):
    __tablename__ = "grn_items"
    
    id = Column(Integer, primary_key=True, index=True)
    grn_id = Column(Integer, ForeignKey("goods_receipt_notes.id", ondelete="CASCADE"), nullable=False)
    po_item_id = Column(Integer, ForeignKey("purchase_order_items.id", ondelete="RESTRICT"), nullable=False)
    raw_material_id = Column(Integer, ForeignKey("raw_materials.id", ondelete="RESTRICT"), nullable=False)
    received_qty = Column(Float, nullable=False)
    accepted_qty = Column(Float, default=0.0)
    rejected_qty = Column(Float, default=0.0)
    damaged_qty = Column(Float, default=0.0)
    batch_lot_no = Column(String(100), nullable=True)
    remarks = Column(Text, nullable=True)

    grn = relationship("GoodsReceiptNote", back_populates="items")
    po_item = relationship("PurchaseOrderItem")
    raw_material = relationship("RawMaterial")

