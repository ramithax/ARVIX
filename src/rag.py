try:
    from .graph import chat
except ImportError:
    from graph import chat

__all__ = ['chat']
