from typing import List
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.models.organization import Company, Facility, ProductionLine
from app.schemas.organization import CompanyOut, FacilityOut, ProductionLineOut

router = APIRouter(prefix="/organization", tags=["Organization"])

@router.get("/companies", response_model=List[CompanyOut])
def get_companies(db: Session = Depends(get_db)):
    return db.query(Company).all()

@router.get("/facilities", response_model=List[FacilityOut])
def get_facilities(db: Session = Depends(get_db)):
    return db.query(Facility).all()

@router.get("/facilities/{facility_id}/lines", response_model=List[ProductionLineOut])
def get_facility_lines(facility_id: int, db: Session = Depends(get_db)):
    return db.query(ProductionLine).filter(ProductionLine.facility_id == facility_id).all()

