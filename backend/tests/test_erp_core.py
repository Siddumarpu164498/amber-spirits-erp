import os
import sys
import io
import pytest
from fastapi.testclient import TestClient
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.main import app

client = TestClient(app)

def test_health_check():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "healthy"

def test_auth_login():
    response = client.post("/api/v1/auth/login", json={
        "email": "admin@amberspirits.com",
        "password": "Amber@2026"
    })
    assert response.status_code == 200
    data = response.json()
    assert "access_token" in data
    assert data["role"] == "Super Admin"

def test_get_master_brands():
    response = client.get("/api/v1/products/brands")
    assert response.status_code == 200
    brands = response.json()
    brand_names = [b["name"] for b in brands]
    assert "Amber Horse Superior Whisky" in brand_names
    assert "Amber Spirits Ocean Blue Premium Whisky" in brand_names

def test_reference_a_purchase_order():
    response = client.get("/api/v1/procurement/purchase-orders")
    assert response.status_code == 200
    pos = response.json()
    assert len(pos) >= 1
    ref_po = next(p for p in pos if p["po_number"] == "PO-2026-AS-001")
    assert ref_po["supplier"]["legal_name"] == "Silver Prints Private Limited"
    assert ref_po["taxable_value"] == 134200.0
    assert ref_po["gst_amount"] == 24156.0
    assert ref_po["net_total"] == 158356.0

def test_reference_b_pet_stock_reports():
    response = client.get("/api/v1/inventory/pet-stock-reports")
    assert response.status_code == 200
    reports = response.json()
    assert len(reports) >= 2
    # Verify balance equation: Total = OB + Receipts
    for r in reports:
        assert round(r["total_available"], 2) == round(r["opening_balance"] + r["receipts"], 2)
        assert round(r["closing_balance"], 2) == round(r["total_available"] - r["utilised"] - r["wastage"], 2)

def test_excel_migration_engine():
    # Create sample Excel spreadsheet in memory simulating a branch PET stock report
    df = pd.DataFrame([
        {
            "Report Date": "2026-11-12",
            "Brand": "Amber Horse Superior Whisky",
            "Bottle Size": 750,
            "Material Name": "750 ML PET Bottle",
            "Opening Balance": 10000,
            "Receipts": 5000,
            "Total": 15000,
            "Utilised": 4000,
            "Wastage": 20,
            "Closing Balance": 10980,
            "Stock in Cases": 915.0
        }
    ])
    excel_file = io.BytesIO()
    df.to_excel(excel_file, index=False, engine='openpyxl')
    excel_file.seek(0)

    # Upload to staging
    response = client.post(
        "/api/v1/excel/upload",
        data={"facility_id": 1},
        files={"file": ("Branch_Secunderabad_PET.xlsx", excel_file.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")}
    )
    assert response.status_code == 200
    batch_data = response.json()
    batch_id = batch_data["id"]
    assert batch_data["valid_rows"] == 1
    assert batch_data["error_rows"] == 0

    # Preview batch
    preview_res = client.get(f"/api/v1/excel/batches/{batch_id}/preview")
    assert preview_res.status_code == 200
    preview_data = preview_res.json()
    assert preview_data["can_commit"] is True

    # Commit batch to live inventory
    commit_res = client.post(f"/api/v1/excel/batches/{batch_id}/commit")
    assert commit_res.status_code == 200
    assert commit_res.json()["status"] == "SUCCESS"

