import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { ElectronTransport } from '../../../../transport/electronTransport'
import { formatHumanReadableFeatureLabel } from '../../assembly3dMath'
import {
  callEvaluateAssemblyGeometry,
  normalizeRuntimeDrawing,
} from '../../assemblyRuntimeAdapter'
import { resolvePartDisplayColor } from '../../assemblyTreeModel'
import type {
  AssemblyFeatureSelectionItem,
  AssemblyGroup,
  AssemblyModelV1,
  DatumDefinition,
  GdtFeatureControl,
  PartMesh,
  PickedFeatureGeometryKind,
} from '../../assembly3dTypes'
import type { M2DrawingVector, M2ModelFeatureItem } from '../../m2WorkbenchBridge'

export function createEmptyAssemblyModel(): AssemblyModelV1 {
  return {
    schemaVersion: 1,
    units: 'mm',
    parts: [],
    features: [],
    mates: [],
    datums: [],
    gdt: [],
    measurements: [],
  }
}

function deriveFeaturesFromPartMeshes(partMeshes: readonly PartMesh[]): {
  readonly features: readonly M2ModelFeatureItem[]
  readonly itemById: ReadonlyMap<string, AssemblyFeatureSelectionItem>
} {
  const features: M2ModelFeatureItem[] = []
  const itemById = new Map<string, AssemblyFeatureSelectionItem>()

  for (const part of partMeshes) {
    for (const range of part.faceTriangleRanges) {
      const label = range.label ?? range.role ?? '表面'
      const geometryKind: PickedFeatureGeometryKind = range.geometryKind ?? 'face'
      itemById.set(range.objectId, {
        featureId: range.objectId,
        partId: part.partId,
        partName: part.displayName,
        featureLabel: label,
        geometryKind,
      })
      features.push({
        objectId: range.objectId,
        breadcrumb: `${part.displayName} › ${label}`,
        featureRef: range.featureRef ?? `${part.partId}/${range.objectId}`,
        partName: part.displayName,
        role: label,
        kind: geometryKind === 'cylindrical-hole-axis' ? 'hole' : 'face',
        linkedAnnotationIds: [],
      })
    }

    for (const seg of part.edgeSegments ?? []) {
      itemById.set(seg.featureId, {
        featureId: seg.featureId,
        partId: part.partId,
        partName: part.displayName,
        featureLabel: seg.label,
        geometryKind: seg.kind,
      })
      features.push({
        objectId: seg.featureId,
        breadcrumb: `${part.displayName} › ${seg.label}`,
        featureRef: `${part.partId}/${seg.featureId}`,
        partName: part.displayName,
        role: seg.label,
        kind: seg.kind === 'cylindrical-hole-axis' ? 'hole' : 'other',
        linkedAnnotationIds: [],
      })
    }
  }

  return { features, itemById }
}

export interface UseAssemblyGeometryOptions {
  readonly transport: ElectronTransport
  readonly projectId: string
  readonly projectPath: string | null
  readonly draftRevision: string | null
  readonly latestDraftRevisionRef: MutableRefObject<string | null>
  readonly hasEvaluateRuntime: boolean
  readonly feature3dAssemblyM1Prop?: boolean
  readonly initialAssembly3d?: AssemblyModelV1
  readonly initialPartMeshes?: readonly PartMesh[]
  readonly onRuntimeDrawingUpdated?: (drawing: M2DrawingVector) => void
  readonly syncAssemblyGdtRef: MutableRefObject<
    (datums: readonly DatumDefinition[], gdt: readonly GdtFeatureControl[]) => void
  >
}

export function useAssemblyGeometry({
  transport,
  projectId,
  projectPath,
  draftRevision,
  latestDraftRevisionRef,
  hasEvaluateRuntime,
  feature3dAssemblyM1Prop,
  initialAssembly3d,
  initialPartMeshes,
  onRuntimeDrawingUpdated,
  syncAssemblyGdtRef,
}: UseAssemblyGeometryOptions) {
  const hasExplicitAssemblyContext = Boolean(
    initialAssembly3d || (initialPartMeshes && initialPartMeshes.length > 0),
  )

  const [capabilityFlag, setCapabilityFlag] = useState<boolean>(false)

  useEffect(() => {
    if (feature3dAssemblyM1Prop !== undefined || hasExplicitAssemblyContext) return
    let active = true
    void transport
      .capabilities()
      .then((res) => {
        if (active && res.ok && res.value.FEATURE_3D_ASSEMBLY_M1) {
          setCapabilityFlag(true)
        }
      })
      .catch(() => {
        // Keep false on capability probe failure
      })
    return () => {
      active = false
    }
  }, [transport, feature3dAssemblyM1Prop, hasExplicitAssemblyContext])

  const [runtimePartMeshes, setRuntimePartMeshes] = useState<readonly PartMesh[] | null>(null)
  const runtimePartMeshesRef = useRef<readonly PartMesh[] | null>(runtimePartMeshes)
  useEffect(() => {
    runtimePartMeshesRef.current = runtimePartMeshes
  }, [runtimePartMeshes])

  const hasImportedRuntimeGeometry = Boolean(runtimePartMeshes && runtimePartMeshes.length > 0)
  const feature3dAssemblyM1 =
    feature3dAssemblyM1Prop !== undefined
      ? feature3dAssemblyM1Prop
      : hasExplicitAssemblyContext || hasImportedRuntimeGeometry || capabilityFlag

  const [assemblyModel, setAssemblyModel] = useState<AssemblyModelV1>(
    () => initialAssembly3d ?? createEmptyAssemblyModel(),
  )
  const assemblyModelRef = useRef<AssemblyModelV1>(assemblyModel)
  useEffect(() => {
    assemblyModelRef.current = assemblyModel
  }, [assemblyModel])

  const assemblyGroups: readonly AssemblyGroup[] = useMemo(
    () => (feature3dAssemblyM1 ? (assemblyModel.assemblyGroups ?? initialAssembly3d?.assemblyGroups ?? []) : []),
    [feature3dAssemblyM1, assemblyModel.assemblyGroups, initialAssembly3d?.assemblyGroups],
  )

  const partMeshes: readonly PartMesh[] = useMemo(() => {
    if (!feature3dAssemblyM1) return []
    const baseMeshes: readonly PartMesh[] =
      runtimePartMeshes !== null ? runtimePartMeshes : (initialPartMeshes ?? [])
    const modelPartById = new Map(
      (assemblyModel.parts.length > 0 ? assemblyModel.parts : (initialAssembly3d?.parts ?? [])).map(
        (p) => [p.id, p],
      ),
    )
    return baseMeshes.map((mesh, index) => {
      const modelPart = modelPartById.get(mesh.partId)
      const groupId =
        mesh.groupId ?? (modelPart?.kind === 'imported-step' ? modelPart.groupId : undefined)
      const resolvedColor = resolvePartDisplayColor(mesh, index, modelPart?.color)
      if (groupId === mesh.groupId && resolvedColor === mesh.color) return mesh
      return {
        ...mesh,
        color: resolvedColor,
        ...(groupId !== undefined ? { groupId } : {}),
      }
    })
  }, [
    feature3dAssemblyM1,
    runtimePartMeshes,
    initialPartMeshes,
    assemblyModel.parts,
    initialAssembly3d?.parts,
  ])

  const { features: assemblyFeatures, itemById: assemblyFeatureMap } = useMemo(
    () => deriveFeaturesFromPartMeshes(partMeshes),
    [partMeshes],
  )

  const featureKindById = useMemo(() => {
    const map = new Map<string, PickedFeatureGeometryKind>()
    for (const [id, item] of assemblyFeatureMap.entries()) map.set(id, item.geometryKind)
    return map
  }, [assemblyFeatureMap])

  const featureLabelById = useMemo(() => {
    const map = new Map<string, string>()
    for (const [id, item] of assemblyFeatureMap.entries()) {
      map.set(id, formatHumanReadableFeatureLabel(item))
    }
    return map
  }, [assemblyFeatureMap])

  const emitRuntimeDrawing = useCallback(
    (drawing: unknown, revisionOverride?: string | null) => {
      if (!drawing) return
      const vector = normalizeRuntimeDrawing(
        drawing,
        revisionOverride ?? latestDraftRevisionRef.current ?? draftRevision ?? 'draft-1',
      )
      if (vector) onRuntimeDrawingUpdated?.(vector)
    },
    [draftRevision, latestDraftRevisionRef, onRuntimeDrawingUpdated],
  )

  const refreshAssemblyGeometry = useCallback(async () => {
    if (!feature3dAssemblyM1 || !hasEvaluateRuntime) return null
    const res = await callEvaluateAssemblyGeometry(transport, { projectId, projectPath })
    if (!res?.ok) return res
    setRuntimePartMeshes(res.partMeshes)
    if (res.assembly) {
      setAssemblyModel(res.assembly)
      syncAssemblyGdtRef.current(res.assembly.datums, res.assembly.gdt)
    } else if (res.partMeshes.length === 0) {
      setAssemblyModel(createEmptyAssemblyModel())
    }
    emitRuntimeDrawing(res.drawing)
    return res
  }, [
    feature3dAssemblyM1,
    hasEvaluateRuntime,
    transport,
    projectId,
    projectPath,
    syncAssemblyGdtRef,
    emitRuntimeDrawing,
  ])

  // Track 2: Hydrate real OCCT meshes & HLR drawing when opening a project without explicit initialPartMeshes
  useEffect(() => {
    if (!feature3dAssemblyM1 || !hasEvaluateRuntime) return
    if (initialPartMeshes && initialPartMeshes.length > 0) return
    let active = true
    void callEvaluateAssemblyGeometry(transport, { projectId, projectPath }).then((res) => {
      if (!active || !res?.ok) return
      if (
        res.partMeshes.length === 0 &&
        runtimePartMeshesRef.current &&
        runtimePartMeshesRef.current.length > 0
      ) {
        return
      }
      runtimePartMeshesRef.current = res.partMeshes
      setRuntimePartMeshes(res.partMeshes)
      if (res.assembly) {
        setAssemblyModel(res.assembly)
        syncAssemblyGdtRef.current(res.assembly.datums, res.assembly.gdt)
      }
      emitRuntimeDrawing(res.drawing)
    })
    return () => {
      active = false
    }
  }, [
    feature3dAssemblyM1,
    hasEvaluateRuntime,
    initialPartMeshes,
    transport,
    projectId,
    projectPath,
    syncAssemblyGdtRef,
    emitRuntimeDrawing,
  ])

  return {
    feature3dAssemblyM1,
    runtimePartMeshesRef,
    setRuntimePartMeshes,
    assemblyModel,
    assemblyModelRef,
    setAssemblyModel,
    assemblyGroups,
    partMeshes,
    assemblyFeatures,
    assemblyFeatureMap,
    featureKindById,
    featureLabelById,
    emitRuntimeDrawing,
    refreshAssemblyGeometry,
  }
}
