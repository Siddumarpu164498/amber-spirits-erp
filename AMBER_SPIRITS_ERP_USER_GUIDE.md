# AMBER SPIRITS INTEGRATED MANUFACTURING ERP
## Complete Operator's Manual & Step-by-Step User Guide (v2.0)

Welcome to the **Amber Spirits Enterprise ERP Platform**. This comprehensive manual explains how to operate every functional module, execute manufacturing runs, assign drivers for inter-branch dispatches, monitor live GPS telematics, and migrate company Excel files into live inventory.

---

### Table of Contents
1. [System Access & Authentication](#1-system-access--authentication)
2. [Executive C-Suite Dashboard](#2-executive-c-suite-dashboard)
3. [PET Material Stock Ledger (Reference Document B)](#3-pet-material-stock-ledger-reference-document-b)
4. [Procurement & Purchase Orders (Reference Document A)](#4-procurement--purchase-orders-reference-document-a)
5. [Manufacturing, Bottling & QC Release (Modules 8 & 9)](#5-manufacturing-bottling--qc-release-modules-8--9)
6. [Inter-Branch Stock Transfers & Driver Assignment (Module 12)](#6-inter-branch-stock-transfers--driver-assignment-module-12)
7. [Live GPS Fleet Telematics (AIS-140) & Onboarding Drivers (Module 16)](#7-live-gps-fleet-telematics-ais-140--onboarding-drivers-module-16)
8. [Excel Management & Migration Engine (Module 19)](#8-excel-management--migration-engine-module-19)
9. [Master Catalogs, Brands & Packaging Specifications](#9-master-catalogs-brands--packaging-specifications)

---

### 1. System Access & Authentication

- **URL**: [http://127.0.0.1:8000](http://127.0.0.1:8000)
- **Interactive API Documentation (Swagger)**: [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)

#### Pre-Configured Enterprise Roles & Credentials:
| Role | Corporate Email | Password | Facility Scope |
|:---|:---|:---|:---|
| **Super Admin** | `admin@amberspirits.com` | `Amber@2026` | Enterprise-wide (All Plants & Depots) |
| **Production Manager** | `production@amberspirits.com` | `Amber@2026` | Bottling Lines 1 & 2 (Sangareddy Plant) |
| **Warehouse Head** | `warehouse@amberspirits.com` | `Amber@2026` | Nacharam Bonded Central Warehouse |
| **Branch Manager** | `branch1@amberspirits.com` | `Amber@2026` | Secunderabad Depot |

#### Sign-In Instructions:
1. Open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your web browser.
2. Click on any account under **"Quick Role Switcher"** (e.g., *Super Admin*).
3. Click the glowing button **"Sign In to ERP Portal"**.
4. **Facility Context**: Use the top-bar dropdown to switch operational view between the *Sangareddy Plant*, *Nacharam Central WH*, or regional branch depots (*Secunderabad, Warangal, Nizamabad*).

---

### 2. Executive C-Suite Dashboard

Provides real-time oversight of operations across the company's entire lifecycle:
- **Saleable Finished Goods Inventory**: Real-time cases across all bonded locations.
- **Bottling Line Output**: Current bottling pace across Line 1 (750ML/375ML) and Line 2 (180ML/90ML).
- **PO Commitments**: Total outstanding financial commitments in ₹.
- **Bottling Wastage Tolerance**: Real-time scrap variance against the configured limit ($\le 0.75\%$).
- **Visual Analytics**:
  - **Bar + Line Chart**: Compares warehouse inventory holdings against monthly sales targets for key SKUs (*Amber Horse 750ml, 180ml, Ocean Blue 750ml, 180ml, Grape House Brandy*).
  - **Donut Chart**: Volume share by brand (*Amber Horse 55%*, *Ocean Blue 20%*, *Grape House 12%*, etc.).
- **Topology Grid**: Connected depot nodes with State Excise licenses and online statuses.

---

### 3. PET Material Stock Ledger (Reference Document B)

Automates the daily packaging, bottle, cap, and label inventory statement governed by the standard formula:
$$\text{Total Available} = \text{Opening Balance (O.B.)} + \text{Receipts}$$
$$\text{Closing Balance (C.B.)} = \text{Total Available} - \text{Utilised} - \text{Wastage}$$
$$\text{Stock in Cases} = \frac{\text{Closing Balance}}{\text{Configured Bottles per Case}}$$

#### How to Post a Daily Packaging Entry:
1. Select **"Daily PET Stock Ledger"** on the left menu.
2. Click the yellow button **"+ Post Daily Entry"**.
3. Choose the **Report Date**, **Bottle Size** (`750 ML`, `375 ML`, `180 ML`, or `90 ML`), **Brand**, and **Material** (*PET Bottles, ROPP Caps, Front Labels, Outer Boxes*).
4. Enter **Opening Balance**, **Receipts**, **Utilised**, and **Wastage**.
5. The system auto-calculates Total Available and Closing Balance in real time.
6. Click **"Save & Post"**. The record appears immediately in the table and updates live inventory balances.

---

### 4. Procurement & Purchase Orders (Reference Document A)

Tracks supplier procurement lifecycles from `DRAFT → APPROVED → PARTIALLY RECEIVED → CLOSED`.
- **Reference PO Spotlight (`PO-2026-AS-001`)**:
  - Addressed to: **Silver Prints Private Limited** (GSTIN: `36AAACS9876K1Z2`).
  - Line 1: `750 ML Amber Horse Superior Whisky Label`: 60,000 units @ ₹0.570 (Taxable: ₹34,200).
  - Line 2: `180 ML Amber Horse Superior Whisky Label`: 500,000 units @ ₹0.200 (Taxable: ₹1,00,000).
  - Taxable Value: ₹1,34,200.00 | GST @ 18%: ₹24,156.00 | **Net Total: ₹1,58,356.00**.

---

### 5. Manufacturing, Bottling & QC Release (Modules 8 & 9)

Implements the core enterprise principle: **ENTER ONCE — VALIDATE ONCE — REFLECT EVERYWHERE**.

#### How to Execute a Bottling Shift Run:
1. Click **"Bottling & QC Release"** on the left menu.
2. Under **"Execute Bottling Shift Run"**, select the **Target SKU** (e.g. *Amber Horse Superior Whisky 750ml*) and enter **Planned Production Cases** (e.g. `500`).
3. Click **"Run Bottling Shift & Release Batch"**.
4. **Behind-the-Scenes Automation**:
   - The BOM engine reserves raw materials (6,000 bottles, 6,000 labels, 6,000 caps, 500 cartons).
   - Generates an official Batch number (e.g. `BATCH-26-0002`).
   - Credits the 500 cases into **Saleable Finished Goods Inventory**.
   - Reflects everywhere on the Executive Dashboard without manual re-entry.

---

### 6. Inter-Branch Stock Transfers & Driver Assignment (Module 12)

Used to dispatch finished liquor cases from the Central Bottling Plant to Regional Branch Depots with driver assignment and State Excise Transit Passes.

#### Step-by-Step: How to Dispatch a Transfer and Assign a Driver:
1. Click **"Inter-Branch Transfers"** on the left menu.
2. Click **"+ Dispatch Transfer & Assign Driver"**.
3. Fill in the dispatch modal:
   - **Destination Branch**: Select the destination depot (e.g. *Warangal Regional Depot*, *Secunderabad Depot*, *Nizamabad Depot*).
   - **Product SKU**: Choose which SKU is being transported (*Amber Horse 750ml, Ocean Blue 180ml, etc.*).
   - **Cases to Dispatch**: Enter quantity (e.g. `150`).
   - **State Excise Transit Permit #**: Auto-generates a compliant pass (e.g. `TS-EXC-TP-2026-4821`), or enter a specific permit number.
   - **Driver Name**: Enter driver's name (e.g. `K. Ramesh`).
   - **Driver Phone**: Enter driver's mobile (e.g. `+91 98480 98765`).
   - **Vehicle Reg #**: Enter truck number (e.g. `TS 09 UA 4567`).
4. Click **"Authorize Dispatch & Assign Driver"**.
5. **Result**:
   - The transfer is logged with status **`IN_TRANSIT`**.
   - Source warehouse inventory is deducted automatically.
   - The driver and vehicle appear on the live GPS map.
6. **Destination Confirmation**: When the vehicle arrives at the branch, the receiver clicks **"Confirm Receipt"** to reconcile stock into the branch depot.

---

### 7. Live GPS Fleet Telematics (AIS-140) & Onboarding Drivers (Module 16)

Provides interactive real-time tracking for vehicles and field personnel.

#### A. How to Register a New Vehicle & Driver:
1. Click **"Live GPS & Telematics"** on the sidebar.
2. Click **"+ Add Vehicle & Driver"** in the top-right corner.
3. Fill in the onboard registration form:
   - **Vehicle Registration #**: Enter vehicle plate (e.g. `TS 11 UE 9999`).
   - **Vehicle Classification**: Select from *Eicher Pro 16T*, *Tata 1109 Container*, *Mahindra Bolero*, or *BharatBenz 1617*.
   - **Assigned Driver Name**: Enter driver (e.g. `Anil Kumar`).
   - **Driver Contact Phone**: Enter mobile (e.g. `+91 98765 43210`).
   - **Base Origin & Destination**: Choose the transit corridor.
4. Click **"Register Fleet Vehicle"**.
5. The vehicle is immediately linked to an AIS-140 device ID and appears on the interactive map and active fleet sidebar.

#### B. How to Use the Interactive Map:
- **Interactive OpenStreetMap Canvas**: Shows real-world Telangana highways and depots.
- **Depot Markers (Gold Dots)**: Click on Sangareddy, Nacharam, Secunderabad, Warangal, or Nizamabad to view depot classifications.
- **Live Moving Trucks (Green Markers)**: Click any truck marker to view live telemetry diagnostics (Speed in km/h, Driver, Phone, State Excise Permit, Cargo manifest).
- **Telemetry Gauge**: Selecting any truck in the fleet list shows live speed, heading, battery level %, and geofence corridor compliance (`IN_CORRIDOR`).

#### C. How Field Personnel / Agents Log Live GPS Check-Ins:
- Click **"Capture My Live GPS Check-In"**.
- The browser will ask for location permission (W3C standard).
- Your coordinates ($\text{latitude}, \text{longitude}$, and accuracy in meters) are recorded in the **Employee & Field Agent Geo-Attendance Log**.

---

### 8. Excel Management & Migration Engine (Module 19)

Safeguards production inventory by enforcing a zero-unverified-data staging protocol.

#### How to Migrate Company Excel Files (like `AP STOCK WORKING.xlsx`):
1. Click **"Excel Migration Engine"** on the left menu.
2. Under **"Import Batches Audit History"**, click **"Inspect"** on **Batch #3** (or **Batch #2**).
3. The Staging Inspection table shows all **59 verified items** parsed from your real company statement:
   - Grouped by brand (*Hyderabad Blue*, *Ocean Blue*, *Amber Horse*).
   - Classified by bottle size (*750 ML*, *180 ML*).
   - Displaying opening balance, receipts, consumptions, wastages, closing balances, and stock in cases.
   - All rows display the green **`VERIFIED ✓`** audit badge.
4. Click the glowing green button: **"Approve & Commit to Live Stock"**.
5. The records are officially transferred from staging into live inventory ledgers and reflect across all dashboard charts!

---

### 9. Master Catalogs, Brands & Packaging Specifications

- **Finished Products Master**: Pre-configured SKUs for *Amber Horse Superior Whisky*, *Ocean Blue Premium Whisky*, *Grape House Supreme Brandy*, *Hyderabad Blue*, and *Black & Gold* across all sizes (`750 ML`, `375 ML`, `180 ML`, `90 ML`).
- **Raw Materials Master**: Full catalog of packaging materials (*PET Bottles, ROPP Caps, Front Labels, Back Labels, Monocartons, CC Outer Boxes, BOPP Tapes*) and bulk liquids (*ENA, Malt, Blend, Caramel, Flavours*).

