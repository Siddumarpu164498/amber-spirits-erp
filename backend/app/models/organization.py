from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

class Company(Base):
    __tablename__ = "companies"
    
    id = Column(Integer, primary_key=True, index=True)
    legal_name = Column(String(255), nullable=False)
    trade_name = Column(String(255), nullable=True)
    cin = Column(String(50), nullable=True)
    pan = Column(String(20), nullable=True)
    gst_state_code = Column(String(10), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    facilities = relationship("Facility", back_populates="company")

class Facility(Base):
    __tablename__ = "facilities"
    
    id = Column(Integer, primary_key=True, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), nullable=False)
    code = Column(String(50), unique=True, index=True, nullable=False)
    name = Column(String(255), nullable=False)
    facility_type = Column(String(50), default="BRANCH", nullable=False) # MANUFACTURING, CENTRAL_WH, REGIONAL_WH, BRANCH
    address = Column(Text, nullable=True)
    state = Column(String(100), default="Telangana", nullable=False)
    excise_license_no = Column(String(100), nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    company = relationship("Company", back_populates="facilities")
    users = relationship("User", back_populates="facility")
    production_lines = relationship("ProductionLine", back_populates="facility")

class ProductionLine(Base):
    __tablename__ = "production_lines"
    
    id = Column(Integer, primary_key=True, index=True)
    facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="CASCADE"), nullable=False)
    line_number = Column(String(50), nullable=False)
    name = Column(String(100), nullable=False)
    rated_bottles_per_hour = Column(Integer, default=1200)
    is_active = Column(Boolean, default=True)

    facility = relationship("Facility", back_populates="production_lines")

