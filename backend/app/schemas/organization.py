from typing import Optional, List
from pydantic import BaseModel
from datetime import datetime

class CompanyOut(BaseModel):
    id: int
    legal_name: str
    trade_name: Optional[str] = None
    cin: Optional[str] = None
    pan: Optional[str] = None
    gst_state_code: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True

class FacilityBase(BaseModel):
    code: str
    name: str
    facility_type: str
    address: Optional[str] = None
    state: str = "Telangana"
    excise_license_no: Optional[str] = None
    is_active: bool = True

class FacilityCreate(FacilityBase):
    company_id: int

class FacilityOut(FacilityBase):
    id: int
    company_id: int
    created_at: datetime

    class Config:
        from_attributes = True

class ProductionLineOut(BaseModel):
    id: int
    facility_id: int
    line_number: str
    name: str
    rated_bottles_per_hour: int
    is_active: bool

    class Config:
        from_attributes = True

