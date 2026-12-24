import type { ComponentType, LazyExoticComponent } from 'react'

// ─── Module augmentation interface ──────────────────────────────────────────

/**
 * Module augmentation point for type-safe page-centric routing.
 * Vite plugin generates declarations that extend this interface.
 * Maps page IDs to their params types.
 */
// biome-ignore lint/suspicious/noEmptyInterface: declaration merging
export interface BuzolaPageMap {}

/**
 * Module augmentation point for persistent parameters.
 * Vite plugin generates declarations that extend this interface.
 * Keys listed here are automatically carried over between navigations.
 */
// biome-ignore lint/suspicious/noEmptyInterface: declaration merging
export interface BuzolaPersistentParams {}

/**
 * Registered page IDs from BuzolaPageMap.
 */
export type RegisteredPage = keyof BuzolaPageMap & string

/**
 * Get the params type for a registered page.
 */
export type PageParams<P extends keyof BuzolaPageMap> = BuzolaPageMap[P]

/**
 * Effective params for a page: persistent params become optional.
 * When BuzolaPersistentParams is empty (default), collapses to BuzolaPageMap[P].
 */
export type EffectivePageParams<P extends keyof BuzolaPageMap> =
	& Omit<BuzolaPageMap[P], keyof BuzolaPersistentParams & string>
	& Partial<Pick<BuzolaPageMap[P], keyof BuzolaPersistentParams & string & keyof BuzolaPageMap[P]>>

// ─── Route configuration ────────────────────────────────────────────────────

/**
 * Standard Schema compatible interface (Zod 4, Valibot, ArkType).
 * See: https://github.com/standard-schema/standard-schema
 */
export interface StandardSchema<T = unknown> {
	'~standard': {
		version: 1
		vendor: string
		validate: (value: unknown) => { value: T } | { issues: readonly { message: string }[] }
	}
}

/** Route component: either a regular component or a lazy-loaded one. */
export type RouteComponent = ComponentType<Record<string, never>> | LazyExoticComponent<ComponentType<Record<string, never>>>

/** Configuration for a single route. */
export interface RouteConfig {
	/** The path segment for this route. */
	path: string
	/** Override the URL path for matching (absolute, not joined with parent). */
	matchPath?: string
	/** Component to render for this route. */
	component?: RouteComponent
	/** Schema for validating search params (Standard Schema compatible). */
	searchSchema?: StandardSchema
	/** Starts loading the lazy component. Called by a prefetching link and on every navigation to the route, so a repeated call must be cheap. */
	preload?: () => Promise<unknown> | void
	/** Child routes. */
	children?: RouteConfig[]
	/** Whether this is a layout route (has outlet but no own path segment). */
	isLayout?: boolean
	/** Whether this is an index route (renders at parent's exact path). */
	isIndex?: boolean
	/** Whether this is a pathless group (e.g., (auth), with no URL segment). */
	isPathlessGroup?: boolean
}

// ─── Route matching ─────────────────────────────────────────────────────────

/** A matched route with extracted params. */
export interface RouteMatch {
	/** The route node that matched. */
	node: RouteNode
	/** Extracted path parameters. */
	params: Record<string, string>
	/** The full URL pathname that was matched. */
	pathname: string
}

// ─── Route tree ─────────────────────────────────────────────────────────────

/** A node in a route match chain. Represents a layout or page with its component and metadata. */
export interface RouteNode {
	/** Unique ID for this node. */
	id: string
	/** The path segment pattern (e.g., "/users/:userId"). */
	path: string
	/** Full path from root (e.g., "/users/:userId"). */
	fullPath: string
	/** Component to render. */
	component?: RouteComponent
	/** Search params schema. */
	searchSchema?: StandardSchema
	/** Starts loading the lazy component. Called by a prefetching link and on every navigation to the route, so a repeated call must be cheap. */
	preload?: () => Promise<unknown> | void
	/** Whether this is a layout node (renders children via Outlet). */
	isLayout: boolean
	/** Whether this is an index route. */
	isIndex: boolean
}

// ─── Route trie ─────────────────────────────────────────────────────────────

/** A node in the segment trie used for URL matching. */
export interface TrieNode {
	/** Static children: exact segment match via Map lookup (O(1)). */
	staticChildren: Map<string, TrieNode>
	/**
	 * Dynamic child: matches any single segment. It carries no param name, because routes sharing this
	 * position may name it differently; each terminal names the values of its own route.
	 */
	dynamicChild?: TrieNode
	/** Catch-all child: matches all remaining segments. */
	catchAllChild?: TrieRoute
	/** When defined, a route terminates at this trie node. */
	route?: TrieRoute
}

/** A terminal route in the trie, containing the layout chain from root to leaf. */
export interface TrieRoute {
	/** Match chain: array of RouteNode from root layout to leaf page. */
	chain: RouteNode[]
	/** This route's param names, one per dynamic segment in path order (a catch-all name last). */
	paramNames: string[]
}

/** Opaque route tree built from RouteConfig[]. Passed to matchRoutes() and Router. */
export interface RouteTree {
	/** @internal Root of the segment trie. */
	root: TrieNode
}

// ─── Router state ───────────────────────────────────────────────────────────

/** The current state of the router. */
export interface RouterState {
	/** Current URL location. */
	location: URL
	/** Array of matched routes from root to leaf. */
	matches: RouteMatch[]
	/** Whether a navigation is in progress. */
	isPending: boolean
	/** The target URL during a pending navigation. Undefined when not navigating. */
	pendingLocation?: URL
	/** Navigation state from Navigation API. */
	navigationState?: unknown
}

// ─── Navigation adapter ─────────────────────────────────────────────────────

/** Options for programmatic navigation. */
export interface NavigateOptions {
	/** Replace the current history entry instead of pushing. */
	replace?: boolean
	/** State to associate with the navigation entry. */
	state?: unknown
	/** Use View Transitions API for the navigation. */
	viewTransition?: boolean
	/**
	 * Whether to reset scroll position after navigation.
	 * Default is `true`: scroll to the top (or to the `#fragment`) on push and replace, restore on traverse.
	 * A configured `scrollContainer` is reset along with the document.
	 * Set to `false` to preserve current scroll position.
	 */
	resetScroll?: boolean
	/**
	 * Whether the browser moves focus after navigation.
	 * Defaults to `manual` when only the search string changes (so search boxes, filters and
	 * pagination controls keep the caret), and to `after-transition` when the path or the hash
	 * changes, so fragment links move focus to the section they target.
	 */
	focusReset?: 'after-transition' | 'manual'
}

/** The part of an element the router reads and moves when it scrolls a container. Any DOM `Element` fits. */
export interface ScrollableElement {
	readonly scrollTop: number
	readonly scrollLeft: number
	scrollTo(options: ScrollToOptions): void
}

/**
 * The element an app scrolls its pages in, when that is not the document: the element itself, a ref to it,
 * or a getter. A ref or a getter is resolved at every navigation, so the element may mount after the router.
 */
export type ScrollContainer =
	| ScrollableElement
	| { readonly current: ScrollableElement | null }
	| (() => ScrollableElement | null | undefined)

/**
 * Blocker function registered with the router.
 * Called when a navigation is about to happen.
 * Must return a Promise that resolves to `true` to allow navigation, `false` to block.
 */
export type BlockerFn = () => Promise<boolean>

/** A navigation the router is about to intercept, as offered to `shouldIntercept`. */
export interface InterceptInfo {
	/** Where the navigation goes. */
	destination: URL
	/**
	 * The location the router currently shows. While a navigation is pending, this can differ from
	 * `navigation.currentEntry`, which has already moved to that navigation's destination.
	 */
	from: URL
	/** How the navigation moves through history. Reloads always go to the browser and are never offered. */
	navigationType: 'push' | 'replace' | 'traverse'
	/** Whether the user initiated the navigation (e.g., clicking a link). */
	userInitiated: boolean
}

/**
 * Decides whether the router handles a navigation in the current document.
 * Return `false` to have the browser load the destination as a new document instead.
 * Called synchronously from the `navigate` event, so it cannot await anything.
 */
export type ShouldInterceptFn = (info: InterceptInfo) => boolean

/** Navigate event from the Navigation API (simplified). */
export interface BuzolaNavigateEvent {
	/** The destination URL. */
	destination: { url: string }
	/** Whether the navigation can be intercepted. */
	canIntercept: boolean
	/** The type of navigation. */
	navigationType: 'push' | 'replace' | 'reload' | 'traverse'
	/** Whether the user initiated the navigation (e.g., clicking a link). */
	userInitiated: boolean
	/** Whether this navigation should use View Transitions API. */
	viewTransition?: boolean
	/**
	 * Run `callback` once the browser has made the destination the current entry of a navigation nobody
	 * intercepted. It runs before the browser restores the scroll position, and not at all if the navigation
	 * is cancelled. An adapter that cannot tell leaves it out, and the router then intercepts traversals.
	 */
	whenCommitted?(callback: () => void): void
	/** Intercept the navigation and handle it client-side. */
	intercept(
		options: { handler: () => Promise<void>; scroll?: 'after-transition' | 'manual'; focusReset?: 'after-transition' | 'manual' },
	): void
}

/** Abstraction over the Navigation API for testability. */
export interface NavigationAdapter {
	/** Get the current URL. */
	getCurrentURL(): URL
	/** Navigate to a URL. */
	navigate(url: string, options?: NavigateOptions): void
	/**
	 * Ask the browser for a real cross-document navigation, as-is.
	 * The router pairs this with a release so its own listener does not intercept the result.
	 */
	leaveApp(url: string): void
	/** Reload the current document, as `location.reload()` does. */
	reload(): void
	/** Go back. */
	back(): void
	/** Go forward. */
	forward(): void
	/** Add a navigate event listener. */
	addEventListener(type: 'navigate', handler: (event: BuzolaNavigateEvent) => void): void
	/** Remove a navigate event listener. */
	removeEventListener(type: 'navigate', handler: (event: BuzolaNavigateEvent) => void): void
	/** Get the current navigation state. */
	getState(): unknown
	/**
	 * A key that identifies the current history entry and survives a replace, like `NavigationHistoryEntry.key`.
	 * The router keys saved scroll container positions by it; an adapter without it gets no restore on back and forward.
	 */
	getCurrentEntryKey?(): string | undefined
}
