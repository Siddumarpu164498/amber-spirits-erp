from fastapi import APIRouter
from app.api.v1.auth import router as auth_router
from app.api.v1.organization import router as org_router
from app.api.v1.products import router as prod_router
from app.api.v1.procurement import router as proc_router
from app.api.v1.inventory import router as inv_router
from app.api.v1.production import router as mfg_router
from app.api.v1.transfers import router as trf_router
from app.api.v1.excel_migration import router as excel_router
from app.api.v1.dashboard import router as dash_router
from app.api.v1.telemetry import router as telemetry_router

api_router = APIRouter()

api_router.include_router(auth_router)
api_router.include_router(org_router)
api_router.include_router(prod_router)
api_router.include_router(proc_router)
api_router.include_router(inv_router)
api_router.include_router(mfg_router)
api_router.include_router(trf_router)
api_router.include_router(excel_router)
api_router.include_router(dash_router)
api_router.include_router(telemetry_router)

