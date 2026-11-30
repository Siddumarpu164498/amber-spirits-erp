from typing import List, Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.models.transfer import StockTransfer, StockTransferItem, Vehicle
from app.models.product import Product
from app.models.organization import Facility
from app.models.inventory import InventoryTransaction, StockBalance
from app.schemas.transfer import StockTransferCreate, StockTransferOut

router = APIRouter(prefix="/transfers", tags=["Inter-Branch Stock Transfers"])

@router.get("", response_model=List[StockTransferOut])
def get_transfers(facility_id: Optional[int] = None, db: Session = Depends(get_db)):
    query = db.query(StockTransfer)
    if facility_id:
        query = query.filter(
            (StockTransfer.source_facility_id == facility_id) | 
            (StockTransfer.destination_facility_id == facility_id)
        )
    transfers = query.order_by(StockTransfer.created_at.desc()).all()

    out = []
    for t in transfers:
        dto = StockTransferOut.model_validate(t)
        if t.source_facility:
            dto.source_facility_name = t.source_facility.name
        if t.destination_facility:
            dto.destination_facility_name = t.destination_facility.name
        out.append(dto)
    return out

@router.post("", response_model=StockTransferOut)
def create_stock_transfer(data: StockTransferCreate, db: Session = Depends(get_db)):
    count = db.query(StockTransfer).count() + 1
    transfer_num = f"TRF-2026-{count:04d}"

    transfer = StockTransfer(
        transfer_number=transfer_num,
        source_facility_id=data.source_facility_id,
        destination_facility_id=data.destination_facility_id,
        driver_name=data.driver_name,
        driver_phone=data.driver_phone,
        excise_permit_no=data.excise_permit_no or f"TS-EXC-TP-2026-{count:04d}",
        status="IN_TRANSIT",
        dispatch_date=datetime.now(timezone.utc),
        notes=data.notes
    )
    db.add(transfer)
    db.flush()

    for item in data.items:
        t_item = StockTransferItem(
            stock_transfer_id=transfer.id,
            product_id=item.product_id,
            batch_number=item.batch_number,
            dispatched_cases=item.dispatched_cases,
            received_cases=0,
            damaged_cases=0
        )
        db.add(t_item)

        # Deduct from source facility
        bal = db.query(StockBalance).filter(
            StockBalance.facility_id == data.source_facility_id,
            StockBalance.item_type == "FINISHED_GOODS",
            StockBalance.item_id == item.product_id
        ).first()
        if bal:
            bal.current_quantity = max(0.0, bal.current_quantity - item.dispatched_cases)

        # Record In-Transit Ledger Transaction
        tx = InventoryTransaction(
            facility_id=data.source_facility_id,
            transaction_type="TRANSFER_OUT",
            reference_doc_type="TRANSFER",
            reference_doc_id=transfer_num,
            item_type="FINISHED_GOODS",
            item_id=item.product_id,
            quantity=-float(item.dispatched_cases),
            uom="CASES"
        )
        db.add(tx)

    db.commit()
    db.refresh(transfer)

    dto = StockTransferOut.model_validate(transfer)
    if transfer.source_facility:
        dto.source_facility_name = transfer.source_facility.name
    if transfer.destination_facility:
        dto.destination_facility_name = transfer.destination_facility.name
    return dto

@router.post("/{transfer_id}/receive", response_model=StockTransferOut)
def receive_stock_transfer(transfer_id: int, db: Session = Depends(get_db)):
    transfer = db.query(StockTransfer).filter(StockTransfer.id == transfer_id).first()
    if not transfer:
        raise HTTPException(status_code=404, detail="Stock transfer not found")
    if transfer.status == "RECEIVED":
        raise HTTPException(status_code=400, detail="Transfer has already been received")

    for item in transfer.items:
        item.received_cases = item.dispatched_cases

        # Credit destination branch Finished Goods
        bal = db.query(StockBalance).filter(
            StockBalance.facility_id == transfer.destination_facility_id,
            StockBalance.item_type == "FINISHED_GOODS",
            StockBalance.item_id == item.product_id
        ).first()
        if bal:
            bal.current_quantity += item.received_cases
        else:
            new_bal = StockBalance(
                facility_id=transfer.destination_facility_id,
                item_type="FINISHED_GOODS",
                item_id=item.product_id,
                current_quantity=float(item.received_cases),
                reserved_quantity=0.0,
                uom="CASES"
            )
            db.add(new_bal)

        # Record Ledger Transaction at destination
        tx = InventoryTransaction(
            facility_id=transfer.destination_facility_id,
            transaction_type="TRANSFER_IN",
            reference_doc_type="TRANSFER",
            reference_doc_id=transfer.transfer_number,
            item_type="FINISHED_GOODS",
            item_id=item.product_id,
            quantity=float(item.received_cases),
            uom="CASES"
        )
        db.add(tx)

    transfer.status = "RECEIVED"
    transfer.received_date = datetime.now(timezone.utc)
    db.commit()
    db.refresh(transfer)

    dto = StockTransferOut.model_validate(transfer)
    if transfer.source_facility:
        dto.source_facility_name = transfer.source_facility.name
    if transfer.destination_facility:
        dto.destination_facility_name = transfer.destination_facility.name
    return dto

