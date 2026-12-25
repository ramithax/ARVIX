import uuid

try:
    from .db import connection
    from .config import get_settings
except ImportError:
    from db import connection
    from config import get_settings


def history(tenant: str, conversation_id: uuid.UUID):
    with connection() as conn:
        rows = conn.execute(
            """SELECT role, content FROM (
                SELECT id, role, content, created_at FROM chat_messages
                WHERE tenant_id=%s AND conversation_id=%s ORDER BY id DESC LIMIT %s
            ) recent ORDER BY id ASC""",
            (tenant, conversation_id, get_settings().memory_turns * 2),
        ).fetchall()
    return rows


def save_turn(tenant: str, conversation_id: uuid.UUID, question: str, response: str):
    with connection() as conn:
        conn.execute(
            """INSERT INTO chat_messages(tenant_id, conversation_id, role, content)
               VALUES (%s, %s, 'user', %s), (%s, %s, 'assistant', %s)""",
            (tenant, conversation_id, question, tenant, conversation_id, response),
        )


def list_messages(tenant: str, conversation_id: uuid.UUID):
    with connection() as conn:
        return conn.execute(
            """SELECT role, content, created_at FROM chat_messages
               WHERE tenant_id=%s AND conversation_id=%s ORDER BY id ASC LIMIT 100""",
            (tenant, conversation_id),
        ).fetchall()


def list_conversations(tenant: str, limit: int = 50):
    with connection() as conn:
        return conn.execute(
            """SELECT
                   conversation_id,
                   (ARRAY_AGG(content ORDER BY id ASC) FILTER (WHERE role = 'user'))[1] AS title,
                   MAX(created_at) AS updated_at,
                   COUNT(*) AS message_count
               FROM chat_messages
               WHERE tenant_id=%s
               GROUP BY conversation_id
               ORDER BY MAX(created_at) DESC
               LIMIT %s""",
            (tenant, limit),
        ).fetchall()


def delete_conversation(tenant: str, conversation_id: uuid.UUID):
    with connection() as conn:
        cur = conn.execute(
            'DELETE FROM chat_messages WHERE tenant_id=%s AND conversation_id=%s',
            (tenant, conversation_id),
        )
        return cur.rowcount
