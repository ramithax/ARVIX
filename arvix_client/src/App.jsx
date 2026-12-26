import { useCallback, useEffect, useRef, useState } from 'react'
import RobotCanvas from './components/RobotCanvas'

const API = {
  health: '/api/health',
  chat: '/api/chat',
  conversations: '/api/conversations',
  documents: '/api/documents',
}

function formatRelativeTime(iso) {
  if (!iso) return ''
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  if (diffSec < 60) return 'just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function StatusDot({ status }) {
  const color =
    status === 'ok' || status === 'ready' || status === 'configured' || status === 'enabled'
      ? 'bg-emerald-500'
      : status === 'degraded' || status === 'pending' || status === 'processing' || status === 'missing'
        ? 'bg-amber-500'
        : status === 'disabled'
          ? 'bg-zinc-400'
          : 'bg-rose-500'
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${color}`} aria-hidden="true" />
}

function PlusIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
    </svg>
  )
}

function PaperclipIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"
      />
    </svg>
  )
}

function SendIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14M13 5l7 7-7 7" />
    </svg>
  )
}

function TrashIcon() {
  return (
    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"
      />
    </svg>
  )
}

function FileIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" d="M14 2v6h6" />
    </svg>
  )
}

function SidebarIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </svg>
  )
}

function RefreshIcon() {
  return (
    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M23 4v6h-6M1 20v-6h6" />
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"
      />
    </svg>
  )
}

function SpinnerIcon() {
  return (
    <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="3"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z"
      />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" strokeLinejoin="round" d="M18 6L6 18M6 6l12 12" />
    </svg>
  )
}

function uploadWithProgress(url, method, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100))
      }
    }
    xhr.onload = () => {
      let body = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        // non-JSON response
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body)
      } else {
        reject(new Error(body?.detail || `Request failed (${xhr.status})`))
      }
    }
    xhr.onerror = () => reject(new Error('Network error while uploading file'))
    xhr.send(formData)
  })
}

async function fetchJson(url, options) {
  const res = await fetch(url, options)
  let body = null
  try {
    body = await res.json()
  } catch {
    // non-JSON response
  }
  if (!res.ok) {
    throw new Error(body?.detail || `Request failed (${res.status})`)
  }
  return body
}

function App() {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [activePanel, setActivePanel] = useState('chat') // 'chat' | 'documents' | 'health'

  // Chat state
  const [conversations, setConversations] = useState([])
  const [activeConvId, setActiveConvId] = useState(null)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [chatMode, setChatMode] = useState('auto') // 'auto' | 'rag' | 'chat'
  const [sending, setSending] = useState(false)
  const [chatError, setChatError] = useState(null)

  // Documents state
  const [documents, setDocuments] = useState([])
  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadLabel, setUploadLabel] = useState('')
  const [updatingDocId, setUpdatingDocId] = useState(null)
  const [toast, setToast] = useState(null)

  const toastTimerRef = useRef(null)

  const showToast = useCallback((type, text) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setToast({ id: Date.now(), type, text })
    toastTimerRef.current = setTimeout(() => {
      setToast(null)
      toastTimerRef.current = null
    }, 3000)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  // Health state
  const [health, setHealth] = useState(null)
  const [healthError, setHealthError] = useState(null)

  const fileInputRef = useRef(null)
  const updateInputRef = useRef(null)
  const pendingUpdateDocId = useRef(null)
  const messagesEndRef = useRef(null)
  const textareaRef = useRef(null)

  const loadConversations = useCallback(async () => {
    try {
      const data = await fetchJson(API.conversations)
      setConversations(data.conversations || [])
    } catch {
      // keep silent in sidebar if DB is temporarily unreachable
    }
  }, [])

  const loadDocuments = useCallback(async () => {
    try {
      const data = await fetchJson(API.documents)
      setDocuments(data.documents || [])
    } catch {
      // keep silent on initial load
    }
  }, [])

  const loadHealth = useCallback(async () => {
    try {
      const data = await fetchJson(API.health, { cache: 'no-store' })
      setHealth(data)
      setHealthError(null)
    } catch (err) {
      setHealth(null)
      setHealthError(err.message || 'Unreachable')
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.allSettled([
      fetchJson(API.conversations),
      fetchJson(API.documents),
      fetchJson(API.health, { cache: 'no-store' }),
    ]).then(([convRes, docRes, healthRes]) => {
      if (cancelled) return
      if (convRes.status === 'fulfilled') setConversations(convRes.value.conversations || [])
      if (docRes.status === 'fulfilled') setDocuments(docRes.value.documents || [])
      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value)
        setHealthError(null)
      } else {
        setHealthError(healthRes.reason?.message || 'Unreachable')
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, sending])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }, [input])

  const handleNewChat = () => {
    setActiveConvId(null)
    setMessages([])
    setChatError(null)
    setActivePanel('chat')
    textareaRef.current?.focus()
  }

  const handleSelectConversation = async (convId) => {
    setActiveConvId(convId)
    setActivePanel('chat')
    setChatError(null)
    try {
      const data = await fetchJson(`${API.conversations}/${convId}/messages`)
      setMessages(data.messages || [])
    } catch (err) {
      setChatError(err.message)
    }
  }

  const handleDeleteConversation = async (convId) => {
    try {
      await fetchJson(`${API.conversations}/${convId}`, { method: 'DELETE' })
      setConversations((prev) => prev.filter((c) => c.conversation_id !== convId))
      if (activeConvId === convId) {
        handleNewChat()
      }
      await loadConversations()
      showToast('success', 'Conversation deleted.')
    } catch (err) {
      showToast('error', err.message || 'Failed to delete conversation.')
    }
  }

  const sendMessage = async (textOverride) => {
    const question = (textOverride ?? input).trim()
    if (!question || sending) return

    setInput('')
    setChatError(null)
    setActivePanel('chat')
    setMessages((prev) => [...prev, { role: 'user', content: question }])
    setSending(true)

    try {
      const data = await fetchJson(API.chat, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question,
          conversation_id: activeConvId,
          mode: chatMode,
        }),
      })
      setActiveConvId(data.conversation_id)
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: data.answer,
          sources: data.sources || [],
          status: data.status,
          intent: data.intent,
        },
      ])
      loadConversations()
    } catch (err) {
      setChatError(err.message)
      setMessages((prev) => prev.slice(0, -1))
      setInput(question)
    } finally {
      setSending(false)
    }
  }

  const handleUploadFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setUploading(true)
    setUploadProgress(0)
    setUploadLabel(`Uploading ${file.name}…`)

    const formData = new FormData()
    formData.append('file', file)

    try {
      const created = await uploadWithProgress(API.documents, 'POST', formData, (pct) => {
        setUploadProgress(pct)
        if (pct >= 100) {
          setUploadLabel(`Indexing ${file.name}…`)
        }
      })
      const statusText =
        created.status === 'ready'
          ? `Uploaded & indexed "${created.title}" (v${created.current_version}).`
          : `Uploaded "${created.title}", ingestion ${created.status}${created.ingestion_error ? `: ${created.ingestion_error}` : '.'}`
      showToast(created.status === 'ready' ? 'success' : 'error', statusText)
      await loadDocuments()
    } catch (err) {
      showToast('error', err.message)
    } finally {
      setUploading(false)
      setUploadProgress(0)
      setUploadLabel('')
    }
  }

  const triggerUpdateDocument = (docId) => {
    pendingUpdateDocId.current = docId
    updateInputRef.current?.click()
  }

  const handleUpdateFile = async (event) => {
    const file = event.target.files?.[0]
    const docId = pendingUpdateDocId.current
    event.target.value = ''
    pendingUpdateDocId.current = null
    if (!file || !docId) return

    setUpdatingDocId(docId)
    setUploading(true)
    setUploadProgress(0)
    setUploadLabel(`Updating ${file.name}…`)

    const formData = new FormData()
    formData.append('file', file)

    try {
      const updated = await uploadWithProgress(
        `${API.documents}/${docId}`,
        'PUT',
        formData,
        (pct) => {
          setUploadProgress(pct)
          if (pct >= 100) {
            setUploadLabel(`Re-indexing ${file.name}…`)
          }
        },
      )
      showToast(
        updated.status === 'ready' ? 'success' : 'error',
        updated.status === 'ready'
          ? `Updated "${updated.title}" to v${updated.current_version} and re-indexed.`
          : `Updated "${updated.title}" to v${updated.current_version}, ingestion ${updated.status}.`,
      )
      await loadDocuments()
    } catch (err) {
      showToast('error', err.message)
    } finally {
      setUpdatingDocId(null)
      setUploading(false)
      setUploadProgress(0)
      setUploadLabel('')
    }
  }

  const handleRetireDocument = async (docId) => {
    try {
      await fetchJson(`${API.documents}/${docId}`, { method: 'DELETE' })
      setDocuments((prev) => prev.filter((d) => d.id !== docId))
      await loadDocuments()
      showToast('success', 'Document removed.')
    } catch (err) {
      showToast('error', err.message || 'Failed to delete document.')
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  const healthStatus = healthError ? 'error' : health?.status || 'disabled'

  return (
    <div className="flex h-screen overflow-hidden bg-white text-zinc-900">
      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx,.txt,.md"
        className="hidden"
        onChange={handleUploadFile}
      />
      <input
        ref={updateInputRef}
        type="file"
        accept=".pdf,.docx,.txt,.md"
        className="hidden"
        onChange={handleUpdateFile}
      />

      {/* Left Sidebar (ChatGPT-style light theme) */}
      <aside
        className={`${
          sidebarOpen ? 'w-64' : 'w-0'
        } flex shrink-0 flex-col overflow-hidden border-r border-zinc-200 bg-[#f9f9f9] transition-all duration-200`}
      >
        <div className="flex items-center justify-between px-3 py-3">
          <button
            type="button"
            onClick={handleNewChat}
            className="flex flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-semibold text-zinc-900 transition hover:bg-zinc-200/70"
          >
            <img
              src="/logo.png"
              alt="Arvix logo"
              className="h-6 w-6 rounded-md object-contain"
            />
            <span className="truncate">Arvix</span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-200/70 hover:text-zinc-900"
            title="Close sidebar"
          >
            <SidebarIcon />
          </button>
        </div>

        {/* New Chat Button */}
        <div className="px-3 pb-3">
          <button
            type="button"
            onClick={handleNewChat}
            className="flex w-full items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-800 shadow-xs transition hover:bg-zinc-100"
          >
            <PlusIcon />
            New Chat
          </button>
        </div>

        {/* Chat History */}
        <div className="flex-1 overflow-y-auto px-2 pb-3">
          <p className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Chat History
          </p>
          {conversations.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-zinc-400">No conversations yet.</p>
          ) : (
            <ul className="space-y-0.5">
              {conversations.map((conv) => {
                const isActive = activePanel === 'chat' && activeConvId === conv.conversation_id
                return (
                  <li key={conv.conversation_id} className="group relative flex items-center">
                    <button
                      type="button"
                      onClick={() => handleSelectConversation(conv.conversation_id)}
                      className={`w-full rounded-lg py-2 pl-2.5 pr-8 text-left text-sm transition ${
                        isActive
                          ? 'bg-zinc-200 font-medium text-zinc-900'
                          : 'text-zinc-700 hover:bg-zinc-200/60 hover:text-zinc-900'
                      }`}
                    >
                      <span className="block truncate">{conv.title || 'New Chat'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteConversation(conv.conversation_id)}
                      className="absolute right-1.5 rounded p-1 text-zinc-400 opacity-0 transition hover:bg-zinc-300/70 hover:text-rose-600 group-hover:opacity-100 focus:opacity-100"
                      title="Delete chat"
                      aria-label="Delete chat"
                    >
                      <TrashIcon />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {/* Sidebar Footer: Documents & Health */}
        <div className="space-y-1 border-t border-zinc-200 p-2.5">
          <button
            type="button"
            onClick={() => {
              setActivePanel(activePanel === 'documents' ? 'chat' : 'documents')
              loadDocuments()
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${
              activePanel === 'documents'
                ? 'bg-zinc-200 text-zinc-900'
                : 'text-zinc-700 hover:bg-zinc-200/60'
            }`}
          >
            <span className="flex items-center gap-2">
              <FileIcon />
              Documents
            </span>
            <span className="rounded bg-zinc-200/80 px-1.5 py-0.5 text-[10px] tabular-nums text-zinc-600">
              {documents.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActivePanel(activePanel === 'health' ? 'chat' : 'health')
              loadHealth()
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition ${
              activePanel === 'health'
                ? 'bg-zinc-200 text-zinc-900'
                : 'text-zinc-700 hover:bg-zinc-200/60'
            }`}
          >
            <span className="flex items-center gap-2">
              <StatusDot status={healthStatus} />
              System Health
            </span>
            <span className="text-[10px] capitalize text-zinc-500">
              {healthError ? 'offline' : health?.status || '...'}
            </span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col bg-white">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center border-b border-zinc-200 bg-white px-4">
          <div className="flex items-center gap-2.5">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
                title="Open sidebar"
              >
                <SidebarIcon />
              </button>
            )}
            <h1 className="text-sm font-semibold text-zinc-900">
              {activePanel === 'documents'
                ? 'Knowledge Base Documents'
                : activePanel === 'health'
                  ? 'System Health'
                  : 'Arvix Assistant'}
            </h1>
          </div>
        </header>

        {/* Auto-dismissing Toast Notification */}
        {toast && (
          <div
            key={toast.id}
            role="status"
            aria-live="polite"
            className={`animate-arvix-toast fixed right-5 top-5 z-50 flex max-w-sm items-center gap-2.5 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg ${
              toast.type === 'success'
                ? 'border-emerald-200 bg-white text-emerald-800'
                : 'border-rose-200 bg-white text-rose-700'
            }`}
          >
            <StatusDot status={toast.type === 'success' ? 'ok' : 'error'} />
            <span className="flex-1">{toast.text}</span>
            <button
              type="button"
              onClick={() => {
                if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
                setToast(null)
              }}
              className="rounded p-0.5 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
              aria-label="Dismiss notification"
            >
              <CloseIcon />
            </button>
          </div>
        )}

        {/* Active View */}
        {activePanel === 'documents' ? (
          <main className="flex-1 overflow-y-auto px-4 py-6">
            <div className="mx-auto max-w-3xl">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-zinc-900">Uploaded Documents</h2>
                  <p className="text-xs text-zinc-500">
                    Upload PDF, DOCX, TXT, or MD files. Use Update to upload a newer version and
                    re-index it.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadDocuments}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-700 hover:bg-zinc-50"
                >
                  <RefreshIcon />
                  Refresh
                </button>
              </div>

              {documents.length === 0 ? (
                <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-10 text-center">
                  <p className="text-sm text-zinc-600">No documents uploaded yet.</p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-700"
                  >
                    <PaperclipIcon />
                    Upload your first document
                  </button>
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {documents.map((doc) => (
                    <li
                      key={doc.id}
                      className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <StatusDot status={doc.status} />
                          <p className="truncate text-sm font-medium text-zinc-900">{doc.title}</p>
                          <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 ring-1 ring-inset ring-zinc-200">
                            v{doc.current_version}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-zinc-500">
                          Status: <span className="capitalize">{doc.status}</span> ·{' '}
                          {formatRelativeTime(doc.created_at)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => triggerUpdateDocument(doc.id)}
                          disabled={updatingDocId === doc.id}
                          className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                        >
                          {updatingDocId === doc.id ? 'Updating…' : 'Update File'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRetireDocument(doc.id)}
                          className="rounded-lg border border-zinc-200 p-1.5 text-zinc-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                          title="Retire document"
                        >
                          <TrashIcon />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </main>
        ) : activePanel === 'health' ? (
          <main className="flex-1 overflow-y-auto px-4 py-6">
            <div className="mx-auto max-w-2xl">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <StatusDot status={healthStatus} />
                  <h2 className="text-lg font-semibold text-zinc-900">API &amp; Service Health</h2>
                </div>
                <button
                  type="button"
                  onClick={loadHealth}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-700 hover:bg-zinc-50"
                >
                  <RefreshIcon />
                  Refresh
                </button>
              </div>

              {healthError ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
                  Backend unreachable: {healthError}
                </div>
              ) : health ? (
                <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs">
                  <div className="flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-4 py-3 text-xs text-zinc-500">
                    <span>{health.service}</span>
                    <span>Uptime: {Math.floor(health.uptime_seconds || 0)}s</span>
                  </div>
                  <ul className="divide-y divide-zinc-100">
                    {Object.entries(health.checks || {}).map(([key, info]) => (
                      <li key={key} className="flex items-center justify-between px-4 py-3 text-sm">
                        <span className="capitalize text-zinc-800">{key}</span>
                        <span className="inline-flex items-center gap-2 text-xs capitalize text-zinc-600">
                          <StatusDot status={info.status} />
                          {info.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-zinc-500">Checking health…</p>
              )}
            </div>
          </main>
        ) : (
          /* Chat View */
          <main className="flex flex-1 flex-col overflow-hidden bg-white">
            <div className="flex-1 overflow-y-auto px-4 py-6">
              {messages.length === 0 ? (
                /* Welcome Message with Interactive Robot */
                <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center text-center">
                  <RobotCanvas />
                  <h2 className="mt-1 text-2xl font-semibold tracking-tight text-zinc-900">
                    Welcome to Arvix
                  </h2>
                  <p className="mt-2 max-w-md text-sm text-zinc-500">
                    Upload your documents and ask questions. Arvix retrieves authorized evidence and
                    answers with source citations.
                  </p>
                </div>
              ) : (
                /* Message Thread */
                <div className="mx-auto max-w-3xl space-y-6">
                  {messages.map((msg, idx) => (
                    <div
                      key={`${msg.role}-${idx}`}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      {msg.role === 'user' ? (
                        <div className="max-w-[80%] rounded-2xl bg-zinc-100 px-4 py-2.5 text-sm leading-relaxed text-zinc-900">
                          {msg.content}
                        </div>
                      ) : (
                        <div className="max-w-[88%] space-y-2.5">
                          <div className="flex items-start gap-3">
                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-1 ring-1 ring-zinc-200 shadow-2xs">
                              <img
                                src="/logo.png"
                                alt="Arvix"
                                className="h-full w-full object-contain"
                              />
                            </span>
                            <div className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-800">
                              {msg.content}
                            </div>
                          </div>

                          {(msg.status === 'answered' ||
                            msg.status === 'general_chat' ||
                            msg.status === 'no_evidence') && (
                            <div className="ml-10 flex flex-wrap items-center gap-2">
                              {msg.status === 'answered' && (
                                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
                                  From Docs
                                </span>
                              )}
                              {msg.status === 'general_chat' && (
                                <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700 ring-1 ring-inset ring-sky-200">
                                  General Chat
                                </span>
                              )}
                              {msg.status === 'no_evidence' && (
                                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 ring-1 ring-inset ring-amber-200">
                                  No Document Match
                                </span>
                              )}
                              {msg.sources?.map((src) => (
                                <div
                                  key={`${src.document_id}-${src.index}`}
                                  className="max-w-xs rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] text-zinc-700"
                                  title={src.excerpt}
                                >
                                  <span className="font-semibold text-emerald-600">
                                    [{src.index}]
                                  </span>{' '}
                                  <span className="truncate">{src.title || 'Document'}</span>
                                  {src.page ? (
                                    <span className="text-zinc-400"> · p.{src.page}</span>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}

                  {sending && (
                    <div className="flex items-start gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white p-1 ring-1 ring-zinc-200 shadow-2xs">
                        <img
                          src="/logo.png"
                          alt="Arvix"
                          className="h-full w-full object-contain"
                        />
                      </span>
                      <div className="py-1.5 text-sm text-zinc-500">Thinking…</div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            {/* Chat Error */}
            {chatError && (
              <div className="mx-auto mb-2 w-full max-w-3xl px-4">
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
                  {chatError}
                </div>
              </div>
            )}

            {/* Chat Composer */}
            <div className="shrink-0 bg-white px-4 pb-5 pt-2">
              <div className="mx-auto max-w-3xl">
                <div className="overflow-hidden rounded-2xl border border-zinc-300 bg-white shadow-sm focus-within:border-zinc-400 focus-within:ring-2 focus-within:ring-zinc-100">
                  {/* Inline Document Upload / Indexing Progress Bar */}
                  {uploading && (
                    <div className="border-b border-zinc-100 bg-zinc-50/80 px-3.5 py-2">
                      <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-zinc-600">
                        <span className="truncate">{uploadLabel || 'Processing document…'}</span>
                        <span className="ml-2 shrink-0 tabular-nums text-zinc-500">
                          {uploadProgress < 100 ? `${uploadProgress}%` : 'Indexing'}
                        </span>
                      </div>
                      <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-200">
                        {uploadProgress < 100 ? (
                          <div
                            className="h-full rounded-full bg-emerald-500 transition-all duration-150"
                            style={{ width: `${Math.max(uploadProgress, 8)}%` }}
                          />
                        ) : (
                          <div className="animate-arvix-indeterminate h-full w-1/3 rounded-full bg-emerald-500" />
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex items-end gap-2 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-60"
                      title="Upload document (PDF, DOCX, TXT, MD)"
                    >
                      {uploading ? <SpinnerIcon /> : <PaperclipIcon />}
                    </button>

                    <textarea
                      ref={textareaRef}
                      rows={1}
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={handleKeyDown}
                      placeholder="Ask Arvix anything about your documents…"
                      className="max-h-40 flex-1 resize-none bg-transparent py-1 text-sm text-zinc-900 placeholder-zinc-400 outline-none"
                    />

                    <button
                      type="button"
                      onClick={() => sendMessage()}
                      disabled={!input.trim() || sending}
                      className="mb-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white transition hover:bg-zinc-700 disabled:bg-zinc-200 disabled:text-zinc-400"
                      title="Send message"
                    >
                      <SendIcon />
                    </button>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1">
                  <div
                    className="inline-flex items-center rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 text-[11px]"
                    role="group"
                    aria-label="Response mode"
                  >
                    {[
                      { id: 'auto', label: 'Auto' },
                      { id: 'rag', label: 'Docs' },
                      { id: 'chat', label: 'Chat' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setChatMode(opt.id)}
                        className={`rounded-md px-2 py-0.5 font-medium transition ${
                          chatMode === opt.id
                            ? 'bg-white text-zinc-900 shadow-2xs ring-1 ring-zinc-200'
                            : 'text-zinc-500 hover:text-zinc-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    Enter to send · Shift+Enter for new line · PDF, DOCX, TXT, MD
                  </p>
                </div>
              </div>
            </div>
          </main>
        )}
      </div>
    </div>
  )
}

export default App
