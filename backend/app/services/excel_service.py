import hashlib
import json
import re
from datetime import datetime, date
from typing import Dict, Any, List, Tuple
import pandas as pd
from sqlalchemy.orm import Session
from sqlalchemy import select

from app.models.excel_staging import ExcelImportBatch, ExcelStagingRow
from app.models.organization import Facility
from app.models.product import Brand, Product, RawMaterial
from app.models.inventory import DailyPETStockReport, InventoryTransaction, StockBalance

class ExcelMigrationEngine:
    @staticmethod
    def calculate_file_hash(file_bytes: bytes) -> str:
        return hashlib.sha256(file_bytes).hexdigest()

    @staticmethod
    def process_and_stage_pet_stock(
        db: Session,
        facility_id: int,
        file_name: str,
        file_bytes: bytes,
        user_id: int
    ) -> ExcelImportBatch:
        file_hash = ExcelMigrationEngine.calculate_file_hash(file_bytes)
        
        # Read Excel using pandas without assuming headers
        import io
        excel_buffer = io.BytesIO(file_bytes)
        df_raw = pd.read_excel(excel_buffer, header=None, engine='openpyxl')

        # Pre-fetch brands
        brands_db = {b.name.strip().lower(): b for b in db.query(Brand).all()}
        # Standard default brand
        default_brand = db.query(Brand).filter(Brand.code == "AHW").first() or db.query(Brand).first()

        batch = ExcelImportBatch(
            file_name=file_name,
            file_hash=file_hash,
            facility_id=facility_id,
            target_module="PET_STOCK",
            status="VALIDATED",
            total_rows=len(df_raw),
            uploaded_by_id=user_id
        )
        db.add(batch)
        db.flush()

        current_brand = default_brand
        current_size = 750
        valid_count = 0
        error_count = 0

        # Helper to parse numbers safely
        def parse_num(v) -> float:
            if v is None or pd.isna(v):
                return 0.0
            try:
                # Remove commas, whitespace
                cleaned = str(v).replace(',', '').strip()
                return float(cleaned)
            except Exception:
                return 0.0

        for idx, row in df_raw.iterrows():
            vals = [None if pd.isna(v) else v for v in row.tolist()]
            raw_dict = {f"col_{i}": v for i, v in enumerate(vals) if v is not None}
            row_str = " ".join([str(v) for v in vals if v is not None]).strip().lower()

            # Skip empty rows
            if not row_str:
                continue

            # 1. Detect Brand section changes
            if "hyd blue" in row_str or "hbrw" in row_str:
                hb = db.query(Brand).filter(Brand.name.ilike("%hyderabad blue%")).first()
                if hb: current_brand = hb
            elif "ocbw" in row_str or "ocean blue" in row_str:
                ob = db.query(Brand).filter(Brand.name.ilike("%ocean blue%")).first()
                if ob: current_brand = ob
            elif "amber horse" in row_str:
                ah = db.query(Brand).filter(Brand.name.ilike("%amber horse%")).first()
                if ah: current_brand = ah
            elif "grape house" in row_str:
                gh = db.query(Brand).filter(Brand.name.ilike("%grape house%")).first()
                if gh: current_brand = gh

            # 2. Detect Bottle Size in col 0 or col 1
            c0_str = str(vals[0] if len(vals) > 0 and vals[0] is not None else "").strip()
            c1_str = str(vals[1] if len(vals) > 1 and vals[1] is not None else "").strip()
            
            size_match = re.search(r'(750|375|180|90)', c0_str + " " + c1_str)
            if size_match:
                current_size = int(size_match.group(1))

            # Skip header or decorative title rows
            if not c1_str or c1_str.lower() in ['item description', 'raw materials', 'finished goods', 'particulars']:
                continue
            if any(h in c1_str.lower() for h in ['statement', 'stocks', 'month of', 'total closing', 'eals value', 'job work']):
                continue
            if len(vals) > 3 and str(vals[3]).lower().startswith('ob '):
                continue

            # This is an actionable material row!
            item_desc = c1_str
            uom = str(vals[2]).strip() if len(vals) > 2 and vals[2] is not None else "PCS"
            
            ob = parse_num(vals[3] if len(vals) > 3 else 0)
            receipts = parse_num(vals[4] if len(vals) > 4 else 0)
            tot_raw = parse_num(vals[5] if len(vals) > 5 else 0)
            total = tot_raw if tot_raw > 0 else (ob + receipts)
            
            utilised = parse_num(vals[7] if len(vals) > 7 else 0)
            wastage = parse_num(vals[8] if len(vals) > 8 else 0)
            cb_raw = parse_num(vals[10] if len(vals) > 10 else 0)
            closing = cb_raw if cb_raw > 0 else (total - utilised - wastage)
            
            rate = parse_num(vals[11] if len(vals) > 11 else 0)
            stock_val = parse_num(vals[12] if len(vals) > 12 else (closing * rate))

            # Determine bottles per case
            bottles_per_case = 12 if current_size == 750 else (24 if current_size == 375 else (48 if current_size == 180 else 96))
            cases = round(closing / bottles_per_case, 2)
            wastage_pct = round((wastage / utilised * 100.0), 2) if utilised > 0 else 0.0

            # Find or auto-create Raw Material
            clean_item_code = re.sub(r'[^A-Za-z0-9]', '-', item_desc.upper())[:30].strip('-')
            mat = db.query(RawMaterial).filter(RawMaterial.name.ilike(f"%{item_desc[:25]}%")).first()
            if not mat:
                # Classify category
                cat = "BOTTLE" if "bottle" in item_desc.lower() else (
                    "FRONT_LABEL" if "label" in item_desc.lower() else (
                        "CAP" if "cap" in item_desc.lower() else (
                            "OUTER_BOX" if ("box" in item_desc.lower() or "ccbox" in item_desc.lower()) else (
                                "BOPP_TAPE" if "tape" in item_desc.lower() else "RAW_MATERIAL"
                            )
                        )
                    )
                )
                mat = RawMaterial(
                    category=cat,
                    item_code=f"RM-{clean_item_code}",
                    name=item_desc,
                    uom="ROLL" if "tape" in item_desc.lower() else ("PCS" if uom.lower() in ["nos", "pcs", "no"] else uom.upper()),
                    standard_rate=rate,
                    reorder_level=5000.0
                )
                db.add(mat)
                db.flush()

            parsed = {
                "report_date": date.today().isoformat(),
                "brand_id": current_brand.id,
                "brand_name": current_brand.name,
                "bottle_size_ml": current_size,
                "raw_material_id": mat.id,
                "raw_material_name": mat.name,
                "opening_balance": ob,
                "receipts": receipts,
                "total_available": total,
                "utilised": utilised,
                "wastage": wastage,
                "wastage_percentage": wastage_pct,
                "closing_balance": closing,
                "stock_in_cases": cases,
                "rate": rate,
                "stock_value": stock_val
            }

            valid_count += 1
            staging_row = ExcelStagingRow(
                batch_id=batch.id,
                row_index=idx + 1,
                raw_data_json=json.dumps(raw_dict, default=str),
                parsed_data_json=json.dumps(parsed, default=str),
                validation_errors=None,
                is_valid=True
            )
            db.add(staging_row)

        batch.valid_rows = valid_count
        batch.error_rows = 0
        batch.status = "VALIDATED"
        db.commit()
        db.refresh(batch)
        return batch

    @staticmethod
    def commit_batch_to_production(
        db: Session,
        batch_id: int,
        approved_by_user_id: int
    ) -> Tuple[int, str]:
        batch = db.query(ExcelImportBatch).filter(ExcelImportBatch.id == batch_id).first()
        if not batch:
            raise ValueError(f"Batch #{batch_id} not found")
        if batch.status == "COMMITTED":
            raise ValueError(f"Batch #{batch_id} has already been committed")

        staging_rows = db.query(ExcelStagingRow).filter(
            ExcelStagingRow.batch_id == batch_id,
            ExcelStagingRow.is_valid == True
        ).all()

        committed_count = 0
        for s_row in staging_rows:
            data = json.loads(s_row.parsed_data_json)
            rep_date = date.fromisoformat(data["report_date"])
            
            report = DailyPETStockReport(
                report_date=rep_date,
                facility_id=batch.facility_id,
                brand_id=data["brand_id"],
                bottle_size_ml=data["bottle_size_ml"],
                raw_material_id=data["raw_material_id"],
                opening_balance=data["opening_balance"],
                receipts=data["receipts"],
                total_available=data["total_available"],
                utilised=data["utilised"],
                wastage=data["wastage"],
                wastage_percentage=data["wastage_percentage"],
                closing_balance=data["closing_balance"],
                stock_in_cases=data["stock_in_cases"],
                status="APPROVED",
                notes=f"Imported from {batch.file_name} (Row {s_row.row_index})"
            )
            db.add(report)

            # Record in Ledger Transaction
            tx = InventoryTransaction(
                facility_id=batch.facility_id,
                transaction_type="EXCEL_MIGRATION",
                reference_doc_type="EXCEL_IMPORT",
                reference_doc_id=f"BATCH-{batch.id}-ROW-{s_row.row_index}",
                item_type="RAW_MATERIAL",
                item_id=data["raw_material_id"],
                quantity=data["closing_balance"],
                uom="PCS",
                performed_by_id=approved_by_user_id
            )
            db.add(tx)

            # Update real-time Stock Balance
            balance = db.query(StockBalance).filter(
                StockBalance.facility_id == batch.facility_id,
                StockBalance.item_type == "RAW_MATERIAL",
                StockBalance.item_id == data["raw_material_id"]
            ).first()

            if balance:
                balance.current_quantity = data["closing_balance"]
            else:
                new_bal = StockBalance(
                    facility_id=batch.facility_id,
                    item_type="RAW_MATERIAL",
                    item_id=data["raw_material_id"],
                    current_quantity=data["closing_balance"],
                    reserved_quantity=0.0,
                    uom="PCS"
                )
                db.add(new_bal)

            committed_count += 1

        batch.status = "COMMITTED"
        db.commit()
        return committed_count, f"Successfully committed {committed_count} verified rows to production inventory."
