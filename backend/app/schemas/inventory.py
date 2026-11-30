from typing import Optional
from pydantic import BaseModel
from datetime import datetime, date

class DailyPETStockReportCreate(BaseModel):
    report_date: date
    facility_id: int
    brand_id: int
    bottle_size_ml: int
    raw_material_id: int
    opening_balance: float
    receipts: float = 0.0
    utilised: float = 0.0
    wastage: float = 0.0
    notes: Optional[str] = None

class DailyPETStockReportOut(BaseModel):
    id: int
    report_date: date
    facility_id: int
    brand_id: int
    bottle_size_ml: int
    raw_material_id: int
    opening_balance: float
    receipts: float
    total_available: float
    utilised: float
    wastage: float
    wastage_percentage: float
    closing_balance: float
    stock_in_cases: float
    status: str
    notes: Optional[str] = None
    brand_name: Optional[str] = None
    raw_material_name: Optional[str] = None

    class Config:
        from_attributes = True

class InventoryTransactionOut(BaseModel):
    id: int
    facility_id: int
    transaction_type: str
    reference_doc_type: str
    reference_doc_id: str
    item_type: str
    item_id: int
    batch_number: Optional[str] = None
    quantity: float
    uom: str
    source_location: Optional[str] = None
    destination_location: Optional[str] = None
    timestamp: datetime

    class Config:
        from_attributes = True

class StockBalanceOut(BaseModel):
    id: int
    facility_id: int
    item_type: str
    item_id: int
    item_name: Optional[str] = None
    current_quantity: float
    reserved_quantity: float
    uom: str
    updated_at: datetime

    class Config:
        from_attributes = True

