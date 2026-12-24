import { type ComponentType, createElement, type ReactElement, use } from 'react'

type RouteModuleComponent = ComponentType<Record<string, never>>

export interface LazyRoute {
	/** Renders the loaded component, synchronously once the module has loaded. */
	component: RouteModuleComponent
	/**
	 * Starts loading the module. Calls share one request; a failed one is retried by the next call, and by the next render
	 * unless a render already waited on it.
	 */
	preload: () => Promise<RouteModuleComponent>
}

/**
 * A route component loaded on demand, like `React.lazy`, but sharing its request with `preload`.
 *
 * `React.lazy` starts its own `import()` the first time it renders, even when the module is already
 * loaded, and the browser resolves that a task later. React then commits the Suspense fallback and
 * holds the page back ~300 ms before revealing it. Once loaded, this component renders without suspending.
 *
 * A preload that failed is not kept: the next render calls `load` again. A request a render waited on
 * keeps `React.lazy`'s behaviour: its failure reaches the error boundary, and only a later `preload` asks again.
 * The router calls `preload` on every navigation to the route, so the next navigation retries it.
 *
 * Whether calling `load` again downloads the module is up to the browser. Firefox fetches it again. Chrome remembers
 * the failed `import()` of a URL and rejects the next one without a request, so there only a page reload recovers.
 */
export function lazyRoute(load: () => Promise<{ default: RouteModuleComponent }>): LazyRoute {
	let loaded: RouteModuleComponent | null = null
	let request: Promise<RouteModuleComponent> | null = null
	let failed = false
	// The request a render waited on. Its failure is that render's to show: rendering it again must not ask again, or a
	// module that keeps failing would be requested in a loop.
	let rendered: Promise<RouteModuleComponent> | null = null

	const start = (): Promise<RouteModuleComponent> => {
		failed = false
		request = load().then(
			module => {
				loaded = module.default
				return module.default
			},
			(error: unknown) => {
				failed = true
				throw error
			},
		)
		return request
	}

	const preload = (): Promise<RouteModuleComponent> => (request === null || failed ? start() : request)

	function LazyRouteComponent(): ReactElement {
		if (loaded !== null) return createElement(loaded)
		const current = request === null || (failed && request !== rendered) ? start() : request
		rendered = current
		return createElement(use(current))
	}

	return { component: LazyRouteComponent, preload }
}
