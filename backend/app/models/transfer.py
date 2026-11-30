from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Float, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

class Vehicle(Base):
    __tablename__ = "vehicles"
    
    id = Column(Integer, primary_key=True, index=True)
    reg_number = Column(String(50), unique=True, index=True, nullable=False) # e.g. TS 09 AB 1234
    vehicle_type = Column(String(50), default="TRUCK", nullable=False)
    capacity_tonnes = Column(Float, default=10.0)
    gps_device_id = Column(String(100), nullable=True)
    gps_provider = Column(String(100), default="TELEMATICS_AIS140")
    is_active = Column(Boolean, default=True)

class StockTransfer(Base):
    __tablename__ = "stock_transfers"
    
    id = Column(Integer, primary_key=True, index=True)
    transfer_number = Column(String(100), unique=True, index=True, nullable=False)
    source_facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="RESTRICT"), nullable=False)
    destination_facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="RESTRICT"), nullable=False)
    request_date = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)
    dispatch_date = Column(DateTime, nullable=True)
    received_date = Column(DateTime, nullable=True)
    
    # Status: DRAFT, REQUESTED, APPROVED, DISPATCHED, IN_TRANSIT, PARTIALLY_RECEIVED, RECEIVED, RECONCILED
    status = Column(String(50), default="REQUESTED", nullable=False)
    
    vehicle_id = Column(Integer, ForeignKey("vehicles.id", ondelete="SET NULL"), nullable=True)
    driver_name = Column(String(100), nullable=True)
    driver_phone = Column(String(50), nullable=True)
    excise_permit_no = Column(String(100), nullable=True) # State Excise Transit Permit Pass
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    source_facility = relationship("Facility", foreign_keys=[source_facility_id])
    destination_facility = relationship("Facility", foreign_keys=[destination_facility_id])
    vehicle = relationship("Vehicle")
    items = relationship("StockTransferItem", back_populates="stock_transfer", cascade="all, delete-orphan")

class StockTransferItem(Base):
    __tablename__ = "stock_transfer_items"
    
    id = Column(Integer, primary_key=True, index=True)
    stock_transfer_id = Column(Integer, ForeignKey("stock_transfers.id", ondelete="CASCADE"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="RESTRICT"), nullable=False)
    batch_number = Column(String(100), nullable=True)
    dispatched_cases = Column(Integer, default=0, nullable=False)
    received_cases = Column(Integer, default=0, nullable=False)
    damaged_cases = Column(Integer, default=0, nullable=False)

    stock_transfer = relationship("StockTransfer", back_populates="items")
    product = relationship("Product")

