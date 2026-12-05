import { useCallback, useEffect, useState, type ChangeEvent, type DragEvent } from 'react'
import { AgentPipelineStepper } from './components/EngineeringVisuals'

interface ProjectSummaryItem {
  readonly projectId: string
  readonly name: string
  readonly baseRevision: string | null
  readonly draftRevision: string | null
}

interface UploadedAttachmentRecord {
  readonly projectId: string
  readonly attachmentId: string
  readonly kind: string
  readonly fileName: string
  readonly path: string
  readonly byteSize: number
}

interface CapabilitiesInfo {
  readonly FEATURE_3D_ASSEMBLY_M1?: boolean
  readonly attachments?: readonly string[]
  readonly writerLeases?: boolean
}

const STORAGE_API_KEY = 'cunlian_cloud_api_key'

function inferAttachmentKind(fileName: string): 'step' | 'pdf' | 'stl' {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.step') || lower.endsWith('.stp')) return 'step'
  if (lower.endsWith('.pdf')) return 'pdf'
  return 'stl'
}

export interface ConsolePageProps {
  readonly onOpenReview: (projectId: string, draftRevision: string, apiKey: string) => void
}

export function ConsolePage({ onOpenReview }: ConsolePageProps) {
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [apiKey, setApiKey] = useState<string>(() => {
    if (typeof window === 'undefined') return ''
    const params = new URLSearchParams(window.location.search)
    return params.get('apiKey')?.trim() || window.sessionStorage.getItem(STORAGE_API_KEY) || ''
  })
  const [capabilities, setCapabilities] = useState<CapabilitiesInfo | null>(null)
  const [projects, setProjects] = useState<ProjectSummaryItem[]>([])
  const [selectedProjectId, setSelectedProjectId] = useState<string>('')
  const [newProjectName, setNewProjectName] = useState<string>('新 3D 装配公差项目')
  const [loading, setLoading] = useState(false)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uploads, setUploads] = useState<UploadedAttachmentRecord[]>([])
  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg)
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr))
    }, 2000)
  }, [])

  const authHeaders = useCallback(
    (extra?: Record<string, string>) => ({
      ...(apiKey.trim() ? { authorization: `Bearer ${apiKey.trim()}` } : {}),
      ...extra,
    }),
    [apiKey],
  )

  const refreshAll = useCallback(async () => {
    if (!apiKey.trim()) {
      setProjects([])
      setCapabilities(null)
      return
    }
    setLoading(true)
    setError(null)
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(STORAGE_API_KEY, apiKey.trim())
      }
      const [capRes, projRes] = await Promise.all([
        fetch('/api/v1/capabilities', { headers: authHeaders() }),
        fetch('/api/v1/projects', { headers: authHeaders() }),
      ])
      if (!capRes.ok) {
        const body = await capRes.json().catch(() => ({}))
        throw new Error(body?.error?.message || `鉴权失败（HTTP ${capRes.status}）`)
      }
      const capJson = await capRes.json()
      setCapabilities(capJson.value ?? capJson)
      if (!projRes.ok) {
        const body = await projRes.json().catch(() => ({}))
        throw new Error(body?.error?.message || `读取项目失败（HTTP ${projRes.status}）`)
      }
      const projJson = await projRes.json()
      const list: ProjectSummaryItem[] = projJson.value?.projects ?? projJson.projects ?? []
      setProjects(list)
      if (list.length > 0 && !list.some((p) => p.projectId === selectedProjectId)) {
        setSelectedProjectId(list[0].projectId)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [apiKey, authHeaders, selectedProjectId])

  useEffect(() => {
    if (!apiKey.trim()) return
    queueMicrotask(() => {
      void refreshAll()
    })
  }, [apiKey, refreshAll])

  const handleCopy = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text)
      } catch {
        // fallback toast still displays feedback
      }
      showToast(`已复制${label}`)
    },
    [showToast],
  )

  const handleCreateProject = useCallback(
    async (template: 'empty' | 'builtin-shaft-spacer') => {
      if (!apiKey.trim()) {
        setError('请先填写 Bearer API Key（如 design 角色密钥）')
        return
      }
      setBusyMessage('正在创建项目…')
      setError(null)
      try {
        const res = await fetch('/api/v1/projects', {
          method: 'POST',
          headers: authHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            name: newProjectName.trim() || '新 3D 装配公差项目',
            template,
          }),
        })
        const json = await res.json()
        if (!res.ok) throw new Error(json?.error?.message || `创建失败（HTTP ${res.status}）`)
        const created: ProjectSummaryItem = json.value ?? json
        setProjects((prev) => [created, ...prev])
        setSelectedProjectId(created.projectId)
        showToast(`已创建项目：${created.name}`)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusyMessage(null)
      }
    },
    [apiKey, authHeaders, newProjectName, showToast],
  )

  const uploadFileToProject = useCallback(
    async (file: File) => {
      if (!selectedProjectId) {
        setError('请先选择或创建一个项目，再上传 STEP/PDF 附件')
        return
      }
      const kind = inferAttachmentKind(file.name)
      setBusyMessage(`正在上传 ${file.name}（${kind.toUpperCase()}）…`)
      setError(null)
      try {
        const ctxRes = await fetch(`/api/v1/projects/${selectedProjectId}/connection`, {
          headers: authHeaders(),
        })
        const ctxJson = await ctxRes.json().catch(() => ({}))
        const epoch = ctxJson?.value?.writerEpoch ?? ctxJson?.writerEpoch ?? 0
        await fetch(`/api/v1/projects/${selectedProjectId}/writer`, {
          method: 'POST',
          headers: authHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ expectedWriterEpoch: epoch }),
        })

        const form = new FormData()
        form.set('kind', kind)
        form.set('fileName', file.name)
        form.set('file', file, file.name)
        const res = await fetch(`/api/v1/projects/${selectedProjectId}/attachments`, {
          method: 'POST',
          headers: authHeaders(),
          body: form,
        })
        const json = await res.json()
        if (!res.ok) throw new Error(json?.error?.message || `上传失败（HTTP ${res.status}）`)
        const ref = json.value ?? json
        setUploads((prev) => [
          {
            projectId: selectedProjectId,
            attachmentId: ref.revisionId,
            kind,
            fileName: file.name,
            path: ref.path,
            byteSize: ref.byteSize ?? file.size,
          },
          ...prev,
        ])
        showToast(`已上传 ${file.name}`)
        await refreshAll()
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setBusyMessage(null)
      }
    },
    [authHeaders, refreshAll, selectedProjectId, showToast],
  )

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) void uploadFileToProject(file)
    e.target.value = ''
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    const file = e.dataTransfer.files?.[0]
    if (file) void uploadFileToProject(file)
  }

  const selectedProject = projects.find((p) => p.projectId === selectedProjectId) ?? null
  const projectUploads = uploads.filter((u) => u.projectId === selectedProjectId)
  const pipelineStage = selectedProject?.draftRevision
    ? 'approval'
    : projectUploads.length > 0
      ? 'design'
      : 'requirements'

  return (
    <div className="cw-shell" data-theme={theme} data-testid="cloud-console-page">
      <header className="cw-topbar">
        <div className="cw-topbar-left">
          <span className="cw-brand">寸链 CunLian · 云端工程控制台</span>
          {capabilities ? (
            <span className="cw-meta-chip">
              3D 内核：{capabilities.FEATURE_3D_ASSEMBLY_M1 ? '已就绪' : '未开启'}
            </span>
          ) : null}
          {capabilities?.attachments ? (
            <span className="cw-meta-chip">附件：{capabilities.attachments.join(' / ').toUpperCase()}</span>
          ) : null}
        </div>
        <div className="cw-topbar-center" />
        <div className="cw-topbar-right">
          <button
            type="button"
            className="cw-btn"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            data-testid="console-theme-toggle"
          >
            {theme === 'dark' ? '浅色主题' : '深色主题'}
          </button>
          <input
            type="password"
            className="cw-input cw-console-apikey-input pa-mono"
            placeholder="输入 Bearer API Key"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            data-testid="console-api-key-input"
          />
          <button
            type="button"
            className="cw-btn cw-btn-primary"
            onClick={() => void refreshAll()}
            disabled={loading || !apiKey.trim()}
          >
            {loading ? '连接中…' : '连接 / 刷新'}
          </button>
        </div>
      </header>

      <AgentPipelineStepper
        activeStage={pipelineStage}
        leaseLocked={Boolean(busyMessage)}
        leaseLabel={busyMessage ? '写入租约执行中…' : '等待 AgentArts 编排调用'}
      />

      <main className="cw-console-main">
        {error ? (
          <div className="cw-alert cw-alert-danger" role="alert">
            <strong>操作失败：</strong>
            <span>{error}</span>
          </div>
        ) : null}

        {busyMessage ? (
          <div className="cw-alert" role="status">
            <span>{busyMessage}</span>
          </div>
        ) : null}

        <section className="cw-commit-box">
          <h2 className="cw-section-title">1. 创建 3D 装配公差分析项目</h2>
          <div className="cw-console-create-row">
            <input
              type="text"
              className="cw-input cw-console-project-input"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="输入项目名称（例如：减速器壳体装配公差分析）"
            />
            <button
              type="button"
              className="cw-btn cw-btn-primary"
              onClick={() => void handleCreateProject('empty')}
              disabled={!apiKey.trim() || Boolean(busyMessage)}
              data-testid="console-create-empty-btn"
            >
              + 新建空白 3D 项目
            </button>
            <button
              type="button"
              className="cw-btn"
              onClick={() => void handleCreateProject('builtin-shaft-spacer')}
              disabled={!apiKey.trim() || Boolean(busyMessage)}
            >
              + 新建示例尺寸链项目
            </button>
          </div>
        </section>

        <div className="cw-console-grid">
          <section className="cw-commit-box">
            <h2 className="cw-section-title">2. 项目列表（{projects.length}）</h2>
            {projects.length === 0 ? (
              <p className="pa-muted">
                {apiKey.trim() ? '暂无项目，点击上方按钮新建一个 3D 项目。' : '请先在右上角输入 API Key 连接云端服务。'}
              </p>
            ) : (
              <div className="cw-project-list">
                {projects.map((p) => {
                  const active = p.projectId === selectedProjectId
                  return (
                    <div
                      key={p.projectId}
                      onClick={() => setSelectedProjectId(p.projectId)}
                      className={`cw-project-card${active ? ' is-active' : ''}`}
                    >
                      <div className="cw-project-card-row">
                        <strong>{p.name}</strong>
                        <button
                          type="button"
                          className="cw-btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            void handleCopy(p.projectId, '项目 ID')
                          }}
                        >
                          复制 ID
                        </button>
                      </div>
                      <span className="cw-meta-xs pa-mono pa-muted">
                        ID: {p.projectId}
                      </span>
                      <div className="cw-project-card-row">
                        <span className="cw-meta-xs pa-mono pa-muted">
                          草稿：{p.draftRevision ?? '暂无草稿'}
                        </span>
                        {p.draftRevision ? (
                          <button
                            type="button"
                            className="cw-btn cw-btn-primary"
                            onClick={(e) => {
                              e.stopPropagation()
                              onOpenReview(p.projectId, p.draftRevision!, apiKey.trim())
                            }}
                          >
                            进入审阅台 →
                          </button>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          <section className="cw-commit-box">
            <h2 className="cw-section-title">
              3. 上传 STEP / PDF 附件{selectedProject ? `（${selectedProject.name}）` : ''}
            </h2>
            <div
              onDragOver={(e) => {
                e.preventDefault()
                setDragActive(true)
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              className={`cw-dropzone${dragActive ? ' is-drag-active' : ''}`}
            >
              <p className="cw-dropzone-hint">拖拽 `.step` / `.stp` / `.pdf` / `.stl` 文件到此处，或点击选择上传</p>
              <label className="cw-btn cw-btn-primary">
                选择文件上传
                <input
                  type="file"
                  accept=".step,.stp,.pdf,.stl"
                  className="cw-file-input-hidden"
                  onChange={handleFileInput}
                  disabled={!selectedProjectId || Boolean(busyMessage)}
                />
              </label>
            </div>

            {projectUploads.length > 0 ? (
              <div className="cw-upload-list">
                <strong className="cw-subhead">已上传附件（点击复制虚拟路径传给 AgentArts）：</strong>
                {projectUploads.map((item) => (
                  <div key={item.attachmentId} className="cw-upload-row">
                    <div className="cw-upload-info">
                      <div className="cw-upload-title">
                        <strong>{item.fileName}</strong>{' '}
                        <span className="pa-muted">({item.kind.toUpperCase()})</span>
                      </div>
                      <div className="cw-upload-path pa-mono pa-muted">
                        {item.path}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="cw-btn"
                      onClick={() => void handleCopy(item.path, '附件路径')}
                    >
                      复制路径
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {selectedProject ? (
              <div className="cw-prompt-preview">
                <div className="cw-prompt-header">
                  <strong className="cw-subhead">AgentArts 快捷指令模板：</strong>
                  <button
                    type="button"
                    className="cw-btn"
                    onClick={() =>
                      void handleCopy(
                        `请基于项目 ${selectedProject.projectId}，导入 STEP 模型 ${
                          projectUploads.find((u) => u.kind === 'step')?.path ?? '<上传后的STEP路径或HTTPS链接>'
                        }，自动推荐配合并执行 3D 装配公差仿真，完成后输出审阅结果。`,
                        'AgentArts 指令',
                      )
                    }
                  >
                    复制指令
                  </button>
                </div>
                <pre className="cw-prompt-code pa-mono">
                  {`请基于项目 ${selectedProject.projectId}，导入 STEP 模型 ${
                    projectUploads.find((u) => u.kind === 'step')?.path ?? '<上传后的STEP路径或HTTPS链接>'
                  }，自动推荐配合并执行 3D 装配公差仿真，完成后输出审阅结果。`}
                </pre>
              </div>
            ) : null}
          </section>
        </div>
      </main>

      {toastMessage ? (
        <div className="cw-toast" role="status" data-testid="console-toast">
          <span>✓</span>
          <span>{toastMessage}</span>
        </div>
      ) : null}
    </div>
  )
}
