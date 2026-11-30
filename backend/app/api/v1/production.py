from typing import List, Optional
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.models.production import ProductionOrder, ProductionBatch, ProductionMaterialConsumption
from app.models.product import Product, BillOfMaterial, BOMItem
from app.models.inventory import InventoryTransaction, StockBalance
from app.schemas.production import (
    ProductionOrderCreate, ProductionOrderOut, 
    ProductionBatchCreate, ProductionBatchOut
)

router = APIRouter(prefix="/production", tags=["Manufacturing & Production Planning"])

@router.get("/orders", response_model=List[ProductionOrderOut])
def get_production_orders(facility_id: Optional[int] = None, status: Optional[str] = None, db: Session = Depends(get_db)):
    query = db.query(ProductionOrder)
    if facility_id:
        query = query.filter(ProductionOrder.facility_id == facility_id)
    if status:
        query = query.filter(ProductionOrder.status == status)
    orders = query.order_by(ProductionOrder.created_at.desc()).all()
    
    out = []
    for o in orders:
        dto = ProductionOrderOut.model_validate(o)
        if o.product:
            dto.product_name = o.product.name
        out.append(dto)
    return out

@router.post("/orders", response_model=ProductionOrderOut)
def create_production_order(data: ProductionOrderCreate, db: Session = Depends(get_db)):
    prod = db.query(Product).filter(Product.id == data.product_id).first()
    if not prod:
        raise HTTPException(status_code=404, detail="Product not found")

    order_count = db.query(ProductionOrder).count() + 1
    order_number = f"PRD-2026-{order_count:04d}"
    planned_bottles = data.planned_cases * prod.bottles_per_case

    # Verify BOM exists
    bom = db.query(BillOfMaterial).filter(BillOfMaterial.id == data.bom_id).first()
    if not bom:
        raise HTTPException(status_code=404, detail="Bill of Materials not found")

    order = ProductionOrder(
        order_number=order_number,
        facility_id=data.facility_id,
        production_line_id=data.production_line_id,
        product_id=data.product_id,
        bom_id=data.bom_id,
        planned_cases=data.planned_cases,
        planned_bottles=planned_bottles,
        scheduled_start=data.scheduled_start,
        scheduled_end=data.scheduled_end,
        status="APPROVED",
        notes=data.notes
    )
    db.add(order)
    db.flush()

    # Calculate and reserve BOM raw materials
    for b_item in bom.items:
        required_qty = data.planned_cases * b_item.qty_per_case
        consumption = ProductionMaterialConsumption(
            production_order_id=order.id,
            raw_material_id=b_item.raw_material_id,
            issued_qty=required_qty,
            consumed_qty=0.0,
            wastage_qty=0.0,
            returned_qty=0.0,
            variance_qty=0.0
        )
        db.add(consumption)

        # Soft reserve in stock balance
        bal = db.query(StockBalance).filter(
            StockBalance.facility_id == data.facility_id,
            StockBalance.item_type == "RAW_MATERIAL",
            StockBalance.item_id == b_item.raw_material_id
        ).first()
        if bal:
            bal.reserved_quantity += required_qty

    db.commit()
    db.refresh(order)

    dto = ProductionOrderOut.model_validate(order)
    dto.product_name = prod.name
    return dto

@router.post("/orders/{order_id}/complete-batch", response_model=ProductionBatchOut)
def complete_production_batch(order_id: int, data: ProductionBatchCreate, db: Session = Depends(get_db)):
    order = db.query(ProductionOrder).filter(ProductionOrder.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Production order not found")

    batch_count = db.query(ProductionBatch).count() + 1
    batch_number = f"BATCH-26-{batch_count:04d}"
    
    wastage_pct = (data.line_wastage_units / data.actual_bottles * 100.0) if data.actual_bottles > 0 else 0.0

    batch = ProductionBatch(
        batch_number=batch_number,
        production_order_id=order.id,
        actual_cases=data.actual_cases,
        actual_bottles=data.actual_bottles,
        line_wastage_units=data.line_wastage_units,
        line_wastage_percent=round(wastage_pct, 2),
        qc_status="PASSED", # Passed QC inspection
        released_to_saleable_fg=True
    )
    db.add(batch)

    # ENTER ONCE — VALIDATE ONCE — REFLECT EVERYWHERE:
    # Post produced Finished Goods into Inventory Ledger
    tx = InventoryTransaction(
        facility_id=order.facility_id,
        transaction_type="PROD_RECEIPT",
        reference_doc_type="PROD_ORDER",
        reference_doc_id=batch_number,
        item_type="FINISHED_GOODS",
        item_id=order.product_id,
        batch_number=batch_number,
        quantity=data.actual_cases,
        uom="CASES"
    )
    db.add(tx)

    # Update Finished Goods balance
    bal = db.query(StockBalance).filter(
        StockBalance.facility_id == order.facility_id,
        StockBalance.item_type == "FINISHED_GOODS",
        StockBalance.item_id == order.product_id
    ).first()
    if bal:
        bal.current_quantity += data.actual_cases
    else:
        new_bal = StockBalance(
            facility_id=order.facility_id,
            item_type="FINISHED_GOODS",
            item_id=order.product_id,
            current_quantity=data.actual_cases,
            reserved_quantity=0.0,
            uom="CASES"
        )
        db.add(new_bal)

    order.status = "COMPLETED"
    db.commit()
    db.refresh(batch)
    return batch

