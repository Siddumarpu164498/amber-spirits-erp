import os
import sys
from datetime import datetime, date, timezone

# Add backend directory to sys.path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.core.database import SessionLocal, Base, engine
from app.core.security import get_password_hash
from app.models.auth import User
from app.models.organization import Company, Facility, ProductionLine
from app.models.product import Brand, Product, RawMaterial, BillOfMaterial, BOMItem
from app.models.procurement import Supplier, PurchaseOrder, PurchaseOrderItem
from app.models.inventory import DailyPETStockReport, StockBalance

def seed_database():
    # 1. Create all database tables
    Base.metadata.create_all(bind=engine)
    
    session = SessionLocal()
    try:
        # Check if already seeded
        if session.query(Company).first():
            print("Database already contains data. Skipping initial seed.")
            return

        print("Seeding Amber Spirits Enterprise Master Data...")

        # 1. Company
        company = Company(
            legal_name="Amber Spirits Private Limited",
            trade_name="Amber Spirits",
            cin="U15549TG2020PTC145678",
            pan="AABCA1234F",
            gst_state_code="36" # Telangana
        )
        session.add(company)
        session.flush()

        # 2. Facilities (Central distillery, warehouse, and branches)
        central_facility = Facility(
            company_id=company.id,
            code="FAC-01",
            name="Amber Central Distillery & Bottling Plant (Sangareddy)",
            facility_type="MANUFACTURING",
            address="Plot 42-45, IDA Pashamylaram, Sangareddy, Telangana",
            state="Telangana",
            excise_license_no="TS-EXC-DIST-2020-098"
        )
        central_wh = Facility(
            company_id=company.id,
            code="WH-01",
            name="Amber Central Bonded Warehouse (Nacharam)",
            facility_type="CENTRAL_WH",
            address="Road No. 3, IDA Nacharam, Hyderabad, Telangana",
            state="Telangana",
            excise_license_no="TS-EXC-BOND-2020-112"
        )
        branch_secunderabad = Facility(
            company_id=company.id,
            code="BR-01",
            name="Secunderabad Depot & Branch",
            facility_type="BRANCH",
            address="Subhash Nagar, Secunderabad, Telangana",
            state="Telangana",
            excise_license_no="TS-EXC-DEPOT-2021-001"
        )
        branch_warangal = Facility(
            company_id=company.id,
            code="BR-02",
            name="Warangal Regional Branch Depot",
            facility_type="BRANCH",
            address="Hunter Road, Warangal, Telangana",
            state="Telangana",
            excise_license_no="TS-EXC-DEPOT-2021-002"
        )
        branch_nizamabad = Facility(
            company_id=company.id,
            code="BR-03",
            name="Nizamabad Branch Depot",
            facility_type="BRANCH",
            address="Bodhan Road, Nizamabad, Telangana",
            state="Telangana",
            excise_license_no="TS-EXC-DEPOT-2021-003"
        )
        session.add_all([central_facility, central_wh, branch_secunderabad, branch_warangal, branch_nizamabad])
        session.flush()

        # 3. Production Lines
        line1 = ProductionLine(
            facility_id=central_facility.id,
            line_number="LINE-1",
            name="High Speed Bottling Line (750ML / 375ML)",
            rated_bottles_per_hour=2400
        )
        line2 = ProductionLine(
            facility_id=central_facility.id,
            line_number="LINE-2",
            name="Compact High-Speed Line (180ML / 90ML)",
            rated_bottles_per_hour=3600
        )
        session.add_all([line1, line2])

        # 4. Users (Role-based enterprise personnel)
        default_pwd = get_password_hash("Amber@2026")
        admin_user = User(
            email="admin@amberspirits.com",
            password_hash=default_pwd,
            full_name="Rajesh Verma (Super Admin)",
            role="Super Admin",
            facility_id=central_facility.id
        )
        prod_mgr = User(
            email="production@amberspirits.com",
            password_hash=default_pwd,
            full_name="K. Satyanarayana (Production Manager)",
            role="Production Manager",
            facility_id=central_facility.id
        )
        wh_mgr = User(
            email="warehouse@amberspirits.com",
            password_hash=default_pwd,
            full_name="Suresh Goud (Central Warehouse Manager)",
            role="Warehouse Manager",
            facility_id=central_wh.id
        )
        branch_mgr = User(
            email="branch1@amberspirits.com",
            password_hash=default_pwd,
            full_name="P. Venkat Rao (Secunderabad Branch Manager)",
            role="Branch Manager",
            facility_id=branch_secunderabad.id
        )
        qc_mgr = User(
            email="qc@amberspirits.com",
            password_hash=default_pwd,
            full_name="Dr. Ananya Reddy (Quality Control Head)",
            role="Quality Control Manager",
            facility_id=central_facility.id
        )
        session.add_all([admin_user, prod_mgr, wh_mgr, branch_mgr, qc_mgr])
        session.flush()

        # 5. Reference Brands
        brand_amber_horse = Brand(name="Amber Horse Superior Whisky", code="AHW")
        brand_ocean_blue = Brand(name="Amber Spirits Ocean Blue Premium Whisky", code="OBW")
        brand_grape_house = Brand(name="Grape House Supreme Brandy", code="GHB")
        brand_hyd_blue = Brand(name="Hyderabad Blue Superior Whisky", code="HBW")
        brand_black_gold = Brand(name="Black & Gold", code="BGW")
        brand_bg_french = Brand(name="Black & Gold French Brandy", code="BGFB")
        session.add_all([
            brand_amber_horse, brand_ocean_blue, brand_grape_house, 
            brand_hyd_blue, brand_black_gold, brand_bg_french
        ])
        session.flush()

        # 6. Reference Products & Bottle Sizes (750ml, 375ml, 180ml, 90ml)
        products = [
            Product(brand_id=brand_amber_horse.id, name="Amber Horse Superior Whisky 750ml", sku_code="AHW-750", bottle_size_ml=750, bottles_per_case=12, standard_price=7200.0),
            Product(brand_id=brand_amber_horse.id, name="Amber Horse Superior Whisky 375ml", sku_code="AHW-375", bottle_size_ml=375, bottles_per_case=24, standard_price=7440.0),
            Product(brand_id=brand_amber_horse.id, name="Amber Horse Superior Whisky 180ml", sku_code="AHW-180", bottle_size_ml=180, bottles_per_case=48, standard_price=7680.0),
            Product(brand_id=brand_amber_horse.id, name="Amber Horse Superior Whisky 90ml", sku_code="AHW-090", bottle_size_ml=90, bottles_per_case=96, standard_price=7920.0),
            
            Product(brand_id=brand_ocean_blue.id, name="Ocean Blue Premium Whisky 750ml", sku_code="OBW-750", bottle_size_ml=750, bottles_per_case=12, standard_price=9600.0),
            Product(brand_id=brand_ocean_blue.id, name="Ocean Blue Premium Whisky 180ml", sku_code="OBW-180", bottle_size_ml=180, bottles_per_case=48, standard_price=10200.0),
            
            Product(brand_id=brand_grape_house.id, name="Grape House Supreme Brandy 750ml", sku_code="GHB-750", bottle_size_ml=750, bottles_per_case=12, standard_price=6800.0),
            Product(brand_id=brand_grape_house.id, name="Grape House Supreme Brandy 180ml", sku_code="GHB-180", bottle_size_ml=180, bottles_per_case=48, standard_price=7200.0),
        ]
        session.add_all(products)
        session.flush()

        # 7. Raw Materials Master
        rm_bottle_750 = RawMaterial(category="BOTTLE", item_code="RM-BOT-750", name="750 ML PET Bottle", uom="PCS", standard_rate=4.50, reorder_level=20000)
        rm_bottle_180 = RawMaterial(category="BOTTLE", item_code="RM-BOT-180", name="180 ML PET Bottle", uom="PCS", standard_rate=2.10, reorder_level=50000)
        rm_cap = RawMaterial(category="CAP", item_code="RM-CAP-28", name="28mm Tamper-Evident ROPP Cap", uom="PCS", standard_rate=0.85, reorder_level=50000)
        
        # Reference A Line Items (Silver Prints PO)
        rm_label_ahw_750 = RawMaterial(category="FRONT_LABEL", item_code="RM-LBL-AHW-750", name="750 ML Amber Horse Superior Whisky Label", uom="PCS", standard_rate=0.570, hsn_code="4821", reorder_level=30000)
        rm_label_ahw_180 = RawMaterial(category="FRONT_LABEL", item_code="RM-LBL-AHW-180", name="180 ML Amber Horse Superior Whisky Label", uom="PCS", standard_rate=0.200, hsn_code="4821", reorder_level=100000)
        
        rm_box_750 = RawMaterial(category="OUTER_BOX", item_code="RM-BOX-750", name="Corrugated Outer Box 750ML (12 Bottles)", uom="PCS", standard_rate=24.00, reorder_level=2000)
        rm_box_180 = RawMaterial(category="OUTER_BOX", item_code="RM-BOX-180", name="Corrugated Outer Box 180ML (48 Bottles)", uom="PCS", standard_rate=32.00, reorder_level=2000)
        rm_bopp_65m = RawMaterial(category="BOPP_TAPE", item_code="RM-BOPP-65M", name="BOPP Tape 65M Amber Branded", uom="ROLL", standard_rate=45.00, reorder_level=200)
        rm_bopp_650m = RawMaterial(category="BOPP_TAPE", item_code="RM-BOPP-650M", name="BOPP Tape 650M Machine Grade", uom="ROLL", standard_rate=380.00, reorder_level=50)

        session.add_all([
            rm_bottle_750, rm_bottle_180, rm_cap, 
            rm_label_ahw_750, rm_label_ahw_180,
            rm_box_750, rm_box_180, rm_bopp_65m, rm_bopp_650m
        ])
        session.flush()

        # 8. Bill of Materials (BOM)
        bom_ahw_750 = BillOfMaterial(
            product_id=products[0].id,
            version="v1.0",
            notes="Standard bottling BOM for 750ml (1 Case = 12 Bottles)"
        )
        session.add(bom_ahw_750)
        session.flush()

        bom_items_750 = [
            BOMItem(bom_id=bom_ahw_750.id, raw_material_id=rm_bottle_750.id, qty_per_case=12.0, allowable_wastage_percent=0.5),
            BOMItem(bom_id=bom_ahw_750.id, raw_material_id=rm_cap.id, qty_per_case=12.0, allowable_wastage_percent=0.5),
            BOMItem(bom_id=bom_ahw_750.id, raw_material_id=rm_label_ahw_750.id, qty_per_case=12.0, allowable_wastage_percent=0.75),
            BOMItem(bom_id=bom_ahw_750.id, raw_material_id=rm_box_750.id, qty_per_case=1.0, allowable_wastage_percent=0.2),
        ]
        session.add_all(bom_items_750)

        # 9. Supplier (Reference A: Silver Prints Pvt Ltd)
        supplier_silver_prints = Supplier(
            legal_name="Silver Prints Private Limited",
            trade_name="Silver Prints",
            gstin="36AAACS9876K1Z2",
            pan="AAACS9876K",
            contact_person="Ramesh Gupta",
            phone="+91 98490 12345",
            email="orders@silverprints.com",
            address="Plot No. 12, Industrial Estate, Sanathnagar, Hyderabad, Telangana",
            payment_terms_days=30
        )
        session.add(supplier_silver_prints)
        session.flush()

        # 10. Reference A: Purchase Order to Silver Prints Pvt Ltd
        ref_po = PurchaseOrder(
            po_number="PO-2026-AS-001",
            supplier_id=supplier_silver_prints.id,
            facility_id=central_facility.id,
            po_date=datetime.now(timezone.utc),
            status="APPROVED",
            taxable_value=134200.0,
            gst_rate=18.0,
            gst_amount=24156.0,
            net_total=158356.0,
            transport_method="By Road (Direct Delivery to Sangareddy Plant)",
            payment_terms="30 Days after receipt of materials",
            notes="Reference Document A: Silver Prints Order for Amber Horse Labels."
        )
        session.add(ref_po)
        session.flush()

        po_items = [
            PurchaseOrderItem(
                po_id=ref_po.id,
                raw_material_id=rm_label_ahw_750.id,
                description="750 ML Amber Horse Superior Whisky label",
                hsn_code="4821",
                ordered_qty=60000.0,
                unit_rate=0.570,
                line_total=34200.0,
                received_qty=60000.0
            ),
            PurchaseOrderItem(
                po_id=ref_po.id,
                raw_material_id=rm_label_ahw_180.id,
                description="180 ML Amber Horse Superior Whisky label",
                hsn_code="4821",
                ordered_qty=500000.0,
                unit_rate=0.200,
                line_total=100000.0,
                received_qty=500000.0
            )
        ]
        session.add_all(po_items)

        # 11. Initial Daily PET Stock Report (Reference B Baseline)
        pet_reports = [
            DailyPETStockReport(
                report_date=date.today(),
                facility_id=central_facility.id,
                brand_id=brand_amber_horse.id,
                bottle_size_ml=750,
                raw_material_id=rm_bottle_750.id,
                opening_balance=45000.0,
                receipts=20000.0,
                total_available=65000.0,
                utilised=12000.0,
                wastage=60.0,
                wastage_percentage=0.50,
                closing_balance=52940.0,
                stock_in_cases=4411.67,
                status="VERIFIED",
                notes="Reference B Baseline PET Stock Report"
            ),
            DailyPETStockReport(
                report_date=date.today(),
                facility_id=central_facility.id,
                brand_id=brand_amber_horse.id,
                bottle_size_ml=180,
                raw_material_id=rm_bottle_180.id,
                opening_balance=120000.0,
                receipts=50000.0,
                total_available=170000.0,
                utilised=48000.0,
                wastage=240.0,
                wastage_percentage=0.50,
                closing_balance=121760.0,
                stock_in_cases=2536.67,
                status="VERIFIED",
                notes="Reference B Baseline PET Stock Report"
            )
        ]
        session.add_all(pet_reports)

        # 12. Stock Balances
        session.add(StockBalance(
            facility_id=central_facility.id,
            item_type="RAW_MATERIAL",
            item_id=rm_bottle_750.id,
            current_quantity=52940.0,
            reserved_quantity=0.0,
            uom="PCS"
        ))
        session.add(StockBalance(
            facility_id=central_facility.id,
            item_type="RAW_MATERIAL",
            item_id=rm_bottle_180.id,
            current_quantity=121760.0,
            reserved_quantity=0.0,
            uom="PCS"
        ))

        session.commit()
        print("Master Data Seeding Completed Successfully!")
    except Exception as e:
        session.rollback()
        print(f"Error seeding database: {e}")
        raise e
    finally:
        session.close()

if __name__ == "__main__":
    seed_database()
