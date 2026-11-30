from typing import List, Optional
from datetime import date
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.models.inventory import DailyPETStockReport, InventoryTransaction, StockBalance
from app.models.product import Brand, RawMaterial
from app.schemas.inventory import (
    DailyPETStockReportCreate, DailyPETStockReportOut,
    InventoryTransactionOut, StockBalanceOut
)

router = APIRouter(prefix="/inventory", tags=["Inventory & Daily Stock"])

@router.get("/pet-stock-reports", response_model=List[DailyPETStockReportOut])
def get_pet_stock_reports(
    facility_id: Optional[int] = None,
    brand_id: Optional[int] = None,
    bottle_size_ml: Optional[int] = None,
    report_date: Optional[date] = None,
    db: Session = Depends(get_db)
):
    query = db.query(DailyPETStockReport)
    if facility_id:
        query = query.filter(DailyPETStockReport.facility_id == facility_id)
    if brand_id:
        query = query.filter(DailyPETStockReport.brand_id == brand_id)
    if bottle_size_ml:
        query = query.filter(DailyPETStockReport.bottle_size_ml == bottle_size_ml)
    if report_date:
        query = query.filter(DailyPETStockReport.report_date == report_date)
    
    results = query.order_by(DailyPETStockReport.report_date.desc(), DailyPETStockReport.id.desc()).all()
    
    out = []
    for r in results:
        dto = DailyPETStockReportOut.model_validate(r)
        if r.brand:
            dto.brand_name = r.brand.name
        if r.raw_material:
            dto.raw_material_name = r.raw_material.name
        out.append(dto)
    return out

@router.post("/pet-stock-reports", response_model=DailyPETStockReportOut)
def create_pet_stock_report(data: DailyPETStockReportCreate, db: Session = Depends(get_db)):
    tot = data.opening_balance + data.receipts
    cb = tot - data.utilised - data.wastage
    if cb < 0:
        raise HTTPException(status_code=400, detail="Closing balance cannot be negative")
    
    wastage_pct = (data.wastage / data.utilised * 100.0) if data.utilised > 0 else 0.0
    bottles_per_case = 12 if data.bottle_size_ml == 750 else (24 if data.bottle_size_ml == 375 else (48 if data.bottle_size_ml == 180 else 96))
    cases = round(cb / bottles_per_case, 2)

    report = DailyPETStockReport(
        report_date=data.report_date,
        facility_id=data.facility_id,
        brand_id=data.brand_id,
        bottle_size_ml=data.bottle_size_ml,
        raw_material_id=data.raw_material_id,
        opening_balance=data.opening_balance,
        receipts=data.receipts,
        total_available=tot,
        utilised=data.utilised,
        wastage=data.wastage,
        wastage_percentage=round(wastage_pct, 2),
        closing_balance=cb,
        stock_in_cases=cases,
        status="VERIFIED",
        notes=data.notes
    )
    db.add(report)
    
    # Update real-time balance
    bal = db.query(StockBalance).filter(
        StockBalance.facility_id == data.facility_id,
        StockBalance.item_type == "RAW_MATERIAL",
        StockBalance.item_id == data.raw_material_id
    ).first()
    if bal:
        bal.current_quantity = cb
    else:
        new_bal = StockBalance(
            facility_id=data.facility_id,
            item_type="RAW_MATERIAL",
            item_id=data.raw_material_id,
            current_quantity=cb,
            reserved_quantity=0.0,
            uom="PCS"
        )
        db.add(new_bal)

    db.commit()
    db.refresh(report)
    
    dto = DailyPETStockReportOut.model_validate(report)
    if report.brand:
        dto.brand_name = report.brand.name
    if report.raw_material:
        dto.raw_material_name = report.raw_material.name
    return dto

@router.get("/stock-balances", response_model=List[StockBalanceOut])
def get_stock_balances(facility_id: Optional[int] = None, db: Session = Depends(get_db)):
    query = db.query(StockBalance)
    if facility_id:
        query = query.filter(StockBalance.facility_id == facility_id)
    balances = query.all()

    out = []
    for b in balances:
        dto = StockBalanceOut.model_validate(b)
        if b.item_type == "RAW_MATERIAL":
            rm = db.query(RawMaterial).filter(RawMaterial.id == b.item_id).first()
            if rm:
                dto.item_name = rm.name
        out.append(dto)
    return out

@router.get("/transactions", response_model=List[InventoryTransactionOut])
def get_inventory_transactions(facility_id: Optional[int] = None, db: Session = Depends(get_db)):
    query = db.query(InventoryTransaction)
    if facility_id:
        query = query.filter(InventoryTransaction.facility_id == facility_id)
    return query.order_by(InventoryTransaction.timestamp.desc()).limit(100).all()

