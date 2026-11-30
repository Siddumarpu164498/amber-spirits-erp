from typing import List, Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from pydantic import BaseModel

from app.core.database import get_db
from app.models.telemetry import LiveVehicleTelemetry, EmployeeCheckIn
from app.models.auth import User

router = APIRouter(prefix="/telemetry", tags=["GPS Telematics & Field Tracking"])

class VehicleTelemetryOut(BaseModel):
    id: int
    vehicle_reg: str
    vehicle_type: str
    driver_name: str
    driver_phone: str
    gps_device_id: str
    latitude: float
    longitude: float
    speed_kmh: float
    heading_deg: float
    route_origin: str
    route_destination: str
    cargo_cases: int
    cargo_brand: str
    excise_permit_no: str
    geofence_status: str
    battery_level_pct: int
    telematics_provider: str
    last_ping: datetime

    class Config:
        from_attributes = True

class DevicePingInput(BaseModel):
    gps_device_id: str
    latitude: float
    longitude: float
    speed_kmh: float
    heading_deg: Optional[float] = 0.0

class EmployeeCheckInInput(BaseModel):
    user_id: int
    facility_id: Optional[int] = None
    check_in_type: str = "BRANCH_VISIT"
    latitude: float
    longitude: float
    accuracy_meters: Optional[float] = 10.0
    address_reference: Optional[str] = None
    notes: Optional[str] = None

class EmployeeCheckInOut(BaseModel):
    id: int
    user_id: int
    facility_id: Optional[int] = None
    check_in_type: str
    latitude: float
    longitude: float
    accuracy_meters: float
    address_reference: Optional[str] = None
    is_within_geofence: bool
    notes: Optional[str] = None
    timestamp: datetime
    user_name: Optional[str] = None

    class Config:
        from_attributes = True

@router.get("/fleet", response_model=List[VehicleTelemetryOut])
def get_fleet_telemetry(db: Session = Depends(get_db)):
    vehicles = db.query(LiveVehicleTelemetry).all()
    if not vehicles:
        # Seed default live fleet if empty
        seed_fleet = [
            LiveVehicleTelemetry(
                vehicle_reg="TS 09 UA 4567",
                vehicle_type="Eicher Pro 16T Heavy Truck",
                driver_name="G. Venkatesh",
                driver_phone="+91 98480 54321",
                gps_device_id="AIS140-TS09-8821",
                latitude=17.5234, # Near Outer Ring Road heading towards Secunderabad
                longitude=78.3412,
                speed_kmh=48.5,
                heading_deg=65.0,
                route_origin="Sangareddy Bottling Plant",
                route_destination="Secunderabad Depot",
                cargo_cases=600,
                cargo_brand="Amber Horse Superior Whisky 750ML",
                excise_permit_no="TS-EXC-TP-2026-0891",
                geofence_status="IN_CORRIDOR",
                battery_level_pct=98
            ),
            LiveVehicleTelemetry(
                vehicle_reg="TS 08 UB 8912",
                vehicle_type="Tata 1109 LPT Container",
                driver_name="M. Srinivas",
                driver_phone="+91 94401 23456",
                gps_device_id="AIS140-TS08-4109",
                latitude=17.7812, # On Hyderabad-Warangal Highway NH-163
                longitude=79.2451,
                speed_kmh=56.0,
                heading_deg=80.0,
                route_origin="Nacharam Central Warehouse",
                route_destination="Warangal Regional Depot",
                cargo_cases=450,
                cargo_brand="Ocean Blue Premium Whisky 180ML",
                excise_permit_no="TS-EXC-TP-2026-0904",
                geofence_status="IN_CORRIDOR",
                battery_level_pct=92
            ),
            LiveVehicleTelemetry(
                vehicle_reg="TS 10 UC 3319",
                vehicle_type="Mahindra Bolero Maxi Truck",
                driver_name="R. Ramesh",
                driver_phone="+91 97012 34567",
                gps_device_id="AIS140-TS10-1120",
                latitude=17.4399, # Stationary at Nacharam Central WH
                longitude=78.5583,
                speed_kmh=0.0,
                heading_deg=0.0,
                route_origin="Nacharam Central Warehouse",
                route_destination="Dock Loading Bay 2",
                cargo_cases=0,
                cargo_brand="Awaiting Dispatch Manifest",
                excise_permit_no="TS-EXC-BOND-STATIONARY",
                geofence_status="IN_CORRIDOR",
                battery_level_pct=100
            )
        ]
        db.add_all(seed_fleet)
        db.commit()
        vehicles = db.query(LiveVehicleTelemetry).all()
    return vehicles

class CreateVehicleInput(BaseModel):
    vehicle_reg: str
    vehicle_type: str = "Eicher Pro 16T Heavy Truck"
    driver_name: str
    driver_phone: str
    gps_device_id: Optional[str] = None
    latitude: Optional[float] = 17.5280
    longitude: Optional[float] = 78.1150
    route_origin: Optional[str] = "Sangareddy Bottling Plant"
    route_destination: Optional[str] = "Secunderabad Depot"
    cargo_cases: Optional[int] = 0
    cargo_brand: Optional[str] = "Unassigned"
    excise_permit_no: Optional[str] = "TS-EXC-TP-PENDING"

@router.post("/vehicles", response_model=VehicleTelemetryOut)
def register_vehicle_and_driver(data: CreateVehicleInput, db: Session = Depends(get_db)):
    existing = db.query(LiveVehicleTelemetry).filter(
        LiveVehicleTelemetry.vehicle_reg == data.vehicle_reg.strip().upper()
    ).first()
    if existing:
        existing.driver_name = data.driver_name
        existing.driver_phone = data.driver_phone
        existing.vehicle_type = data.vehicle_type
        if data.gps_device_id: existing.gps_device_id = data.gps_device_id
        db.commit()
        db.refresh(existing)
        return existing

    device_id = data.gps_device_id or f"AIS140-{data.vehicle_reg.replace(' ', '')[-6:]}"
    vehicle = LiveVehicleTelemetry(
        vehicle_reg=data.vehicle_reg.strip().upper(),
        vehicle_type=data.vehicle_type,
        driver_name=data.driver_name,
        driver_phone=data.driver_phone,
        gps_device_id=device_id,
        latitude=data.latitude or 17.5280,
        longitude=data.longitude or 78.1150,
        speed_kmh=0.0,
        heading_deg=0.0,
        route_origin=data.route_origin,
        route_destination=data.route_destination,
        cargo_cases=data.cargo_cases or 0,
        cargo_brand=data.cargo_brand,
        excise_permit_no=data.excise_permit_no,
        geofence_status="IN_CORRIDOR",
        battery_level_pct=100
    )
    db.add(vehicle)
    db.commit()
    db.refresh(vehicle)
    return vehicle

@router.post("/device-ping")
def ingest_device_ping(ping: DevicePingInput, db: Session = Depends(get_db)):
    v = db.query(LiveVehicleTelemetry).filter(
        LiveVehicleTelemetry.gps_device_id == ping.gps_device_id
    ).first()
    if not v:
        raise HTTPException(status_code=404, detail="Telematics GPS Device ID not registered")
    
    v.latitude = ping.latitude
    v.longitude = ping.longitude
    v.speed_kmh = ping.speed_kmh
    v.heading_deg = ping.heading_deg or 0.0
    v.last_ping = datetime.now(timezone.utc)
    db.commit()
    return {"status": "SUCCESS", "vehicle_reg": v.vehicle_reg}

@router.get("/check-ins", response_model=List[EmployeeCheckInOut])
def get_employee_checkins(limit: int = 50, db: Session = Depends(get_db)):
    checkins = db.query(EmployeeCheckIn).order_by(EmployeeCheckIn.timestamp.desc()).limit(limit).all()
    out = []
    for c in checkins:
        dto = EmployeeCheckInOut.model_validate(c)
        if c.user:
            dto.user_name = c.user.full_name
        out.append(dto)
    return out

@router.post("/check-in", response_model=EmployeeCheckInOut)
def create_employee_checkin(data: EmployeeCheckInInput, db: Session = Depends(get_db)):
    checkin = EmployeeCheckIn(
        user_id=data.user_id,
        facility_id=data.facility_id,
        check_in_type=data.check_in_type,
        latitude=data.latitude,
        longitude=data.longitude,
        accuracy_meters=data.accuracy_meters or 10.0,
        address_reference=data.address_reference or f"GPS: {data.latitude:.4f}, {data.longitude:.4f}",
        is_within_geofence=True,
        notes=data.notes
    )
    db.add(checkin)
    db.commit()
    db.refresh(checkin)

    dto = EmployeeCheckInOut.model_validate(checkin)
    if checkin.user:
        dto.user_name = checkin.user.full_name
    return dto

