import { useRef, type RefObject } from 'react'
import type { ChatEngineId, CliAgentInfo, CliChatAttachment } from '../../../../transport/types'
import {
  MAX_M1_CHAT_ATTACHMENTS,
  type M1SelectedObjectRef,
  type M1TaskbookReference,
} from '../../m1WorkbenchBridge'
import { formatAttachmentChipLabel } from '../../hooks/useChatComposer'

export interface ChatComposerBoxProps {
  readonly chatInputRef: RefObject<HTMLTextAreaElement | null>
  readonly cliAgents: readonly CliAgentInfo[]
  readonly activeChatEngine: ChatEngineId
  readonly effectiveCanSend: boolean
  readonly chatPending: boolean
  readonly chatInput: string
  readonly attachedFiles: readonly CliChatAttachment[]
  readonly attachedTaskbooks: readonly M1TaskbookReference[]
  readonly availableTaskbooks: readonly M1TaskbookReference[]
  readonly attachedRefIds: readonly string[]
  readonly includeSelectedInChat: boolean
  readonly selectedObject: M1SelectedObjectRef | null
  readonly attachPopoverOpen: boolean
  readonly onSelectChatEngine?: (engineId: ChatEngineId) => void
  readonly onFilesSelected: (fileList: FileList | readonly File[] | null) => void
  readonly onRemoveAttachedFile?: (nameOrPath: string) => void
  readonly onChangeChatInput: (value: string) => void
  readonly onSendChat: () => void
  readonly onStopChat: () => void
  readonly onToggleAttachPopover: () => void
  readonly onCloseAttachPopover: () => void
  readonly onToggleTaskbookAttachment: (refId: string) => void
  readonly onChangeIncludeSelectedInChat: (checked: boolean) => void
}

/**
 * Quiet single-box composer: attachment chips, textarea + send/stop button,
 * CLI engine selector, `+ 添加任务书` file picker, and `+ 引用` popover.
 */
export function ChatComposerBox({
  chatInputRef,
  cliAgents,
  activeChatEngine,
  effectiveCanSend,
  chatPending,
  chatInput,
  attachedFiles,
  attachedTaskbooks,
  availableTaskbooks,
  attachedRefIds,
  includeSelectedInChat,
  selectedObject,
  attachPopoverOpen,
  onSelectChatEngine,
  onFilesSelected,
  onRemoveAttachedFile,
  onChangeChatInput,
  onSendChat,
  onStopChat,
  onToggleAttachPopover,
  onCloseAttachPopover,
  onToggleTaskbookAttachment,
  onChangeIncludeSelectedInChat,
}: ChatComposerBoxProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  return (
    <div className="pa-composer">
      {attachedFiles.length > 0 ||
      attachedTaskbooks.length > 0 ||
      (includeSelectedInChat && selectedObject) ? (
        <div className="pa-composer-tags">
          {includeSelectedInChat && selectedObject ? (
            <span className="pa-composer-tag pa-composer-tag-obj">
              <span className="pa-composer-tag-text" title={selectedObject.breadcrumb}>
                {selectedObject.breadcrumb}
              </span>
            </span>
          ) : null}
          {attachedFiles.map((att) => {
            const chipLabel = formatAttachmentChipLabel(att)
            return (
              <span
                key={att.path || att.name}
                className="pa-composer-tag pa-composer-tag-file pa-mono"
                data-testid="file-attachment-chip"
              >
                <span className="pa-composer-tag-text" title={chipLabel}>
                  {chipLabel}
                </span>
                <button
                  type="button"
                  className="pa-tag-remove"
                  aria-label={`移除附件 ${att.name}`}
                  onClick={() => onRemoveAttachedFile?.(att.path || att.name)}
                >
                  ×
                </button>
              </span>
            )
          })}
          {attachedTaskbooks.map((tb) => {
            const tbLabel = `${tb.documentName} · P${tb.page}`
            return (
              <span key={tb.refId} className="pa-composer-tag pa-mono">
                <span className="pa-composer-tag-text" title={tbLabel}>
                  {tbLabel}
                </span>
                <button
                  type="button"
                  className="pa-tag-remove"
                  aria-label={`移除引用 ${tb.documentName} P${tb.page}`}
                  onClick={() => onToggleTaskbookAttachment(tb.refId)}
                >
                  ✕
                </button>
              </span>
            )
          })}
        </div>
      ) : null}

      <div className="pa-composer-box">
        <span className="pa-composer-caret" aria-hidden="true">
          ›
        </span>
        <textarea
          ref={chatInputRef}
          rows={1}
          aria-label="内置对话输入框"
          className="pa-composer-input"
          placeholder="描述公差、配合或修改需求，或拖入任务书 PDF…"
          value={chatInput}
          disabled={!effectiveCanSend || chatPending}
          onChange={(event) => onChangeChatInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (effectiveCanSend && !chatPending && chatInput.trim().length > 0) {
                onSendChat()
              }
            }
          }}
        />
        {chatPending ? (
          <button type="button" className="pa-send-btn pa-stop-btn" onClick={onStopChat}>
            停止
          </button>
        ) : (
          <button
            type="button"
            className="pa-send-btn"
            aria-label="发送"
            title="发送 (Enter)"
            disabled={!effectiveCanSend || chatInput.trim().length === 0}
            onClick={onSendChat}
          >
            ↵
          </button>
        )}
      </div>

      <div className="pa-composer-toolbar">
        <select
          data-testid="chat-engine-select"
          aria-label="切换对话引擎"
          className="pa-engine-select pa-mono"
          value={activeChatEngine}
          disabled={chatPending}
          onChange={(event) => onSelectChatEngine?.(event.target.value as ChatEngineId)}
        >
          {cliAgents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.installed ? `● ${agent.label}` : `○ ${agent.label} (未安装)`}
            </option>
          ))}
        </select>

        <div className="pa-composer-toolbar-actions">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.step,.stp,.png,.jpg,.jpeg"
            data-testid="chat-file-input"
            aria-label="选择任务书或模型附件"
            style={{ display: 'none' }}
            onChange={(event) => {
              onFilesSelected(event.target.files)
              event.target.value = ''
            }}
          />
          <button
            type="button"
            data-testid="add-taskbook-btn"
            className="pa-composer-attach-btn"
            aria-label="添加任务书"
            onClick={() => fileInputRef.current?.click()}
          >
            + 添加任务书
          </button>

          <div className="pa-popover-anchor">
            <button
              type="button"
              data-testid="attach-ref-btn"
              className="pa-composer-attach-btn"
              aria-label="附加任务书引用"
              aria-expanded={attachPopoverOpen}
              onClick={onToggleAttachPopover}
            >
              + 引用{attachedTaskbooks.length > 0 ? `(${attachedTaskbooks.length})` : ''}
            </button>

            {attachPopoverOpen ? (
              <div
                className="pa-popover pa-attach-popover"
                role="dialog"
                aria-label="对话上下文附加"
              >
                <div className="pa-header">
                  <span className="pa-card-label">
                    附加任务书引用（{attachedTaskbooks.length}/{MAX_M1_CHAT_ATTACHMENTS}）
                  </span>
                  <button
                    type="button"
                    className="pa-icon-btn"
                    aria-label="关闭引用选择"
                    onClick={onCloseAttachPopover}
                  >
                    ✕
                  </button>
                </div>
                {availableTaskbooks.length === 0 ? (
                  <p className="pa-muted">当前项目上下文暂无可附加的真实任务书引用。</p>
                ) : (
                  <div className="pa-list">
                    {availableTaskbooks.map((tb) => {
                      const active = attachedRefIds.includes(tb.refId)
                      return (
                        <button
                          key={tb.refId}
                          type="button"
                          className={
                            active ? 'pa-btn pa-btn-active pa-btn-sm' : 'pa-btn pa-btn-sm'
                          }
                          aria-pressed={active}
                          onClick={() => onToggleTaskbookAttachment(tb.refId)}
                        >
                          {active ? '✓ ' : '+ '}
                          {tb.documentName} · P{tb.page}
                        </button>
                      )
                    })}
                  </div>
                )}
                <label className="pa-toggle">
                  <input
                    type="checkbox"
                    checked={includeSelectedInChat}
                    onChange={(event) => onChangeIncludeSelectedInChat(event.target.checked)}
                  />
                  带入当前选中对象上下文
                </label>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
