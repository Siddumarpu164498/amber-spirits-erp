from typing import Optional, List
from pydantic import BaseModel
from datetime import datetime

class SupplierBase(BaseModel):
    legal_name: str
    trade_name: Optional[str] = None
    gstin: str
    pan: Optional[str] = None
    contact_person: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    payment_terms_days: int = 30
    is_active: bool = True

class SupplierCreate(SupplierBase):
    pass

class SupplierOut(SupplierBase):
    id: int

    class Config:
        from_attributes = True

class PurchaseOrderItemBase(BaseModel):
    raw_material_id: int
    description: Optional[str] = None
    hsn_code: str = "4821"
    ordered_qty: float
    unit_rate: float

class PurchaseOrderItemCreate(PurchaseOrderItemBase):
    pass

class PurchaseOrderItemOut(PurchaseOrderItemBase):
    id: int
    po_id: int
    line_total: float
    received_qty: float
    raw_material_name: Optional[str] = None

    class Config:
        from_attributes = True

class PurchaseOrderCreate(BaseModel):
    supplier_id: int
    facility_id: int
    po_date: Optional[datetime] = None
    delivery_deadline: Optional[datetime] = None
    gst_rate: float = 18.0
    transport_method: str = "By Road"
    payment_terms: str = "30 Days after receipt of materials"
    notes: Optional[str] = None
    items: List[PurchaseOrderItemCreate]

class PurchaseOrderOut(BaseModel):
    id: int
    po_number: str
    supplier_id: int
    facility_id: int
    po_date: datetime
    delivery_deadline: Optional[datetime] = None
    status: str
    taxable_value: float
    gst_rate: float
    gst_amount: float
    net_total: float
    transport_method: str
    payment_terms: str
    notes: Optional[str] = None
    created_at: datetime
    supplier: Optional[SupplierOut] = None
    items: List[PurchaseOrderItemOut] = []

    class Config:
        from_attributes = True

class GRNItemCreate(BaseModel):
    po_item_id: int
    raw_material_id: int
    received_qty: float
    accepted_qty: float
    rejected_qty: float = 0.0
    damaged_qty: float = 0.0
    batch_lot_no: Optional[str] = None
    remarks: Optional[str] = None

class GRNCreate(BaseModel):
    po_id: int
    facility_id: int
    delivery_challan_no: Optional[str] = None
    supplier_invoice_no: Optional[str] = None
    vehicle_no: Optional[str] = None
    notes: Optional[str] = None
    items: List[GRNItemCreate]

class GRNItemOut(BaseModel):
    id: int
    po_item_id: int
    raw_material_id: int
    received_qty: float
    accepted_qty: float
    rejected_qty: float
    damaged_qty: float
    batch_lot_no: Optional[str] = None
    remarks: Optional[str] = None

    class Config:
        from_attributes = True

class GRNOut(BaseModel):
    id: int
    grn_number: str
    po_id: int
    facility_id: int
    receipt_date: datetime
    delivery_challan_no: Optional[str] = None
    supplier_invoice_no: Optional[str] = None
    vehicle_no: Optional[str] = None
    status: str
    notes: Optional[str] = None
    items: List[GRNItemOut] = []

    class Config:
        from_attributes = True

