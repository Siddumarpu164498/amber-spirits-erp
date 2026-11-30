from typing import List
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form
from sqlalchemy.orm import Session
import json

from app.core.database import get_db
from app.models.excel_staging import ExcelImportBatch, ExcelStagingRow
from app.services.excel_service import ExcelMigrationEngine
from app.schemas.excel_migration import ExcelImportBatchOut, ExcelPreviewResponse, ExcelStagingRowOut

router = APIRouter(prefix="/excel", tags=["Excel Migration Engine (Module 19)"])

@router.get("/batches", response_model=List[ExcelImportBatchOut])
def get_import_batches(facility_id: int = None, db: Session = Depends(get_db)):
    query = db.query(ExcelImportBatch)
    if facility_id:
        query = query.filter(ExcelImportBatch.facility_id == facility_id)
    batches = query.order_by(ExcelImportBatch.created_at.desc()).all()
    
    out = []
    for b in batches:
        dto = ExcelImportBatchOut.model_validate(b)
        if b.facility:
            dto.facility_name = b.facility.name
        out.append(dto)
    return out

@router.post("/upload", response_model=ExcelImportBatchOut)
async def upload_excel_report(
    facility_id: int = Form(...),
    file: UploadFile = File(...),
    db: Session = Depends(get_db)
):
    if not file.filename.endswith((".xlsx", ".xls")):
        raise HTTPException(status_code=400, detail="Only Excel files (.xlsx, .xls) are supported")

    content = await file.read()
    try:
        batch = ExcelMigrationEngine.process_and_stage_pet_stock(
            db=db,
            facility_id=facility_id,
            file_name=file.filename,
            file_bytes=content,
            user_id=1 # Default controller / admin
        )
        dto = ExcelImportBatchOut.model_validate(batch)
        if batch.facility:
            dto.facility_name = batch.facility.name
        return dto
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to process Excel spreadsheet: {str(e)}")

@router.get("/batches/{batch_id}/preview", response_model=ExcelPreviewResponse)
def preview_batch(batch_id: int, db: Session = Depends(get_db)):
    batch = db.query(ExcelImportBatch).filter(ExcelImportBatch.id == batch_id).first()
    if not batch:
        raise HTTPException(status_code=404, detail="Batch not found")

    rows = db.query(ExcelStagingRow).filter(ExcelStagingRow.batch_id == batch_id).order_by(ExcelStagingRow.row_index).all()
    
    row_dtos = []
    for r in rows:
        row_dtos.append(ExcelStagingRowOut(
            id=r.id,
            batch_id=r.batch_id,
            row_index=r.row_index,
            raw_data=json.loads(r.raw_data_json) if r.raw_data_json else {},
            parsed_data=json.loads(r.parsed_data_json) if r.parsed_data_json else {},
            validation_errors=r.validation_errors,
            is_valid=r.is_valid
        ))

    batch_dto = ExcelImportBatchOut.model_validate(batch)
    if batch.facility:
        batch_dto.facility_name = batch.facility.name

    return ExcelPreviewResponse(
        batch=batch_dto,
        rows=row_dtos,
        can_commit=(batch.status == "VALIDATED" and batch.error_rows == 0)
    )

@router.post("/batches/{batch_id}/commit")
def commit_batch(batch_id: int, db: Session = Depends(get_db)):
    try:
        count, msg = ExcelMigrationEngine.commit_batch_to_production(
            db=db,
            batch_id=batch_id,
            approved_by_user_id=1
        )
        return {"status": "SUCCESS", "message": msg, "committed_rows": count}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Commit failed: {str(e)}")

