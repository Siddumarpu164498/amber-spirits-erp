from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Float, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

class QCInspection(Base):
    __tablename__ = "qc_inspections"
    
    id = Column(Integer, primary_key=True, index=True)
    inspection_number = Column(String(100), unique=True, index=True, nullable=False)
    inspection_type = Column(String(50), nullable=False) # INCOMING_RM, IN_PROCESS, FINISHED_GOODS
    reference_id = Column(String(100), nullable=False) # GRN ID or Batch Number
    inspector_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    
    sample_size = Column(Integer, default=10, nullable=False)
    alcohol_strength_pct = Column(Float, nullable=True) # e.g. 42.8% standard for IMFL whisky/brandy
    fill_volume_ml = Column(Float, nullable=True) # e.g. 750ml, 375ml, 180ml, 90ml
    visual_seal_pass = Column(Boolean, default=True)
    label_inspection_pass = Column(Boolean, default=True)
    ph_level = Column(Float, nullable=True)
    
    status = Column(String(50), default="PASSED", nullable=False) # PASSED, FAILED, REWORK
    remarks = Column(Text, nullable=True)
    certified_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    inspector = relationship("User")

