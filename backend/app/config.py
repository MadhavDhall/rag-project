from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Environment-backed application settings."""

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    frontend_origin: str = "http://localhost:5173"
    hf_token: str = ""
    hf_embedding_model: str = "BAAI/bge-small-en-v1.5"
    upload_dir: str = "./storage/uploads"
    chroma_dir: str = "./storage/chroma"
    chunk_size: int = 1000
    chunk_overlap: int = 150
    top_k: int = 5

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()

