import { useMemo, useState } from 'react'

type Props = { value: unknown; title: string }

function TreeNode({ label, value, path, depth, query, allExpanded }: {
  label: string
  value: unknown
  path: string
  depth: number
  query: string
  allExpanded: boolean | null
}) {
  const [manuallyExpanded, setManuallyExpanded] = useState(depth < 2)
  const isContainer = value !== null && typeof value === 'object'
  const entries = isContainer ? Object.entries(value as Record<string, unknown>) : []
  const expanded = query ? true : allExpanded ?? manuallyExpanded
  const ownMatch = `${label} ${typeof value === 'string' ? value : ''}`.toLowerCase().includes(query)
  const visibleEntries = entries.filter(([key, child]) => !query || ownMatch || JSON.stringify([key, child]).toLowerCase().includes(query))
  if (query && !ownMatch && !visibleEntries.length && !isContainer) return null
  if (query && !ownMatch && !visibleEntries.length && isContainer) return null

  if (isContainer) return <div className="veg-json-node">
    <button className="veg-json-branch" style={{ paddingInlineStart: 8 + depth * 13 }} onClick={() => setManuallyExpanded(!expanded)} aria-expanded={expanded}>
      <span className="veg-json-caret">{expanded ? '▾' : '▸'}</span><span className="veg-json-key">{label}</span>
      <span className="veg-json-type">{Array.isArray(value) ? `ARRAY · ${entries.length}` : `OBJECT · ${entries.length}`}</span>
    </button>
    {expanded && <div>{visibleEntries.map(([key, child]) => <TreeNode key={`${path}.${key}`} label={Array.isArray(value) ? `[${key}]` : key} value={child} path={`${path}.${key}`} depth={depth + 1} query={query} allExpanded={allExpanded} />)}</div>}
  </div>

  const type = value === null ? 'null' : typeof value
  return <div className={`veg-json-leaf veg-json-${type}`} style={{ paddingInlineStart: 29 + depth * 13 }}><span className="veg-json-key">{label}</span><span className="veg-json-colon">: </span><span>{typeof value === 'string' ? JSON.stringify(value) : String(value)}</span></div>
}

export default function VegetationJsonInspector({ value, title }: Props) {
  const [search, setSearch] = useState('')
  const [allExpanded, setAllExpanded] = useState<boolean | null>(null)
  const [copied, setCopied] = useState(false)
  const serialized = useMemo(() => JSON.stringify(value, null, 2) ?? 'null', [value])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(serialized)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    } catch {
      setCopied(false)
    }
  }

  return <section className="veg-json-inspector" aria-label="Selected forest record JSON">
    <div className="veg-json-head"><div><span className="veg-kicker">FEATURE PAYLOAD</span><h3>{title}</h3></div><span className="veg-json-count">{serialized.length.toLocaleString()} B</span></div>
    <input className="veg-json-search" aria-label="Filter JSON fields" value={search} onChange={(event) => setSearch(event.target.value.toLowerCase())} placeholder="Filter keys or values" />
    <div className="veg-json-actions"><button onClick={() => setAllExpanded(true)}>Expand all</button><button onClick={() => setAllExpanded(false)}>Collapse all</button><button onClick={copy}>{copied ? 'Copied' : 'Copy JSON'}</button></div>
    <div className="veg-json-tree"><TreeNode label={title} value={value} path="root" depth={0} query={search} allExpanded={allExpanded} /></div>
  </section>
}
