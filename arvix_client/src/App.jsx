import { useCallback, useEffect, useState } from 'react'

const HEALTH_ENDPOINT = '/api/health'
const REFRESH_INTERVAL_MS = 30000

const CHECK_META = {
  api: {
    label: 'FastAPI Server',
    description: (info) => (info.status === 'ok' ? 'Responding to requests' : 'Unexpected state'),
  },
  database: {
    label: 'Database',
    description: (info) =>
      info.status === 'configured' ? 'DATABASE_URL configured' : 'DATABASE_URL missing in .env',
  },
  aws: {
    label: 'AWS / Bedrock & S3',
    description: (info) => {
      if (info.status !== 'configured') return 'AWS credentials missing in .env'
      const bucket = info.s3_bucket_configured ? 'S3 bucket configured' : 'S3 bucket missing'
      return `Region ${info.region || 'unset'} · ${bucket}`
    },
  },
  pinecone: {
    label: 'Pinecone Vector Store',
    description: (info) =>
      info.status === 'configured'
        ? `Index ${info.index || 'unset'}`
        : 'PINECONE_API_KEY or index missing in .env',
  },
  observability: {
    label: 'Observability (Rius)',
    description: (info) =>
      info.status === 'enabled' ? 'Telemetry enabled' : 'Disabled (no API key or kill switch)',
  },
}

const BADGE_STYLES = {
  ok: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  configured: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  enabled: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  degraded: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  disabled: 'bg-slate-100 text-slate-600 ring-slate-500/20',
  missing: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  error: 'bg-rose-50 text-rose-700 ring-rose-600/20',
}

const DOT_STYLES = {
  ok: 'bg-emerald-500',
  configured: 'bg-emerald-500',
  enabled: 'bg-emerald-500',
  degraded: 'bg-amber-500',
  disabled: 'bg-slate-400',
  missing: 'bg-amber-500',
  error: 'bg-rose-500',
}

function formatUptime(seconds) {
  if (typeof seconds !== 'number' || Number.isNaN(seconds)) return '—'
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h}h ${m}m ${s}s`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

function formatTime(date) {
  if (!date) return '—'
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function StatusBadge({ status, label }) {
  const badgeClass = BADGE_STYLES[status] || BADGE_STYLES.disabled
  const dotClass = DOT_STYLES[status] || DOT_STYLES.disabled
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${badgeClass}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dotClass}`} aria-hidden="true" />
      {label || status}
    </span>
  )
}

async function requestHealth(signal) {
  const start = performance.now()
  const response = await fetch(HEALTH_ENDPOINT, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal,
  })
  const elapsed = Math.round(performance.now() - start)
  if (!response.ok) {
    throw new Error(`API returned HTTP ${response.status}`)
  }
  const payload = await response.json()
  return { payload, elapsed }
}

function App() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [latencyMs, setLatencyMs] = useState(null)
  const [lastChecked, setLastChecked] = useState(null)
  const [autoRefresh, setAutoRefresh] = useState(true)
  const [showRaw, setShowRaw] = useState(false)

  const applySuccess = useCallback(({ payload, elapsed }) => {
    setData(payload)
    setError(null)
    setLatencyMs(elapsed)
    setLastChecked(new Date())
  }, [])

  const applyError = useCallback((err) => {
    if (err.name === 'AbortError') return
    setData(null)
    setError(err.message || 'Unable to reach the health endpoint')
    setLatencyMs(null)
    setLastChecked(new Date())
  }, [])

  const checkHealth = useCallback(async () => {
    setLoading(true)
    try {
      const result = await requestHealth()
      applySuccess(result)
    } catch (err) {
      applyError(err)
    } finally {
      setLoading(false)
    }
  }, [applySuccess, applyError])

  useEffect(() => {
    const controller = new AbortController()
    requestHealth(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) applySuccess(result)
      })
      .catch((err) => {
        if (!controller.signal.aborted) applyError(err)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [applySuccess, applyError])

  useEffect(() => {
    if (!autoRefresh) return undefined
    const id = setInterval(() => {
      requestHealth()
        .then(applySuccess)
        .catch(applyError)
        .finally(() => setLoading(false))
    }, REFRESH_INTERVAL_MS)
    return () => clearInterval(id)
  }, [autoRefresh, applySuccess, applyError])

  const overallStatus = error
    ? 'error'
    : data?.status === 'ok'
      ? 'ok'
      : data?.status === 'degraded'
        ? 'degraded'
        : 'disabled'

  const overallLabel = error
    ? 'Unreachable'
    : data?.status === 'ok'
      ? 'Operational'
      : data?.status === 'degraded'
        ? 'Degraded'
        : 'Checking...'

  const checkEntries = data?.checks ? Object.entries(data.checks) : []

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <main className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        {/* Header */}
        <header className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Arvix</h1>
              <StatusBadge status={overallStatus} label={overallLabel} />
            </div>
            <p className="mt-1 text-sm text-slate-500">
              System health &amp; configuration status for{' '}
              <code className="rounded bg-slate-200/70 px-1.5 py-0.5 text-xs text-slate-700">
                {HEALTH_ENDPOINT}
              </code>
            </p>
          </div>

          <div className="flex items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 select-none">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-400"
              />
              Auto-refresh (30s)
            </label>
            <button
              type="button"
              onClick={() => checkHealth()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-sm font-medium text-slate-700 shadow-xs transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? 'Checking…' : 'Refresh'}
            </button>
          </div>
        </header>

        {/* Summary Metrics */}
        <section className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              API Status
            </p>
            <p className="mt-2 text-lg font-semibold text-slate-900">{overallLabel}</p>
            <p className="mt-0.5 text-xs text-slate-500">{data?.service || 'Arvix RAG API'}</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Uptime</p>
            <p className="mt-2 text-lg font-semibold tabular-nums text-slate-900">
              {formatUptime(data?.uptime_seconds)}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">Since process start</p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Response Time
            </p>
            <p className="mt-2 text-lg font-semibold tabular-nums text-slate-900">
              {latencyMs !== null ? `${latencyMs} ms` : '—'}
            </p>
            <p className="mt-0.5 text-xs text-slate-500">Last checked {formatTime(lastChecked)}</p>
          </div>
        </section>

        {/* Error Banner */}
        {error && (
          <section
            role="alert"
            className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium">Unable to reach backend health endpoint</p>
                <p className="mt-0.5 text-xs text-rose-700">
                  {error}. Make sure the FastAPI server is running on port 8000:{' '}
                  <code className="rounded bg-rose-100 px-1.5 py-0.5 font-mono">
                    uvicorn src.main:app --reload
                  </code>
                </p>
              </div>
              <button
                type="button"
                onClick={() => checkHealth()}
                className="shrink-0 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                Retry
              </button>
            </div>
          </section>
        )}

        {/* Component Checks */}
        <section className="mt-6 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-slate-900">Service Checks</h2>
            <span className="text-xs text-slate-500">
              Configuration readiness (no secrets exposed)
            </span>
          </div>

          {checkEntries.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-slate-500">
              {loading ? 'Loading service checks…' : 'No health data available.'}
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {checkEntries.map(([key, info]) => {
                const meta = CHECK_META[key]
                return (
                  <li key={key} className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{meta?.label || key}</p>
                      <p className="truncate text-xs text-slate-500">
                        {meta ? meta.description(info) : JSON.stringify(info)}
                      </p>
                    </div>
                    <StatusBadge status={info.status} />
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {/* Raw JSON Toggle */}
        {data && (
          <section className="mt-6">
            <button
              type="button"
              onClick={() => setShowRaw((prev) => !prev)}
              className="text-xs font-medium text-slate-600 underline-offset-4 hover:text-slate-900 hover:underline"
            >
              {showRaw ? 'Hide raw response' : 'View raw JSON response'}
            </button>
            {showRaw && (
              <pre className="mt-2 overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-4 text-xs leading-relaxed text-slate-100">
                {JSON.stringify(data, null, 2)}
              </pre>
            )}
          </section>
        )}
      </main>
    </div>
  )
}

export default App
