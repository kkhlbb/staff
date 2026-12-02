import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computeViewBoundingDimensions } from './orthographic.mjs'

test('computeViewBoundingDimensions computes overall width and height metadata for front, top, and left views', () => {
  const views = [
    {
      id: 'front',
      u: '+X',
      v: '+Z',
      geometry: [
        { kind: 'line', style: 'visible', points: [[0, 0], [80, 0]] },
        { kind: 'line', style: 'visible', points: [[80, 0], [80, 25]] },
        { kind: 'line', style: 'hidden', points: [[10, 5], [70, 5]] },
      ],
    },
    {
      id: 'top',
      u: '+X',
      v: '+Y',
      geometry: [
        { kind: 'polyline', style: 'visible', points: [[0, 0], [80, 0], [80, 50], [0, 50]] },
      ],
    },
    {
      id: 'left',
      u: '-Y',
      v: '+Z',
      geometry: [
        { kind: 'line', style: 'visible', points: [[-50, 0], [0, 25]] },
      ],
    },
  ]

  const [front, top, left] = views.map(computeViewBoundingDimensions)

  assert.deepEqual(front, {
    viewId: 'front',
    u: '+X',
    v: '+Z',
    bounds: { min: [0, 0], max: [80, 25] },
    widthMm: 80,
    heightMm: 25,
    dimensions: [
      {
        id: 'front-overall-width',
        viewId: 'front',
        kind: 'overall-width',
        axis: '+X',
        valueMm: 80,
        from: [0, 0],
        to: [80, 0],
      },
      {
        id: 'front-overall-height',
        viewId: 'front',
        kind: 'overall-height',
        axis: '+Z',
        valueMm: 25,
        from: [80, 0],
        to: [80, 25],
      },
    ],
  })

  assert.equal(top.widthMm, 80)
  assert.equal(top.heightMm, 50)
  assert.deepEqual(top.dimensions.map(d => d.kind), ['overall-width', 'overall-height'])

  assert.equal(left.widthMm, 50)
  assert.equal(left.heightMm, 25)
  assert.deepEqual(left.dimensions.map(d => d.axis), ['-Y', '+Z'])
})

test('computeViewBoundingDimensions returns null when view geometry is empty or has no finite points', () => {
  assert.equal(computeViewBoundingDimensions({ id: 'front', u: '+X', v: '+Z', geometry: [] }), null)
  assert.equal(
    computeViewBoundingDimensions({
      id: 'top',
      u: '+X',
      v: '+Y',
      geometry: [{ kind: 'line', style: 'visible', points: [[Number.NaN, 0]] }],
    }),
    null,
  )
})

test('computeViewBoundingDimensions omits zero-span dimensions while keeping non-zero span', () => {
  const result = computeViewBoundingDimensions({
    id: 'front',
    u: '+X',
    v: '+Z',
    geometry: [{ kind: 'line', style: 'visible', points: [[10, 5], [40, 5]] }],
  })
  assert.equal(result.widthMm, 30)
  assert.equal(result.heightMm, 0)
  assert.equal(result.dimensions.length, 1)
  assert.equal(result.dimensions[0].kind, 'overall-width')
})
