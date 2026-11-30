import pandas as pd
import os

data = [
    {
        "Report Date": "2026-11-12",
        "Brand": "Amber Horse Superior Whisky",
        "Bottle Size": 750,
        "Material Name": "750 ML PET Bottle",
        "Opening Balance": 25000,
        "Receipts": 15000,
        "Total": 40000,
        "Utilised": 18000,
        "Wastage": 90,
        "Closing Balance": 21910,
        "Stock in Cases": 1825.83
    },
    {
        "Report Date": "2026-11-12",
        "Brand": "Amber Horse Superior Whisky",
        "Bottle Size": 180,
        "Material Name": "180 ML PET Bottle",
        "Opening Balance": 80000,
        "Receipts": 40000,
        "Total": 120000,
        "Utilised": 35000,
        "Wastage": 175,
        "Closing Balance": 84825,
        "Stock in Cases": 1767.19
    },
    {
        "Report Date": "2026-11-12",
        "Brand": "Amber Horse Superior Whisky",
        "Bottle Size": 750,
        "Material Name": "750 ML Amber Horse Superior Whisky Label",
        "Opening Balance": 50000,
        "Receipts": 60000,
        "Total": 110000,
        "Utilised": 18000,
        "Wastage": 120,
        "Closing Balance": 91880,
        "Stock in Cases": 7656.67
    },
    {
        "Report Date": "2026-11-12",
        "Brand": "Amber Spirits Ocean Blue Premium Whisky",
        "Bottle Size": 750,
        "Material Name": "28mm Tamper-Evident ROPP Cap",
        "Opening Balance": 30000,
        "Receipts": 20000,
        "Total": 50000,
        "Utilised": 15000,
        "Wastage": 50,
        "Closing Balance": 34950,
        "Stock in Cases": 2912.50
    }
]

df = pd.DataFrame(data)
output_path = os.path.join(os.path.dirname(__file__), "Branch_Secunderabad_PET_Stock_Report.xlsx")
df.to_excel(output_path, index=False, engine='openpyxl')
print(f"Generated sample branch Excel file at: {output_path}")

