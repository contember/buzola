import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test'
import { matchRoutes } from '../engine/matcher.js'
import { createMemoryNavigationAdapter } from '../engine/navigation-adapter.js'
import { buildRouteTree } from '../engine/route-tree.js'
import { Router } from '../engine/router.js'
import type { BuzolaNavigateEvent, InterceptInfo, NavigationAdapter, RouteConfig, ScrollContainer, ShouldInterceptFn } from '../engine/types.js'

function dummyComponent() {
	return null
}

function createRouter(
	configs: RouteConfig[],
	initialURL = 'http://localhost/',
	options?: {
		persistentParams?: () => Record<string, string>
		shouldIntercept?: ShouldInterceptFn
		viewTransitions?: boolean
		scrollContainer?: ScrollContainer
		pageRegistry?: Record<string, string>
	},
) {
	const routes = buildRouteTree(configs)
	const adapter = createMemoryNavigationAdapter({ initialURL })
	const router = new Router({ routes, adapter, ...options })
	router.start()
	return { router, adapter }
}

describe('Router', () => {
	it('replaceRoutes swaps the tree of every live router that renders it, and no other', () => {
		function NextPage() {
			return null
		}
		const adapter = () => createMemoryNavigationAdapter({ initialURL: 'http://localhost/' })
		const routes = buildRouteTree([{ path: '/', component: dummyComponent, isIndex: true }])
		const router = new Router({ routes, adapter: adapter() })
		const other = new Router({ routes: buildRouteTree([{ path: '/', component: dummyComponent, isIndex: true }]), adapter: adapter() })
		const otherMatches = other.getState().matches

		Router.replaceRoutes(routes, buildRouteTree([{ path: '/', component: NextPage, isIndex: true }]))

		expect(router.getState().matches[0]?.node.component).toBe(NextPage)
		expect(other.getState().matches).toBe(otherMatches)
		router.dispose()
		other.dispose()
	})

	it('replaceRoutes leaves a disposed router alone', () => {
		const routes = buildRouteTree([{ path: '/', component: dummyComponent, isIndex: true }])
		const router = new Router({ routes, adapter: createMemoryNavigationAdapter({ initialURL: 'http://localhost/' }) })
		const matches = router.getState().matches
		router.dispose()

		Router.replaceRoutes(routes, buildRouteTree([{ path: '/', component: dummyComponent, isIndex: true }]))

		expect(router.getState().matches).toBe(matches)
	})

	it('initializes with the current URL state', () => {
		const { router } = createRouter([
			{ path: '/', component: dummyComponent, isIndex: true },
		])

		const state = router.getState()
		expect(state.location.pathname).toBe('/')
		expect(state.matches).toHaveLength(1)
		expect(state.isPending).toBe(false)
	})

	it('navigates to a new route', () => {
		const { router } = createRouter([
			{ path: '/', component: dummyComponent, isIndex: true },
			{ path: '/about', component: dummyComponent },
		])

		router.navigate('/about')
		const state = router.getState()
		expect(state.location.pathname).toBe('/about')
		expect(state.matches).toHaveLength(1)
	})

	it('notifies subscribers on navigation', () => {
		const { router } = createRouter([
			{ path: '/', component: dummyComponent, isIndex: true },
			{ path: '/about', component: dummyComponent },
		])

		let lastPathname = ''
		const subscriber = mock((state: { location: URL }) => {
			lastPathname = state.location.pathname
		})
		router.subscribe(subscriber)

		router.navigate('/about')
		expect(subscriber).toHaveBeenCalled()
		expect(lastPathname).toBe('/about')
	})

	it('unsubscribes correctly', () => {
		const { router } = createRouter([
			{ path: '/', component: dummyComponent, isIndex: true },
			{ path: '/about', component: dummyComponent },
		])

		const subscriber = mock(() => {})
		const unsub = router.subscribe(subscriber)
		unsub()

		router.navigate('/about')
		expect(subscriber).not.toHaveBeenCalled()
	})

	it('extracts params from dynamic routes', () => {
		const { router } = createRouter([
			{ path: '/users/:userId', component: dummyComponent },
		])

		router.navigate('/users/42')
		const state = router.getState()
		expect(state.matches[0].params).toEqual({ userId: '42' })
	})

	it('builds paths from patterns and params', () => {
		const { router } = createRouter([])
		const path = router.buildPath('/users/:userId/posts/:postId', {
			userId: '42',
			postId: '7',
		})
		expect(path).toBe('/users/42/posts/7')
	})

	it('buildPath throws on missing params', () => {
		const { router } = createRouter([])
		expect(() => router.buildPath('/users/:userId')).toThrow('Missing params')
		expect(() => router.buildPath('/users/:userId', {})).toThrow('Missing param "userId"')
		expect(() => router.buildPath('/users/:userId/posts/:postId', { userId: '1' })).toThrow('Missing param "postId"')
	})

	it('buildPath works for static paths without params', () => {
		const { router } = createRouter([])
		expect(router.buildPath('/about')).toBe('/about')
		expect(router.buildPath('/')).toBe('/')
	})

	it('generates deterministic path-based IDs', () => {
		const routes = buildRouteTree([
			{
				path: '/',
				component: dummyComponent,
				isLayout: true,
				children: [
					{ path: '/', component: dummyComponent, isIndex: true },
					{ path: '/about', component: dummyComponent },
				],
			},
		])

		// Verify IDs through matching
		const indexMatches = matchRoutes(routes, new URL('http://localhost/'))!
		expect(indexMatches[0].node.id).toBe('route:/:layout')
		expect(indexMatches[1].node.id).toBe('route:/')

		const aboutMatches = matchRoutes(routes, new URL('http://localhost/about'))!
		expect(aboutMatches[0].node.id).toBe('route:/:layout')
		expect(aboutMatches[1].node.id).toBe('route:/about')
	})
})

describe('Router.resolveParams', () => {
	it('returns explicit params only when no persistent params configured', () => {
		const { router } = createRouter([
			{ path: '/users/:userId', component: dummyComponent },
		])

		const result = router.resolveParams('/users/:userId', { userId: '42' })
		expect(result).toEqual({ userId: '42' })
	})

	it('resolves params from current URL match', () => {
		const { router } = createRouter([
			{ path: '/:lang/users', component: dummyComponent },
		], 'http://localhost/en/users')

		const result = router.resolveParams('/:lang/users')
		expect(result).toEqual({ lang: 'en' })
	})

	it('explicit params override current match', () => {
		const { router } = createRouter([
			{ path: '/:lang/users', component: dummyComponent },
		], 'http://localhost/en/users')

		const result = router.resolveParams('/:lang/users', { lang: 'cs' })
		expect(result).toEqual({ lang: 'cs' })
	})

	it('falls back to persistentParams callback', () => {
		const { router } = createRouter(
			[
				{ path: '/admin', component: dummyComponent },
				{ path: '/:lang/users', component: dummyComponent },
			],
			'http://localhost/admin',
			{ persistentParams: () => ({ lang: 'en' }) },
		)

		const result = router.resolveParams('/:lang/users')
		expect(result).toEqual({ lang: 'en' })
	})

	it('current match overrides callback', () => {
		const { router } = createRouter(
			[{ path: '/:lang/users', component: dummyComponent }],
			'http://localhost/cs/users',
			{ persistentParams: () => ({ lang: 'en' }) },
		)

		const result = router.resolveParams('/:lang/users')
		expect(result).toEqual({ lang: 'cs' })
	})

	it('only fills params present in target pattern', () => {
		const { router } = createRouter(
			[{ path: '/:lang/users/:userId', component: dummyComponent }],
			'http://localhost/en/users/42',
			{ persistentParams: () => ({ lang: 'en' }) },
		)

		// Target pattern only has :lang, not :userId
		const result = router.resolveParams('/:lang/about')
		expect(result).toEqual({ lang: 'en' })
	})

	it('handles mixed persistent and non-persistent params', () => {
		const { router } = createRouter(
			[{ path: '/:lang/users', component: dummyComponent }],
			'http://localhost/en/users',
			{ persistentParams: () => ({ lang: 'en' }) },
		)

		const result = router.resolveParams('/:lang/users/:userId', { userId: '42' })
		expect(result).toEqual({ lang: 'en', userId: '42' })
	})

	it('returns empty object when pattern has no params', () => {
		const { router } = createRouter(
			[{ path: '/about', component: dummyComponent }],
			'http://localhost/about',
		)

		const result = router.resolveParams('/about')
		expect(result).toEqual({})
	})
})

describe('Router.preload', () => {
	it('calls preload on matching route nodes', () => {
		const preloadFn = mock(() => {})
		const routes = buildRouteTree([
			{ path: '/', component: dummyComponent, isIndex: true },
			{ path: '/users/:userId', component: dummyComponent, preload: preloadFn },
		])
		const adapter = createMemoryNavigationAdapter({ initialURL: 'http://localhost/' })
		const router = new Router({
			routes,
			adapter,
			pageRegistry: { 'users/detail': '/users/:userId' },
		})

		router.preload('users/detail', { userId: '42' })
		expect(preloadFn).toHaveBeenCalledTimes(1)
	})

	it('calls preload on all matched nodes (layout + page)', () => {
		const layoutPreload = mock(() => {})
		const pagePreload = mock(() => {})
		const routes = buildRouteTree([{
			path: '/users',
			component: dummyComponent,
			preload: layoutPreload,
			isLayout: true,
			children: [
				{ path: '/:userId', component: dummyComponent, preload: pagePreload },
			],
		}])
		const adapter = createMemoryNavigationAdapter({ initialURL: 'http://localhost/' })
		const router = new Router({
			routes,
			adapter,
			pageRegistry: { 'users/detail': '/users/:userId' },
		})

		router.preload('users/detail', { userId: '1' })
		expect(layoutPreload).toHaveBeenCalledTimes(1)
		expect(pagePreload).toHaveBeenCalledTimes(1)
	})

	it('does not throw for unmatched page', () => {
		const routes = buildRouteTree([
			{ path: '/', component: dummyComponent, isIndex: true },
		])
		const adapter = createMemoryNavigationAdapter({ initialURL: 'http://localhost/' })
		const router = new Router({
			routes,
			adapter,
			pageRegistry: { 'about': '/about' },
		})

		// Should not throw
		router.preload('about')
	})

	describe('failures', () => {
		const unhandled = mock((_error: unknown) => {})

		beforeEach(() => {
			unhandled.mockClear()
			process.on('unhandledRejection', unhandled)
		})
		afterEach(() => {
			process.off('unhandledRejection', unhandled)
		})

		function createFailingRouter(preload: () => Promise<void>) {
			const nextPreload = mock(() => {})
			const { router } = createRouter(
				[
					{ path: '/', component: dummyComponent, isIndex: true },
					{
						path: '/users',
						component: dummyComponent,
						preload,
						isLayout: true,
						children: [{ path: '/list', component: dummyComponent, preload: nextPreload }],
					},
				],
				undefined,
				{ pageRegistry: { 'users/list': '/users/list' } },
			)
			return { router, nextPreload }
		}

		const failures: [string, () => Promise<void>][] = [
			['rejects', () => Promise.reject(new Error('network dropped'))],
			['throws', () => {
				throw new Error('broken preload')
			}],
		]

		it.each(failures)('a preload that %s is caught and the other nodes still preload', async (_, preload) => {
			const { router, nextPreload } = createFailingRouter(preload)

			router.preload('users/list')
			await new Promise(resolve => setTimeout(resolve, 0))

			expect(unhandled).not.toHaveBeenCalled()
			expect(nextPreload).toHaveBeenCalledTimes(1)
		})

		it.each(failures)('a preload that %s does not break the navigation that calls it', async (_, preload) => {
			const { router, nextPreload } = createFailingRouter(preload)

			router.navigate('/users/list')
			await new Promise(resolve => setTimeout(resolve, 0))

			expect(unhandled).not.toHaveBeenCalled()
			expect(nextPreload).toHaveBeenCalledTimes(1)
			expect(router.getState().location.pathname).toBe('/users/list')
			expect(router.getState().isPending).toBe(false)
		})
	})
})

describe('Router same-URL navigation', () => {
	function createCountingRouter(initialURL: string) {
		const { router } = createRouter([
			{ path: '/', component: dummyComponent, isIndex: true },
			{ path: '/list', component: dummyComponent },
		], initialURL)

		let invalidations = 0
		router.onInvalidate(() => invalidations++)

		return { router, count: () => invalidations }
	}

	it('invalidates loaders when navigating to the URL it is already on', () => {
		const { router, count } = createCountingRouter('http://localhost/list')

		router.navigate('/list')

		expect(count()).toBe(1)
		expect(router.getState().location.pathname).toBe('/list')
	})

	it('invalidates on a same-URL replace too', () => {
		const { router, count } = createCountingRouter('http://localhost/list?q=1')

		router.navigate('/list?q=1', { replace: true })

		expect(count()).toBe(1)
	})

	it('does not invalidate on a traversal between two entries with the same URL', () => {
		const { router, count } = createCountingRouter('http://localhost/list')
		router.navigate('/list')

		router.back()

		expect(count()).toBe(1)
	})

	it('does not invalidate on an intercepted traversal between two entries with the same URL', async () => {
		const { router, count } = createCountingRouter('http://localhost/list')
		router.navigate('/list')
		router.addBlocker(async () => true)

		router.back()
		await new Promise(resolve => setTimeout(resolve, 0))

		expect(count()).toBe(1)
	})

	it('does not invalidate when the URL changes: the href-keyed loader reloads on its own', () => {
		const { router, count } = createCountingRouter('http://localhost/')

		router.navigate('/list')
		router.navigate('/list?q=1')

		expect(count()).toBe(0)
	})
})

describe('Router scroll to top', () => {
	// Stands in for the window the router scrolls. Other test files install a DOM, so the real global is put back.
	const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
	const scrollTo = mock((_options: ScrollToOptions) => {})
	beforeEach(() => {
		scrollTo.mockClear()
		Object.defineProperty(globalThis, 'window', { value: { scrollTo }, writable: true, configurable: true })
	})
	afterEach(() => {
		if (original) {
			Object.defineProperty(globalThis, 'window', original)
		} else {
			delete (globalThis as { window?: unknown }).window
		}
	})

	// Records the scroll option of every navigation the router intercepts.
	function createRecordingRouter() {
		const adapter = createMemoryNavigationAdapter({ initialURL: 'http://localhost/list' })
		const scroll: (string | undefined)[] = []
		const recording = new Map<(event: BuzolaNavigateEvent) => void, (event: BuzolaNavigateEvent) => void>()
		const router = new Router({
			routes: buildRouteTree([
				{ path: '/list', component: dummyComponent },
				{ path: '/about', component: dummyComponent },
			]),
			adapter: {
				...adapter,
				addEventListener(type, listener) {
					const record = (event: BuzolaNavigateEvent) =>
						listener({
							...event,
							intercept(options) {
								scroll.push(options.scroll)
								event.intercept(options)
							},
						})
					recording.set(listener, record)
					adapter.addEventListener(type, record)
				},
				removeEventListener(type, listener) {
					const record = recording.get(listener)
					if (record) adapter.removeEventListener(type, record)
				},
			},
		})
		router.start()
		return { router, scroll }
	}

	it('scrolls to the top itself instead of leaving it to the browser on a push', () => {
		const { router, scroll } = createRecordingRouter()

		router.navigate('/about')

		expect(scroll).toEqual(['manual'])
		expect(scrollTo).toHaveBeenCalledTimes(1)
		expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' })
	})

	it('scrolls to the top itself on a replace', () => {
		const { router, scroll } = createRecordingRouter()

		router.navigate('/about', { replace: true })

		expect(scroll).toEqual(['manual'])
		expect(scrollTo).toHaveBeenCalledTimes(1)
	})

	it('leaves a fragment to the browser', () => {
		const { router, scroll } = createRecordingRouter()

		router.navigate('/about#team')

		expect(scroll).toEqual(['after-transition'])
		expect(scrollTo).not.toHaveBeenCalled()
	})

	it('does not scroll on a traversal, whose position the browser restores', () => {
		const { router, scroll } = createRecordingRouter()
		router.navigate('/about')

		router.back()

		expect(scroll).toEqual(['manual'])
		expect(scrollTo).toHaveBeenCalledTimes(1)
	})

	it('leaves the restore to the browser on a traversal it intercepts', async () => {
		const { router, scroll } = createRecordingRouter()
		router.navigate('/about')
		router.addBlocker(async () => true)

		router.back()
		await new Promise(resolve => setTimeout(resolve, 0))

		expect(scroll).toEqual(['manual', 'after-transition'])
		expect(scrollTo).toHaveBeenCalledTimes(1)
	})

	it('does not scroll when resetScroll is false', () => {
		const { router, scroll } = createRecordingRouter()

		router.navigate('/about', { resetScroll: false })

		expect(scroll).toEqual(['manual'])
		expect(scrollTo).not.toHaveBeenCalled()
	})
})

describe('Router scroll container', () => {
	// Stands in for the window and its history. Other test files install a DOM, so the real global is put back.
	const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
	const windowScrollTo = mock((_options: ScrollToOptions) => {})
	const history = { scrollRestoration: 'auto' }
	beforeEach(() => {
		windowScrollTo.mockClear()
		history.scrollRestoration = 'auto'
		Object.defineProperty(globalThis, 'window', { value: { scrollTo: windowScrollTo, history }, writable: true, configurable: true })
	})
	afterEach(() => {
		if (original) {
			Object.defineProperty(globalThis, 'window', original)
		} else {
			Reflect.deleteProperty(globalThis, 'window')
		}
	})

	// An element whose scroll position is clamped to its content, like a real one: `maxTop` is how far it can scroll.
	function createContainer() {
		return {
			scrollTop: 0,
			scrollLeft: 0,
			maxTop: 10_000,
			scrollTo(options: ScrollToOptions) {
				this.scrollTop = Math.min(options.top ?? this.scrollTop, this.maxTop)
				this.scrollLeft = options.left ?? this.scrollLeft
			},
		}
	}

	function createContainerRouter(scrollContainer?: ScrollContainer) {
		return createRouter(
			[
				{ path: '/list', component: dummyComponent },
				{ path: '/about', component: dummyComponent },
				{ path: '/contact', component: dummyComponent },
			],
			'http://localhost/list',
			{ scrollContainer },
		)
	}

	const frames = () => new Promise(resolve => setTimeout(resolve, 50))

	it('resets the container on a push and a replace', () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)

		container.scrollTop = 300
		router.navigate('/about')
		expect(container.scrollTop).toBe(0)

		container.scrollTop = 300
		router.navigate('/list', { replace: true })
		expect(container.scrollTop).toBe(0)
		// The document is still reset as before.
		expect(windowScrollTo).toHaveBeenCalledTimes(2)
	})

	it('keeps the container where it is when resetScroll is false', () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)

		container.scrollTop = 300
		router.navigate('/about', { resetScroll: false })

		expect(container.scrollTop).toBe(300)
	})

	it('leaves a fragment navigation to the browser', () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)

		container.scrollTop = 300
		router.navigate('/about#team')

		expect(container.scrollTop).toBe(300)
	})

	it('restores the position of each entry on back and forward', async () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)
		container.scrollTop = 300
		router.navigate('/about')
		container.scrollTop = 50

		router.back()
		await frames()
		expect(container.scrollTop).toBe(300)

		router.forward()
		await frames()
		expect(container.scrollTop).toBe(50)
	})

	it('restores on a traversal it intercepts', async () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)
		container.scrollTop = 300
		router.navigate('/about')
		container.scrollTop = 50
		router.addBlocker(async () => true)

		router.back()
		await frames()

		expect(container.scrollTop).toBe(300)
	})

	it('keeps retrying until the destination is tall enough', async () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)
		container.scrollTop = 300
		router.navigate('/about')
		container.maxTop = 100

		router.back()
		await frames()
		expect(container.scrollTop).toBe(100)

		container.maxTop = 10_000
		await frames()
		expect(container.scrollTop).toBe(300)
	})

	it('stops restoring once something else moved the container', async () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)
		container.scrollTop = 300
		router.navigate('/about')
		container.maxTop = 100

		router.back()
		await frames()
		container.scrollTop = 20
		container.maxTop = 10_000
		await frames()

		expect(container.scrollTop).toBe(20)
	})

	it('keeps the saved position of an entry whose restore is still running', async () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)
		router.navigate('/about')
		container.scrollTop = 50
		router.navigate('/contact')
		container.scrollTop = 999

		// The second back leaves /about before its restore ran, while the container still shows /contact.
		router.back()
		router.back()
		router.forward()
		await frames()

		expect(container.scrollTop).toBe(50)
	})

	it('saves the position under the page on screen while a blocked push has moved the URL', async () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)
		container.scrollTop = 300
		let allow = false
		router.addBlocker(async () => allow)

		router.navigate('/about')
		await frames()
		// Refused: the URL is at /about, the list is still on screen and the user scrolls it.
		container.scrollTop = 120
		allow = true
		router.back()
		await frames()

		expect(router.getState().location.pathname).toBe('/list')
		expect(container.scrollTop).toBe(120)
	})

	it('stops restoring when another entry is shown', async () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)
		container.scrollTop = 300
		router.navigate('/about')
		container.maxTop = 100

		router.back()
		router.navigate('/contact', { resetScroll: false })
		container.maxTop = 10_000
		await frames()

		expect(container.scrollTop).toBe(0)
	})

	it('goes on restoring through a replace that keeps the scroll, and stops at one that resets it', async () => {
		const container = createContainer()
		const { router } = createContainerRouter(container)
		container.scrollTop = 300
		router.navigate('/about')
		container.maxTop = 100

		router.back()
		router.navigate('/list?sort=name', { replace: true, resetScroll: false })
		container.maxTop = 10_000
		await frames()
		expect(container.scrollTop).toBe(300)

		router.navigate('/about')
		container.maxTop = 100
		router.back()
		router.navigate('/list?sort=date', { replace: true })
		container.maxTop = 10_000
		await frames()
		expect(container.scrollTop).toBe(0)
	})

	it('scrolls an entry it has no position for to the top', async () => {
		const container = createContainer()
		const { router, adapter } = createContainerRouter(container)
		router.navigate('/about')
		router.dispose()
		// A new router, e.g. after a reload, has no saved positions.
		const next = new Router({
			routes: buildRouteTree([{ path: '/list', component: dummyComponent }, { path: '/about', component: dummyComponent }]),
			adapter,
			scrollContainer: container,
		})
		next.start()
		container.scrollTop = 300

		next.back()
		await frames()

		expect(container.scrollTop).toBe(0)
		next.dispose()
	})

	it('resolves a ref when the navigation happens', async () => {
		const ref: { current: ReturnType<typeof createContainer> | null } = { current: null }
		const { router } = createContainerRouter(ref)
		const container = createContainer()
		ref.current = container

		container.scrollTop = 300
		router.navigate('/about')
		expect(container.scrollTop).toBe(0)

		router.back()
		await frames()
		expect(container.scrollTop).toBe(300)
	})

	it('takes over scroll restoration while it runs', () => {
		const { router } = createContainerRouter(createContainer())
		expect(history.scrollRestoration).toBe('manual')

		router.dispose()
		expect(history.scrollRestoration).toBe('auto')
	})

	it('leaves scroll restoration to the browser without a container', () => {
		const { router } = createContainerRouter()
		router.navigate('/about')
		router.back()

		expect(history.scrollRestoration).toBe('auto')
		router.dispose()
	})
})

describe('Router focus reset', () => {
	function createCapturingRouter(initialURL: string) {
		const routes = buildRouteTree([
			{ path: '/list', component: dummyComponent },
			{ path: '/about', component: dummyComponent },
		])
		const adapter = createMemoryNavigationAdapter({ initialURL })
		const captured: ({ scroll?: string; focusReset?: string })[] = []
		const listeners = new Set<(event: BuzolaNavigateEvent) => void>()
		const capturingAdapter: NavigationAdapter = {
			...adapter,
			addEventListener(type, listener) {
				listeners.add(listener)
			},
			removeEventListener(type, listener) {
				listeners.delete(listener)
			},
			navigate(url) {
				for (const listener of listeners) {
					listener({
						destination: { url: new URL(url, initialURL).href },
						canIntercept: true,
						navigationType: 'push',
						userInitiated: false,
						intercept(options) {
							captured.push({ scroll: options.scroll, focusReset: options.focusReset })
							void options.handler()
						},
					})
				}
			},
		}
		const router = new Router({ routes, adapter: capturingAdapter })
		router.start()
		return { router, captured }
	}

	it('keeps focus when only the query changes', () => {
		const { router, captured } = createCapturingRouter('http://localhost/list')

		router.navigate('/list?search=foo')

		expect(captured.at(-1)?.focusReset).toBe('manual')
	})

	it('resets focus when the path changes', () => {
		const { router, captured } = createCapturingRouter('http://localhost/list')

		router.navigate('/about')

		expect(captured.at(-1)?.focusReset).toBe('after-transition')
	})

	it('honours an explicit focusReset option', () => {
		const { router, captured } = createCapturingRouter('http://localhost/list')

		router.navigate('/about', { focusReset: 'manual' })

		expect(captured.at(-1)?.focusReset).toBe('manual')
	})

	it('applies the explicit focusReset only to the navigation it was passed with', () => {
		const { router, captured } = createCapturingRouter('http://localhost/list')

		router.navigate('/about', { focusReset: 'manual' })
		router.navigate('/list')

		expect(captured.at(-1)?.focusReset).toBe('after-transition')
	})

	it('resets focus when the hash changes, so fragment links reach their target', () => {
		const { router, captured } = createCapturingRouter('http://localhost/list')

		router.navigate('/list#details')

		expect(captured.at(-1)?.focusReset).toBe('after-transition')
	})

	it('keeps focus when the query changes but the hash stays put', () => {
		const { router, captured } = createCapturingRouter('http://localhost/list#details')

		router.navigate('/list?search=foo#details')

		expect(captured.at(-1)?.focusReset).toBe('manual')
	})

	it('does not leak an explicit focusReset past a navigation that was never intercepted', () => {
		const warn = spyOn(console, 'warn').mockImplementation(() => {})
		try {
			const { router, captured } = createCapturingRouter('http://localhost/list')

			// No route matches: the router bails out before intercepting
			router.navigate('/unmatched', { focusReset: 'manual' })
			expect(captured).toHaveLength(0)

			router.navigate('/about')

			expect(captured.at(-1)?.focusReset).toBe('after-transition')
		} finally {
			warn.mockRestore()
		}
	})
})

describe('Router traversals', () => {
	const flush = () => new Promise(resolve => setTimeout(resolve, 0))
	const configs: RouteConfig[] = [
		{ path: '/list', component: dummyComponent },
		{ path: '/about', component: dummyComponent },
	]

	// Safari only restores scroll reliably on the classic, non-intercepted path (see Router.start).
	it('leaves a traversal to the browser and renders the destination once it commits', () => {
		const { router, adapter } = createRouter(configs, 'http://localhost/list')
		router.navigate('/about')

		router.back()

		expect(adapter.interceptCount('traverse')).toBe(0)
		expect(router.getState().location.pathname).toBe('/list')
		expect(router.getState().isPending).toBe(false)
	})

	it('takes the navigation state from the entry it traverses to', () => {
		const { router } = createRouter(configs, 'http://localhost/list')
		router.navigate('/about', { state: { tab: 'team' } })
		router.navigate('/list')

		router.back()

		expect(router.getState().navigationState).toEqual({ tab: 'team' })
	})

	it('intercepts a traversal while a blocker is registered, so the blocker can hold it', async () => {
		const { router, adapter } = createRouter(configs, 'http://localhost/list')
		router.navigate('/about')
		await flush()
		const blocker = mock(async () => true)
		router.addBlocker(blocker)

		router.back()
		await flush()

		expect(adapter.interceptCount('traverse')).toBe(1)
		expect(blocker).toHaveBeenCalledTimes(1)
		expect(router.getState().location.pathname).toBe('/list')
	})

	// Lets a test change the navigate events the router sees.
	function createRouterSeeing(change: (event: BuzolaNavigateEvent) => BuzolaNavigateEvent) {
		const adapter = createMemoryNavigationAdapter({ initialURL: 'http://localhost/list' })
		const wrapped = new Map<(event: BuzolaNavigateEvent) => void, (event: BuzolaNavigateEvent) => void>()
		const router = new Router({
			routes: buildRouteTree(configs),
			adapter: {
				...adapter,
				addEventListener(type, listener) {
					const changed = (event: BuzolaNavigateEvent) => listener(change(event))
					wrapped.set(listener, changed)
					adapter.addEventListener(type, changed)
				},
				removeEventListener(type, listener) {
					const changed = wrapped.get(listener)
					if (changed) adapter.removeEventListener(type, changed)
				},
			},
		})
		router.start()
		return { router, adapter }
	}

	it('renders a traversal only when the browser commits it, so a cancelled one never shows', () => {
		let commit: (() => void) | undefined
		const { router } = createRouterSeeing(event => ({ ...event, whenCommitted: callback => (commit = callback) }))
		router.navigate('/about')

		router.back()
		expect(router.getState().location.pathname).toBe('/about')

		commit?.()
		expect(router.getState().location.pathname).toBe('/list')
	})

	it('intercepts a traversal when the adapter cannot report its commit', () => {
		const { router, adapter } = createRouterSeeing(({ whenCommitted: _, ...event }) => event)
		router.navigate('/about')

		router.back()

		expect(adapter.interceptCount('traverse')).toBe(1)
		expect(router.getState().location.pathname).toBe('/list')
	})

	it('leaves a forward traversal to the browser too', () => {
		const { router, adapter } = createRouter(configs, 'http://localhost/list')
		router.navigate('/about', { state: { tab: 'team' } })
		router.back()

		router.forward()

		expect(adapter.interceptCount('traverse')).toBe(0)
		expect(router.getState().location.pathname).toBe('/about')
		expect(router.getState().navigationState).toEqual({ tab: 'team' })
	})

	describe('with view transitions', () => {
		// Stands in for the document, holding each view transition update until the test runs it.
		// Other test files install a DOM, so the real global is put back afterwards.
		const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
		let transitions: (() => void)[] = []
		function withDocument(viewTransitions: boolean) {
			transitions = []
			const document = viewTransitions ? { startViewTransition: (update: () => void) => transitions.push(update) } : {}
			Object.defineProperty(globalThis, 'document', { value: document, writable: true, configurable: true })
		}
		afterEach(() => {
			if (original) {
				Object.defineProperty(globalThis, 'document', original)
			} else {
				delete (globalThis as { document?: unknown }).document
			}
		})

		it('intercepts a traversal that runs a view transition', async () => {
			withDocument(true)
			const { router, adapter } = createRouter(configs, 'http://localhost/list', { viewTransitions: true })
			router.navigate('/about')
			await flush()
			transitions.shift()?.()

			router.back()
			await flush()
			transitions.shift()?.()

			expect(adapter.interceptCount('traverse')).toBe(1)
			expect(router.getState().location.pathname).toBe('/list')
		})

		it('leaves a traversal to the browser when it has no view transitions', () => {
			withDocument(false)
			const { router, adapter } = createRouter(configs, 'http://localhost/list', { viewTransitions: true })
			router.navigate('/about')

			router.back()

			expect(adapter.interceptCount('traverse')).toBe(0)
			expect(router.getState().location.pathname).toBe('/list')
		})

		it('drops the update of a transition that a traversal overtook', async () => {
			withDocument(true)
			const { router } = createRouter(configs, 'http://localhost/list')
			router.navigate('/about', { viewTransition: true })
			await flush()

			router.back()
			transitions.shift()?.()

			expect(router.getState().location.pathname).toBe('/list')
		})
	})
})

describe('Router.leaveApp', () => {
	// A catch-all 404 route matches every path on the origin, so without a release the router
	// swallows the server's own URLs and renders "Not found" with no request ever sent.
	// Shaped like a codegen'd tree: the catch-all is a child of the root layout, not its sibling.
	const withCatchAll: RouteConfig[] = [
		{
			path: '/',
			component: dummyComponent,
			isLayout: true,
			children: [
				{ path: '/', component: dummyComponent, isIndex: true },
				{ path: '/about', component: dummyComponent },
				{ path: '/:__notFound+', component: dummyComponent },
			],
		},
	]

	it('hands the URL to the browser instead of intercepting it', () => {
		const { router, adapter } = createRouter(withCatchAll)

		router.leaveApp('/api/source/github/manifest/abc')

		expect(adapter.leftApp()).toEqual(['http://localhost/api/source/github/manifest/abc'])
		// The router did not take it: state still points at the page the user was on.
		expect(router.getState().location.pathname).toBe('/')
	})

	it('would otherwise intercept that same URL', () => {
		const { router } = createRouter(withCatchAll)

		router.navigate('/api/source/github/manifest/abc')

		expect(router.getState().location.pathname).toBe('/api/source/github/manifest/abc')
	})

	it('releases exactly one navigation, and only the one it named', () => {
		const { router } = createRouter(withCatchAll)

		router.leaveApp('/api/one')
		router.navigate('/api/two')

		expect(router.getState().location.pathname).toBe('/api/two')
	})

	it('releases a URL the router does have a route for', () => {
		const { router, adapter } = createRouter(withCatchAll)

		router.leaveApp('/about')

		expect(adapter.leftApp()).toEqual(['http://localhost/about'])
		expect(router.getState().location.pathname).toBe('/')
	})
})

describe('Router reload', () => {
	const flush = () => new Promise(resolve => setTimeout(resolve, 0))

	it('lets a reload through to the browser so it loads a fresh document', () => {
		const { adapter } = createRouter([{ path: '/list', component: dummyComponent }], 'http://localhost/list')

		adapter.reload()

		expect(adapter.reloadCount()).toBe(1)
	})

	it('asks the blockers first and reloads once they allow it', async () => {
		const { router, adapter } = createRouter([{ path: '/list', component: dummyComponent }], 'http://localhost/list')
		const blocker = mock(async () => true)
		router.addBlocker(blocker)

		adapter.reload()
		await flush()

		expect(blocker).toHaveBeenCalledTimes(1)
		expect(adapter.reloadCount()).toBe(1)
	})

	it('does not reload when a blocker refuses', async () => {
		const { router, adapter } = createRouter([{ path: '/list', component: dummyComponent }], 'http://localhost/list')
		router.addBlocker(async () => false)

		adapter.reload()
		await flush()

		expect(adapter.reloadCount()).toBe(0)
	})

	it('still intercepts a push to the current URL', () => {
		const { router, adapter } = createRouter([{ path: '/list', component: dummyComponent }], 'http://localhost/list')
		const before = router.getState().location

		router.navigate('/list')

		expect(adapter.reloadCount()).toBe(0)
		expect(router.getState().location).not.toBe(before)
	})
})

describe('Router shouldIntercept', () => {
	const flush = () => new Promise(resolve => setTimeout(resolve, 0))
	const configs: RouteConfig[] = [
		{ path: '/list', component: dummyComponent },
		{ path: '/about', component: dummyComponent },
	]

	it('intercepts every navigation when the option is not set', () => {
		const { router, adapter } = createRouter(configs, 'http://localhost/list')

		router.navigate('/about')
		router.back()

		expect(router.getState().location.pathname).toBe('/list')
		expect(adapter.reloadCount()).toBe(0)
	})

	it('intercepts a navigation it allows', () => {
		const { router } = createRouter(configs, 'http://localhost/list', { shouldIntercept: () => true })

		router.navigate('/about')

		expect(router.getState().location.pathname).toBe('/about')
	})

	it('describes the navigation it is asked about', () => {
		const shouldIntercept = mock((info: InterceptInfo) => true)
		const { router } = createRouter(configs, 'http://localhost/list', { shouldIntercept })

		router.navigate('/about?tab=team', { replace: true })

		const info = shouldIntercept.mock.calls[0][0]
		expect(info.destination.href).toBe('http://localhost/about?tab=team')
		expect(info.from.href).toBe('http://localhost/list')
		expect(info.navigationType).toBe('replace')
		expect(info.userInitiated).toBe(false)
	})

	it('lets a declined push through to the browser as a document navigation', () => {
		const { router, adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept: () => false })

		router.navigate('/about')

		expect(adapter.getCurrentURL().pathname).toBe('/about')
		// The browser took it: the router neither rendered the destination nor turned it into a reload.
		expect(router.getState().location.pathname).toBe('/list')
		expect(adapter.reloadCount()).toBe(0)
	})

	it('lets a declined replace through to the browser as a document navigation', () => {
		const { router, adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept: () => false })

		router.navigate('/about', { replace: true })

		expect(adapter.getCurrentURL().pathname).toBe('/about')
		expect(router.getState().location.pathname).toBe('/list')
		expect(adapter.reloadCount()).toBe(0)
	})

	it('reloads at the destination of a declined traversal', () => {
		let intercept = true
		const { router, adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept: () => intercept })
		router.navigate('/about')

		intercept = false
		router.back()

		expect(adapter.getCurrentURL().pathname).toBe('/list')
		expect(adapter.reloadCount()).toBe(1)
		expect(router.getState().location.pathname).toBe('/about')
	})

	it('intercepts a traversal it allows', () => {
		const shouldIntercept = mock((info: InterceptInfo) => true)
		const { router, adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept })
		router.navigate('/about')

		router.back()

		expect(shouldIntercept.mock.calls.at(-1)?.[0].navigationType).toBe('traverse')
		expect(router.getState().location.pathname).toBe('/list')
		expect(adapter.reloadCount()).toBe(0)
	})

	it('is not asked about a reload, which always goes to the browser', () => {
		const shouldIntercept = mock(() => true)
		const { adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept })

		adapter.reload()

		expect(shouldIntercept).not.toHaveBeenCalled()
		expect(adapter.reloadCount()).toBe(1)
	})

	it('is not asked about a fragment navigation, which the browser keeps in the document anyway', () => {
		const shouldIntercept = mock(() => false)
		const { router } = createRouter(configs, 'http://localhost/list', { shouldIntercept })

		router.navigate('/list#details')

		expect(shouldIntercept).not.toHaveBeenCalled()
		expect(router.getState().location.hash).toBe('#details')
	})

	it('is asked when the path changes along with the hash', () => {
		const shouldIntercept = mock(() => false)
		const { router } = createRouter(configs, 'http://localhost/list#details', { shouldIntercept })

		router.navigate('/about#team')

		expect(shouldIntercept).toHaveBeenCalledTimes(1)
		expect(router.getState().location.pathname).toBe('/list')
	})

	it('is asked when the hash is dropped, since that loads a document', () => {
		const shouldIntercept = mock(() => false)
		const { router } = createRouter(configs, 'http://localhost/list#details', { shouldIntercept })

		router.navigate('/list')

		expect(shouldIntercept).toHaveBeenCalledTimes(1)
	})

	it('is not asked about a URL handed to the browser with leaveApp', () => {
		const shouldIntercept = mock(() => true)
		const { router } = createRouter(configs, 'http://localhost/list', { shouldIntercept })

		router.leaveApp('/about')

		expect(shouldIntercept).not.toHaveBeenCalled()
	})

	it('asks the blockers before a declined push and then loads the destination', async () => {
		const { router, adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept: () => false })
		const blocker = mock(async () => true)
		router.addBlocker(blocker)

		router.navigate('/about')
		await flush()

		expect(blocker).toHaveBeenCalledTimes(1)
		expect(adapter.getCurrentURL().pathname).toBe('/about')
		expect(adapter.reloadCount()).toBe(1)
		expect(router.getState().location.pathname).toBe('/list')
	})

	it('does not load the destination of a declined navigation when a blocker refuses', async () => {
		const { router, adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept: () => false })
		router.addBlocker(async () => false)

		router.navigate('/about')
		await flush()

		expect(adapter.reloadCount()).toBe(0)
		expect(adapter.getCurrentURL().pathname).toBe('/about')
		expect(router.getState().location.pathname).toBe('/list')
	})

	it('asks the blockers before a declined traversal and then loads the destination', async () => {
		let intercept = true
		const { router, adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept: () => intercept })
		router.navigate('/about')
		await flush()
		const blocker = mock(async () => true)
		router.addBlocker(blocker)

		intercept = false
		router.back()
		await flush()

		expect(blocker).toHaveBeenCalledTimes(1)
		expect(adapter.getCurrentURL().pathname).toBe('/list')
		expect(adapter.reloadCount()).toBe(1)
		expect(router.getState().location.pathname).toBe('/about')
	})

	it('does not load the destination of a declined traversal when a blocker refuses', async () => {
		let intercept = true
		const { router, adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept: () => intercept })
		router.navigate('/about')
		await flush()
		router.addBlocker(async () => false)

		intercept = false
		router.back()
		await flush()

		expect(adapter.reloadCount()).toBe(0)
		expect(adapter.getCurrentURL().pathname).toBe('/list')
		expect(router.getState().location.pathname).toBe('/about')
	})

	it('treats a fragment of the committed entry as a fragment navigation while a navigation is pending', async () => {
		let intercept = true
		const shouldIntercept = mock(() => intercept)
		const { router, adapter } = createRouter(configs, 'http://localhost/list', { shouldIntercept })
		let blockerCalls = 0
		router.addBlocker(async () => {
			blockerCalls++
			// The first navigation stays pending, like one held by an open unsaved-changes dialog.
			if (blockerCalls === 1) return new Promise<boolean>(() => {})
			return true
		})
		router.navigate('/about')
		await flush()
		expect(adapter.getCurrentURL().pathname).toBe('/about')
		expect(router.getState().location.pathname).toBe('/list')

		intercept = false
		router.navigate('/about#team')
		await flush()

		// The browser keeps `/about#team` in the document, so declining it would load nothing.
		expect(shouldIntercept).toHaveBeenCalledTimes(1)
		expect(adapter.reloadCount()).toBe(0)
		expect(router.getState().location.href).toBe('http://localhost/about#team')
	})
})
