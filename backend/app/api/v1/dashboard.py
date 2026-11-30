from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import func
from app.core.database import get_db
from app.models.organization import Facility
from app.models.product import Brand, Product
from app.models.procurement import PurchaseOrder
from app.models.inventory import DailyPETStockReport, StockBalance
from app.models.production import ProductionOrder, ProductionBatch
from app.models.transfer import StockTransfer

router = APIRouter(prefix="/dashboard", tags=["Central Management Dashboard"])

@router.get("/metrics")
def get_dashboard_metrics(db: Session = Depends(get_db)):
    # 1. Total Facilities & Branches
    total_facilities = db.query(Facility).count()
    branch_count = db.query(Facility).filter(Facility.facility_type == "BRANCH").count()

    # 2. Total Production
    total_prod_cases = db.query(func.sum(ProductionBatch.actual_cases)).scalar() or 0
    total_prod_bottles = db.query(func.sum(ProductionBatch.actual_bottles)).scalar() or 0

    # 3. Finished Goods in Stock
    fg_stock_cases = db.query(func.sum(StockBalance.current_quantity)).filter(
        StockBalance.item_type == "FINISHED_GOODS"
    ).scalar() or 0

    # 4. Pending Purchase Orders & Spend
    pending_pos = db.query(PurchaseOrder).filter(PurchaseOrder.status.in_(["SUBMITTED", "APPROVED"])).count()
    total_po_commitment = db.query(func.sum(PurchaseOrder.net_total)).scalar() or 0.0

    # 5. Wastage Average
    avg_wastage = db.query(func.avg(DailyPETStockReport.wastage_percentage)).scalar() or 0.50

    # 6. Active Stock Transfers
    in_transit_transfers = db.query(StockTransfer).filter(StockTransfer.status == "IN_TRANSIT").count()

    # 7. Facility-wise Stock Overview
    facilities = db.query(Facility).all()
    facility_breakdown = []
    for f in facilities:
        fg_qty = db.query(func.sum(StockBalance.current_quantity)).filter(
            StockBalance.facility_id == f.id,
            StockBalance.item_type == "FINISHED_GOODS"
        ).scalar() or 0
        facility_breakdown.append({
            "facility_id": f.id,
            "facility_name": f.name,
            "facility_type": f.facility_type,
            "fg_cases_stock": fg_qty
        })

    # 8. Top Brands
    brands = db.query(Brand).all()
    brand_list = [{"id": b.id, "name": b.name, "code": b.code} for b in brands]

    return {
        "summary": {
            "total_facilities": total_facilities,
            "branch_count": branch_count,
            "total_production_cases": int(total_prod_cases),
            "total_production_bottles": int(total_prod_bottles),
            "finished_goods_cases": int(fg_stock_cases),
            "pending_purchase_orders": pending_pos,
            "total_po_commitment_inr": round(float(total_po_commitment), 2),
            "average_wastage_percent": round(float(avg_wastage), 2),
            "in_transit_transfers": in_transit_transfers
        },
        "facility_breakdown": facility_breakdown,
        "brands": brand_list
    }

