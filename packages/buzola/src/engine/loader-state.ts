import type { LoaderCache } from './loader-cache.js'
import { isSamePath } from './utils.js'

// ─── Types ──────────────────────────────────────────────────────────────────

export type LoaderInstruction =
	| { action: 'render'; data: unknown; isLoading: boolean; reloadError: unknown }
	| { action: 'suspend'; promise: Promise<unknown> }

export interface LoaderResolveContext {
	/** Current URL href: used for stale cache keying */
	currentUrlHref: string
	/** Cache key that changes on URL change or invalidation */
	cacheKey: string
	/** Factory that starts the actual data fetch */
	load: () => Promise<unknown>
	/** Global loader cache for cross-navigation stale data */
	loaderCache: LoaderCache | undefined
	/**
	 * Called when a background (SWR) fetch settles.
	 * Caller is responsible for calling commitBackgroundResult/commitBackgroundError
	 * and triggering a React re-render.
	 */
	onBackgroundSettled: (outcome: { ok: true; result: unknown } | { ok: false; error: unknown }) => void
}

// ─── State machine ──────────────────────────────────────────────────────────

let nextId = 0

/**
 * Manages loader data lifecycle outside of React's render cycle.
 *
 * This state survives React Suspense retries. When use() suspends, React
 * discards uncommitted hook state (useRef, useState, useMemo). Closure/instance
 * state is preserved, preventing infinite suspend loops from promise recreation.
 *
 * Supports stale-while-revalidate: when the cache key changes but stale data
 * exists, returns stale data immediately and starts a background fetch.
 */
export class PageLoaderState {
	private activeUrlHref: string | null = null
	private activeCacheKey: string | null = null
	private activePromise: Promise<unknown> | null = null
	private activeResolvedData: unknown
	/** URL the currently held data was loaded for: data is cached under this href, not the active one. */
	private resolvedUrlHref: string | null = null
	/** URL this mount loaded the held data for; null while the data came from the stale cache or another URL. */
	private loadedUrlHref: string | null = null
	private hasResolved = false
	private pendingBackgroundKey: string | null = null
	/** Error of the latest failed reload of data this mount loaded for its URL; undefined once a reload starts or succeeds. */
	private reloadError: unknown = undefined
	private readonly id: number

	constructor() {
		this.id = nextId++
	}

	/**
	 * Determine what the component should do during render.
	 * Returns either resolved data to render, or a promise to suspend on.
	 */
	resolve(ctx: LoaderResolveContext): LoaderInstruction {
		const { currentUrlHref, cacheKey, load, loaderCache, onBackgroundSettled } = ctx

		this.handleUrlChange(currentUrlHref, loaderCache)

		// ─── Same cache key: return current state ─────
		if (this.activeCacheKey === cacheKey) {
			if (this.pendingBackgroundKey === cacheKey) {
				return { action: 'render', data: this.activeResolvedData, isLoading: true, reloadError: undefined }
			}
			if (this.hasResolved) {
				return { action: 'render', data: this.activeResolvedData, isLoading: false, reloadError: this.reloadError }
			}
			return { action: 'suspend', promise: this.activePromise! }
		}

		// ─── Cache key changed + stale data available → SWR ─────
		if (this.hasResolved) {
			const promise = load()
			this.activeCacheKey = cacheKey
			this.activePromise = promise
			this.pendingBackgroundKey = cacheKey
			this.reloadError = undefined

			promise.then(
				(result) => {
					if (this.activeCacheKey === cacheKey) {
						onBackgroundSettled({ ok: true, result })
					}
				},
				(error: unknown) => {
					if (this.activeCacheKey === cacheKey) {
						onBackgroundSettled({ ok: false, error })
					}
				},
			)

			return { action: 'render', data: this.activeResolvedData, isLoading: true, reloadError: undefined }
		}

		// ─── No stale data → first load, suspend ─────
		const promise = load()
		this.activeCacheKey = cacheKey
		this.activePromise = promise
		return { action: 'suspend', promise }
	}

	/** Commit data after use() resolves (suspend case) */
	commitResult(data: unknown): void {
		this.activeResolvedData = data
		this.resolvedUrlHref = this.activeUrlHref
		this.loadedUrlHref = this.activeUrlHref
		this.hasResolved = true
		this.reloadError = undefined
	}

	/** Commit background SWR success: update data and clear pending flag */
	commitBackgroundResult(data: unknown): void {
		this.activeResolvedData = data
		this.resolvedUrlHref = this.activeUrlHref
		this.loadedUrlHref = this.activeUrlHref
		this.pendingBackgroundKey = null
		this.reloadError = undefined
	}

	/**
	 * Mark background load as failed. A reload of data this mount loaded for the current URL keeps that
	 * data and exposes the error; any other load (changed query, refetch of stale-cache data) suspends on
	 * the rejected promise, so the error boundary shows instead of data the page did not load for this URL.
	 */
	commitBackgroundError(error: unknown): void {
		this.pendingBackgroundKey = null
		if (this.loadedUrlHref !== null && this.loadedUrlHref === this.activeUrlHref) {
			this.reloadError = error
		} else {
			this.hasResolved = false
		}
	}

	/** Save state to stale cache and reset (called on unmount) */
	dispose(loaderCache: LoaderCache | undefined): void {
		if (loaderCache && this.hasResolved && this.activeResolvedData !== undefined && this.resolvedUrlHref) {
			this.saveToStaleCache(loaderCache, this.resolvedUrlHref, this.activeResolvedData)
		}
		this.activeUrlHref = null
		this.activeCacheKey = null
		this.activePromise = null
		this.activeResolvedData = undefined
		this.resolvedUrlHref = null
		this.loadedUrlHref = null
		this.hasResolved = false
		this.pendingBackgroundKey = null
		this.reloadError = undefined
	}

	// ─── Private ────────────────────────────────────────────────────────────

	private handleUrlChange(currentUrlHref: string, loaderCache: LoaderCache | undefined): void {
		if (this.activeUrlHref !== null && this.activeUrlHref !== currentUrlHref) {
			// Whatever is held next, this visit has not loaded it yet
			this.loadedUrlHref = null
			// URL changed: save the held data to stale cache under the href it was loaded for
			if (loaderCache && this.hasResolved && this.activeResolvedData !== undefined && this.resolvedUrlHref) {
				this.saveToStaleCache(loaderCache, this.resolvedUrlHref, this.activeResolvedData)
			}
			// Try to restore from stale cache for new URL
			const cached = loaderCache && this.restoreFromStaleCache(loaderCache, currentUrlHref)
			if (cached?.hit) {
				this.activeResolvedData = cached.value
				this.resolvedUrlHref = currentUrlHref
				this.hasResolved = true
			} else if (!isSamePath(this.activeUrlHref, currentUrlHref)) {
				// Different path: the held data describes another page, so drop it and suspend
				this.hasResolved = false
				this.activeResolvedData = undefined
				this.resolvedUrlHref = null
			}
			// Same path, only search/hash changed (filters, sorting, pagination, search):
			// keep the data as stale so resolve() serves it while the new query loads.
			this.pendingBackgroundKey = null
			this.reloadError = undefined
		} else if (this.activeUrlHref === null && loaderCache) {
			// Remount: try to restore from stale cache
			const cached = this.restoreFromStaleCache(loaderCache, currentUrlHref)
			if (cached.hit) {
				this.activeResolvedData = cached.value
				this.resolvedUrlHref = currentUrlHref
				this.hasResolved = true
			}
		}
		this.activeUrlHref = currentUrlHref
	}

	private staleCacheKey(urlHref: string): string {
		return `${this.id}:${urlHref}`
	}

	private restoreFromStaleCache(cache: LoaderCache, urlHref: string): { hit: true; value: unknown } | { hit: false } {
		const key = this.staleCacheKey(urlHref)
		if (!cache.has(key)) return { hit: false }
		const value = cache.get(key)
		cache.delete(key)
		return { hit: true, value }
	}

	private saveToStaleCache(cache: LoaderCache, urlHref: string, value: unknown): void {
		cache.set(this.staleCacheKey(urlHref), value)
	}
}
