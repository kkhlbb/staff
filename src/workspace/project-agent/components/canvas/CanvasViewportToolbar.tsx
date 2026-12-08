import { CAMERA_PRESET_LABELS } from '../../assembly3dMath'
import type {
  CameraPresetId,
  DeformationViewMode,
  GdtDisplayMode,
} from '../../assembly3dTypes'
import type {
  M2CameraState,
  M2DrawingViewportState,
} from '../../m2WorkbenchBridge'
import type { FloatingCompareViewKind } from '../FloatingCompareWindow'

const CAMERA_PRESET_ORDER: readonly CameraPresetId[] = ['iso', 'front', 'top', 'right']

export interface CanvasStageCompareOverlayProps {
  readonly feature3dAssemblyM1: boolean
  readonly maxDisplacementMm: number | null
  readonly activeDeformationMode: DeformationViewMode
  readonly activeFloatingView: FloatingCompareViewKind | null
  readonly complementaryView: FloatingCompareViewKind
  readonly onToggleFloatingCompare: () => void
}

export function CanvasStageCompareOverlay({
  feature3dAssemblyM1,
  maxDisplacementMm,
  activeDeformationMode,
  activeFloatingView,
  complementaryView,
  onToggleFloatingCompare,
}: CanvasStageCompareOverlayProps) {
  return (
    <div className="pa-canvas-overlay-tr">
      {feature3dAssemblyM1 && maxDisplacementMm !== null && activeDeformationMode !== 'nominal' ? (
        <div
          className="pa-canvas-legend pa-mono"
          data-testid="canvas-deformation-legend"
          aria-label="变形云图图例"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '11px',
            color: 'var(--text-3)',
            userSelect: 'none',
          }}
        >
          <span>变形云图</span>
          <span
            aria-hidden="true"
            style={{
              width: '72px',
              height: '4px',
              borderRadius: '2px',
              background: 'linear-gradient(90deg, var(--line-2), var(--warn), var(--accent))',
            }}
          />
          <span>{maxDisplacementMm.toFixed(3)} mm</span>
        </div>
      ) : null}
      <button
        type="button"
        data-testid="popout-compare-btn"
        className={`pa-popout-compare-btn ${activeFloatingView !== null ? 'active' : ''}`}
        aria-pressed={activeFloatingView !== null}
        onClick={onToggleFloatingCompare}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <path d="M9 3v18" />
          <path d="m14 9 3 3-3 3" />
        </svg>
        <span>
          {activeFloatingView === complementaryView
            ? complementaryView === 'drawing'
              ? '工程图已拉出'
              : '3D 模型已拉出'
            : complementaryView === 'drawing'
              ? '拉出工程图窗口对比'
              : '拉出 3D 模型窗口对比'}
        </span>
      </button>
    </div>
  )
}

export interface CanvasViewportToolbarProps {
  readonly showModelPane: boolean
  readonly showDrawingPane: boolean
  readonly camera: M2CameraState
  readonly drawingViewport: M2DrawingViewportState
  readonly feature3dAssemblyM1: boolean
  readonly explosionFactor: number
  readonly xrayMode: boolean
  readonly gdtDisplayMode: GdtDisplayMode
  readonly activeCameraPreset: CameraPresetId
  readonly activeDeformationMode: DeformationViewMode
  readonly activeExaggerationScale: number
  readonly animationPlaying: boolean
  readonly onToggleAnimationPlaying: () => void
  readonly onChangeDeformationMode?: (mode: DeformationViewMode) => void
  readonly onChangeExaggerationScale?: (scale: number) => void
  readonly onChangeExplosionFactor?: (factor: number) => void
  readonly onToggleXrayMode?: () => void
  readonly onChangeGdtDisplayMode?: (mode: GdtDisplayMode) => void
  readonly onSelectCameraPreset?: (preset: CameraPresetId) => void
  readonly onUpdateCamera: (updater: (prev: M2CameraState) => M2CameraState) => void
  readonly onUpdateDrawingViewport: (
    updater: (prev: M2DrawingViewportState) => M2DrawingViewportState,
  ) => void
}

export function CanvasViewportToolbar({
  showModelPane,
  showDrawingPane,
  camera,
  drawingViewport,
  feature3dAssemblyM1,
  explosionFactor,
  xrayMode,
  gdtDisplayMode,
  activeCameraPreset,
  activeDeformationMode,
  activeExaggerationScale,
  animationPlaying,
  onToggleAnimationPlaying,
  onChangeDeformationMode,
  onChangeExaggerationScale,
  onChangeExplosionFactor,
  onToggleXrayMode,
  onChangeGdtDisplayMode,
  onSelectCameraPreset,
  onUpdateCamera,
  onUpdateDrawingViewport,
}: CanvasViewportToolbarProps) {
  return (
    <div
      className="pa-vp-bar"
      data-testid="viewport-control-bar"
      aria-label="画布底部控制条"
    >
      <div className="pa-vp-grp">
        {feature3dAssemblyM1 && onChangeDeformationMode ? (
          <>
            <div
              className="pa-vp-grp"
              role="group"
              aria-label="形变显示模式切换"
              data-testid="deformation-mode-switcher"
            >
              {(
                [
                  { id: 'nominal', label: '名义' },
                  { id: 'heatmap', label: '云图' },
                  { id: 'animation', label: '动画' },
                ] as const
              ).map((item) => {
                const active = activeDeformationMode === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`deformation-mode-${item.id}`}
                    aria-pressed={active}
                    className={active ? 'pa-vp-opt pa-vp-opt-active' : 'pa-vp-opt'}
                    onClick={() => onChangeDeformationMode(item.id)}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>

            {activeDeformationMode === 'animation' ? (
              <span
                className="pa-vp-grp"
                data-testid="deformation-animation-controls"
              >
                <button
                  type="button"
                  data-testid="deformation-play-pause-btn"
                  className="pa-vp-opt"
                  aria-label={animationPlaying ? '暂停夸张动画' : '播放夸张动画'}
                  aria-pressed={animationPlaying}
                  onClick={onToggleAnimationPlaying}
                >
                  {animationPlaying ? '暂停' : '播放'}
                </button>
                <input
                  type="range"
                  className="pa-thin-slider"
                  data-testid="exaggeration-scale-slider"
                  aria-label="形变夸张倍率滑块"
                  min={1}
                  max={50}
                  step={1}
                  value={activeExaggerationScale}
                  onChange={(event) =>
                    onChangeExaggerationScale?.(Number(event.target.value))
                  }
                />
                <span className="pa-mono" data-testid="exaggeration-scale-value">
                  {activeExaggerationScale}×
                </span>
              </span>
            ) : null}
          </>
        ) : (
          <span className="pa-mono" aria-label="模型视角状态">
            {showModelPane
              ? `视角 ${camera.yawDeg}°/${camera.pitchDeg}° · 缩放 ${camera.zoomPercent}%`
              : `图纸缩放 ${drawingViewport.zoomPercent}% · 平移 (${drawingViewport.panX}, ${drawingViewport.panY})`}
          </span>
        )}
      </div>

      <div className="pa-vp-grp">
        {feature3dAssemblyM1 ? (
          <>
            <label className="pa-vp-slider-label">
              <span>爆炸</span>
              <input
                type="range"
                className="pa-thin-slider"
                data-testid="assembly-explosion-slider"
                aria-label="爆炸视图滑块"
                min={0}
                max={100}
                value={Math.round(explosionFactor * 100)}
                onChange={(event) => {
                  onChangeExplosionFactor?.(Number(event.target.value) / 100)
                }}
              />
              <span className="pa-mono" data-testid="assembly-explosion-value">
                {Math.round(explosionFactor * 100)}%
              </span>
            </label>

            <button
              type="button"
              data-testid="assembly-xray-toggle"
              aria-pressed={xrayMode}
              className={xrayMode ? 'pa-vp-opt pa-vp-opt-active' : 'pa-vp-opt'}
              onClick={() => onToggleXrayMode?.()}
            >
              透视
            </button>

            {onChangeGdtDisplayMode ? (
              <div
                className="pa-vp-presets"
                role="group"
                aria-label="GD&T 标注显示模式"
                data-testid="gdt-display-mode-toggle"
                data-display-mode={gdtDisplayMode}
              >
                <span className="pa-vp-gdt-prefix">标注:</span>
                <button
                  type="button"
                  data-testid="gdt-mode-smart"
                  aria-pressed={gdtDisplayMode === 'smart'}
                  className={
                    gdtDisplayMode === 'smart' ? 'pa-vp-opt pa-vp-opt-active' : 'pa-vp-opt'
                  }
                  onClick={() => onChangeGdtDisplayMode('smart')}
                >
                  智能
                </button>
                <button
                  type="button"
                  data-testid="gdt-mode-expand-all"
                  aria-pressed={gdtDisplayMode === 'expand-all'}
                  className={
                    gdtDisplayMode === 'expand-all' ? 'pa-vp-opt pa-vp-opt-active' : 'pa-vp-opt'
                  }
                  onClick={() => onChangeGdtDisplayMode('expand-all')}
                >
                  全展
                </button>
              </div>
            ) : null}
            <span className="pa-sr-only" aria-label="模型视角状态">
              视角 {camera.yawDeg}°/{camera.pitchDeg}° · 缩放 {camera.zoomPercent}%
            </span>

            <div
              className="pa-vp-presets"
              role="group"
              aria-label="三维标准视角预设"
              data-testid="camera-preset-group"
            >
              {CAMERA_PRESET_ORDER.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  data-testid={`camera-preset-${preset}`}
                  aria-pressed={activeCameraPreset === preset}
                  className={
                    activeCameraPreset === preset ? 'pa-vp-opt pa-vp-opt-active' : 'pa-vp-opt'
                  }
                  onClick={() => onSelectCameraPreset?.(preset)}
                >
                  {CAMERA_PRESET_LABELS[preset]}
                </button>
              ))}
            </div>
          </>
        ) : null}

        {showDrawingPane && !showModelPane ? (
          <button
            type="button"
            className="pa-vp-opt"
            aria-label="图纸适合窗口"
            title="复位二维图纸并适合窗口"
            onClick={() =>
              onUpdateDrawingViewport(() => ({ panX: 0, panY: 0, zoomPercent: 100 }))
            }
          >
            复位
          </button>
        ) : (
          <button
            type="button"
            className="pa-vp-opt"
            aria-label="适合窗口"
            title="复位三维视角并适合窗口"
            onClick={() => {
              if (feature3dAssemblyM1 && onSelectCameraPreset) {
                onSelectCameraPreset('iso')
              } else {
                onUpdateCamera(() => ({ yawDeg: 35, pitchDeg: 25, zoomPercent: 100 }))
              }
            }}
          >
            复位
          </button>
        )}
        <span className="pa-vp-unit-decor pa-mono pa-muted" aria-hidden="true">
          1:1 · mm
        </span>
      </div>
    </div>
  )
}
