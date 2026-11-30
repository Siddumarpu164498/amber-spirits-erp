from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

class ExcelImportBatch(Base):
    __tablename__ = "excel_import_batches"
    
    id = Column(Integer, primary_key=True, index=True)
    file_name = Column(String(255), nullable=False)
    file_hash = Column(String(64), index=True, nullable=False) # SHA-256 for idempotency
    facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="RESTRICT"), nullable=False)
    target_module = Column(String(50), default="PET_STOCK", nullable=False) # PET_STOCK, PURCHASE_ORDER, FINISHED_GOODS
    status = Column(String(50), default="UPLOADED", nullable=False) # UPLOADED, VALIDATED, HAS_ERRORS, COMMITTED, REJECTED
    total_rows = Column(Integer, default=0)
    valid_rows = Column(Integer, default=0)
    error_rows = Column(Integer, default=0)
    uploaded_by_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    facility = relationship("Facility")
    uploaded_by = relationship("User")
    staging_rows = relationship("ExcelStagingRow", back_populates="batch", cascade="all, delete-orphan")

class ExcelStagingRow(Base):
    __tablename__ = "excel_staging_rows"
    
    id = Column(Integer, primary_key=True, index=True)
    batch_id = Column(Integer, ForeignKey("excel_import_batches.id", ondelete="CASCADE"), nullable=False)
    row_index = Column(Integer, nullable=False)
    raw_data_json = Column(Text, nullable=False) # Original raw json payload from Excel
    parsed_data_json = Column(Text, nullable=True) # Normalized & mapped data
    validation_errors = Column(Text, nullable=True) # Detailed validation message if any
    is_valid = Column(Boolean, default=False)

    batch = relationship("ExcelImportBatch", back_populates="staging_rows")

