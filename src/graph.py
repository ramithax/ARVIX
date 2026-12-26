import logging
import re
from typing import TypedDict, Any
from langgraph.graph import StateGraph, START, END

try:
    from .observebility import trace
    from .aws import embed, answer, classify_intent as llm_classify_intent, rewrite_query as llm_rewrite_query, general_answer
    from .vector import search
    from .config import get_settings
    from .guardrails import check_input, check_output
except ImportError:
    from observebility import trace
    from aws import embed, answer, classify_intent as llm_classify_intent, rewrite_query as llm_rewrite_query, general_answer
    from vector import search
    from config import get_settings
    from guardrails import check_input, check_output

log = logging.getLogger('arvix.graph')

# Stage A: Fast deterministic intent rules (0 ms, 0 LLM cost)
_GREETING_PATTERN = re.compile(
    r'^\s*(?:hi|hello|hey|yo|hiya|good\s+(?:morning|afternoon|evening)|how\s+are\s+you|'
    r'thanks|thank\s+you|thx|bye|goodbye|who\s+are\s+you|what\s+can\s+you\s+do|help)\b[!?. ]*$',
    re.I,
)
_DOC_HINT_PATTERN = re.compile(
    r'\b(?:document|documents|doc|docs|pdf|docx|file|files|uploaded|upload|'
    r'policy|policies|contract|report|handbook|manual|guideline|guidelines|'
    r'according\s+to|summarize\s+(?:the|my|this)|from\s+(?:my|the)\s+(?:file|doc|pdf)|'
    r'knowledge\s+base|cite|citation|page\s+\d+|section\s+\d+)\b',
    re.I,
)


class State(TypedDict, total=False):
    question: str
    principal: Any
    mode: str
    intent: str
    rewritten_query: str
    passages: list
    answer: str
    sources: list
    status: str
    history: list


@trace('guard')
def guard(s):
    return {'question': check_input(s['question'])}


@trace('classify_intent')
def classify_intent_node(s):
    mode = (s.get('mode') or 'auto').lower()
    if mode in ('rag', 'chat'):
        return {'intent': mode}

    question = s['question'].strip()
    if _GREETING_PATTERN.match(question):
        return {'intent': 'chat'}
    if _DOC_HINT_PATTERN.search(question):
        return {'intent': 'rag'}

    # Stage B: Lightweight Bedrock Nova Lite classifier for ambiguous questions
    try:
        intent = llm_classify_intent(question, s.get('history', []))
    except Exception:
        log.exception('Intent classifier failed; defaulting to rag')
        intent = 'rag'
    return {'intent': intent}


def route_intent(s):
    return 'general_chat' if s.get('intent') == 'chat' else 'rewrite_query'


@trace('general_chat')
def general_chat_node(s):
    return {
        'answer': general_answer(s['question'], s.get('history', [])),
        'sources': [],
        'status': 'general_chat',
    }


@trace('rewrite_query')
def rewrite_query_node(s):
    history = s.get('history', [])
    if not history:
        return {'rewritten_query': s['question']}
    try:
        query = llm_rewrite_query(s['question'], history)
    except Exception:
        log.exception('Query rewrite failed; falling back to simple concatenation')
        prior_questions = [m['content'] for m in history if m['role'] == 'user']
        query = (prior_questions[-1] + '\nFollow-up: ' + s['question']) if prior_questions else s['question']
    return {'rewritten_query': query}


@trace('retrieve')
def retrieve(s):
    p = s['principal']
    query = s.get('rewritten_query') or s['question']
    hits = search(p.tenant, embed(query), p.groups, p.subject)
    hits = [h for h in hits if h['score'] >= get_settings().min_relevance]
    sources = [
        {
            'index': i + 1,
            'document_id': h['metadata'].get('document_id', ''),
            'title': h['metadata'].get('title', ''),
            'page': h['metadata'].get('page', 1),
            'excerpt': h['metadata'].get('text', '')[:320],
        }
        for i, h in enumerate(hits)
    ]
    return {'passages': hits, 'sources': sources}


def route_evidence(s):
    return 'generate' if s['passages'] else 'no_evidence'


@trace('no_evidence')
def no_evidence(s):
    return {
        'answer': 'I could not find supporting evidence in documents you are authorized to access.',
        'sources': [],
        'status': 'no_evidence',
    }


@trace('generate')
def generate(s):
    evidence = '\n\n'.join(
        f'[{i + 1}] {h["metadata"].get("title", "Document")}, page {h["metadata"].get("page", 1)}: {h["metadata"].get("text", "")}'
        for i, h in enumerate(s['passages'])
    )
    return {
        'answer': answer(s['question'], evidence, s.get('history', [])),
        'status': 'answered',
    }


@trace('validate')
def validate(s):
    return {'answer': check_output(s['answer'])}


def make_graph():
    g = StateGraph(State)
    for name, fn in [
        ('guard', guard),
        ('classify_intent', classify_intent_node),
        ('general_chat', general_chat_node),
        ('rewrite_query', rewrite_query_node),
        ('retrieve', retrieve),
        ('no_evidence', no_evidence),
        ('generate', generate),
        ('validate', validate),
    ]:
        g.add_node(name, fn)

    g.add_edge(START, 'guard')
    g.add_edge('guard', 'classify_intent')
    g.add_conditional_edges(
        'classify_intent',
        route_intent,
        {'general_chat': 'general_chat', 'rewrite_query': 'rewrite_query'},
    )
    g.add_edge('rewrite_query', 'retrieve')
    g.add_conditional_edges(
        'retrieve',
        route_evidence,
        {'generate': 'generate', 'no_evidence': 'no_evidence'},
    )
    g.add_edge('general_chat', 'validate')
    g.add_edge('generate', 'validate')
    g.add_edge('no_evidence', 'validate')
    g.add_edge('validate', END)
    return g.compile()


graph = make_graph()


@trace('chat')
def chat(p, question, history=None, mode='auto'):
    r = graph.invoke({
        'principal': p,
        'question': question,
        'history': history or [],
        'mode': mode or 'auto',
    })
    return {
        'answer': r['answer'],
        'sources': r.get('sources', []),
        'status': r.get('status', 'answered'),
        'intent': r.get('intent', 'rag'),
    }
