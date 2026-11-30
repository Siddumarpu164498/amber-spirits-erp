from typing import Optional, List, Any
from pydantic import BaseModel
from datetime import datetime

class ExcelStagingRowOut(BaseModel):
    id: int
    batch_id: int
    row_index: int
    raw_data: Any
    parsed_data: Optional[Any] = None
    validation_errors: Optional[str] = None
    is_valid: bool

    class Config:
        from_attributes = True

class ExcelImportBatchOut(BaseModel):
    id: int
    file_name: str
    file_hash: str
    facility_id: int
    target_module: str
    status: str
    total_rows: int
    valid_rows: int
    error_rows: int
    created_at: datetime
    facility_name: Optional[str] = None

    class Config:
        from_attributes = True

class ExcelPreviewResponse(BaseModel):
    batch: ExcelImportBatchOut
    rows: List[ExcelStagingRowOut]
    can_commit: bool

