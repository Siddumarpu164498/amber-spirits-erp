from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Float, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

class LiveVehicleTelemetry(Base):
    __tablename__ = "live_vehicle_telemetries"
    
    id = Column(Integer, primary_key=True, index=True)
    vehicle_reg = Column(String(50), unique=True, index=True, nullable=False)
    vehicle_type = Column(String(50), default="EICHER PRO 16T TRUCK")
    driver_name = Column(String(100), nullable=False)
    driver_phone = Column(String(50), nullable=False)
    gps_device_id = Column(String(100), nullable=False)
    
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    speed_kmh = Column(Float, default=0.0)
    heading_deg = Column(Float, default=0.0)
    
    route_origin = Column(String(255), default="Sangareddy Bottling Plant")
    route_destination = Column(String(255), default="Secunderabad Depot")
    cargo_cases = Column(Integer, default=500)
    cargo_brand = Column(String(255), default="Amber Horse Superior Whisky 750ML")
    excise_permit_no = Column(String(100), default="TS-EXC-TP-2026-0891")
    
    geofence_status = Column(String(50), default="IN_CORRIDOR") # IN_CORRIDOR, ROUTE_DEVIATION, UNAUTHORIZED_STOP
    battery_level_pct = Column(Integer, default=98)
    telematics_provider = Column(String(100), default="AIS-140 IRNSS Gateway")
    last_ping = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

class EmployeeCheckIn(Base):
    __tablename__ = "employee_checkins"
    
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    facility_id = Column(Integer, ForeignKey("facilities.id", ondelete="SET NULL"), nullable=True)
    check_in_type = Column(String(50), default="BRANCH_VISIT") # SHIFT_START, BRANCH_VISIT, RETAIL_AUDIT, SHIFT_END
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    accuracy_meters = Column(Float, default=15.0)
    address_reference = Column(String(255), nullable=True)
    is_within_geofence = Column(Boolean, default=True)
    notes = Column(Text, nullable=True)
    timestamp = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    user = relationship("User")
    facility = relationship("Facility")

