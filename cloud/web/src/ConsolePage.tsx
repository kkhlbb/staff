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

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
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
        setError('请先在左侧选择或创建一个项目，再上传 STEP/PDF 附件')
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

  const stepUploadPath =
    projectUploads.find((u) => u.kind === 'step')?.path ?? '<上传后的STEP路径或HTTPS链接>'
  const agentArtsPrompt = selectedProject
    ? `请基于项目 ${selectedProject.projectId}，导入 STEP 模型 ${stepUploadPath}，自动推荐配合并执行 3D 装配公差仿真，完成后输出审阅结果。`
    : ''
  const originUrl =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://127.0.0.1:8787'
  const curlReference = selectedProject
    ? `curl -sS -H "Authorization: Bearer <API_KEY>" "${originUrl}/api/v1/projects/${selectedProject.projectId}/connection"`
    : ''

  return (
    <div className="pa-workbench cw-shell" data-theme={theme} data-testid="cloud-console-page">
      <header className="cw-topbar">
        <div className="cw-topbar-left">
          <span className="cw-brand">寸链 CunLian · 云端工程控制台</span>
          {capabilities ? (
            <span className="cw-meta-chip">
              3D 内核：{capabilities.FEATURE_3D_ASSEMBLY_M1 ? '已就绪' : '未开启'}
            </span>
          ) : null}
          {capabilities?.attachments ? (
            <span className="cw-meta-chip">
              附件：{capabilities.attachments.join(' / ').toUpperCase()}
            </span>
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
            placeholder="Bearer API Key"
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

      <div className="cw-console-workspace" data-testid="console-workspace">
        {/* 左侧 300px 项目资源管理器侧边栏 */}
        <aside
          className="cw-console-sidebar"
          aria-label="项目资源管理器"
          data-testid="console-project-sidebar"
        >
          <div className="cw-console-create-form">
            <div className="cw-console-sidebar-head">
              <span className="cw-console-sidebar-label">新建项目</span>
            </div>
            <input
              type="text"
              className="cw-input cw-console-project-input"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="输入项目名称…"
            />
            <div className="cw-console-create-actions">
              <button
                type="button"
                className="cw-btn cw-btn-primary"
                onClick={() => void handleCreateProject('empty')}
                disabled={!apiKey.trim() || Boolean(busyMessage)}
                data-testid="console-create-empty-btn"
              >
                + 新建项目
              </button>
              <button
                type="button"
                className="cw-btn"
                onClick={() => void handleCreateProject('builtin-shaft-spacer')}
                disabled={!apiKey.trim() || Boolean(busyMessage)}
                data-testid="console-create-sample-btn"
              >
                + 示例尺寸链
              </button>
            </div>
          </div>

          <div className="cw-console-list-head">
            <span>工程项目列表</span>
            <span className="pa-mono">{projects.length}</span>
          </div>

          {projects.length === 0 ? (
            <div className="cw-console-empty-sidebar">
              <p className="pa-muted">
                {apiKey.trim()
                  ? '暂无项目，在上方输入名称后点击「+ 新建项目」。'
                  : '请先在顶栏输入 API Key 并点击「连接 / 刷新」。'}
              </p>
            </div>
          ) : (
            <div className="cw-project-list" role="list">
              {projects.map((p) => {
                const active = p.projectId === selectedProjectId
                return (
                  <div
                    key={p.projectId}
                    role="listitem"
                    onClick={() => setSelectedProjectId(p.projectId)}
                    className={`cw-project-card${active ? ' is-active' : ''}`}
                    data-testid={`console-project-item-${p.projectId}`}
                    data-active={active ? 'true' : 'false'}
                  >
                    <div className="cw-project-card-row">
                      <strong className="cw-project-name" title={p.name}>
                        {p.name}
                      </strong>
                      <button
                        type="button"
                        className="cw-btn cw-btn-compact"
                        onClick={(e) => {
                          e.stopPropagation()
                          void handleCopy(p.projectId, '项目 ID')
                        }}
                      >
                        复制 ID
                      </button>
                    </div>
                    <div className="cw-project-card-row">
                      <span className="cw-project-meta pa-mono pa-muted" title={p.projectId}>
                        {p.draftRevision ? `草稿 ${p.draftRevision}` : p.projectId}
                      </span>
                      {p.draftRevision ? (
                        <button
                          type="button"
                          className="cw-btn cw-btn-primary cw-btn-compact"
                          onClick={(e) => {
                            e.stopPropagation()
                            onOpenReview(p.projectId, p.draftRevision!, apiKey.trim())
                          }}
                        >
                          进入审阅台
                        </button>
                      ) : (
                        <span className="cw-meta-xs pa-mono pa-muted cw-noshrink">无草稿</span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </aside>

        {/* 右侧项目详情、附件检视器与 AgentArts 编排工作区 */}
        <main className="cw-console-detail" data-testid="console-detail-pane">
          <AgentPipelineStepper
            activeStage={pipelineStage}
            leaseLocked={Boolean(busyMessage)}
            leaseLabel={busyMessage ? '写入租约执行中…' : '等待 AgentArts 编排调用'}
          />

          <div className="cw-console-detail-body">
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

            <section className="cw-console-panel">
              <div className="cw-console-panel-head">
                <h2 className="cw-section-title">项目工作区概览</h2>
                {selectedProject ? (
                  <div className="cw-console-panel-actions">
                    <button
                      type="button"
                      className="cw-btn"
                      onClick={() => void handleCopy(selectedProject.projectId, '项目 ID')}
                    >
                      复制 ID
                    </button>
                    {selectedProject.draftRevision ? (
                      <button
                        type="button"
                        className="cw-btn cw-btn-primary"
                        onClick={() =>
                          onOpenReview(
                            selectedProject.projectId,
                            selectedProject.draftRevision!,
                            apiKey.trim(),
                          )
                        }
                      >
                        进入审阅台
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {selectedProject ? (
                <div className="cw-kv-grid">
                  <span className="cw-kv-label">项目名称</span>
                  <span className="cw-kv-value">{selectedProject.name}</span>
                  <span className="cw-kv-label">项目 ID</span>
                  <span className="cw-kv-value pa-mono">{selectedProject.projectId}</span>
                  <span className="cw-kv-label">基准修订</span>
                  <span className="cw-kv-value pa-mono">
                    {selectedProject.baseRevision ?? '（初始版本）'}
                  </span>
                  <span className="cw-kv-label">待审草稿</span>
                  <span className="cw-kv-value pa-mono">
                    {selectedProject.draftRevision ?? '暂无待审草稿'}
                  </span>
                </div>
              ) : (
                <p className="pa-muted">
                  在左侧项目资源管理器中选择或新建一个工程项目，即可在此上传几何附件与获取 AgentArts 编排指令。
                </p>
              )}
            </section>

            <section className="cw-console-panel">
              <div className="cw-console-panel-head">
                <h2 className="cw-section-title">
                  STEP / PDF / 归档附件检视器
                  {selectedProject ? `（${selectedProject.name}）` : ''}
                </h2>
                <span className="cw-meta-xs pa-mono pa-muted">
                  已上传 {projectUploads.length} 项
                </span>
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setDragActive(true)
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`cw-dropzone${dragActive ? ' is-drag-active' : ''}`}
              >
                <div className="cw-dropzone-copy">
                  <span className="cw-dropzone-title">
                    拖拽 `.step` / `.stp` / `.pdf` / `.stl` 工程文件至此上传
                  </span>
                  <span className="pa-muted cw-meta-xs">
                    上传时自动校验并申请当前项目写入租约（Writer Lease）
                  </span>
                </div>
                <label
                  className={`cw-btn cw-btn-primary${!selectedProjectId || Boolean(busyMessage) ? ' is-disabled' : ''}`}
                >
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
                  <div className="cw-subhead pa-muted">
                    已登记虚拟附件路径（可直接传入 AgentArts MCP 工具）：
                  </div>
                  {projectUploads.map((item) => (
                    <div key={item.attachmentId} className="cw-upload-row">
                      <div className="cw-upload-info">
                        <div className="cw-upload-title">
                          <strong>{item.fileName}</strong>
                          <span className="cw-badge pa-mono">{item.kind.toUpperCase()}</span>
                          <span className="pa-muted pa-mono cw-meta-xs">
                            {formatByteSize(item.byteSize)}
                          </span>
                        </div>
                        <div className="cw-upload-path pa-mono pa-muted">{item.path}</div>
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
            </section>

            {selectedProject ? (
              <section className="cw-console-panel" data-testid="console-agentarts-reference">
                <div className="cw-console-panel-head">
                  <h2 className="cw-section-title">AgentArts MCP / curl 编排参考</h2>
                </div>

                <div className="cw-prompt-preview">
                  <div className="cw-prompt-header">
                    <strong className="cw-subhead">AgentArts 编排提示词模板</strong>
                    <button
                      type="button"
                      className="cw-btn"
                      onClick={() => void handleCopy(agentArtsPrompt, 'AgentArts 指令')}
                    >
                      复制指令
                    </button>
                  </div>
                  <pre className="cw-prompt-code pa-mono">{agentArtsPrompt}</pre>
                </div>

                <div className="cw-prompt-preview">
                  <div className="cw-prompt-header">
                    <strong className="cw-subhead">云端项目连接状态检视（curl）</strong>
                    <button
                      type="button"
                      className="cw-btn"
                      onClick={() => void handleCopy(curlReference, 'curl 命令')}
                    >
                      复制 curl
                    </button>
                  </div>
                  <pre className="cw-prompt-code pa-mono">{curlReference}</pre>
                </div>
              </section>
            ) : null}
          </div>
        </main>
      </div>

      {toastMessage ? (
        <div className="cw-toast" role="status" data-testid="console-toast">
          <span>✓</span>
          <span>{toastMessage}</span>
        </div>
      ) : null}
    </div>
  )
}
