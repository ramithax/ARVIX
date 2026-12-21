from observebility import trace
from typing import TypedDict,Any
from langgraph.graph import StateGraph,START,END
from aws import embed,answer
from vector import search
from config import get_settings
from guardrails import check_input

class State(TypedDict,total=False):
    question: str
    principle: str
    passeges: list
    answer: str
    sources: list
    status: str
    history: list

@trace('guard')
def guard(s): return {'question':check_input(s['question'])}
