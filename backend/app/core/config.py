import os
from typing import List
from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    PROJECT_NAME: str = "Amber Spirits ERP"
    VERSION: str = "2.0.0"
    API_V1_STR: str = "/api/v1"
    
    # Database configuration
    # Standard SQLite for local zero-config, PostgreSQL for production
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL", 
        "sqlite:///./amber_spirits.db"
    )
    
    # JWT & Authentication
    SECRET_KEY: str = os.getenv("SECRET_KEY", "amber-spirits-enterprise-jwt-super-secret-key-2026-v2")
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 # 24 hours
    
    # CORS Origins
    CORS_ORIGINS: List[str] = [
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:3000",
        "*"
    ]
    
    # Standard Alcohol Packaging Reference
    DEFAULT_BOTTLE_SIZES: List[int] = [750, 375, 180, 90]
    
    class Config:
        case_sensitive = True

settings = Settings()

