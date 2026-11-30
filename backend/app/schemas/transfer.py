from typing import Optional, List
from pydantic import BaseModel
from datetime import datetime

class StockTransferItemCreate(BaseModel):
    product_id: int
    batch_number: Optional[str] = None
    dispatched_cases: int

class StockTransferItemOut(BaseModel):
    id: int
    product_id: int
    batch_number: Optional[str] = None
    dispatched_cases: int
    received_cases: int
    damaged_cases: int
    product_name: Optional[str] = None

    class Config:
        from_attributes = True

class StockTransferCreate(BaseModel):
    source_facility_id: int
    destination_facility_id: int
    driver_name: Optional[str] = None
    driver_phone: Optional[str] = None
    excise_permit_no: Optional[str] = None
    notes: Optional[str] = None
    items: List[StockTransferItemCreate]

class StockTransferOut(BaseModel):
    id: int
    transfer_number: str
    source_facility_id: int
    destination_facility_id: int
    request_date: datetime
    dispatch_date: Optional[datetime] = None
    received_date: Optional[datetime] = None
    status: str
    driver_name: Optional[str] = None
    driver_phone: Optional[str] = None
    excise_permit_no: Optional[str] = None
    notes: Optional[str] = None
    source_facility_name: Optional[str] = None
    destination_facility_name: Optional[str] = None
    items: List[StockTransferItemOut] = []

    class Config:
        from_attributes = True

