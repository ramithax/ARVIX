import io
import logging
from pathlib import Path
from docx import Document
from pypdf import PdfReader

try:
    from ..aws import client, embed
    from ..vector import upsert
    from ..config import get_settings
    from ..db import connection, audit
    from ..observebility import trace
except ImportError:
    from aws import client, embed
    from vector import upsert
    from config import get_settings
    from db import connection, audit
    from observebility import trace

log = logging.getLogger('atlas.worker')


def parse(blob: bytes, suffix: str):
    if suffix == '.pdf':
        reader = PdfReader(io.BytesIO(blob))
        return [(i + 1, page.extract_text() or '') for i, page in enumerate(reader.pages)]

    if suffix == '.docx':
        doc = Document(io.BytesIO(blob))
        return [(1, '\n'.join(p.text for p in doc.paragraphs))]
    return [(1, blob.decode('utf-8', errors='replace'))]


def chunks(text, size=1200, overlap=180):
    text = ' '.join(text.split())
    pos = 0
    while pos < len(text):
        yield text[pos:pos + size]
        if pos + size >= len(text):
            break
        pos += size - overlap


@trace("process_s3_key")
def process_s3_key(key: str, force: bool = False):
    s = get_settings()
    with connection() as conn:
        doc = conn.execute('SELECT * FROM documents WHERE s3_key=%s FOR UPDATE', (key,)).fetchone()
        if not doc:
            return None
        if not force and doc['status'] == 'ready':
            return doc
        if not force and doc['status'] not in ('pending', 'failed'):
            return doc
        conn.execute("UPDATE documents SET status='processing' WHERE id=%s", (doc['id'],))
    try:
        obj = client('s3').get_object(Bucket=s.s3_bucket, Key=key)
        if obj['ContentLength'] > s.max_upload_bytes:
            raise ValueError('Upload too large')
        blob = obj['Body'].read(s.max_upload_bytes + 1)
        if len(blob) > s.max_upload_bytes:
            raise ValueError('Upload too large')
        if Path(key).suffix.lower() == '.pdf' and not blob.startswith(b'%PDF'):
            raise ValueError('Invalid PDF')
        pages = parse(blob, Path(key).suffix.lower())
        parts = [(page, part) for page, text in pages for part in chunks(text)]
        if not parts:
            raise ValueError('No extractable text; scanned PDFs need Textract OCR')
        vectors = []
        for i, (page, part) in enumerate(parts):
            vectors.append({
                'id': f'{doc["id"]}:{doc["current_version"]}:{i}',
                'values': embed(part),
                'metadata': {
                    'document_id': str(doc['id']),
                    'title': doc['title'],
                    'page': page,
                    'text': part,
                    'owner_sub': doc['owner_sub'],
                    'allowed_groups': doc['allowed_groups'],
                },
            })
        for i in range(0, len(vectors), 50):
            upsert(doc['tenant_id'], vectors[i:i + 50])
        with connection() as conn:
            conn.execute("UPDATE documents SET status='ready' WHERE id=%s", (doc['id'],))
            audit(
                conn,
                doc['owner_sub'],
                doc['tenant_id'],
                'ingest_ready',
                {'document_id': str(doc['id']), 'version': doc['current_version'], 'chunks': len(parts)},
            )
        log.info('Ingested document %s v%s chunks=%d', doc['id'], doc['current_version'], len(parts))
        return {'document_id': str(doc['id']), 'status': 'ready', 'chunks': len(parts), 'version': doc['current_version']}
    except Exception:
        log.exception('Ingestion failed for key %s', key)
        with connection() as conn:
            conn.execute("UPDATE documents SET status='failed' WHERE id=%s", (doc['id'],))
        raise
