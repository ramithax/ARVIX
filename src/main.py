import os
import time
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

try:
    from .observebility import initialize
    from .config import get_settings
except ImportError:
    from observebility import initialize
    from config import get_settings

initialize()

BASE = Path(__file__).resolve().parent
STARTED_AT = time.monotonic()

app = FastAPI(title='Arvix RAG API', docs_url='/api/docs')

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        'http://localhost:5173',
        'http://127.0.0.1:5173',
    ],
    allow_methods=['GET'],
    allow_headers=['*'],
)


@app.get('/api/health')
def health():
    s = get_settings()
    aws_configured = bool(s.aws_access_key_id and s.aws_secret_key)
    db_configured = bool(s.database_url)
    pinecone_configured = bool(s.pinecone_api_key and s.pinecone_index_name)
    rius_disabled = os.getenv('RIUS_DISABLED', os.getenv('RIUS_DISABLE', 'false')).lower() in (
        '1',
        'true',
        'yes',
    )
    observability_enabled = bool(os.getenv('RIUS_API_KEY')) and not rius_disabled

    checks = {
        'api': {
            'status': 'ok',
        },
        'database': {
            'status': 'configured' if db_configured else 'missing',
        },
        'aws': {
            'status': 'configured' if aws_configured else 'missing',
            'region': s.aws_region,
            's3_bucket_configured': bool(s.s3_bucket),
        },
        'pinecone': {
            'status': 'configured' if pinecone_configured else 'missing',
            'index': s.pinecone_index_name,
        },
        'observability': {
            'status': 'enabled' if observability_enabled else 'disabled',
        },
    }

    all_ready = aws_configured and db_configured and pinecone_configured

    return {
        'service': 'Arvix RAG API',
        'status': 'ok' if all_ready else 'degraded',
        'timestamp': datetime.now(timezone.utc).isoformat(),
        'uptime_seconds': round(time.monotonic() - STARTED_AT, 1),
        'checks': checks,
    }