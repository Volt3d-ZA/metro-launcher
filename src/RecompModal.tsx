import { useEffect, useMemo, useState } from 'react'
import { api } from './api'
import type {
  Game,
  RecompCatalogProject,
  RecompCatalogResult,
  RecompGameInfo,
} from './types'

type RecompSort = 'popular' | 'updated' | 'newest' | 'title'

interface RecompModalProps {
  mode: 'add' | 'edit'
  game?: Game
  existingRepos: string[]
  onClose: () => void
  onSave: (game: Game, note?: string) => void
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function initials(title: string) {
  return title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('')
}

function compactNumber(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 1000000) return `${(value / 1000000).toFixed(1).replace(/\.0$/, '')}m`
  if (value >= 1000) return `${(value / 1000).toFixed(value >= 10000 ? 0 : 1).replace(/\.0$/, '')}k`
  return String(Math.round(value))
}

function formatCatalogDate(value?: string | number) {
  if (!value) return 'Unknown'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function catalogEntryToRecompInfo(
  entry: RecompCatalogProject,
  catalog: RecompCatalogResult,
): RecompGameInfo {
  return {
    source: 'recomp.party',
    projectId: entry.id,
    repo: entry.repo,
    title: entry.title,
    stores: entry.stores,
    pageUrl: entry.pageUrl,
    githubUrl: entry.githubUrl,
    platform: entry.platform,
    kind: entry.kind,
    kindLabel: entry.kindLabel,
    coverPath: entry.coverPath,
    stars: entry.stars,
    toolchain: entry.toolchain,
    basedOn: entry.basedOn,
    firstRelease: entry.firstRelease,
    latestRelease: entry.latestRelease,
    originalReleaseYear: entry.originalReleaseYear,
    developers: entry.developers,
    publishers: entry.publishers,
    catalogGeneratedAt: catalog.generatedAt,
    catalogFetchedAt: new Date(catalog.fetchedAt).toISOString(),
  }
}

function defaultRecompDescription(entry: RecompCatalogProject) {
  return `${entry.title} is a ${entry.kindLabel.toLowerCase()} project for ${entry.platform}, maintained at ${entry.repo}.`
}

function recompMetaFacts(recomp: RecompGameInfo) {
  const facts: { label: string; value: string }[] = []
  if (recomp.repo) facts.push({ label: 'Project', value: recomp.repo })
  if (recomp.kindLabel) facts.push({ label: 'Type', value: recomp.kindLabel })
  if (recomp.platform) facts.push({ label: 'Original platform', value: recomp.platform })
  if (recomp.originalReleaseYear) {
    facts.push({ label: 'Original release', value: String(recomp.originalReleaseYear) })
  }
  if (recomp.developers?.length) {
    facts.push({ label: 'Developer', value: recomp.developers.slice(0, 3).join(', ') })
  }
  if (recomp.publishers?.length) {
    facts.push({ label: 'Publisher', value: recomp.publishers.slice(0, 2).join(', ') })
  }
  if (recomp.toolchain) facts.push({ label: 'Toolchain', value: recomp.toolchain })
  return facts
}

function RecompModal({ mode, game, existingRepos, onClose, onSave }: RecompModalProps) {
  if (mode === 'edit' && game) {
    return (
      <EditRecompModal
        game={game}
        onClose={onClose}
        onSave={(next, note) => onSave(next, note)}
      />
    )
  }
  return (
    <AddRecompModal
      existingRepos={existingRepos}
      onClose={onClose}
      onSave={(next, note) => onSave(next, note)}
    />
  )
}

function AddRecompModal({
  existingRepos,
  onClose,
  onSave,
}: {
  existingRepos: string[]
  onClose: () => void
  onSave: (game: Game, note?: string) => void
}) {
  const [catalog, setCatalog] = useState<RecompCatalogResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [catalogError, setCatalogError] = useState('')
  const [query, setQuery] = useState('')
  const [platformFilter, setPlatformFilter] = useState('all')
  const [kindFilter, setKindFilter] = useState<'all' | 'recomp' | 'port'>('all')
  const [sortBy, setSortBy] = useState<RecompSort>('popular')
  const [limit, setLimit] = useState(40)
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null)
  const [executablePath, setExecutablePath] = useState('')
  const [favorite, setFavorite] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState('')
  const [coverNote, setCoverNote] = useState('')

  const existingSet = useMemo(
    () => new Set(existingRepos.map((repo) => repo.toLowerCase())),
    [existingRepos],
  )

  const loadCatalog = async (force: boolean) => {
    if (force) setRefreshing(true)
    else setLoading(true)
    setCatalogError('')
    try {
      const result = await api.getRecompCatalog({ force })
      setCatalog(result)
      if (result.error) setCatalogError(result.error)
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : 'Could not load the ReComp catalog.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    void loadCatalog(false)
    // Load once on mount; the catalog module handles caching.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const platforms = useMemo(() => {
    const values = new Set<string>()
    for (const project of catalog?.projects ?? []) values.add(project.platform)
    return [...values].sort((a, b) => a.localeCompare(b))
  }, [catalog])

  const gameCount = useMemo(() => {
    const titles = new Set<string>()
    for (const project of catalog?.projects ?? []) titles.add(project.title.toLowerCase())
    return titles.size
  }, [catalog])

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const list = (catalog?.projects ?? []).filter((project) => {
      if (platformFilter !== 'all' && project.platform !== platformFilter) return false
      if (kindFilter !== 'all' && project.kind !== kindFilter) return false
      if (terms.length > 0) {
        const haystack = [
          project.title,
          project.repo,
          project.owner,
          project.platform,
          project.kindLabel,
          project.description,
          project.toolchain ?? '',
          project.keywords ?? '',
          project.developers.join(' '),
          project.publishers.join(' '),
          project.genres.join(' '),
          project.originalReleaseYear ? String(project.originalReleaseYear) : '',
        ]
          .join(' ')
          .toLowerCase()
        if (!terms.every((term) => haystack.includes(term))) return false
      }
      return true
    })
    return [...list].sort((a, b) => {
      if (sortBy === 'popular') {
        return b.stars - a.stars || a.title.localeCompare(b.title) || a.repo.localeCompare(b.repo)
      }
      if (sortBy === 'updated') {
        const ad = Date.parse(a.latestRelease?.date ?? '') || 0
        const bd = Date.parse(b.latestRelease?.date ?? '') || 0
        return bd - ad || b.stars - a.stars || a.title.localeCompare(b.title)
      }
      if (sortBy === 'newest') {
        const ad = Date.parse(a.firstRelease ?? '') || 0
        const bd = Date.parse(b.firstRelease ?? '') || 0
        return bd - ad || b.stars - a.stars || a.title.localeCompare(b.title)
      }
      return a.title.localeCompare(b.title) || a.repo.localeCompare(b.repo)
    })
  }, [catalog, query, platformFilter, kindFilter, sortBy])

  useEffect(() => {
    setLimit(40)
  }, [query, platformFilter, kindFilter, sortBy])

  const selected = useMemo(
    () =>
      (catalog?.projects ?? []).find(
        (project) => project.id === selectedRepo,
      ) ?? null,
    [catalog, selectedRepo],
  )

  useEffect(() => {
    if (!selectedRepo || !catalog) return
    if (!catalog.projects.some((project) => project.id === selectedRepo)) {
      setSelectedRepo(null)
    }
  }, [catalog, selectedRepo])

  const alreadyAdded = Boolean(selected && existingSet.has(selected.repo.toLowerCase()))

  const chooseProject = (project: RecompCatalogProject) => {
    setSelectedRepo(project.id)
    setExecutablePath('')
    setFavorite(false)
    setAdding(false)
    setAddError('')
    setCoverNote('')
  }

  const browseExecutable = async () => {
    const picked = await api.pickExecutable()
    if (!picked) return
    setExecutablePath(picked)
    setAddError('')
  }

  const handleAdd = async () => {
    if (!selected || adding) return
    if (alreadyAdded) {
      setAddError('This project is already in your library.')
      return
    }
    if (!executablePath.trim()) {
      setAddError('Choose the installed recomp executable.')
      return
    }
    setAdding(true)
    setAddError('')
    setCoverNote('')
    let coverUrl: string | undefined
    if (selected.coverPath) {
      try {
        const cover = await api.fetchRecompCover(selected.coverPath)
        if (cover.dataUrl) coverUrl = cover.dataUrl
        else {
          coverUrl = selected.coverUrl
          if (cover.error) setCoverNote(cover.error)
        }
      } catch {
        coverUrl = selected.coverUrl
        setCoverNote('Could not download the catalog cover; the remote cover was linked instead.')
      }
    } else if (selected.coverUrl) {
      coverUrl = selected.coverUrl
    }
    const next: Game = {
      id: newId(),
      title: selected.title,
      executablePath: executablePath.trim(),
      coverUrl,
      favorite,
      category: 'recomp',
      addedAt: new Date().toISOString(),
      totalPlaySeconds: 0,
      achievements: [],
      description: selected.description || defaultRecompDescription(selected),
      genres: selected.genres.length > 0 ? selected.genres.slice(0, 6) : undefined,
      recomp: catalogEntryToRecompInfo(selected, catalog as RecompCatalogResult),
    }
    setAdding(false)
    onSave(next, `${selected.title} added to ReComps.`)
  }

  const detailFacts = selected
    ? [
        selected.developers.length > 0
          ? { label: 'Developer', value: selected.developers.slice(0, 3).join(', ') }
          : null,
        selected.publishers.length > 0
          ? { label: 'Publisher', value: selected.publishers.slice(0, 2).join(', ') }
          : null,
        selected.genres.length > 0
          ? { label: 'Genres', value: selected.genres.slice(0, 4).join(', ') }
          : null,
        selected.originalReleaseYear
          ? { label: 'Original release', value: String(selected.originalReleaseYear) }
          : null,
        selected.toolchain ? { label: 'Toolchain', value: selected.toolchain } : null,
        selected.latestRelease?.tag
          ? {
              label: 'Latest release',
              value: `${selected.latestRelease.tag}${selected.latestRelease.date ? ` · ${formatCatalogDate(selected.latestRelease.date)}` : ''}${selected.latestRelease.prerelease ? ' · pre-release' : ''}`,
            }
          : null,
        selected.firstRelease
          ? { label: 'First catalog release', value: formatCatalogDate(selected.firstRelease) }
          : null,
        { label: 'GitHub stars', value: compactNumber(selected.stars) },
      ].filter((fact): fact is { label: string; value: string } => Boolean(fact))
    : []

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="recomp-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Add a ReComp"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="recomp-modal-head">
          <div className="recomp-modal-title">
            <h2>ADD A RECOMP</h2>
            <p>Browse the recomp.party catalog of native recompilations and source ports.</p>
          </div>
          <div className="recomp-head-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => void loadCatalog(true)}
              disabled={loading || refreshing}
              title="Fetch the latest catalog from recomp.party"
            >
              {refreshing ? 'REFRESHING…' : 'REFRESH CATALOG'}
            </button>
            <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
              A-
            </button>
          </div>
        </header>

        <div className="recomp-modal-body">
          {loading ? (
            <div className="recomp-loading">
              <span className="recomp-spinner" aria-hidden="true" />
              <strong>Loading the ReComp catalog…</strong>
              <p>Fetching live projects, metadata and cover art from recomp.party.</p>
            </div>
          ) : !catalog ? (
            <div className="recomp-error-state">
              <div className="empty-emblem">A-</div>
              <h3>Could not load ReComps</h3>
              <p>{catalogError || 'The recomp.party catalog could not be reached.'}</p>
              <div className="recomp-error-actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void loadCatalog(true)}
                >
                  TRY AGAIN
                </button>
                <button type="button" className="secondary-button" onClick={onClose}>
                  CLOSE
                </button>
              </div>
            </div>
          ) : (
            <div className="recomp-browser">
              <section className="recomp-browse" aria-label="ReComp catalog">
                <div className="recomp-filters">
                  <input
                    className="recomp-search-input"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search games, projects, developers, genres…"
                    autoFocus
                    spellCheck={false}
                    aria-label="Search ReComp catalog"
                  />
                  <div className="recomp-filter-row">
                    <select
                      className="recomp-select"
                      value={kindFilter}
                      onChange={(event) =>
                        setKindFilter(event.target.value as 'all' | 'recomp' | 'port')
                      }
                      aria-label="Filter by project type"
                    >
                      <option value="all">All project types</option>
                      <option value="recomp">Static recompilations</option>
                      <option value="port">Source ports</option>
                    </select>
                    <select
                      className="recomp-select"
                      value={platformFilter}
                      onChange={(event) => setPlatformFilter(event.target.value)}
                      aria-label="Filter by original platform"
                    >
                      <option value="all">All platforms</option>
                      {platforms.map((platform) => (
                        <option key={platform} value={platform}>
                          {platform}
                        </option>
                      ))}
                    </select>
                    <select
                      className="recomp-select"
                      value={sortBy}
                      onChange={(event) => setSortBy(event.target.value as RecompSort)}
                      aria-label="Sort catalog"
                    >
                      <option value="popular">Most popular</option>
                      <option value="updated">Recently updated</option>
                      <option value="newest">Newest catalog entries</option>
                      <option value="title">Name A–Z</option>
                    </select>
                  </div>
                  <div className="recomp-source-line">
                    <span>
                      {gameCount.toLocaleString()} games · {catalog.count.toLocaleString()} projects
                      {catalog.stale ? ' · cached' : ''}
                    </span>
                    <span>
                      recomp.party · updated{' '}
                      {formatCatalogDate(catalog.generatedAt || catalog.fetchedAt)}
                    </span>
                  </div>
                  {catalogError && <p className="recomp-notice">{catalogError}</p>}
                </div>

                <div className="recomp-results">
                  {filtered.length === 0 ? (
                    <p className="recomp-empty">
                      No ReComp projects match these filters. Try another search or refresh the
                      catalog.
                    </p>
                  ) : (
                    filtered.slice(0, limit).map((project) => {
                      const active = selectedRepo === project.id
                      const added = existingSet.has(project.repo.toLowerCase())
                      return (
                        <button
                          key={project.id}
                          type="button"
                          className={`recomp-result${active ? ' is-active' : ''}`}
                          onClick={() => chooseProject(project)}
                          title={`${project.title} — ${project.repo}`}
                        >
                          <span
                            className="recomp-result-cover"
                            style={
                              project.coverUrl
                                ? { backgroundImage: `url("${project.coverUrl}")` }
                                : undefined
                            }
                          >
                            {!project.coverUrl && initials(project.title)}
                          </span>
                          <span className="recomp-result-copy">
                            <strong>{project.title}</strong>
                            <span className="recomp-result-meta">
                              {project.platform} · {project.kindLabel} · {project.repo}
                            </span>
                            <span className="recomp-result-sub">
                              {project.developers.length > 0
                                ? project.developers[0]
                                : project.repo}
                              {project.originalReleaseYear
                                ? ` · ${project.originalReleaseYear}`
                                : ''}
                            </span>
                          </span>
                          <span className="recomp-result-side">
                            {added && <span className="recomp-badge is-added">IN LIBRARY</span>}
                            <span className="recomp-stars">★ {compactNumber(project.stars)}</span>
                            {project.latestRelease?.tag && (
                              <span className="recomp-release">{project.latestRelease.tag}</span>
                            )}
                          </span>
                        </button>
                      )
                    })
                  )}
                  {filtered.length > limit && (
                    <button
                      type="button"
                      className="secondary-button recomp-more"
                      onClick={() => setLimit((current) => current + 40)}
                    >
                      SHOW MORE ({filtered.length - limit} REMAINING)
                    </button>
                  )}
                </div>
              </section>

              <aside className="recomp-detail" aria-label="Selected ReComp project">
                {!selected ? (
                  <div className="recomp-detail-empty">
                    <span className="recomp-detail-empty-mark">+</span>
                    <strong>Select a ReComp</strong>
                    <p>
                      Search the catalog and choose a project to see its cover art, metadata and
                      latest release, then add it to your ReComps library.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="recomp-detail-scroll">
                    <div
                      className="recomp-detail-cover"
                      style={
                        selected.coverUrl
                          ? { backgroundImage: `url("${selected.coverUrl}")` }
                          : undefined
                      }
                    >
                      {!selected.coverUrl && (
                        <span>
                          {initials(selected.title)}
                        </span>
                      )}
                    </div>
                    <div className="recomp-detail-badges">
                      <span className={`recomp-pill is-${selected.kind}`}>{selected.kindLabel}</span>
                      <span className="recomp-pill">{selected.platform}</span>
                      {selected.originalReleaseYear && (
                        <span className="recomp-pill">{selected.originalReleaseYear}</span>
                      )}
                    </div>
                    <h3 className="recomp-detail-title">{selected.title}</h3>
                    <p className="recomp-detail-repo">{selected.repo}</p>
                    <p className="recomp-detail-desc">
                      {selected.description || defaultRecompDescription(selected)}
                    </p>

                    {detailFacts.length > 0 && (
                      <dl className="recomp-facts">
                        {detailFacts.map((fact) => (
                          <div className="recomp-fact" key={fact.label}>
                            <dt>{fact.label}</dt>
                            <dd>{fact.value}</dd>
                          </div>
                        ))}
                      </dl>
                    )}

                    <div className="recomp-link-row">
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => void api.openExternal(selected.githubUrl)}
                      >
                        GITHUB
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={() => void api.openExternal(selected.pageUrl)}
                      >
                        RECOMP.PARTY
                      </button>
                      {selected.latestRelease?.url && (
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => void api.openExternal(selected.latestRelease!.url!)}
                        >
                          DOWNLOAD / RELEASE
                        </button>
                      )}
                    </div>
                    </div>

                  <form
                    className="recomp-setup"
                      onSubmit={(event) => {
                        event.preventDefault()
                        void handleAdd()
                      }}
                    >
                      <label className="field">
                        <span>INSTALLED EXECUTABLE</span>
                        <div className="field-row">
                          <input
                            value={executablePath}
                            onChange={(event) => {
                              setExecutablePath(event.target.value)
                              setAddError('')
                            }}
                            placeholder="Path to the recomp's .exe"
                            disabled={alreadyAdded || adding}
                          />
                          <button
                            type="button"
                            className="secondary-button"
                            onClick={() => void browseExecutable()}
                            disabled={alreadyAdded || adding}
                          >
                            BROWSE…
                          </button>
                        </div>
                      </label>
                      <label className="checkbox-field">
                        <input
                          type="checkbox"
                          checked={favorite}
                          onChange={(event) => setFavorite(event.target.checked)}
                          disabled={alreadyAdded || adding}
                        />
                        <span>Add to favorites</span>
                      </label>
                      {coverNote && <p className="field-hint">{coverNote}</p>}
                      {addError && <p className="form-error">{addError}</p>}
                      <div className="recomp-detail-actions">
                        <button
                          type="submit"
                          className="primary-button"
                          disabled={adding || alreadyAdded}
                        >
                          {adding
                            ? 'ADDING…'
                            : alreadyAdded
                              ? 'IN LIBRARY'
                              : 'ADD TO RECOMPS'}
                        </button>
                      </div>
                      {alreadyAdded && (
                        <p className="field-hint">
                          This project is already in your library. Edit it from the library to
                          change its executable or artwork.
                        </p>
                      )}
                      <p className="recomp-detail-note">
                        Metadata and cover art come from recomp.party. ReComp projects do not ship
                        game files — you must own the original game.
                      </p>
                      <p className="recomp-detail-note">
                        Controller in ReComp launchers: while a ReComp is running, click L3 + R3 (both
                        sticks) to use the controller as a mouse and keys in its launcher. It returns
                        to the game&apos;s controller profile when the launcher starts the game, or
                        click L3 + R3 again to toggle.
                      </p>
                  </form>
                  </>
                )}
              </aside>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function EditRecompModal({
  game,
  onClose,
  onSave,
}: {
  game: Game
  onClose: () => void
  onSave: (game: Game, note?: string) => void
}) {
  const [title, setTitle] = useState(game.title)
  const [executablePath, setExecutablePath] = useState(game.executablePath)
  const [coverUrl, setCoverUrl] = useState(game.coverUrl ?? '')
  const [favorite, setFavorite] = useState(game.favorite)
  const [recomp, setRecomp] = useState<RecompGameInfo | undefined>(game.recomp)
  const [description, setDescription] = useState(game.description ?? '')
  const [genres, setGenres] = useState<string[]>(game.genres ?? [])
  const [refreshingMeta, setRefreshingMeta] = useState(false)
  const [refreshingCover, setRefreshingCover] = useState(false)
  const [coverNote, setCoverNote] = useState('')
  const [metaNote, setMetaNote] = useState('')
  const [raGameId, setRaGameId] = useState(
    game.retroAchievements?.gameId ? String(game.retroAchievements.gameId) : '',
  )
  const [error, setError] = useState('')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const browseExecutable = async () => {
    const picked = await api.pickExecutable()
    if (!picked) return
    setExecutablePath(picked)
    setError('')
  }

  const browseCover = async () => {
    const picked = await api.pickImage()
    if (!picked) return
    setCoverUrl(picked.startsWith('data:') ? picked : await api.readImageAsDataUrl(picked))
    setCoverNote('Local cover art selected.')
  }

  const fetchCatalogCover = async (coverPath: string) => {
    setRefreshingCover(true)
    setCoverNote('')
    try {
      const cover = await api.fetchRecompCover(coverPath)
      if (cover.dataUrl) {
        setCoverUrl(cover.dataUrl)
        setCoverNote('Cover art fetched from recomp.party.')
      } else {
        setCoverNote(cover.error ?? 'Could not download cover art.')
      }
      return Boolean(cover.dataUrl)
    } catch {
      setCoverNote('Could not download cover art.')
      return false
    } finally {
      setRefreshingCover(false)
    }
  }

  const refreshCover = async () => {
    if (!recomp?.coverPath) {
      setCoverNote('No catalog cover art is linked. Refresh details from the catalog first, or browse a local image.')
      return
    }
    await fetchCatalogCover(recomp.coverPath)
  }

  const refreshMetadata = async () => {
    if (refreshingMeta) return
    setRefreshingMeta(true)
    setMetaNote('')
    setError('')
    try {
      const catalog = await api.getRecompCatalog()
      const projects = catalog.projects ?? []
      let entry = recomp?.repo
        ? projects.find((project) => project.repo.toLowerCase() === recomp.repo.toLowerCase())
        : undefined
      if (!entry) {
        const titleKey = game.title.trim().toLowerCase()
        const matches = projects.filter((project) => project.title.trim().toLowerCase() === titleKey)
        if (matches.length === 1) entry = matches[0]
      }
      if (!entry) {
        setMetaNote(
          'No matching recomp.party project was found for this entry. Remove it and add it from the ReComp catalog to link metadata.',
        )
        return
      }
      const nextRecomp = catalogEntryToRecompInfo(entry, catalog)
      setRecomp(nextRecomp)
      setDescription(entry.description || defaultRecompDescription(entry))
      if (entry.genres.length > 0) setGenres(entry.genres)
      if (title.trim() === game.title.trim() || !title.trim()) setTitle(entry.title)
      if (entry.coverPath && entry.coverPath !== game.recomp?.coverPath) {
        const fetched = await api.fetchRecompCover(entry.coverPath)
        if (fetched.dataUrl) setCoverUrl(fetched.dataUrl)
        else if (entry.coverUrl) setCoverUrl(entry.coverUrl)
      }
      setMetaNote(
        `Details refreshed from recomp.party${entry.latestRelease?.tag ? ` · latest release ${entry.latestRelease.tag}` : ''}${catalog.stale ? ' (cached catalog)' : ''}.`,
      )
    } catch (refreshError) {
      setMetaNote(
        refreshError instanceof Error
          ? refreshError.message
          : 'Could not refresh details from recomp.party.',
      )
    } finally {
      setRefreshingMeta(false)
    }
  }

  const save = () => {
    if (!title.trim()) return setError('Enter a name for the game.')
    if (!executablePath.trim()) return setError('Choose the game executable.')
    const raText = raGameId.trim()
    const existingRaId = game.retroAchievements?.gameId ? String(game.retroAchievements.gameId) : ''
    let retroAchievements = game.retroAchievements
    if (raText !== existingRaId) {
      if (!raText) {
        retroAchievements = undefined
      } else if (!/^\d+$/.test(raText) || Number(raText) <= 0) {
        return setError('RetroAchievements game ID must be a positive number.')
      } else {
        retroAchievements = {
          gameId: Number(raText),
          auto: false,
          matchedAt: new Date().toISOString(),
        }
      }
    }
    const next: Game = {
      ...game,
      title: title.trim(),
      executablePath: executablePath.trim(),
      coverUrl: coverUrl.trim() || undefined,
      favorite,
      category: 'recomp',
      description: description.trim() || undefined,
      genres: genres.length > 0 ? genres : undefined,
      recomp,
      ...(retroAchievements ? { retroAchievements } : { retroAchievements: undefined }),
    }
    onSave(next, `${title.trim()} updated.`)
  }

  const facts = recomp ? recompMetaFacts(recomp) : []

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal recomp-edit-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Edit ReComp"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-titlebar">
          <h2>EDIT RECOMP</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
            A-
          </button>
        </div>

        <div className="modal-body recomp-edit-body">
          <div className="recomp-edit-layout">
            <div className="recomp-edit-art">
              <div
                className="recomp-edit-cover"
                style={coverUrl ? { backgroundImage: `url("${coverUrl}")` } : undefined}
              >
                {!coverUrl && <span>{initials(title || game.title)}</span>}
              </div>
              <div className="recomp-edit-art-actions">
                <button type="button" className="secondary-button" onClick={() => void browseCover()}>
                  BROWSE ART
                </button>
                {recomp?.coverPath && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => void refreshCover()}
                    disabled={refreshingCover}
                  >
                    {refreshingCover ? 'FETCHING…' : 'FETCH CATALOG ART'}
                  </button>
                )}
                {coverUrl && (
                  <button
                    type="button"
                    className="field-clear recomp-clear-cover"
                    onClick={() => {
                      setCoverUrl('')
                      setCoverNote('Cover art removed.')
                    }}
                  >
                    REMOVE ART
                  </button>
                )}
              </div>
              {coverNote && <p className="field-hint">{coverNote}</p>}
            </div>

            <div className="recomp-edit-fields">
              <label className="field">
                <span>GAME NAME</span>
                <input
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value)
                    setError('')
                  }}
                  spellCheck={false}
                />
              </label>
              <label className="field">
                <span>EXECUTABLE</span>
                <div className="field-row">
                  <input
                    value={executablePath}
                    onChange={(event) => {
                      setExecutablePath(event.target.value)
                      setError('')
                    }}
                    placeholder="Path to the recomp's .exe"
                  />
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => void browseExecutable()}
                  >
                    BROWSE…
                  </button>
                </div>
              </label>

              <label className="field">
                <span>RETROACHIEVEMENTS GAME ID (OPTIONAL)</span>
                <input
                  value={raGameId}
                  onChange={(event) => {
                    setRaGameId(event.target.value)
                    setError('')
                  }}
                  placeholder="Auto-match by title when blank"
                  inputMode="numeric"
                  spellCheck={false}
                />
              </label>
              <p className="field-hint">
                {game.retroAchievements?.gameId ? (
                  <>
                    Linked to{' '}
                    <strong>
                      {game.retroAchievements.title || `game #${game.retroAchievements.gameId}`}
                    </strong>
                    {game.retroAchievements.consoleName
                      ? ` (${game.retroAchievements.consoleName})`
                      : ''}{' '}
                    on RetroAchievements
                    {game.retroAchievements.auto ? ', matched from the title and platform' : ''}.
                    Clear this field and save, then sync achievements, to auto-match again.
                  </>
                ) : (
                  <>
                    No RetroAchievements game is linked yet. Leave blank to auto-match by title and
                    platform when you sync achievements, or enter a game ID from
                    retroachievements.org.
                  </>
                )}
              </p>

              <p className="field-hint">
                {game.recompAchievements?.listId ? (
                  <>
                    Metro achievements:{' '}
                    <strong>{game.recompAchievements.name || game.recompAchievements.listId}</strong>
                    {game.recompAchievements.total
                      ? ` — ${game.recompAchievements.total} achievements, ${game.recompAchievements.points ?? 0} pts`
                      : ''}
                    {game.recompAchievements.detectedBy === 'trophies-log'
                      ? ' (tracked from the game’s trophy log)'
                      : game.recompAchievements.detectedBy === 'native'
                        ? ' (reported by the game’s runtime)'
                        : ' (tracked through the game’s achievement pipe)'}
                    . Use SYNC ACHIEVEMENTS in the library panel to refresh the list and unlocks.
                  </>
                ) : (
                  <>
                    Metro achievements are matched to ReComp entries by title and platform from
                    Metro&apos;s bundled sets (and any JSON sets in
                    %APPDATA%\metro-launcher\achievements), or come from the game&apos;s native
                    achievement runtime. Games without a set keep local milestones or optional
                    RetroAchievements.
                  </>
                )}
              </p>

              {recomp ? (
                <div className="recomp-meta-card">
                  <div className="recomp-meta-card-head">
                    <span>RECOMP.PARTY PROJECT</span>
                    <strong>{recomp.kindLabel}</strong>
                  </div>
                  <dl className="recomp-meta-list">
                    {facts.slice(0, 6).map((fact) => (
                      <div key={fact.label}>
                        <dt>{fact.label}</dt>
                        <dd>{fact.value}</dd>
                      </div>
                    ))}
                    {recomp.latestRelease?.tag && (
                      <div>
                        <dt>Latest release</dt>
                        <dd>
                          {recomp.latestRelease.tag}
                          {recomp.latestRelease.date
                            ? ` · ${formatCatalogDate(recomp.latestRelease.date)}`
                            : ''}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              ) : (
                <p className="field-hint">
                  This ReComp is not linked to a recomp.party project yet. Use REFRESH DETAILS to
                  match it by exact title, or remove it and add it from the ReComp catalog.
                </p>
              )}

              <p className="field-hint">
                Controller in ReComp launchers: while this ReComp is running, click L3 + R3 (both
                sticks) to use the controller as a mouse and keys in its launcher. It returns to the
                game&apos;s controller profile when the launcher starts the game, or click L3 + R3
                again to toggle.
              </p>

              <div className="recomp-edit-links">
                {recomp?.pageUrl && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => void api.openExternal(recomp.pageUrl!)}
                  >
                    RECOMP.PARTY
                  </button>
                )}
                {recomp?.githubUrl && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => void api.openExternal(recomp.githubUrl!)}
                  >
                    GITHUB
                  </button>
                )}
                {recomp?.latestRelease?.url && (
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => void api.openExternal(recomp.latestRelease!.url!)}
                  >
                    LATEST RELEASE
                  </button>
                )}
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void refreshMetadata()}
                  disabled={refreshingMeta}
                >
                  {refreshingMeta ? 'REFRESHING…' : 'REFRESH DETAILS'}
                </button>
              </div>
              {metaNote && <p className="field-hint">{metaNote}</p>}

              {description && (
                <div className="recomp-edit-desc">
                  <span>DESCRIPTION</span>
                  <p>{description}</p>
                </div>
              )}

              <label className="checkbox-field">
                <input
                  type="checkbox"
                  checked={favorite}
                  onChange={(event) => setFavorite(event.target.checked)}
                />
                <span>Add to favorites</span>
              </label>

              {error && <p className="form-error">{error}</p>}
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="secondary-button" onClick={onClose}>
            CANCEL
          </button>
          <button type="button" className="primary-button" onClick={save}>
            SAVE CHANGES
          </button>
        </div>
      </div>
    </div>
  )
}

export default RecompModal
