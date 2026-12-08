import type { RefObject } from 'react'
import type { ChatEngineId, CliAgentInfo } from '../../../../transport/types'
import {
  formatChatToolCallItem,
  type M1ExternalActivityItem,
} from '../../m1WorkbenchBridge'
import {
  formatActivityStatusLabel,
  formatQuestionReason,
  STARTER_PROMPTS,
} from '../../workbenchHelpers'
import {
  formatAttachmentChipLabel,
  type UnifiedChatMessage,
} from '../../hooks/useChatComposer'

export interface ChatMessageListProps {
  readonly chatInputRef: RefObject<HTMLTextAreaElement | null>
  readonly retryChatButtonRef: RefObject<HTMLButtonElement | null>
  readonly cliAgents: readonly CliAgentInfo[]
  readonly effectiveCanSend: boolean
  readonly messages: readonly UnifiedChatMessage[]
  readonly activities: readonly M1ExternalActivityItem[]
  readonly activitiesNotice: string | null
  readonly objectRefCopyFeedback: string | null
  readonly draftRevision: string | null
  readonly lastFailedTurn: unknown
  readonly chatPending: boolean
  readonly chatNotice: string | null
  readonly onChangeChatInput: (value: string) => void
  readonly onRetryChat: () => void
  readonly onRefreshExternalActivities: () => void
  readonly onSetPreviewMessage: (message: string) => void
}

function formatEngineDisplayName(
  engineId: ChatEngineId | undefined,
  cliAgents: readonly CliAgentInfo[],
): string {
  if (!engineId) return '寸链助手'
  const found = cliAgents.find((a) => a.id === engineId)
  return found ? found.label : engineId === 'model-api' ? '寸链助手' : engineId
}

/**
 * Renders the unified chat message bubbles, streaming CLI tool steps,
 * file/taskbook attachment chips, inline external MCP activity timeline,
 * starter prompt empty state, and error retry banner.
 */
export function ChatMessageList({
  chatInputRef,
  retryChatButtonRef,
  cliAgents,
  effectiveCanSend,
  messages,
  activities,
  activitiesNotice,
  objectRefCopyFeedback,
  draftRevision,
  lastFailedTurn,
  chatPending,
  chatNotice,
  onChangeChatInput,
  onRetryChat,
  onRefreshExternalActivities,
  onSetPreviewMessage,
}: ChatMessageListProps) {
  return (
    <>
      {objectRefCopyFeedback ? (
        <p className="pa-muted" role="status">
          {objectRefCopyFeedback}
        </p>
      ) : null}

      {activitiesNotice ? (
        <div className="pa-notice" role="status">
          {activitiesNotice}
        </div>
      ) : null}

      {messages.length === 0 && activities.length === 0 ? (
        <div className="pa-empty-guide" aria-label="新手引导示例">
          <p className="pa-muted">试试直接描述你的设计或修改需求，或拖入任务书 PDF：</p>
          <div className="pa-starter-list">
            {STARTER_PROMPTS.map((promptText) => (
              <button
                key={promptText}
                type="button"
                className="pa-starter-chip"
                disabled={!effectiveCanSend}
                onClick={() => {
                  onChangeChatInput(promptText)
                  chatInputRef.current?.focus()
                }}
              >
                {promptText}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {messages.length > 0 ? (
        <ul className="pa-chat-list" aria-label="内置对话记录">
          {messages.map((msg) => (
            <li
              key={msg.id}
              className={`pa-chat-bubble ${msg.role === 'user' ? 'pa-chat-user' : 'pa-chat-assistant'}`}
            >
              <div className="pa-header">
                <strong>
                  {msg.role === 'user'
                    ? '设计师'
                    : formatEngineDisplayName(msg.engineId, cliAgents)}
                </strong>
                <div className="pa-row">
                  {msg.streaming ? (
                    <span className="pa-pill pa-tone-action pa-mono">◌ 生成中…</span>
                  ) : null}
                  {msg.draftRevision ? (
                    <span className="pa-pill pa-tone-action pa-mono">
                      草稿 {msg.draftRevision}
                    </span>
                  ) : null}
                </div>
              </div>
              {msg.content ? <p>{msg.content}</p> : null}
              {msg.fileAttachments && msg.fileAttachments.length > 0 ? (
                <div className="pa-row">
                  {msg.fileAttachments.map((att) => (
                    <span
                      key={att.path || att.name}
                      className="pa-pill pa-tone-muted pa-mono"
                    >
                      {formatAttachmentChipLabel(att)}
                    </span>
                  ))}
                </div>
              ) : null}
              {msg.attachments && msg.attachments.length > 0 ? (
                <div className="pa-row">
                  {msg.attachments.map((att) => (
                    <span key={att.refId} className="pa-pill pa-tone-muted pa-mono">
                      引用：{att.documentName} · P{att.page}
                    </span>
                  ))}
                </div>
              ) : null}
              {msg.selectedObject ? (
                <span className="pa-pill pa-tone-action">
                  对象：{msg.selectedObject.breadcrumb}
                </span>
              ) : null}
              {msg.cliToolSteps && msg.cliToolSteps.length > 0 ? (
                <div className="pa-tool-steps" data-testid={`cli-tool-steps-${msg.id}`}>
                  {msg.cliToolSteps.map((step) => {
                    const statusGlyph =
                      step.toolStatus === 'error'
                        ? '✕'
                        : step.toolStatus === 'running'
                          ? '◌'
                          : '✓'
                    return (
                      <details
                        key={step.id}
                        className="pa-tool-step"
                        data-testid={`cli-tool-step-${step.id}`}
                      >
                        <summary className="pa-mono">
                          <span className="pa-t-dot" aria-hidden="true" />
                          <span aria-hidden="true">▸</span>
                          <span className="pa-tool-step-label" title={step.toolName}>
                            {step.toolName}
                          </span>
                          <span
                            className={
                              step.toolStatus === 'error' ? 'pa-d-del' : 'pa-d-add'
                            }
                            style={{ marginLeft: 'auto', flexShrink: 0 }}
                            aria-hidden="true"
                          >
                            {statusGlyph}
                          </span>
                        </summary>
                        <div className="pa-tool-detail pa-mono">
                          {step.toolSummary ?? `状态：${step.toolStatus}`}
                        </div>
                      </details>
                    )
                  })}
                </div>
              ) : null}
              {msg.toolCalls && msg.toolCalls.length > 0 ? (
                <div className="pa-tool-steps" data-testid={`tool-steps-${msg.id}`}>
                  {msg.toolCalls.map((tc, index) => {
                    const display = formatChatToolCallItem(tc)
                    const statusText =
                      typeof tc === 'string'
                        ? '✓'
                        : tc.status === 'failed'
                          ? '✕'
                          : '✓'
                    return (
                      <details
                        key={`${msg.id}-tool-${index}`}
                        className="pa-tool-step"
                        data-testid={`tool-step-${msg.id}-${index}`}
                      >
                        <summary className="pa-mono">
                          <span className="pa-t-dot" aria-hidden="true" />
                          <span aria-hidden="true">▸</span>
                          <span className="pa-tool-step-label" title={display.label}>
                            {display.label}
                          </span>
                          <span
                            className="pa-d-add"
                            style={{ marginLeft: 'auto', flexShrink: 0 }}
                            aria-hidden="true"
                          >
                            {statusText}
                          </span>
                        </summary>
                        <div className="pa-tool-detail pa-mono">
                          {typeof tc === 'string'
                            ? '已完成调用'
                            : 'summary' in tc && tc.summary && tc.summary !== display.label
                              ? tc.summary
                              : `状态：${tc.status ?? 'ok'}`}
                        </div>
                      </details>
                    )
                  })}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {/* Inline Passive External MCP Activity Events (quiet collapsible items) */}
      {activities.length > 0 ? (
        <section
          className="pa-ext-inline-block"
          aria-label="外部 Agent 任务活动流"
          data-testid="inline-external-activities"
        >
          <div className="pa-header">
            <span className="pa-card-label">外部 MCP 活动（{activities.length}）</span>
            <button
              type="button"
              className="pa-btn pa-btn-ghost pa-btn-sm"
              aria-label="刷新外部活动"
              onClick={onRefreshExternalActivities}
            >
              ↻ 刷新
            </button>
          </div>
          <div className="pa-tool-steps">
            {activities.map((item) => {
              const badge = formatActivityStatusLabel(item.status)
              return (
                <details
                  key={item.taskId}
                  className="pa-tool-step pa-ext-activity-step"
                  open={Boolean(item.question)}
                >
                  <summary className="pa-mono">
                    <span className="pa-t-dot" aria-hidden="true" />
                    <span aria-hidden="true">▸</span>
                    <span className="pa-ext-activity-title" title={item.title}>
                      {item.title}
                    </span>
                    <span
                      className={`pa-pill ${badge.tone}`}
                      style={{ marginLeft: 'auto', flexShrink: 0 }}
                    >
                      {badge.label}
                    </span>
                  </summary>
                  <div className="pa-tool-detail pa-mono">
                    {item.lastStep ? <p className="pa-muted">{item.lastStep}</p> : null}
                    {item.draftRevision ? (
                      <div className="pa-d-add">+ 关联草稿：{item.draftRevision}</div>
                    ) : null}
                    {item.question ? (
                      <div className="pa-notice" aria-label="待回答问题">
                        <span className="pa-pill pa-tone-pending">
                          {formatQuestionReason(item.question.reason)}
                        </span>{' '}
                        <span>{item.question.prompt}</span>
                        {item.question.sourceExcerpt ? (
                          <p className="pa-muted">依据：{item.question.sourceExcerpt}</p>
                        ) : null}
                      </div>
                    ) : null}
                    <div className="pa-ext-activity-actions">
                      <button
                        type="button"
                        className="pa-btn pa-btn-sm"
                        onClick={() =>
                          onSetPreviewMessage(
                            `正在预览外部任务 ${item.taskId} 的产物（草稿 ${item.draftRevision ?? draftRevision ?? '无'}）${item.previewSummary ? `：${item.previewSummary}` : ''}。`,
                          )
                        }
                      >
                        预览结果
                      </button>
                      <button
                        type="button"
                        className="pa-btn pa-btn-ghost pa-btn-sm"
                        onClick={() =>
                          onSetPreviewMessage(
                            `已打开任务 ${item.taskId} 的复核确认视图（草稿 ${item.draftRevision ?? draftRevision ?? '无'}，正式保存需服务端复核确认）。`,
                          )
                        }
                      >
                        复核与确认
                      </button>
                    </div>
                  </div>
                </details>
              )
            })}
          </div>
        </section>
      ) : null}

      {lastFailedTurn && !chatPending ? (
        <div className="pa-retry-row">
          <button
            ref={retryChatButtonRef}
            type="button"
            className="pa-btn pa-btn-sm"
            onClick={onRetryChat}
          >
            重试
          </button>
        </div>
      ) : null}

      {chatNotice ? (
        <div className="pa-notice" role="status">
          {chatNotice}
        </div>
      ) : null}
    </>
  )
}
