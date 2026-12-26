import logging
import os
import re
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, Optional

from fastapi import FastAPI, Depends, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

try:
    from .observebility import initialize
    from .config import get_settings
    from .aws import client as aws_client
    from .db import connection, audit
    from .rag import chat as rag_chat
    from .memory import (
        history as load_history,
        save_turn,
        list_messages,
        list_conversations,
        delete_conversation,
    )
    from .worker.ingext import process_s3_key
except ImportError:
    from observebility import initialize
    from config import get_settings
    from aws import client as aws_client
    from db import connection, audit
    from rag import chat as rag_chat
    from memory import (
        history as load_history,
        save_turn,
        list_messages,
        list_conversations,
        delete_conversation,
    )
    from worker.ingext import process_s3_key

initialize()

log = logging.getLogger('arvix.api')

BASE = Path(__file__).resolve().parent
STARTED_AT = time.monotonic()
ALLOWED_EXTENSIONS = {'.pdf', '.docx', '.txt', '.md'}

app = FastAPI(title='Arvix RAG API', docs_url='/api/docs')

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        'http://localhost:5173',
        'http://127.0.0.1:5173',
    ],
    allow_methods=['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allow_headers=['*'],
)


@dataclass(frozen=True)
class Principal:
    tenant: str
    subject: str
    groups: tuple[str, ...]


def get_principal(
    x_tenant_id: Optional[str] = Header(default=None),
    x_user_id: Optional[str] = Header(default=None),
    x_user_groups: Optional[str] = Header(default=None),
) -> Principal:
    """Resolve request identity for development/demo usage."""
    tenant = (x_tenant_id or 'default').strip() or 'default'
    subject = (x_user_id or 'demo-user').strip() or 'demo-user'
    groups_raw = x_user_groups or 'all,engineering'
    groups = tuple(g.strip() for g in groups_raw.split(',') if g.strip()) or ('all',)
    return Principal(tenant=tenant, subject=subject, groups=groups)


def sanitize_filename(name: str) -> str:
    base = Path(name or 'document.txt').name
    cleaned = re.sub(r'[^A-Za-z0-9._-]+', '_', base).strip('._')
    return cleaned or 'document.txt'


def parse_groups(raw: Optional[str], fallback: tuple[str, ...]) -> list[str]:
    if not raw:
        return list(fallback)
    parsed = [g.strip() for g in raw.split(',') if g.strip()]
    return parsed or list(fallback)


class ChatRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=4000)
    conversation_id: Optional[uuid.UUID] = None
    mode: Literal['auto', 'rag', 'chat'] = 'auto'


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


# ---------------------------------------------------------------------------
# Chat & Conversation History Routes
# ---------------------------------------------------------------------------

@app.post('/api/chat')
def chat_route(body: ChatRequest, p: Principal = Depends(get_principal)):
    conv_id = body.conversation_id or uuid.uuid4()
    question = body.question.strip()

    try:
        hist = load_history(p.tenant, conv_id)
    except Exception as exc:
        log.exception('Failed to load conversation history')
        raise HTTPException(status_code=503, detail=f'Database error loading history: {exc}')

    try:
        result = rag_chat(p, question, hist, mode=body.mode)
    except HTTPException:
        raise
    except Exception as exc:
        log.exception('Chat pipeline failed')
        raise HTTPException(status_code=500, detail=f'Chat pipeline error: {exc}')

    try:
        save_turn(p.tenant, conv_id, question, result['answer'])
        with connection() as conn:
            audit(
                conn,
                p.subject,
                p.tenant,
                'chat',
                {
                    'conversation_id': str(conv_id),
                    'status': result.get('status', 'answered'),
                    'intent': result.get('intent', 'rag'),
                    'mode': body.mode,
                    'sources': len(result.get('sources', [])),
                },
            )
    except Exception:
        log.exception('Failed to persist chat turn or audit event')

    return {
        'conversation_id': str(conv_id),
        'answer': result['answer'],
        'sources': result.get('sources', []),
        'status': result.get('status', 'answered'),
        'intent': result.get('intent', 'rag'),
    }


@app.get('/api/conversations')
def get_conversations(p: Principal = Depends(get_principal)):
    try:
        rows = list_conversations(p.tenant)
    except Exception as exc:
        log.exception('Failed to list conversations')
        raise HTTPException(status_code=503, detail=f'Database error listing conversations: {exc}')

    return {
        'conversations': [
            {
                'conversation_id': str(row['conversation_id']),
                'title': (row['title'] or 'New Chat')[:80],
                'updated_at': row['updated_at'].isoformat() if row['updated_at'] else None,
                'message_count': row['message_count'],
            }
            for row in rows
        ]
    }


@app.get('/api/conversations/{conversation_id}/messages')
def get_conversation_messages(conversation_id: uuid.UUID, p: Principal = Depends(get_principal)):
    try:
        rows = list_messages(p.tenant, conversation_id)
    except Exception as exc:
        log.exception('Failed to load conversation messages')
        raise HTTPException(status_code=503, detail=f'Database error loading messages: {exc}')

    return {
        'conversation_id': str(conversation_id),
        'messages': [
            {
                'role': row['role'],
                'content': row['content'],
                'created_at': row['created_at'].isoformat() if row['created_at'] else None,
            }
            for row in rows
        ],
    }


@app.delete('/api/conversations/{conversation_id}')
def remove_conversation(conversation_id: uuid.UUID, p: Principal = Depends(get_principal)):
    try:
        deleted = delete_conversation(p.tenant, conversation_id)
    except Exception as exc:
        log.exception('Failed to delete conversation')
        raise HTTPException(status_code=503, detail=f'Database error deleting conversation: {exc}')
    if deleted == 0:
        raise HTTPException(status_code=404, detail='Conversation not found')
    return {'conversation_id': str(conversation_id), 'deleted_messages': deleted}


# ---------------------------------------------------------------------------
# Document Upload, List, Update & Delete Routes
# ---------------------------------------------------------------------------

def _serialize_doc(row: dict) -> dict:
    return {
        'id': str(row['id']),
        'tenant_id': row['tenant_id'],
        'title': row['title'],
        'owner_sub': row['owner_sub'],
        'allowed_groups': row['allowed_groups'],
        's3_key': row['s3_key'],
        'status': row['status'],
        'current_version': row['current_version'],
        'created_at': row['created_at'].isoformat() if row.get('created_at') else None,
    }


async def _read_and_validate_upload(file: UploadFile) -> tuple[bytes, str, str]:
    s = get_settings()
    filename = sanitize_filename(file.filename or 'document.txt')
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f'Unsupported file type "{suffix or "unknown"}". Allowed: {", ".join(sorted(ALLOWED_EXTENSIONS))}',
        )

    blob = await file.read(s.max_upload_bytes + 1)
    if not blob:
        raise HTTPException(status_code=400, detail='Uploaded file is empty.')
    if len(blob) > s.max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail=f'File exceeds maximum allowed size ({s.max_upload_bytes // (1024 * 1024)} MB).',
        )
    if suffix == '.pdf' and not blob.startswith(b'%PDF'):
        raise HTTPException(status_code=400, detail='Invalid PDF file header.')

    return blob, filename, suffix


@app.get('/api/documents')
def list_documents(p: Principal = Depends(get_principal)):
    try:
        with connection() as conn:
            rows = conn.execute(
                """SELECT id, tenant_id, title, owner_sub, allowed_groups, s3_key, status,
                          current_version, created_at
                   FROM documents
                   WHERE tenant_id=%s AND status != 'retired'
                   ORDER BY created_at DESC
                   LIMIT 100""",
                (p.tenant,),
            ).fetchall()
    except Exception as exc:
        log.exception('Failed to list documents')
        raise HTTPException(status_code=503, detail=f'Database error listing documents: {exc}')

    return {'documents': [_serialize_doc(r) for r in rows]}


@app.post('/api/documents', status_code=201)
async def upload_document(
    file: UploadFile = File(...),
    title: Optional[str] = Form(default=None),
    allowed_groups: Optional[str] = Form(default=None),
    p: Principal = Depends(get_principal),
):
    s = get_settings()
    if not s.s3_bucket:
        raise HTTPException(status_code=503, detail='S3_BUCKET is not configured.')

    blob, filename, _ = await _read_and_validate_upload(file)
    doc_id = uuid.uuid4()
    doc_title = (title or Path(file.filename or filename).stem).strip() or filename
    groups = parse_groups(allowed_groups, p.groups)
    s3_key = f'{p.tenant}/{doc_id}/v1/{filename}'

    try:
        aws_client('s3').put_object(
            Bucket=s.s3_bucket,
            Key=s3_key,
            Body=blob,
            ContentType=file.content_type or 'application/octet-stream',
        )
    except Exception as exc:
        log.exception('Failed to upload document to S3')
        raise HTTPException(status_code=502, detail=f'S3 upload failed: {exc}')

    try:
        with connection() as conn:
            row = conn.execute(
                """INSERT INTO documents (id, tenant_id, title, owner_sub, allowed_groups, s3_key, status, current_version)
                   VALUES (%s, %s, %s, %s, %s, %s, 'pending', 1)
                   RETURNING id, tenant_id, title, owner_sub, allowed_groups, s3_key, status, current_version, created_at""",
                (doc_id, p.tenant, doc_title, p.subject, groups, s3_key),
            ).fetchone()
            audit(conn, p.subject, p.tenant, 'document_upload', {'document_id': str(doc_id), 'title': doc_title})
    except Exception as exc:
        log.exception('Failed to create document record')
        raise HTTPException(status_code=503, detail=f'Database error saving document: {exc}')

    ingest_info = None
    ingest_error = None
    try:
        ingest_info = process_s3_key(s3_key)
        row['status'] = 'ready'
    except Exception as exc:
        ingest_error = str(exc)
        row['status'] = 'failed'

    response = _serialize_doc(row)
    response['ingestion'] = ingest_info
    if ingest_error:
        response['ingestion_error'] = ingest_error
    return response


@app.put('/api/documents/{document_id}')
async def update_document(
    document_id: uuid.UUID,
    file: Optional[UploadFile] = File(default=None),
    title: Optional[str] = Form(default=None),
    allowed_groups: Optional[str] = Form(default=None),
    p: Principal = Depends(get_principal),
):
    """Update a document's metadata and/or upload a new version and re-ingest it."""
    s = get_settings()

    try:
        with connection() as conn:
            existing = conn.execute(
                'SELECT * FROM documents WHERE id=%s AND tenant_id=%s',
                (document_id, p.tenant),
            ).fetchone()
    except Exception as exc:
        log.exception('Failed to load document for update')
        raise HTTPException(status_code=503, detail=f'Database error loading document: {exc}')

    if not existing:
        raise HTTPException(status_code=404, detail='Document not found')

    new_title = title.strip() if title and title.strip() else existing['title']
    new_groups = (
        parse_groups(allowed_groups, tuple(existing['allowed_groups']))
        if allowed_groups is not None
        else existing['allowed_groups']
    )

    if file is None:
        try:
            with connection() as conn:
                row = conn.execute(
                    """UPDATE documents
                       SET title=%s, allowed_groups=%s
                       WHERE id=%s AND tenant_id=%s
                       RETURNING id, tenant_id, title, owner_sub, allowed_groups, s3_key, status, current_version, created_at""",
                    (new_title, new_groups, document_id, p.tenant),
                ).fetchone()
                audit(
                    conn,
                    p.subject,
                    p.tenant,
                    'document_metadata_update',
                    {'document_id': str(document_id), 'title': new_title},
                )
        except Exception as exc:
            log.exception('Failed to update document metadata')
            raise HTTPException(status_code=503, detail=f'Database error updating document: {exc}')
        return _serialize_doc(row)

    if not s.s3_bucket:
        raise HTTPException(status_code=503, detail='S3_BUCKET is not configured.')

    blob, filename, _ = await _read_and_validate_upload(file)
    new_version = int(existing['current_version']) + 1
    new_s3_key = f'{p.tenant}/{document_id}/v{new_version}/{filename}'

    try:
        aws_client('s3').put_object(
            Bucket=s.s3_bucket,
            Key=new_s3_key,
            Body=blob,
            ContentType=file.content_type or 'application/octet-stream',
        )
    except Exception as exc:
        log.exception('Failed to upload updated document to S3')
        raise HTTPException(status_code=502, detail=f'S3 upload failed: {exc}')

    try:
        with connection() as conn:
            row = conn.execute(
                """UPDATE documents
                   SET title=%s, allowed_groups=%s, s3_key=%s, current_version=%s, status='pending'
                   WHERE id=%s AND tenant_id=%s
                   RETURNING id, tenant_id, title, owner_sub, allowed_groups, s3_key, status, current_version, created_at""",
                (new_title, new_groups, new_s3_key, new_version, document_id, p.tenant),
            ).fetchone()
            audit(
                conn,
                p.subject,
                p.tenant,
                'document_version_update',
                {'document_id': str(document_id), 'version': new_version, 's3_key': new_s3_key},
            )
    except Exception as exc:
        log.exception('Failed to update document record')
        raise HTTPException(status_code=503, detail=f'Database error updating document: {exc}')

    ingest_info = None
    ingest_error = None
    try:
        ingest_info = process_s3_key(new_s3_key, force=True)
        row['status'] = 'ready'
    except Exception as exc:
        ingest_error = str(exc)
        row['status'] = 'failed'

    response = _serialize_doc(row)
    response['ingestion'] = ingest_info
    if ingest_error:
        response['ingestion_error'] = ingest_error
    return response


@app.delete('/api/documents/{document_id}')
def retire_document(document_id: uuid.UUID, p: Principal = Depends(get_principal)):
    try:
        with connection() as conn:
            row = conn.execute(
                """UPDATE documents
                   SET status='retired'
                   WHERE id=%s AND tenant_id=%s AND status != 'retired'
                   RETURNING id, status""",
                (document_id, p.tenant),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=404, detail='Document not found')
            audit(conn, p.subject, p.tenant, 'document_retired', {'document_id': str(document_id)})
    except HTTPException:
        raise
    except Exception as exc:
        log.exception('Failed to retire document')
        raise HTTPException(status_code=503, detail=f'Database error retiring document: {exc}')

    return {'id': str(row['id']), 'status': row['status']}
