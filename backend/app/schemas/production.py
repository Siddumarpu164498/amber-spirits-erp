from typing import Optional, List
from pydantic import BaseModel
from datetime import datetime

class ProductionOrderCreate(BaseModel):
    facility_id: int
    production_line_id: Optional[int] = None
    product_id: int
    bom_id: int
    planned_cases: int
    scheduled_start: Optional[datetime] = None
    scheduled_end: Optional[datetime] = None
    notes: Optional[str] = None

class ProductionOrderOut(BaseModel):
    id: int
    order_number: str
    facility_id: int
    production_line_id: Optional[int] = None
    product_id: int
    bom_id: int
    planned_cases: int
    planned_bottles: int
    scheduled_start: Optional[datetime] = None
    scheduled_end: Optional[datetime] = None
    status: str
    notes: Optional[str] = None
    created_at: datetime
    product_name: Optional[str] = None

    class Config:
        from_attributes = True

class ProductionBatchCreate(BaseModel):
    production_order_id: int
    actual_cases: int
    actual_bottles: int
    line_wastage_units: int = 0

class ProductionBatchOut(BaseModel):
    id: int
    batch_number: str
    production_order_id: int
    mfg_date: datetime
    actual_cases: int
    actual_bottles: int
    line_wastage_units: int
    line_wastage_percent: float
    qc_status: str
    released_to_saleable_fg: bool
    created_at: datetime

    class Config:
        from_attributes = True

