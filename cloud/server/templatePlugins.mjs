/**
 * 云端内置演示模板能力注册表（解耦通用 3D STEP 装配引擎与历史隔套 / 安装板 Demo 特判）。
 *
 * `cloud/server/projects.mjs` 与 `cloud/server/engine.mjs` 不再散落硬编码
 * `state.template === 'builtin-mounting-plate'` 或 `'builtin-shaft-spacer'` 字符串分支，
 * 而是统一通过本注册表查询模板能力声明。
 */

export const TEMPLATE_IDS = Object.freeze({
  MOUNTING_PLATE: 'builtin-mounting-plate',
  SHAFT_SPACER: 'builtin-shaft-spacer',
  CHAIN_DEMO: 'chain-demo',
  EMPTY: 'empty',
})

export const CLOUD_TEMPLATE_PLUGINS = Object.freeze({
  [TEMPLATE_IDS.MOUNTING_PLATE]: Object.freeze({
    id: TEMPLATE_IDS.MOUNTING_PLATE,
    kind: 'mounting-plate',
    usesMountingPlate: true,
    usesSpacerChain: false,
    supportsMoveRightHole: true,
    supportsSpacerDraft: false,
    baseArchiveTemplate: 'empty',
    defaultTargetQ: null,
    drawingFormats: Object.freeze(['svg', 'dxf-r12', 'dxf-2000']),
  }),
  [TEMPLATE_IDS.SHAFT_SPACER]: Object.freeze({
    id: TEMPLATE_IDS.SHAFT_SPACER,
    kind: 'spacer-chain',
    usesMountingPlate: false,
    usesSpacerChain: true,
    supportsMoveRightHole: false,
    supportsSpacerDraft: true,
    baseArchiveTemplate: 'chain-demo',
    defaultTargetQ: Object.freeze({ minQ: 1000, maxQ: 3000 }),
    drawingFormats: Object.freeze(['svg', 'dxf-r12', 'dxf-2000']),
  }),
  [TEMPLATE_IDS.CHAIN_DEMO]: Object.freeze({
    id: TEMPLATE_IDS.CHAIN_DEMO,
    kind: 'spacer-chain',
    usesMountingPlate: false,
    usesSpacerChain: true,
    supportsMoveRightHole: false,
    supportsSpacerDraft: true,
    baseArchiveTemplate: 'chain-demo',
    defaultTargetQ: null,
    drawingFormats: Object.freeze(['svg', 'dxf-r12', 'dxf-2000']),
  }),
  [TEMPLATE_IDS.EMPTY]: Object.freeze({
    id: TEMPLATE_IDS.EMPTY,
    kind: 'generic',
    usesMountingPlate: false,
    usesSpacerChain: false,
    supportsMoveRightHole: false,
    supportsSpacerDraft: true,
    baseArchiveTemplate: 'empty',
    defaultTargetQ: null,
    drawingFormats: Object.freeze([]),
  }),
})

export function getTemplatePlugin(templateId) {
  return CLOUD_TEMPLATE_PLUGINS[templateId] ?? CLOUD_TEMPLATE_PLUGINS[TEMPLATE_IDS.EMPTY]
}

export function isMountingPlateTemplate(templateId) {
  return getTemplatePlugin(templateId).usesMountingPlate
}

export function isSpacerChainTemplate(templateId) {
  return getTemplatePlugin(templateId).usesSpacerChain
}

export function supportsDrawingArtifacts(state) {
  return Boolean(state?.spacer) || getTemplatePlugin(state?.template).usesMountingPlate
}

export function drawingFormatsForState(state) {
  return supportsDrawingArtifacts(state) ? ['svg', 'dxf-r12', 'dxf-2000'] : []
}

export function defaultTargetForState(state, chain) {
  return state?.requirement ?? getTemplatePlugin(state?.template).defaultTargetQ ?? chain?.target
}

export function supportsSpacerDraftForState(state) {
  const plugin = getTemplatePlugin(state?.template)
  if (!plugin.supportsSpacerDraft) return false
  if (state?.imported && !state?.spacer) return false
  return true
}

export function detectImportedSnapshotTemplate(snapshot, fallbackTemplate = TEMPLATE_IDS.EMPTY) {
  if (
    snapshot?.project?.parameters?.length &&
    snapshot?.project?.dimensionChain?.terms?.some((term) => term.id === 't-s')
  ) {
    return TEMPLATE_IDS.SHAFT_SPACER
  }
  return fallbackTemplate
}
