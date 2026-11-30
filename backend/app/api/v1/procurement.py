from typing import List, Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.models.procurement import Supplier, PurchaseOrder, PurchaseOrderItem, GoodsReceiptNote, GRNItem
from app.models.inventory import InventoryTransaction, StockBalance
from app.schemas.procurement import (
    SupplierOut, PurchaseOrderCreate, PurchaseOrderOut, 
    GRNCreate, GRNOut
)

router = APIRouter(prefix="/procurement", tags=["Procurement & GRN"])

@router.get("/suppliers", response_model=List[SupplierOut])
def get_suppliers(db: Session = Depends(get_db)):
    return db.query(Supplier).all()

@router.get("/purchase-orders", response_model=List[PurchaseOrderOut])
def get_purchase_orders(facility_id: Optional[int] = None, status: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(PurchaseOrder)
    if facility_id:
        query = query.filter(PurchaseOrder.facility_id == facility_id)
    if status:
        query = query.filter(PurchaseOrder.status == status)
    return query.order_by(PurchaseOrder.created_at.desc()).all()

@router.get("/purchase-orders/{po_id}", response_model=PurchaseOrderOut)
def get_purchase_order(po_id: int, db: Session = Depends(get_db)):
    po = db.query(PurchaseOrder).filter(PurchaseOrder.id == po_id).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase order not found")
    return po

@router.post("/purchase-orders", response_model=PurchaseOrderOut)
def create_purchase_order(po_data: PurchaseOrderCreate, db: Session = Depends(get_db)):
    po_count = db.query(PurchaseOrder).count() + 1
    po_number = f"PO-2026-AS-{po_count:03d}"
    
    taxable_val = sum(item.ordered_qty * item.unit_rate for item in po_data.items)
    gst_amt = taxable_val * (po_data.gst_rate / 100.0)
    net_tot = taxable_val + gst_amt

    po = PurchaseOrder(
        po_number=po_number,
        supplier_id=po_data.supplier_id,
        facility_id=po_data.facility_id,
        po_date=po_data.po_date or datetime.now(timezone.utc),
        delivery_deadline=po_data.delivery_deadline,
        status="APPROVED",
        taxable_value=taxable_val,
        gst_rate=po_data.gst_rate,
        gst_amount=gst_amt,
        net_total=net_tot,
        transport_method=po_data.transport_method,
        payment_terms=po_data.payment_terms,
        notes=po_data.notes
    )
    db.add(po)
    db.flush()

    for item in po_data.items:
        line_total = item.ordered_qty * item.unit_rate
        po_item = PurchaseOrderItem(
            po_id=po.id,
            raw_material_id=item.raw_material_id,
            description=item.description,
            hsn_code=item.hsn_code,
            ordered_qty=item.ordered_qty,
            unit_rate=item.unit_rate,
            line_total=line_total,
            received_qty=0.0
        )
        db.add(po_item)

    db.commit()
    db.refresh(po)
    return po

@router.post("/goods-receipt-notes", response_model=GRNOut)
def create_goods_receipt_note(grn_data: GRNCreate, db: Session = Depends(get_db)):
    grn_count = db.query(GoodsReceiptNote).count() + 1
    grn_number = f"GRN-2026-{grn_count:04d}"

    grn = GoodsReceiptNote(
        grn_number=grn_number,
        po_id=grn_data.po_id,
        facility_id=grn_data.facility_id,
        delivery_challan_no=grn_data.delivery_challan_no,
        supplier_invoice_no=grn_data.supplier_invoice_no,
        vehicle_no=grn_data.vehicle_no,
        status="POSTED",
        notes=grn_data.notes
    )
    db.add(grn)
    db.flush()

    for item in grn_data.items:
        grn_item = GRNItem(
            grn_id=grn.id,
            po_item_id=item.po_item_id,
            raw_material_id=item.raw_material_id,
            received_qty=item.received_qty,
            accepted_qty=item.accepted_qty,
            rejected_qty=item.rejected_qty,
            damaged_qty=item.damaged_qty,
            batch_lot_no=item.batch_lot_no,
            remarks=item.remarks
        )
        db.add(grn_item)

        # Update PO Item received qty
        po_item = db.query(PurchaseOrderItem).filter(PurchaseOrderItem.id == item.po_item_id).first()
        if po_item:
            po_item.received_qty += item.received_qty

        # Post accepted quantity into Stock Ledger & Stock Balance
        if item.accepted_qty > 0:
            tx = InventoryTransaction(
                facility_id=grn_data.facility_id,
                transaction_type="GRN_RECEIPT",
                reference_doc_type="GRN",
                reference_doc_id=grn_number,
                item_type="RAW_MATERIAL",
                item_id=item.raw_material_id,
                batch_number=item.batch_lot_no,
                quantity=item.accepted_qty,
                uom="PCS"
            )
            db.add(tx)

            bal = db.query(StockBalance).filter(
                StockBalance.facility_id == grn_data.facility_id,
                StockBalance.item_type == "RAW_MATERIAL",
                StockBalance.item_id == item.raw_material_id
            ).first()
            if bal:
                bal.current_quantity += item.accepted_qty
            else:
                new_bal = StockBalance(
                    facility_id=grn_data.facility_id,
                    item_type="RAW_MATERIAL",
                    item_id=item.raw_material_id,
                    current_quantity=item.accepted_qty,
                    reserved_quantity=0.0,
                    uom="PCS"
                )
                db.add(new_bal)

    # Check if PO is fully received
    po = db.query(PurchaseOrder).filter(PurchaseOrder.id == grn_data.po_id).first()
    if po:
        all_received = all(i.received_qty >= i.ordered_qty for i in po.items)
        po.status = "FULLY_RECEIVED" if all_received else "PARTIALLY_RECEIVED"

    db.commit()
    db.refresh(grn)
    return grn

